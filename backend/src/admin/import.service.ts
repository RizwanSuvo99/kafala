import { randomUUID } from 'node:crypto';
import { ConflictException, Inject, Injectable, UnprocessableEntityException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { PHOTO_MAX_BYTES } from '../app.setup.js';
import type { AuthUser } from '../auth/auth-user.js';
import { AuditService } from '../audit/audit.service.js';
import { CLOCK, type Clock } from '../common/clock.js';
import { todayIn } from '../common/dates.js';
import { fromWire } from '../common/enums.js';
import { sniffImage } from '../common/image.js';
import { crossFieldErrors, M } from '../common/validators/worker-rules.js';
import { NAME_MESSAGE, TYPE_MESSAGE, UNIFIED_MESSAGE, UpdateCompanyDto } from '../company/dto/update-company.dto.js';
import type { Env } from '../config/env.js';
import { PrismaService } from '../database/prisma.service.js';
import { CreateExpenseDto } from '../expenses/dto/create-expense.dto.js';
import { Prisma } from '../generated/prisma/client.js';
import { CreatePaymentDto, paymentAmount, PM } from '../payments/dto/create-payment.dto.js';
import { VoidPaymentDto } from '../payments/dto/void-payment.dto.js';
import { CreateWorkerDto } from '../workers/dto/create-worker.dto.js';
import { mapV1, V1_FIELD_NAMES, type MappedPayload, type V1Input } from './v1-mapper.js';

type Tx = Prisma.TransactionClient;
type Row = Record<string, unknown>;
type Section = 'workers' | 'payments' | 'expenses';

export interface Problem {
  path: string;
  message: string;
}
export interface ImportCounts {
  workers: number;
  payments: number;
  expenses: number;
}

export const NOT_EMPTY = 'Import is only possible while the database is empty.';
export const NOT_IMPORTED = 'The file was not imported.';
export const NOT_A_BACKUP = 'This is not a supported backup file.';
const PHOTO_TYPE = 'Upload a JPEG, PNG or WebP image.';
const PHOTO_SIZE = 'The photo is too large.';
/** Review Focus 6: nothing but an inline JPEG / PNG / WebP is accepted as a photo. */
const PHOTO_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const ISO_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;
/** Canonical codes only (as next_code() writes them), bounded so the number is a safe integer and the sequence never overflows. */
const CODE_RE = { workers: /^W(\d{2,6})$/, payments: /^P(\d{6,9})$/, expenses: /^X(\d{6,9})$/ } as const;
const CODE_WIDTH = { workers: 2, payments: 6, expenses: 6 } as const;
const CODE_PREFIX = { workers: 'W', payments: 'P', expenses: 'X' } as const;
const canonical = (section: Section, n: number) => `${CODE_PREFIX[section]}${String(n).padStart(CODE_WIDTH[section], '0')}`;
/** Parsed number of an already validated code. */
const codeNumber = (section: Section, code: string) => Number(CODE_RE[section].exec(code)![1]);
const CODE_MSG = {
  workers: 'Use a worker code like W01.',
  payments: 'Use a payment code like P000001.',
  expenses: 'Use an expense code like X000001.',
} as const;
const DUP_CODE = 'This code appears more than once in the file.';
const IQAMA_TAKEN = 'Another worker already has this Iqama number.';
const PASSPORT_TAKEN = 'Another worker already has this passport number.';
const ALERT_DAYS = 'Enter a number of days from 1 to 365.';
const WRONG_TYPE = 'Enter a single value.';
/** Longest base64 text that can decode to at most PHOTO_MAX_BYTES (checked before decoding). */
const PHOTO_MAX_BASE64 = Math.ceil(PHOTO_MAX_BYTES / 3) * 4;
const SEQUENCES = { workers: 'worker_code_seq', payments: 'payment_code_seq', expenses: 'expense_code_seq' } as const;
/** Serialises import and sample reset (any constant; also taken by SampleResetService). */
export const ADMIN_LOCK = 4_219_001;

const isRow = (v: unknown): v is Row => typeof v === 'object' && v !== null && !Array.isArray(v);
const toDate = (s: string) => new Date(`${s}T00:00:00Z`);
const optionalTs = (v: unknown) => v === null || v === undefined || (typeof v === 'string' && ISO_TS.test(v) && !Number.isNaN(Date.parse(v)));
const ts = (v: unknown) => (typeof v === 'string' ? new Date(v) : null);

interface CleanWorker {
  id: string;
  code: string;
  dto: CreateWorkerDto;
  verifiedAt: Date | null;
  archivedAt: Date | null;
  photo: { mime: string; data: Buffer } | null;
}
interface CleanPayment {
  code: string | null;
  workerId: string;
  dto: CreatePaymentDto;
  voidedAt: Date | null;
  voidReason: string | null;
}
interface CleanExpense {
  code: string | null;
  workerId: string;
  dto: CreateExpenseDto;
  deletedAt: Date | null;
}
interface Plan {
  version: number;
  company: UpdateCompanyDto | null;
  settings: { installmentAmount: string; iqamaAlertDays: number } | null;
  workers: CleanWorker[];
  payments: CleanPayment[];
  expenses: CleanExpense[];
}

/** Collects problems with file paths like `workers[3].iqama`; one problem per path (the first found). */
class Problems {
  readonly list: Problem[] = [];
  private readonly paths = new Set<string>();
  constructor(private readonly names: Partial<Record<Section, Record<string, string>>> = {}) {}
  add(section: Section | null, index: number | null, field: string | null, message: string): void {
    const name = section && field ? (this.names[section]?.[field] ?? field) : field;
    const base = section === null ? '' : index === null ? section : `${section}[${index}]`;
    const path = [base, name].filter(Boolean).join('.');
    if (this.paths.has(path)) return;
    this.paths.add(path);
    this.list.push({ path, message });
  }
}

/**
 * Runs the DTO's class-validator rules; returns the transformed instance and adds one problem per bad field.
 * Every DTO field is a scalar, so objects / arrays are reported (and dropped) before class-transformer sees them.
 * Unknown fields are ignored on purpose (old or newer backups may carry extra keys); only DTO fields are written.
 * `field` reports every problem under one name; `prefix` prepends a path (e.g. `company.`).
 */
async function check<T extends object>(
  cls: new () => T,
  raw: Row,
  p: Problems,
  section: Section | null,
  i: number | null,
  opts: { field?: string; prefix?: string } = {},
): Promise<{ dto: T; bad: Set<string> }> {
  const bad = new Set<string>();
  const at = (k: string) => opts.field ?? `${opts.prefix ?? ''}${k}`;
  const plain: Row = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'object' && v !== null) {
      bad.add(k);
      p.add(section, i, at(k), WRONG_TYPE);
    } else plain[k] = v;
  }
  const dto = plainToInstance(cls, plain);
  for (const e of await validate(dto)) {
    if (bad.has(e.property)) continue;
    bad.add(e.property);
    p.add(section, i, at(e.property), Object.values(e.constraints ?? {})[0] ?? 'Invalid value.');
  }
  return { dto, bad };
}

@Injectable()
export class ImportService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ConfigService) private readonly config: ConfigService<Env, true>,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private today(): string {
    return todayIn(this.config.get('APP_TIMEZONE', { infer: true }) ?? 'Asia/Riyadh', this.clock.now());
  }

  /** 409 if any worker, payment or expense row exists (archived, voided and deleted ones included). */
  private async assertEmpty(db: Tx | PrismaService): Promise<void> {
    const [{ any }] = await db.$queryRaw<{ any: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM workers) OR EXISTS (SELECT 1 FROM payments) OR EXISTS (SELECT 1 FROM expenses) AS any`;
    if (any) throw new ConflictException(NOT_EMPTY);
  }

  private reject(problems: Problem[]): never {
    throw new UnprocessableEntityException({ code: 'IMPORT_INVALID', message: NOT_IMPORTED, problems });
  }

  async import(me: AuthUser, body: unknown, ip: string | null): Promise<ImportCounts> {
    await this.assertEmpty(this.prisma);
    const plan = await this.validate(body);
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(${ADMIN_LOCK}::bigint)`;
        // Blocks concurrent inserts into the business tables until commit (the advisory lock only serialises admin jobs).
        await tx.$executeRawUnsafe('LOCK TABLE "public"."workers", "public"."payments", "public"."expenses" IN SHARE ROW EXCLUSIVE MODE');
        await this.assertEmpty(tx);
        const counts = await this.write(tx, plan, me);
        await this.audit.record(tx, {
          actorId: me.id,
          action: 'admin.import',
          entityType: 'admin',
          summary: `Imported a version ${plan.version} backup: ${counts.workers} workers, ${counts.payments} payments, ${counts.expenses} expenses`,
          changes: { version: plan.version, ...counts },
          ip,
        });
        return counts;
      },
      { maxWait: 10_000, timeout: 120_000 },
    );
  }

  // ------------------------------------------------------------- validation

  /** Maps v1, then deep-validates everything; throws 422 listing every problem, or returns clean records. */
  async validate(body: unknown): Promise<Plan> {
    if (!isRow(body) || (body.version !== 1 && body.version !== 2)) this.reject([{ path: 'version', message: NOT_A_BACKUP }]);
    const structural = new Problems();
    for (const s of ['workers', 'payments', 'expenses'] as const) {
      if (!Array.isArray(body[s])) structural.add(s, null, null, NOT_A_BACKUP);
    }
    if (structural.list.length) this.reject(structural.list);

    const payload: MappedPayload = body.version === 1 ? mapV1(body as unknown as V1Input) : (body as unknown as MappedPayload);
    const p = new Problems(body.version === 1 ? V1_FIELD_NAMES : {});
    const plan: Plan = {
      version: payload.version,
      company: await this.checkCompany(payload.company, p),
      settings: this.checkSettings(payload.settings, p),
      workers: [],
      payments: [],
      expenses: [],
    };
    const workerIds = await this.checkWorkers(payload.workers, p, plan);
    await this.checkPayments(payload.payments, p, plan, workerIds);
    await this.checkExpenses(payload.expenses, p, plan, workerIds);
    if (p.list.length) this.reject(p.list);
    return plan;
  }

  private async checkCompany(c: unknown, p: Problems): Promise<UpdateCompanyDto | null> {
    if (c === undefined || c === null) return null;
    if (!isRow(c)) {
      p.add(null, null, 'company', NOT_A_BACKUP);
      return null;
    }
    const { dto, bad } = await check(UpdateCompanyDto, c, p, null, null, { prefix: 'company.' });
    const messages = { name: NAME_MESSAGE, type: TYPE_MESSAGE, unifiedNumber: UNIFIED_MESSAGE };
    for (const [k, msg] of Object.entries(messages)) {
      if (!bad.has(k) && (dto as Row)[k] === undefined) p.add(null, null, `company.${k}`, msg);
    }
    return dto;
  }

  private checkSettings(s: unknown, p: Problems): Plan['settings'] {
    if (s === undefined || s === null) return null;
    if (!isRow(s)) {
      p.add(null, null, 'settings', NOT_A_BACKUP);
      return null;
    }
    const amountError = paymentAmount(s.installmentAmount);
    if (amountError) p.add(null, null, 'settings.installmentAmount', amountError);
    const days = s.iqamaAlertDays;
    const daysOk = typeof days === 'number' && Number.isInteger(days) && days >= 1 && days <= 365;
    if (!daysOk) p.add(null, null, 'settings.iqamaAlertDays', ALERT_DAYS);
    return { installmentAmount: String(s.installmentAmount).trim(), iqamaAlertDays: days as number };
  }

  /** A canonical, bounded code (W01, P000001…), unique by numeric value within the file. */
  private codeCheck(section: Section, code: unknown, seen: Set<number>, p: Problems, i: number, required: boolean): string | null {
    if ((code === undefined || code === null) && !required) return null;
    const m = typeof code === 'string' ? CODE_RE[section].exec(code) : null;
    const n = m ? Number(m[1]) : 0;
    if (!m || n < 1 || code !== canonical(section, n)) {
      p.add(section, i, 'code', CODE_MSG[section]);
      return null;
    }
    if (seen.has(n)) p.add(section, i, 'code', DUP_CODE);
    seen.add(n);
    return code;
  }

  private photo(v: unknown, p: Problems, i: number): CleanWorker['photo'] {
    if (v === undefined || v === null || v === '') return null;
    const m = typeof v === 'string' ? PHOTO_RE.exec(v) : null;
    if (!m) {
      p.add('workers', i, 'photo', PHOTO_TYPE);
      return null;
    }
    const text = (v as string).slice((v as string).indexOf(',') + 1);
    if (text.length > PHOTO_MAX_BASE64) {
      p.add('workers', i, 'photo', PHOTO_SIZE);
      return null;
    }
    const data = Buffer.from(text, 'base64');
    if (data.length > PHOTO_MAX_BYTES) {
      p.add('workers', i, 'photo', PHOTO_SIZE);
      return null;
    }
    const declared = `image/${m[1]}`;
    if (sniffImage(data) !== declared) {
      p.add('workers', i, 'photo', PHOTO_TYPE);
      return null;
    }
    return { mime: declared, data };
  }

  /** Returns code -> new worker uuid for every worker whose code is usable. */
  private async checkWorkers(rows: unknown[], p: Problems, plan: Plan): Promise<Map<string, string>> {
    const nationalities = new Set((await this.prisma.nationality.findMany({ select: { code: true } })).map((n) => n.code));
    const codes = new Set<number>();
    const iqamas = new Set<string>();
    const passports = new Set<string>();
    const ids = new Map<string, string>();
    for (const [i, raw] of rows.entries()) {
      if (!isRow(raw)) {
        p.add('workers', i, null, NOT_A_BACKUP);
        continue;
      }
      const code = this.codeCheck('workers', raw.code, codes, p, i, true);
      const plain = { ...raw, amount: raw.amount ?? 0, record: raw.record ?? 'entered' };
      const { dto, bad } = await check(CreateWorkerDto, plain, p, 'workers', i);
      if (!bad.has('nationality') && !nationalities.has(dto.nationality)) p.add('workers', i, 'nationality', M.required);
      const cross = crossFieldErrors({
        kafalaStatus: dto.kafalaStatus,
        transferDate: dto.transferDate,
        contractStart: dto.contractStart,
        contractExpiry: dto.contractExpiry,
      });
      for (const [f, msg] of Object.entries(cross)) if (!bad.has(f)) p.add('workers', i, f, msg);
      for (const f of ['verifiedAt', 'archivedAt'] as const) if (!optionalTs(raw[f])) p.add('workers', i, f, M.date);
      const photo = this.photo(raw.photo, p, i);
      const archived = raw.archivedAt !== null && raw.archivedAt !== undefined;
      // Iqama / passport are unique among non-archived workers (as the partial unique indexes).
      if (!archived && !bad.has('iqama')) {
        if (iqamas.has(dto.iqama)) p.add('workers', i, 'iqama', IQAMA_TAKEN);
        iqamas.add(dto.iqama);
      }
      if (!archived && !bad.has('passport')) {
        if (passports.has(dto.passport)) p.add('workers', i, 'passport', PASSPORT_TAKEN);
        passports.add(dto.passport);
      }
      if (!code) continue;
      const id = randomUUID();
      if (!ids.has(code)) ids.set(code, id);
      plan.workers.push({
        id,
        code,
        dto,
        verifiedAt: dto.record === 'verified' && optionalTs(raw.verifiedAt) ? ts(raw.verifiedAt) : null,
        archivedAt: optionalTs(raw.archivedAt) ? ts(raw.archivedAt) : null,
        photo,
      });
    }
    return ids;
  }

  private async checkPayments(rows: unknown[], p: Problems, plan: Plan, workerIds: Map<string, string>): Promise<void> {
    const today = this.today();
    const codes = new Set<number>();
    // Remaining balance per worker, consumed in file order by non-voided payments.
    // Workers with an invalid amount are already reported; their payments skip the balance check.
    const remaining = new Map<string, Prisma.Decimal>();
    for (const w of plan.workers) {
      const amount = String(w.dto.amount ?? 0).trim();
      if (/^\d+(\.\d{1,2})?$/.test(amount)) remaining.set(w.id, new Prisma.Decimal(amount));
    }
    for (const [i, raw] of rows.entries()) {
      if (!isRow(raw)) {
        p.add('payments', i, null, NOT_A_BACKUP);
        continue;
      }
      const code = this.codeCheck('payments', raw.code, codes, p, i, false);
      const { dto, bad } = await check(CreatePaymentDto, raw, p, 'payments', i);
      const workerId = bad.has('workerId') ? undefined : workerIds.get(dto.workerId);
      if (!bad.has('workerId') && !workerId) p.add('payments', i, 'workerId', PM.worker);
      if (!bad.has('date') && dto.date > today) p.add('payments', i, 'date', 'A recorded payment cannot be dated in the future.');
      const voided = raw.voidedAt !== null && raw.voidedAt !== undefined;
      if (!optionalTs(raw.voidedAt)) p.add('payments', i, 'voidedAt', M.date);
      let voidReason: string | null = null;
      if (voided) {
        const v = await check(VoidPaymentDto, { reason: raw.voidReason }, p, 'payments', i, { field: 'voidReason' });
        voidReason = v.dto.reason;
      }
      const left = workerId ? remaining.get(workerId) : undefined;
      if (!voided && workerId && left && !bad.has('amount')) {
        const amount = new Prisma.Decimal(String(dto.amount).trim());
        if (amount.gt(left)) p.add('payments', i, 'amount', `Amount exceeds the remaining balance of SAR ${left.toNumber()}.`);
        remaining.set(workerId, left.minus(amount));
      }
      if (workerId) {
        plan.payments.push({ code, workerId, dto, voidedAt: optionalTs(raw.voidedAt) ? ts(raw.voidedAt) : null, voidReason });
      }
    }
  }

  private async checkExpenses(rows: unknown[], p: Problems, plan: Plan, workerIds: Map<string, string>): Promise<void> {
    const codes = new Set<number>();
    for (const [i, raw] of rows.entries()) {
      if (!isRow(raw)) {
        p.add('expenses', i, null, NOT_A_BACKUP);
        continue;
      }
      const code = this.codeCheck('expenses', raw.code, codes, p, i, false);
      const { dto, bad } = await check(CreateExpenseDto, raw, p, 'expenses', i);
      const workerId = bad.has('workerId') ? undefined : workerIds.get(dto.workerId);
      if (!bad.has('workerId') && !workerId) p.add('expenses', i, 'workerId', PM.worker);
      if (!optionalTs(raw.deletedAt)) p.add('expenses', i, 'deletedAt', M.date);
      if (workerId) plan.expenses.push({ code, workerId, dto, deletedAt: optionalTs(raw.deletedAt) ? ts(raw.deletedAt) : null });
    }
  }

  // ------------------------------------------------------------------ write

  /** Moves a code sequence past the highest imported number (never backwards: codes are never reused). */
  private async advance(tx: Tx, section: Section, codes: (string | null)[]): Promise<void> {
    // Codes were validated as at most 9 digits, so the numbers are exact and far below the bigint limit.
    const max = codes.reduce((m, c) => (c ? Math.max(m, codeNumber(section, c)) : m), 0);
    if (max === 0) return;
    const seq = SEQUENCES[section];
    await tx.$queryRawUnsafe(`SELECT setval('${seq}', GREATEST($1::bigint, (SELECT last_value FROM ${seq})))::text AS v`, max);
  }

  private async write(tx: Tx, plan: Plan, me: AuthUser): Promise<ImportCounts> {
    if (plan.company) {
      await tx.companyProfile.update({
        where: { id: 1 },
        data: { name: plan.company.name, legalType: plan.company.type, unifiedNumber: plan.company.unifiedNumber },
      });
    }
    if (plan.settings) {
      await tx.appSettings.update({ where: { id: 1 }, data: plan.settings });
    }

    await tx.worker.createMany({
      data: plan.workers.map(({ id, code, dto, verifiedAt, archivedAt }) => ({
        id,
        code,
        name: dto.name,
        nationalityCode: dto.nationality,
        age: dto.age,
        gender: fromWire.gender(dto.gender),
        passport: dto.passport,
        iqama: dto.iqama,
        iqamaExpiry: toDate(dto.iqamaExpiry),
        mobile: dto.mobile,
        location: dto.location,
        homeAddress: dto.homeAddress,
        employer: dto.employer,
        previousEmployer: dto.previousEmployer ?? null,
        homeEmployer: dto.homeEmployer ?? null,
        jobTitle: dto.jobTitle,
        employmentStatus: fromWire.employmentStatus(dto.employmentStatus),
        kafalaStatus: fromWire.kafalaStatus(dto.kafalaStatus),
        transferDate: dto.transferDate ? toDate(dto.transferDate) : null,
        contractStart: toDate(dto.contractStart),
        contractExpiry: toDate(dto.contractExpiry),
        amount: String(dto.amount ?? 0).trim(),
        recordStatus: fromWire.record(dto.record ?? 'entered'),
        verifiedAt,
        archivedAt,
        createdById: me.id,
        updatedById: me.id,
      })),
    });
    const photos = plan.workers.filter((w) => w.photo);
    if (photos.length) {
      await tx.workerPhoto.createMany({
        data: photos.map((w) => ({ workerId: w.id, mime: w.photo!.mime, data: new Uint8Array(w.photo!.data) })),
      });
    }
    await this.advance(tx, 'workers', plan.workers.map((w) => w.code));

    // Kept codes first and the sequence moved past them; rows without a code (v1) then take new ones in order.
    const payment = (x: CleanPayment): Prisma.PaymentCreateManyInput => ({
      ...(x.code ? { code: x.code } : {}),
      workerId: x.workerId,
      amount: String(x.dto.amount).trim(),
      paidOn: toDate(x.dto.date),
      method: fromWire.method(x.dto.method),
      reference: x.dto.reference ?? null,
      note: x.dto.note ?? null,
      voidedAt: x.voidedAt,
      voidReason: x.voidReason,
      createdById: me.id,
    });
    await tx.payment.createMany({ data: plan.payments.filter((x) => x.code).map(payment) });
    await this.advance(tx, 'payments', plan.payments.map((x) => x.code));
    for (const x of plan.payments.filter((y) => !y.code)) await tx.payment.create({ data: payment(x) });

    const expense = (x: CleanExpense): Prisma.ExpenseCreateManyInput => ({
      ...(x.code ? { code: x.code } : {}),
      workerId: x.workerId,
      category: fromWire.category(x.dto.category),
      amount: String(x.dto.amount).trim(),
      incurredOn: toDate(x.dto.date),
      status: fromWire.expenseStatus(x.dto.status),
      note: x.dto.note ?? null,
      deletedAt: x.deletedAt,
      createdById: me.id,
    });
    await tx.expense.createMany({ data: plan.expenses.filter((x) => x.code).map(expense) });
    await this.advance(tx, 'expenses', plan.expenses.map((x) => x.code));
    for (const x of plan.expenses.filter((y) => !y.code)) await tx.expense.create({ data: expense(x) });

    return { workers: plan.workers.length, payments: plan.payments.length, expenses: plan.expenses.length };
  }
}

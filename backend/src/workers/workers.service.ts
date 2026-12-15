import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AuthUser } from '../auth/auth-user.js';
import { AuditService, diff } from '../audit/audit.service.js';
import { parseSort } from '../common/dto/list-query.dto.js';
import { todayIn } from '../common/dates.js';
import { fromWire, toWire } from '../common/enums.js';
import { escapeLike } from '../common/like.js';
import { crossFieldErrors, M } from '../common/validators/worker-rules.js';
import type { Env } from '../config/env.js';
import { PrismaService } from '../database/prisma.service.js';
import { PlanService } from '../finance/plan.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { SettingsService } from '../settings/settings.service.js';
import type { CreateWorkerDto } from './dto/create-worker.dto.js';
import type { UpdateAmountDto } from './dto/update-amount.dto.js';
import type { UpdateWorkerDto } from './dto/update-worker.dto.js';
import type { WorkerQueryDto } from './dto/worker-query.dto.js';
import { TRACKED_FIELDS, toWorkerDto, toWorkerFields, type WorkerRow, ymd } from './worker.mapper.js';

type Tx = Prisma.TransactionClient;
type Fields = ReturnType<typeof toWorkerFields>;
type WireInput = { [K in keyof Fields]?: Fields[K] extends string ? string : Fields[K] };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const include = { verifiedBy: { select: { id: true, fullName: true } }, photo: { select: { workerId: true } } } as const;
const NULLABLE = new Set(['previousEmployer', 'homeEmployer', 'transferDate']);
const toDate = (s: string) => new Date(`${s}T00:00:00Z`);
const has = (u: AuthUser, p: string) => u.permissions.includes(p);

/** Sort keys -> SQL (constants only; user input never reaches the query text). */
const REMAINING = Prisma.sql`(w.amount - coalesce((SELECT sum(p.amount) FROM payments p WHERE p.worker_id = w.id AND p.voided_at IS NULL), 0))`;
const SORTS: Record<string, Prisma.Sql> = {
  name: Prisma.sql`w.name`,
  code: Prisma.sql`length(w.code)`,
  iqamaExpiry: Prisma.sql`w.iqama_expiry`,
  amount: Prisma.sql`w.amount`,
  remaining: REMAINING,
};
const SORT_FIELDS = Object.fromEntries(Object.keys(SORTS).map((k) => [k, k]));

@Injectable()
export class WorkersService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PlanService) private readonly plans: PlanService,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ConfigService) private readonly config: ConfigService<Env, true>,
  ) {}

  private today(): string {
    return todayIn(this.config.get('APP_TIMEZONE', { infer: true }) ?? 'Asia/Riyadh');
  }

  private async ctx(db: Tx | PrismaService) {
    const s = await this.settings.get(db as Tx);
    return { today: this.today(), alertDays: s.iqamaAlertDays };
  }

  // ------------------------------------------------------------------ reads

  async list(q: WorkerQueryDto, user: AuthUser) {
    if (q.archived === true && !has(user, 'workers:restore')) {
      throw new ForbiddenException('Only an administrator can view archived workers.');
    }
    const ctx = await this.ctx(this.prisma);
    const where: Prisma.Sql[] = [q.archived === true ? Prisma.sql`w.archived_at IS NOT NULL` : Prisma.sql`w.archived_at IS NULL`];
    if (q.nationality) where.push(Prisma.sql`w.nationality_code = ${q.nationality}`);
    if (q.kafalaStatus) where.push(Prisma.sql`w.kafala_status = ${fromWire.kafalaStatus(q.kafalaStatus)}::kafala_status`);
    if (q.employmentStatus) where.push(Prisma.sql`w.employment_status = ${fromWire.employmentStatus(q.employmentStatus)}::employment_status`);
    if (q.iqamaStatus) {
      const today = Prisma.sql`${ctx.today}::date`;
      const limit = Prisma.sql`(${ctx.today}::date + ${ctx.alertDays}::int)`;
      if (q.iqamaStatus === 'Expired') where.push(Prisma.sql`w.iqama_expiry < ${today}`);
      else if (q.iqamaStatus === 'Expiring soon') where.push(Prisma.sql`(w.iqama_expiry >= ${today} AND w.iqama_expiry <= ${limit})`);
      else where.push(Prisma.sql`w.iqama_expiry > ${limit}`);
    }
    const term = q.q?.trim();
    if (term) {
      where.push(Prisma.sql`(w.name ILIKE ${`%${escapeLike(term)}%`}
        OR upper(w.code) = upper(${term})
        OR w.iqama = ${term}
        OR upper(w.passport) LIKE ${`${escapeLike(term.toUpperCase())}%`})`);
    }
    const [[field, dir]] = Object.entries(parseSort(q.sort, SORT_FIELDS, { code: 'asc' }));
    const direction = Prisma.raw(dir === 'desc' ? 'DESC' : 'ASC');
    const order = field === 'code'
      ? Prisma.sql`length(w.code) ${direction}, w.code ${direction}`
      : Prisma.sql`${SORTS[field]} ${direction}, length(w.code) ASC, w.code ASC`;
    const cond = Prisma.join(where, ' AND ');

    const [idRows, countRows] = await Promise.all([
      this.prisma.$queryRaw<{ id: string }[]>`SELECT w.id::text AS id FROM workers w WHERE ${cond} ORDER BY ${order} LIMIT ${q.pageSize} OFFSET ${q.skip}`,
      this.prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM workers w WHERE ${cond}`,
    ]);
    const ids = idRows.map((r) => r.id);
    const [rows, plans] = await Promise.all([
      this.prisma.worker.findMany({ where: { id: { in: ids } }, include }),
      this.plans.forWorkers(this.prisma, ids),
    ]);
    const byId = new Map(rows.map((r) => [r.id, r]));
    const items = ids
      .map((id) => byId.get(id))
      .filter((r): r is WorkerRow => !!r)
      .map((r) => toWorkerDto(r, plans.get(r.id)!, ctx, { schedule: false }));
    return { items, total: countRows[0]?.n ?? 0 };
  }

  /** Resolves a uuid or W-code; archived workers are visible to admins only. */
  async resolve(db: Tx | PrismaService, key: string, user?: AuthUser) {
    const w = await db.worker.findUnique({
      where: UUID.test(key) ? { id: key.toLowerCase() } : { code: key.toUpperCase() },
      select: { id: true, archivedAt: true },
    });
    if (!w || (w.archivedAt && user && !has(user, 'workers:restore'))) throw new NotFoundException('Not found.');
    return w;
  }

  // Every query here runs one at a time: db may be a transaction client, whose single pg connection would queue
  // parallel queries (deprecated in pg@9). Prisma loads `include` relations in parallel, so they are read one by one.
  private async load(db: Tx | PrismaService, id: string) {
    const w = await db.worker.findUnique({ where: { id } });
    if (!w) throw new NotFoundException('Not found.');
    const verifiedBy = w.verifiedById
      ? await db.user.findUnique({ where: { id: w.verifiedById }, select: include.verifiedBy.select })
      : null;
    const photo = await db.workerPhoto.findUnique({ where: { workerId: id }, select: include.photo.select });
    const row: WorkerRow = { ...w, verifiedBy, photo };
    const plan = await this.plans.forWorker(db as Tx, id);
    const ctx = await this.ctx(db);
    return toWorkerDto(row, plan, ctx);
  }

  async get(key: string, user: AuthUser) {
    const { id } = await this.resolve(this.prisma, key, user);
    return this.load(this.prisma, id);
  }

  async activity(key: string, user: AuthUser) {
    const { id } = await this.resolve(this.prisma, key, user);
    const [audit, payments, expenses] = await Promise.all([
      this.audit.list({ entityType: 'worker', entityId: id }, 0, 200),
      this.prisma.payment.findMany({ where: { workerId: id }, orderBy: [{ paidOn: 'desc' }, { code: 'desc' }] }),
      this.prisma.expense.findMany({ where: { workerId: id, deletedAt: null }, orderBy: [{ incurredOn: 'desc' }, { code: 'desc' }] }),
    ]);
    return {
      audit: has(user, 'audit:read')
        ? audit.items
        : audit.items.map((r) => ({
            id: r.id,
            at: r.at,
            action: r.action,
            summary: r.summary,
            actor: r.actor ? { fullName: r.actor.fullName } : null,
          })),
      payments: payments.map((p) => ({
        id: p.id,
        code: p.code,
        amount: p.amount.toNumber(),
        date: ymd(p.paidOn),
        method: toWire.method(p.method),
        reference: p.reference,
        note: p.note,
        voidedAt: p.voidedAt ? p.voidedAt.toISOString() : null,
      })),
      expenses: expenses.map((x) => ({
        id: x.id,
        code: x.code,
        category: toWire.category(x.category),
        amount: x.amount.toNumber(),
        date: ymd(x.incurredOn),
        status: toWire.expenseStatus(x.status),
        note: x.note,
      })),
    };
  }

  // ----------------------------------------------------------------- writes

  private fieldError(message: string, fields: Record<string, string>, status: 400 | 403 | 409 = 400) {
    const body = { message, fields };
    return status === 403 ? new ForbiddenException(body) : status === 409 ? new ConflictException(body) : new BadRequestException(body);
  }

  private async assertNationality(tx: Tx, code: string | undefined) {
    if (code === undefined) return;
    if (!(await tx.nationality.findUnique({ where: { code }, select: { code: true } }))) {
      throw this.fieldError('Please correct the highlighted fields.', { nationality: 'This field is required.' });
    }
  }

  /** Wire fields -> Prisma data (only keys present). */
  private toData(f: WireInput): Prisma.WorkerUncheckedUpdateInput {
    const d: Prisma.WorkerUncheckedUpdateInput = {};
    if (f.name !== undefined) d.name = f.name;
    if (f.nationality !== undefined) d.nationalityCode = f.nationality;
    if (f.age !== undefined) d.age = f.age;
    if (f.gender !== undefined) d.gender = fromWire.gender(f.gender);
    if (f.passport !== undefined) d.passport = f.passport;
    if (f.iqama !== undefined) d.iqama = f.iqama;
    if (f.iqamaExpiry !== undefined) d.iqamaExpiry = toDate(f.iqamaExpiry);
    if (f.mobile !== undefined) d.mobile = f.mobile;
    if (f.location !== undefined) d.location = f.location;
    if (f.homeAddress !== undefined) d.homeAddress = f.homeAddress;
    if (f.employer !== undefined) d.employer = f.employer;
    if (f.previousEmployer !== undefined) d.previousEmployer = f.previousEmployer;
    if (f.homeEmployer !== undefined) d.homeEmployer = f.homeEmployer;
    if (f.jobTitle !== undefined) d.jobTitle = f.jobTitle;
    if (f.employmentStatus !== undefined) d.employmentStatus = fromWire.employmentStatus(f.employmentStatus);
    if (f.kafalaStatus !== undefined) d.kafalaStatus = fromWire.kafalaStatus(f.kafalaStatus);
    if (f.transferDate !== undefined) d.transferDate = f.transferDate ? toDate(f.transferDate) : null;
    if (f.contractStart !== undefined) d.contractStart = toDate(f.contractStart);
    if (f.contractExpiry !== undefined) d.contractExpiry = toDate(f.contractExpiry);
    if (f.amount !== undefined) d.amount = new Prisma.Decimal(f.amount);
    return d;
  }

  async create(me: AuthUser, dto: CreateWorkerDto, ip: string | null) {
    const { amount, record, ...rest } = dto;
    if (amount !== undefined && !has(me, 'workers:update-amount')) {
      throw this.fieldError('You are not allowed to set the amount.', { amount: 'You are not allowed to set the amount.' }, 403);
    }
    if (record !== undefined && record !== 'entered' && !has(me, 'workers:verify')) {
      throw this.fieldError('You are not allowed to set the record status.', { record: 'You are not allowed to set the record status.' }, 403);
    }
    const fields = {
      ...rest,
      previousEmployer: rest.previousEmployer ?? null,
      homeEmployer: rest.homeEmployer ?? null,
      transferDate: rest.transferDate ?? null,
    };
    const errors = crossFieldErrors(fields);
    if (Object.keys(errors).length) throw this.fieldError('Please correct the highlighted fields.', errors);
    const status = (record ?? 'entered') as 'sample' | 'entered' | 'verified';

    return this.prisma.tx(async (tx) => {
      await this.assertNationality(tx, fields.nationality);
      const row = await tx.worker.create({
        data: {
          ...(this.toData({ ...fields, amount: Number(amount ?? 0) }) as Prisma.WorkerUncheckedCreateInput),
          recordStatus: fromWire.record(status),
          verifiedById: status === 'verified' ? me.id : null,
          verifiedAt: status === 'verified' ? new Date() : null,
          createdById: me.id,
          updatedById: me.id,
        } as Prisma.WorkerUncheckedCreateInput,
      });
      await this.audit.record(tx, {
        actorId: me.id,
        action: 'worker.created',
        entityType: 'worker',
        entityId: row.id,
        summary: `Added worker ${row.code}: ${row.name}`,
        changes: { code: row.code, name: row.name, nationality: row.nationalityCode },
        ip,
      });
      return this.load(tx, row.id);
    });
  }

  private async lock(tx: Tx, id: string): Promise<void> {
    await tx.$queryRaw`SELECT id FROM workers WHERE id = ${id}::uuid FOR UPDATE`;
  }

  /** A verified record edited by someone who cannot verify drops back to 'entered'. */
  private downgrade(me: AuthUser, record: string): Prisma.WorkerUncheckedUpdateInput | null {
    if (record !== 'verified' || has(me, 'workers:verify')) return null;
    return { recordStatus: fromWire.record('entered'), verifiedById: null, verifiedAt: null };
  }

  /** The 'already paid' message when `amount` is below the non-voided paid total, else null. */
  private async belowPaid(tx: Tx, id: string, amount: number): Promise<string | null> {
    const agg = await tx.payment.aggregate({ where: { workerId: id, voidedAt: null }, _sum: { amount: true } });
    const paid = agg._sum.amount?.toNumber() ?? 0;
    return amount < paid ? `Amount cannot be lower than the SAR ${paid} already paid.` : null;
  }

  async updateAmount(me: AuthUser, key: string, dto: UpdateAmountDto, ip: string | null) {
    const amount = Number(dto.amount);
    return this.prisma.tx(async (tx) => {
      const { id } = await this.resolve(tx, key, me);
      await this.lock(tx, id);
      const current = await tx.worker.findUniqueOrThrow({ where: { id } });
      if (current.archivedAt) throw new ConflictException('Restore this worker before editing.');
      const from = current.amount.toNumber();
      if (amount === from) return this.load(tx, id);
      const low = await this.belowPaid(tx, id, amount);
      if (low) throw this.fieldError('Please correct the highlighted fields.', { amount: low });
      const down = this.downgrade(me, toWire.record(current.recordStatus));
      await tx.worker.update({ where: { id }, data: { amount: new Prisma.Decimal(amount), ...down, updatedById: me.id } });
      await this.audit.record(tx, {
        actorId: me.id,
        action: 'worker.amount',
        entityType: 'worker',
        entityId: id,
        summary: `Updated Kafala amount for ${current.code}: ${from} to ${amount}`,
        changes: { amount: { from, to: amount }, ...(down ? { record: { from: 'verified', to: 'entered' } } : {}) },
        ip,
      });
      return this.load(tx, id);
    });
  }

  async update(me: AuthUser, key: string, dto: UpdateWorkerDto, ip: string | null) {
    // PartialType's IsOptional also skips null, so reject null on non-nullable fields here.
    const nulls: Record<string, string> = {};
    for (const [k, v] of Object.entries(dto)) {
      if (v === null && !NULLABLE.has(k)) nulls[k] = k === 'amount' ? M.amount : M.required;
    }
    if (Object.keys(nulls).length) throw this.fieldError('Please correct the highlighted fields.', nulls);
    return this.prisma.tx(async (tx) => {
      const { id } = await this.resolve(tx, key, me);
      await this.lock(tx, id);
      const current = await tx.worker.findUniqueOrThrow({ where: { id } });
      if (current.archivedAt) throw new ConflictException('Restore this worker before editing.');
      const before = toWorkerFields(current);

      const { amount, record, ...rest } = dto;
      const patch: Partial<typeof before> = {};
      for (const [k, v] of Object.entries(rest)) if (v !== undefined) (patch as Record<string, unknown>)[k] = v;
      if (amount !== undefined && Number(amount) !== before.amount) {
        if (!has(me, 'workers:update-amount')) {
          throw this.fieldError('You are not allowed to change the amount.', { amount: 'You are not allowed to change the amount.' }, 403);
        }
        patch.amount = Number(amount);
      }
      if (record !== undefined && record !== before.record && !has(me, 'workers:verify')) {
        throw this.fieldError('You are not allowed to change the record status.', { record: 'You are not allowed to change the record status.' }, 403);
      }

      const merged = { ...before, ...patch };
      const errors = crossFieldErrors(merged);
      if (patch.amount !== undefined) {
        const low = await this.belowPaid(tx, id, patch.amount);
        if (low) errors.amount = low;
      }
      if (Object.keys(errors).length) throw this.fieldError('Please correct the highlighted fields.', errors);
      await this.assertNationality(tx, patch.nationality);

      const fieldChanges = diff(before, merged, TRACKED_FIELDS.filter((f) => f !== 'record'));
      const data = this.toData(Object.fromEntries(Object.keys(fieldChanges).map((k) => [k, (merged as Record<string, unknown>)[k]])));
      let nextRecord = before.record;
      if (record !== undefined && record !== before.record) {
        nextRecord = record as typeof nextRecord;
      } else if (Object.keys(fieldChanges).length && this.downgrade(me, before.record)) {
        nextRecord = 'entered';
      }
      if (nextRecord !== before.record) {
        data.recordStatus = fromWire.record(nextRecord);
        data.verifiedById = nextRecord === 'verified' ? me.id : null;
        data.verifiedAt = nextRecord === 'verified' ? new Date() : null;
      }
      const changes = { ...fieldChanges, ...(nextRecord !== before.record ? { record: { from: before.record, to: nextRecord } } : {}) };
      if (Object.keys(changes).length === 0) return this.load(tx, id);

      await tx.worker.update({ where: { id }, data: { ...data, updatedById: me.id } });
      await this.audit.record(tx, {
        actorId: me.id,
        action: 'worker.updated',
        entityType: 'worker',
        entityId: id,
        summary: `Updated worker ${current.code}: ${Object.keys(changes).join(', ')}`,
        changes,
        ip,
      });
      return this.load(tx, id);
    });
  }

  async archive(me: AuthUser, key: string, ip: string | null) {
    return this.prisma.tx(async (tx) => {
      const { id } = await this.resolve(tx, key, me);
      await this.lock(tx, id);
      const w = await tx.worker.findUniqueOrThrow({ where: { id } });
      if (w.archivedAt) throw new ConflictException('This worker is already archived.');
      await tx.worker.update({ where: { id }, data: { archivedAt: new Date(), archivedById: me.id, updatedById: me.id } });
      await this.audit.record(tx, {
        actorId: me.id,
        action: 'worker.archived',
        entityType: 'worker',
        entityId: id,
        summary: `Archived worker ${w.code}: ${w.name}`,
        ip,
      });
      return this.load(tx, id);
    });
  }

  async restore(me: AuthUser, key: string, ip: string | null) {
    return this.prisma.tx(async (tx) => {
      const { id } = await this.resolve(tx, key, me);
      await this.lock(tx, id);
      const w = await tx.worker.findUniqueOrThrow({ where: { id } });
      if (!w.archivedAt) throw new ConflictException('This worker is not archived.');
      // A partial unique index violation (iqama / passport reused meanwhile) is mapped to a 409 field error.
      await tx.worker.update({ where: { id }, data: { archivedAt: null, archivedById: null, updatedById: me.id } });
      await this.audit.record(tx, {
        actorId: me.id,
        action: 'worker.restored',
        entityType: 'worker',
        entityId: id,
        summary: `Restored worker ${w.code}: ${w.name}`,
        ip,
      });
      return this.load(tx, id);
    });
  }
}

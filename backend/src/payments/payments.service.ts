import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AuthUser } from '../auth/auth-user.js';
import { AuditService } from '../audit/audit.service.js';
import { assertDateRange } from '../common/date-range.js';
import { CLOCK, type Clock } from '../common/clock.js';
import { todayIn } from '../common/dates.js';
import { parseSort } from '../common/dto/list-query.dto.js';
import { fromWire, toWire } from '../common/enums.js';
import { escapeLike } from '../common/like.js';
import type { Env } from '../config/env.js';
import { PrismaService } from '../database/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { WorkersService } from '../workers/workers.service.js';
import type { CreatePaymentDto } from './dto/create-payment.dto.js';
import { PM } from './dto/create-payment.dto.js';
import type { PaymentQueryDto } from './dto/query-payment.dto.js';
import type { UpdatePaymentDto } from './dto/update-payment.dto.js';
import type { VoidPaymentDto } from './dto/void-payment.dto.js';

type Tx = Prisma.TransactionClient;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const include = {
  worker: { select: { id: true, code: true, name: true } },
  voidedBy: { select: { id: true, fullName: true } },
  createdBy: { select: { id: true, fullName: true } },
} as const;
type Row = Prisma.PaymentGetPayload<{ include: typeof include }>;

const toDate = (s: string) => new Date(`${s}T00:00:00Z`);
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const SORTS = { date: 'paidOn', amount: 'amount' };
const FIELDS_MSG = 'Please correct the highlighted fields.';
/** Archived workers (and their payments) are visible only with workers:restore. */
const canSeeArchived = (u: AuthUser) => u.permissions.includes('workers:restore');

export function toPaymentDto(p: Row) {
  return {
    id: p.id,
    code: p.code,
    workerId: p.workerId,
    worker: p.worker,
    amount: p.amount.toNumber(),
    date: ymd(p.paidOn),
    method: toWire.method(p.method),
    reference: p.reference,
    note: p.note,
    voidedAt: p.voidedAt ? p.voidedAt.toISOString() : null,
    voidedBy: p.voidedBy,
    voidReason: p.voidReason,
    createdAt: p.createdAt.toISOString(),
    createdBy: p.createdBy,
  };
}

@Injectable()
export class PaymentsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(WorkersService) private readonly workers: WorkersService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ConfigService) private readonly config: ConfigService<Env, true>,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private today(): string {
    return todayIn(this.config.get('APP_TIMEZONE', { infer: true }) ?? 'Asia/Riyadh', this.clock.now());
  }

  private fieldError(fields: Record<string, string>) {
    return new BadRequestException({ message: FIELDS_MSG, fields });
  }

  /**
   * Reads one payment with its relations, one query at a time. Prisma loads `include` relations in parallel, and
   * inside a transaction they all go to the same pg connection, which queues them (deprecated in pg@9).
   */
  private async loadRow(db: Tx | PrismaService, where: Prisma.PaymentWhereUniqueInput): Promise<Row | null> {
    const p = await db.payment.findUnique({ where });
    if (!p) return null;
    const worker = await db.worker.findUniqueOrThrow({ where: { id: p.workerId }, select: include.worker.select });
    const user = (id: string | null) =>
      id ? db.user.findUnique({ where: { id }, select: include.createdBy.select }) : Promise.resolve(null);
    const createdBy = await user(p.createdById);
    const voidedBy = await user(p.voidedById);
    return { ...p, worker, createdBy, voidedBy };
  }

  /** Same row lock PATCH /workers/:id/amount takes, so balance checks serialise per worker. */
  private async lock(tx: Tx, workerId: string): Promise<void> {
    await tx.$queryRaw`SELECT id FROM workers WHERE id = ${workerId}::uuid FOR UPDATE`;
  }

  /** Remaining balance (Decimal) = worker amount minus non-voided payments, optionally ignoring one payment. */
  private async remaining(tx: Tx, workerId: string, exclude?: string): Promise<Prisma.Decimal> {
    const w = await tx.worker.findUniqueOrThrow({ where: { id: workerId }, select: { amount: true } });
    const agg = await tx.payment.aggregate({
      where: { workerId, voidedAt: null, ...(exclude ? { id: { not: exclude } } : {}) },
      _sum: { amount: true },
    });
    return w.amount.minus(agg._sum.amount ?? 0);
  }

  private overpay(amount: Prisma.Decimal, remaining: Prisma.Decimal): string | null {
    return amount.gt(remaining) ? `Amount exceeds the remaining balance of SAR ${remaining.toNumber()}.` : null;
  }

  private notFuture(date: string): string | null {
    return date > this.today() ? 'A recorded payment cannot be dated in the future.' : null;
  }

  private async find(db: Tx | PrismaService, key: string): Promise<Row> {
    const row = await this.loadRow(db, UUID.test(key) ? { id: key.toLowerCase() } : { code: key.toUpperCase() });
    if (!row) throw new NotFoundException('Not found.');
    return row;
  }

  // ------------------------------------------------------------------ reads

  /** An archived worker's payment is hidden (404) from anyone without workers:restore, like the worker itself. */
  async get(key: string, user: AuthUser) {
    const row = await this.find(this.prisma, key);
    if (!canSeeArchived(user)) {
      const w = await this.prisma.worker.findUniqueOrThrow({ where: { id: row.workerId }, select: { archivedAt: true } });
      if (w.archivedAt) throw new NotFoundException('Not found.');
    }
    return toPaymentDto(row);
  }

  /**
   * Archived workers' payments are left out of the rows and meta.totalAmount (spec section 7: archived workers are
   * excluded from lists and totals), so the figures match the dashboard and reports. Exception: a workerId filter
   * naming an archived worker, for a caller with workers:restore (the Admin's archived profile page).
   */
  async list(q: PaymentQueryDto, user: AuthUser) {
    assertDateRange(q.from, q.to);
    const where: Prisma.Sql[] = [];
    let includeArchived = false;
    if (q.workerId) {
      const w = await this.prisma.worker.findUnique({
        where: UUID.test(q.workerId) ? { id: q.workerId.toLowerCase() } : { code: q.workerId.toUpperCase() },
        select: { id: true, archivedAt: true },
      });
      where.push(Prisma.sql`p.worker_id = ${w?.id ?? '00000000-0000-0000-0000-000000000000'}::uuid`);
      includeArchived = !!w?.archivedAt && canSeeArchived(user);
    }
    if (!includeArchived) where.push(Prisma.sql`w.archived_at IS NULL`);
    if (q.from) where.push(Prisma.sql`p.paid_on >= ${q.from}::date`);
    if (q.to) where.push(Prisma.sql`p.paid_on <= ${q.to}::date`);
    if (q.method) where.push(Prisma.sql`p.method = ${fromWire.method(q.method)}::payment_method`);
    if (q.includeVoided !== true) where.push(Prisma.sql`p.voided_at IS NULL`);
    const term = q.q?.trim();
    if (term) {
      // Matched in SQL (one query, no id list) with an explicit LIKE escape for user-typed wildcards.
      where.push(Prisma.sql`(p.reference ILIKE ${`%${escapeLike(term)}%`} ESCAPE '\\' OR upper(p.code) = upper(${term}))`);
    }
    const cond = where.length ? Prisma.sql`WHERE ${Prisma.join(where, ' AND ')}` : Prisma.empty;
    const [[field, dir]] = Object.entries(parseSort(q.sort, SORTS, { paidOn: 'desc' }));
    const col = Prisma.raw(field === 'amount' ? 'p.amount' : 'p.paid_on');
    const direction = Prisma.raw(dir === 'desc' ? 'DESC' : 'ASC');
    const [idRows, agg] = await Promise.all([
      this.prisma.$queryRaw<{ id: string }[]>`
        SELECT p.id::text AS id FROM payments p JOIN workers w ON w.id = p.worker_id ${cond}
        ORDER BY ${col} ${direction}, p.code DESC LIMIT ${q.pageSize} OFFSET ${q.skip}`,
      this.prisma.$queryRaw<{ n: number; sum: Prisma.Decimal | null }[]>`
        SELECT count(*)::int AS n, sum(p.amount) FILTER (WHERE p.voided_at IS NULL) AS sum
        FROM payments p JOIN workers w ON w.id = p.worker_id ${cond}`,
    ]);
    const ids = idRows.map((r) => r.id);
    const rows = await this.prisma.payment.findMany({ where: { id: { in: ids } }, include });
    const byId = new Map(rows.map((r) => [r.id, r]));
    const items = ids.map((id) => byId.get(id)).filter((r): r is Row => !!r).map(toPaymentDto);
    return { items, total: agg[0]?.n ?? 0, totalAmount: agg[0]?.sum ? Number(agg[0].sum) : 0 };
  }

  // ----------------------------------------------------------------- writes

  private same(p: Row, workerId: string, dto: CreatePaymentDto, userId: string): boolean {
    return (
      p.createdBy?.id === userId &&
      p.workerId === workerId &&
      p.amount.equals(new Prisma.Decimal(String(dto.amount).trim())) &&
      ymd(p.paidOn) === dto.date &&
      toWire.method(p.method) === dto.method &&
      (p.reference ?? null) === (dto.reference ?? null) &&
      (p.note ?? null) === (dto.note ?? null)
    );
  }

  private async replay(key: string, workerId: string, dto: CreatePaymentDto, me: AuthUser) {
    const row = await this.prisma.payment.findUnique({ where: { idempotencyKey: key }, include });
    if (!row) return null;
    if (!this.same(row, workerId, dto, me.id)) {
      throw new ConflictException('This request was already used with different details.');
    }
    return { payment: toPaymentDto(row), replayed: true };
  }

  async create(me: AuthUser, dto: CreatePaymentDto, key: string | undefined, ip: string | null) {
    if (key !== undefined && !UUID.test(key)) throw new BadRequestException('Idempotency-Key must be a UUID.');
    key = key?.toLowerCase();
    const worker = await this.workers.resolve(this.prisma, dto.workerId).catch((e: unknown) => {
      if (e instanceof NotFoundException) throw this.fieldError({ workerId: PM.worker });
      throw e;
    });
    if (key) {
      const hit = await this.replay(key, worker.id, dto, me);
      if (hit) return hit;
    }
    try {
      return await this.prisma.tx(async (tx) => {
        await this.lock(tx, worker.id);
        // A concurrent request with the same key may have committed while we waited for the lock.
        if (key) {
          const existing = await this.loadRow(tx, { idempotencyKey: key });
          if (existing) {
            if (!this.same(existing, worker.id, dto, me.id)) {
              throw new ConflictException('This request was already used with different details.');
            }
            return { payment: toPaymentDto(existing), replayed: true };
          }
        }
        const w = await tx.worker.findUniqueOrThrow({ where: { id: worker.id } });
        if (w.archivedAt) throw new ConflictException('This worker is archived.');
        const amount = new Prisma.Decimal(String(dto.amount).trim());
        const errors: Record<string, string> = {};
        const over = this.overpay(amount, await this.remaining(tx, w.id));
        if (over) errors.amount = over;
        const future = this.notFuture(dto.date);
        if (future) errors.date = future;
        if (Object.keys(errors).length) throw this.fieldError(errors);

        const { id } = await tx.payment.create({
          data: {
            workerId: w.id,
            amount,
            paidOn: toDate(dto.date),
            method: fromWire.method(dto.method),
            reference: dto.reference ?? null,
            note: dto.note ?? null,
            idempotencyKey: key ?? null,
            createdById: me.id,
            updatedById: me.id,
          },
          select: { id: true },
        });
        const row = (await this.loadRow(tx, { id }))!;
        await this.audit.record(tx, {
          actorId: me.id,
          action: 'payment.created',
          entityType: 'payment',
          entityId: row.id,
          summary: `Recorded payment ${row.code} of SAR ${row.amount.toNumber()} for ${w.code}`,
          changes: { code: row.code, workerCode: w.code, amount: row.amount.toNumber(), date: dto.date, method: dto.method },
          ip,
        });
        return { payment: toPaymentDto(row), replayed: false };
      });
    } catch (e) {
      // Lost a race on the unique idempotency_key: the other request committed first, so replay it.
      if (key && e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const hit = await this.replay(key, worker.id, dto, me);
        if (hit) return hit;
      }
      throw e;
    }
  }

  async update(me: AuthUser, key: string, dto: UpdatePaymentDto, ip: string | null) {
    const nulls: Record<string, string> = {};
    if (dto.amount === null) nulls.amount = PM.amount;
    if (dto.date === null) nulls.date = 'Enter a date.';
    if (dto.method === null) nulls.method = 'This field is required.';
    if (Object.keys(nulls).length) throw this.fieldError(nulls);

    const { workerId } = await this.find(this.prisma, key);
    return this.prisma.tx(async (tx) => {
      await this.lock(tx, workerId);
      const cur = await this.find(tx, key); // re-read under the lock
      if (cur.voidedAt) throw new ConflictException('A voided payment cannot be edited.');
      const w = await tx.worker.findUniqueOrThrow({ where: { id: workerId } });
      if (w.archivedAt) throw new ConflictException('This worker is archived.');

      const errors: Record<string, string> = {};
      const next = {
        amount: dto.amount === undefined ? cur.amount : new Prisma.Decimal(String(dto.amount).trim()),
        date: dto.date ?? ymd(cur.paidOn),
        method: dto.method ?? toWire.method(cur.method),
        reference: dto.reference === undefined ? cur.reference : dto.reference,
        note: dto.note === undefined ? cur.note : dto.note,
      };
      if (dto.amount !== undefined) {
        const over = this.overpay(next.amount, await this.remaining(tx, workerId, cur.id));
        if (over) errors.amount = over;
      }
      if (dto.date !== undefined) {
        const future = this.notFuture(next.date);
        if (future) errors.date = future;
      }
      if (Object.keys(errors).length) throw this.fieldError(errors);

      const changes: Record<string, { from: unknown; to: unknown }> = {};
      const track = (k: string, from: unknown, to: unknown) => {
        if (from !== to) changes[k] = { from, to };
      };
      if (!next.amount.equals(cur.amount)) changes.amount = { from: cur.amount.toNumber(), to: next.amount.toNumber() };
      track('date', ymd(cur.paidOn), next.date);
      track('method', toWire.method(cur.method), next.method);
      track('reference', cur.reference, next.reference);
      track('note', cur.note, next.note);
      if (Object.keys(changes).length === 0) return toPaymentDto(cur);

      await tx.payment.update({
        where: { id: cur.id },
        data: {
          amount: next.amount,
          paidOn: toDate(next.date),
          method: fromWire.method(next.method),
          reference: next.reference,
          note: next.note,
          updatedById: me.id,
        },
        select: { id: true },
      });
      const row = (await this.loadRow(tx, { id: cur.id }))!;
      await this.audit.record(tx, {
        actorId: me.id,
        action: 'payment.updated',
        entityType: 'payment',
        entityId: row.id,
        summary: `Updated payment ${row.code}: ${Object.keys(changes).join(', ')}`,
        changes,
        ip,
      });
      return toPaymentDto(row);
    });
  }

  async void(me: AuthUser, key: string, dto: VoidPaymentDto, ip: string | null) {
    const { workerId } = await this.find(this.prisma, key);
    return this.prisma.tx(async (tx) => {
      await this.lock(tx, workerId);
      const cur = await this.find(tx, key);
      if (cur.voidedAt) throw new ConflictException('This payment is already voided.');
      // Same rule as edit: an archived worker's balance is frozen until an admin restores the worker.
      const w = await tx.worker.findUniqueOrThrow({ where: { id: workerId }, select: { archivedAt: true } });
      if (w.archivedAt) throw new ConflictException('This worker is archived.');
      await tx.payment.update({
        where: { id: cur.id },
        data: { voidedAt: this.clock.now(), voidedById: me.id, voidReason: dto.reason, updatedById: me.id },
        select: { id: true },
      });
      const row = (await this.loadRow(tx, { id: cur.id }))!;
      await this.audit.record(tx, {
        actorId: me.id,
        action: 'payment.voided',
        entityType: 'payment',
        entityId: row.id,
        summary: `Voided payment ${row.code} of SAR ${row.amount.toNumber()}`,
        changes: { reason: dto.reason, amount: row.amount.toNumber() },
        ip,
      });
      return toPaymentDto(row);
    });
  }
}

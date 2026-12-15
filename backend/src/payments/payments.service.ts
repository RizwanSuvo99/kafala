import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AuthUser } from '../auth/auth-user.js';
import { AuditService } from '../audit/audit.service.js';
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
    const row = await db.payment.findUnique({
      where: UUID.test(key) ? { id: key.toLowerCase() } : { code: key.toUpperCase() },
      include,
    });
    if (!row) throw new NotFoundException('Not found.');
    return row;
  }

  // ------------------------------------------------------------------ reads

  async get(key: string) {
    return toPaymentDto(await this.find(this.prisma, key));
  }

  async list(q: PaymentQueryDto) {
    const where: Prisma.PaymentWhereInput = {};
    if (q.workerId) {
      const w = await this.prisma.worker.findUnique({
        where: UUID.test(q.workerId) ? { id: q.workerId.toLowerCase() } : { code: q.workerId.toUpperCase() },
        select: { id: true },
      });
      where.workerId = w?.id ?? '00000000-0000-0000-0000-000000000000';
    }
    if (q.from || q.to) where.paidOn = { ...(q.from ? { gte: toDate(q.from) } : {}), ...(q.to ? { lte: toDate(q.to) } : {}) };
    if (q.method) where.method = fromWire.method(q.method);
    if (q.includeVoided !== true) where.voidedAt = null;
    const term = q.q?.trim();
    if (term) {
      // Prisma's `contains` does not escape LIKE wildcards, so match in SQL with an explicit escape.
      const hits = await this.prisma.$queryRaw<{ id: string }[]>`
        SELECT id::text AS id FROM payments
        WHERE reference ILIKE ${`%${escapeLike(term)}%`} ESCAPE '\\' OR upper(code) = upper(${term})`;
      where.id = { in: hits.map((h) => h.id) };
    }
    const [[field, dir]] = Object.entries(parseSort(q.sort, SORTS, { paidOn: 'desc' }));
    const orderBy: Prisma.PaymentOrderByWithRelationInput[] = [{ [field]: dir }, { code: 'desc' }];
    const [rows, total, sum] = await Promise.all([
      this.prisma.payment.findMany({ where, include, orderBy, skip: q.skip, take: q.pageSize }),
      this.prisma.payment.count({ where }),
      this.prisma.payment.aggregate({ where: { ...where, voidedAt: null }, _sum: { amount: true } }),
    ]);
    return { items: rows.map(toPaymentDto), total, totalAmount: sum._sum.amount?.toNumber() ?? 0 };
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
          const existing = await tx.payment.findUnique({ where: { idempotencyKey: key }, include });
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

        const row = await tx.payment.create({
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
          include,
        });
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

      const row = await tx.payment.update({
        where: { id: cur.id },
        data: {
          amount: next.amount,
          paidOn: toDate(next.date),
          method: fromWire.method(next.method),
          reference: next.reference,
          note: next.note,
          updatedById: me.id,
        },
        include,
      });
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
      const row = await tx.payment.update({
        where: { id: cur.id },
        data: { voidedAt: this.clock.now(), voidedById: me.id, voidReason: dto.reason, updatedById: me.id },
        include,
      });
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

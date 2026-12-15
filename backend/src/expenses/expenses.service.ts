import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../auth/auth-user.js';
import { AuditService } from '../audit/audit.service.js';
import { assertDateRange } from '../common/date-range.js';
import { parseSort } from '../common/dto/list-query.dto.js';
import { fromWire, toWire } from '../common/enums.js';
import { PrismaService } from '../database/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { WorkersService } from '../workers/workers.service.js';
import { EM } from './dto/create-expense.dto.js';
import type { CreateExpenseDto } from './dto/create-expense.dto.js';
import type { ExpenseQueryDto } from './dto/query-expense.dto.js';
import type { UpdateExpenseDto } from './dto/update-expense.dto.js';

type Tx = Prisma.TransactionClient;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const include = { worker: { select: { id: true, code: true, name: true } } } as const;
type Row = Prisma.ExpenseGetPayload<{ include: typeof include }>;

const toDate = (s: string) => new Date(`${s}T00:00:00Z`);
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const SORTS = { date: 'incurredOn', amount: 'amount' };
const FIELDS_MSG = 'Please correct the highlighted fields.';
/** Archived workers (and their expenses) are visible only with workers:restore. */
const canSeeArchived = (u: AuthUser) => u.permissions.includes('workers:restore');

export function toExpenseDto(x: Row) {
  return {
    id: x.id,
    code: x.code,
    workerId: x.workerId,
    worker: x.worker,
    category: toWire.category(x.category),
    amount: x.amount.toNumber(),
    date: ymd(x.incurredOn),
    status: toWire.expenseStatus(x.status),
    note: x.note,
    createdAt: x.createdAt.toISOString(),
  };
}

@Injectable()
export class ExpensesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(WorkersService) private readonly workers: WorkersService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  private fieldError(fields: Record<string, string>) {
    return new BadRequestException({ message: FIELDS_MSG, fields });
  }

  /** Finds a live (not deleted) expense by uuid or X-code. */
  private async find(db: Tx | PrismaService, key: string): Promise<Row> {
    const row = await db.expense.findFirst({
      where: { ...(UUID.test(key) ? { id: key.toLowerCase() } : { code: key.toUpperCase() }), deletedAt: null },
      include,
    });
    if (!row) throw new NotFoundException('Not found.');
    return row;
  }

  /** An archived worker's expense is hidden (404) from anyone without workers:restore, like the worker itself. */
  async get(key: string, user: AuthUser) {
    const row = await this.find(this.prisma, key);
    if (!canSeeArchived(user)) {
      const w = await this.prisma.worker.findUniqueOrThrow({ where: { id: row.workerId }, select: { archivedAt: true } });
      if (w.archivedAt) throw new NotFoundException('Not found.');
    }
    return toExpenseDto(row);
  }

  /**
   * Archived workers' expenses are left out of the rows and meta.totalAmount (spec section 7), except when a
   * workerId filter names an archived worker and the caller has workers:restore (the Admin's archived profile).
   * Edit and delete of an archived worker's expense stay allowed (by id; documented in API_DOCUMENTATION).
   */
  async list(q: ExpenseQueryDto, user: AuthUser) {
    assertDateRange(q.from, q.to);
    const where: Prisma.ExpenseWhereInput = { deletedAt: null };
    let includeArchived = false;
    if (q.workerId) {
      const w = await this.prisma.worker.findUnique({
        where: UUID.test(q.workerId) ? { id: q.workerId.toLowerCase() } : { code: q.workerId.toUpperCase() },
        select: { id: true, archivedAt: true },
      });
      where.workerId = w?.id ?? '00000000-0000-0000-0000-000000000000';
      includeArchived = !!w?.archivedAt && canSeeArchived(user);
    }
    if (!includeArchived) where.worker = { archivedAt: null };
    if (q.category) where.category = fromWire.category(q.category);
    if (q.status) where.status = fromWire.expenseStatus(q.status);
    if (q.from || q.to) where.incurredOn = { ...(q.from ? { gte: toDate(q.from) } : {}), ...(q.to ? { lte: toDate(q.to) } : {}) };
    const [[field, dir]] = Object.entries(parseSort(q.sort, SORTS, { incurredOn: 'desc' }));
    const orderBy: Prisma.ExpenseOrderByWithRelationInput[] = [{ [field]: dir }, { code: 'desc' }];
    const [rows, total, sum] = await Promise.all([
      this.prisma.expense.findMany({ where, include, orderBy, skip: q.skip, take: q.pageSize }),
      this.prisma.expense.count({ where }),
      this.prisma.expense.aggregate({ where, _sum: { amount: true } }),
    ]);
    return { items: rows.map(toExpenseDto), total, totalAmount: sum._sum.amount?.toNumber() ?? 0 };
  }

  async create(me: AuthUser, dto: CreateExpenseDto, ip: string | null) {
    const worker = await this.workers.resolve(this.prisma, dto.workerId).catch((e: unknown) => {
      if (e instanceof NotFoundException) throw this.fieldError({ workerId: EM.worker });
      throw e;
    });
    return this.prisma.tx(async (tx) => {
      // Lock the worker row so a concurrent archive cannot slip in after the check.
      await tx.$queryRaw`SELECT id FROM workers WHERE id = ${worker.id}::uuid FOR SHARE`;
      const w = await tx.worker.findUniqueOrThrow({ where: { id: worker.id } });
      if (w.archivedAt) throw new ConflictException('This worker is archived.');
      const row = await tx.expense.create({
        data: {
          workerId: w.id,
          category: fromWire.category(dto.category),
          amount: new Prisma.Decimal(String(dto.amount).trim()),
          incurredOn: toDate(dto.date),
          status: fromWire.expenseStatus(dto.status),
          note: dto.note ?? null,
          createdById: me.id,
          updatedById: me.id,
        },
        include,
      });
      await this.audit.record(tx, {
        actorId: me.id,
        action: 'expense.created',
        entityType: 'expense',
        entityId: row.id,
        summary: `Added expense ${row.code} of SAR ${row.amount.toNumber()} for ${w.code}`,
        changes: {
          code: row.code,
          workerCode: w.code,
          category: dto.category,
          amount: row.amount.toNumber(),
          date: dto.date,
          status: dto.status,
        },
        ip,
      });
      return toExpenseDto(row);
    });
  }

  async update(me: AuthUser, key: string, dto: UpdateExpenseDto, ip: string | null) {
    const nulls: Record<string, string> = {};
    if (dto.amount === null) nulls.amount = EM.amount;
    if (dto.date === null) nulls.date = 'Enter a date.';
    if (dto.category === null) nulls.category = 'This field is required.';
    if (dto.status === null) nulls.status = 'This field is required.';
    if (Object.keys(nulls).length) throw this.fieldError(nulls);

    return this.prisma.tx(async (tx) => {
      const cur = await this.find(tx, key);
      await tx.$queryRaw`SELECT id FROM expenses WHERE id = ${cur.id}::uuid FOR UPDATE`;
      const fresh = await this.find(tx, cur.id); // re-read under the lock (it may have been deleted meanwhile)
      const next = {
        category: dto.category ?? toWire.category(fresh.category),
        amount: dto.amount === undefined ? fresh.amount : new Prisma.Decimal(String(dto.amount).trim()),
        date: dto.date ?? ymd(fresh.incurredOn),
        status: dto.status ?? toWire.expenseStatus(fresh.status),
        note: dto.note === undefined ? fresh.note : dto.note,
      };
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      const track = (k: string, from: unknown, to: unknown) => {
        if (from !== to) changes[k] = { from, to };
      };
      track('category', toWire.category(fresh.category), next.category);
      if (!next.amount.equals(fresh.amount)) changes.amount = { from: fresh.amount.toNumber(), to: next.amount.toNumber() };
      track('date', ymd(fresh.incurredOn), next.date);
      track('status', toWire.expenseStatus(fresh.status), next.status);
      track('note', fresh.note, next.note);
      if (Object.keys(changes).length === 0) return toExpenseDto(fresh);

      const row = await tx.expense.update({
        where: { id: fresh.id },
        data: {
          category: fromWire.category(next.category),
          amount: next.amount,
          incurredOn: toDate(next.date),
          status: fromWire.expenseStatus(next.status),
          note: next.note,
          updatedById: me.id,
        },
        include,
      });
      await this.audit.record(tx, {
        actorId: me.id,
        action: 'expense.updated',
        entityType: 'expense',
        entityId: row.id,
        summary: `Updated expense ${row.code}: ${Object.keys(changes).join(', ')}`,
        changes,
        ip,
      });
      return toExpenseDto(row);
    });
  }

  async remove(me: AuthUser, key: string, ip: string | null): Promise<void> {
    await this.prisma.tx(async (tx) => {
      const cur = await this.find(tx, key);
      await tx.$queryRaw`SELECT id FROM expenses WHERE id = ${cur.id}::uuid FOR UPDATE`;
      const fresh = await this.find(tx, cur.id);
      await tx.expense.update({ where: { id: fresh.id }, data: { deletedAt: new Date(), updatedById: me.id } });
      await this.audit.record(tx, {
        actorId: me.id,
        action: 'expense.deleted',
        entityType: 'expense',
        entityId: fresh.id,
        summary: `Deleted expense ${fresh.code} of SAR ${fresh.amount.toNumber()}`,
        changes: { code: fresh.code, amount: fresh.amount.toNumber(), category: toWire.category(fresh.category) },
        ip,
      });
    });
  }
}

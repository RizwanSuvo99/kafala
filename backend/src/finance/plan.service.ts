import { Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { computePlan, type Plan } from './plan.js';

/** A transaction client, or PrismaService (which is assignable to it). */
export type Db = Prisma.TransactionClient;

@Injectable()
export class PlanService {
  private async installment(db: Db): Promise<number> {
    const s = await db.appSettings.findUnique({ where: { id: 1 } });
    if (!s) throw new Error('app_settings row 1 is missing');
    return s.installmentAmount.toNumber();
  }

  async forWorker(db: Db, workerId: string): Promise<Plan> {
    const w = await db.worker.findUnique({ where: { id: workerId }, select: { amount: true } });
    if (!w) throw new NotFoundException('Not found.');
    const agg = await db.payment.aggregate({ where: { workerId, voidedAt: null }, _sum: { amount: true } });
    return computePlan(w.amount, [{ amount: agg._sum.amount ?? 0 }], await this.installment(db));
  }

  async forWorkers(db: Db, ids: string[]): Promise<Map<string, Plan>> {
    const out = new Map<string, Plan>();
    if (ids.length === 0) return out;
    const [workers, sums, installment] = await Promise.all([
      db.worker.findMany({ where: { id: { in: ids } }, select: { id: true, amount: true } }),
      db.payment.groupBy({ by: ['workerId'], where: { workerId: { in: ids }, voidedAt: null }, _sum: { amount: true } }),
      this.installment(db),
    ]);
    const paid = new Map(sums.map((s) => [s.workerId, s._sum.amount ?? 0]));
    for (const w of workers) out.set(w.id, computePlan(w.amount, [{ amount: paid.get(w.id) ?? 0 }], installment));
    return out;
  }
}

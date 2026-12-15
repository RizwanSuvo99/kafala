import { NotFoundException } from '@nestjs/common';
import { seedReference, seedSample } from '../prisma/seed.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { SettingsService } from '../src/settings/settings.service.js';
import { PlanService } from '../src/finance/plan.service.js';
import { createTestPrisma, resetDb } from './helpers/db.js';

describe('PlanService', () => {
  let prisma: PrismaClient;
  let svc: PlanService;
  beforeAll(() => {
    prisma = createTestPrisma();
    svc = new PlanService(new SettingsService(prisma as never, { get: () => undefined } as never));
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    await resetDb(prisma);
    await seedReference(prisma);
    await seedSample(prisma, { today: '2026-12-15' });
  });

  async function worker() {
    const w = await prisma.worker.findFirstOrThrow({ orderBy: { code: 'asc' } });
    const other = await prisma.worker.findFirstOrThrow({ where: { id: { not: w.id } }, orderBy: { code: 'asc' } });
    await prisma.payment.deleteMany({});
    return { w, other };
  }
  const pay = (workerId: string, amount: number, voided = false) =>
    prisma.payment.create({
      data: { workerId, amount, paidOn: new Date('2026-12-01'), method: 'Cash', voidedAt: voided ? new Date() : null },
    });

  it('forWorker ignores voided payments', async () => {
    const { w } = await worker();
    await pay(w.id, 1000);
    await pay(w.id, 2500, true);
    const p = await svc.forWorker(prisma, w.id);
    expect(p.paid).toBe(1000);
    expect(p.remaining).toBe(Number(w.amount) - 1000);
  });

  it('uses installment from settings', async () => {
    const { w } = await worker();
    await prisma.appSettings.update({ where: { id: 1 }, data: { installmentAmount: 5000 } });
    const p = await svc.forWorker(prisma, w.id);
    expect(p.months).toBe(Math.ceil(Number(w.amount) / 5000));
  });

  it('forWorkers uses grouped sums, zero for no payments', async () => {
    const { w, other } = await worker();
    await pay(w.id, 700);
    await pay(w.id, 300);
    await pay(w.id, 999, true);
    const m = await svc.forWorkers(prisma, [w.id, other.id]);
    expect(m.get(w.id)!.paid).toBe(1000);
    expect(m.get(other.id)!.paid).toBe(0);
    expect(await svc.forWorkers(prisma, [])).toEqual(new Map());
  });

  it('unknown worker throws NotFound', async () => {
    await expect(svc.forWorker(prisma, '00000000-0000-0000-0000-000000000000')).rejects.toBeInstanceOf(NotFoundException);
  });
});

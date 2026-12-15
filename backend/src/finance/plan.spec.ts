import { Prisma } from '../generated/prisma/client.js';
import { computePlan } from './plan.js';

describe('computePlan', () => {
  it('30000 is 5 x 6000', () => {
    const p = computePlan(30000, [], 6000);
    expect(p.months).toBe(5);
    expect(p.final).toBe(6000);
    expect(p.schedule.map((s) => s.amount)).toEqual([6000, 6000, 6000, 6000, 6000]);
  });

  it('27500 with 9000 paid', () => {
    const p = computePlan(27500, [{ amount: 9000 }], 6000);
    expect(p.months).toBe(5);
    expect(p.final).toBe(3500);
    expect(p.paid).toBe(9000);
    expect(p.remaining).toBe(18500);
    expect(p.monthsLeft).toBe(4);
    expect(p.nextDue).toBe(6000);
    expect(p.pct).toBeCloseTo((9000 / 27500) * 100, 10);
    expect(p.schedule.map((s) => s.status)).toEqual(['Paid', 'Part paid', 'Due', 'Due', 'Due']);
    expect(p.schedule[1]).toEqual({ n: 2, amount: 6000, covered: 3000, status: 'Part paid' });
  });

  it('zero amount has no months', () => {
    const p = computePlan(0, [], 6000);
    expect(p).toMatchObject({ months: 0, final: 0, remaining: 0, monthsLeft: 0, nextDue: 0, pct: 0, schedule: [] });
  });

  it('6000.01 gives 2 months with final 0.01', () => {
    const p = computePlan(6000.01, [], 6000);
    expect(p.months).toBe(2);
    expect(p.final).toBe(0.01);
  });

  it('honours a custom installment of 5000', () => {
    const p = computePlan(12000, [], 5000);
    expect(p.months).toBe(3);
    expect(p.final).toBe(2000);
  });

  it('accepts strings and Decimals without drift', () => {
    const p = computePlan(new Prisma.Decimal('0.30'), [{ amount: '0.10' }, { amount: new Prisma.Decimal('0.20') }], 6000);
    expect(p.paid).toBe(0.3);
    expect(p.remaining).toBe(0);
    expect(p.schedule[0].status).toBe('Paid');
  });

  it('overpayment clamps remaining and pct', () => {
    const p = computePlan(1000, [{ amount: 1500 }], 6000);
    expect(p.remaining).toBe(0);
    expect(p.pct).toBe(100);
    expect(p.nextDue).toBe(0);
  });
});

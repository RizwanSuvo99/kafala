import { Prisma } from '../generated/prisma/client.js';

export type PlanStatus = 'Paid' | 'Part paid' | 'Due';
export type PlanInstallment = { n: number; amount: number; covered: number; status: PlanStatus };
export type Plan = {
  amount: number;
  months: number;
  final: number;
  paid: number;
  remaining: number;
  monthsLeft: number;
  nextDue: number;
  pct: number;
  schedule: PlanInstallment[];
};
export type MoneyInput = number | string | Prisma.Decimal;

/** SAR -> integer halalas. Goes through Decimal (exact decimal string), never float multiplication. */
export function toHalalas(v: MoneyInput | null | undefined): number {
  if (v === null || v === undefined || v === '') return 0;
  return new Prisma.Decimal(v).mul(100).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).toNumber();
}

/** Port of lib/finance.js plan(); all arithmetic in integer halalas. `installment` is SAR per month. */
export function computePlan(amount: MoneyInput, payments: { amount: MoneyInput }[], installment: number): Plan {
  const total = Math.max(0, toHalalas(amount));
  const m = toHalalas(installment);
  if (m <= 0) throw new RangeError('installment must be positive');
  const paid = payments.reduce((s, p) => s + toHalalas(p.amount), 0);
  return planFromHalalas(total, paid, m);
}

export function planFromHalalas(total: number, paid: number, m: number): Plan {
  const months = Math.ceil(total / m);
  let left = paid;
  const schedule = Array.from({ length: months }, (_, i): PlanInstallment => {
    const due = Math.min(m, total - i * m);
    const covered = Math.min(due, Math.max(0, left));
    left -= covered;
    return {
      n: i + 1,
      amount: due / 100,
      covered: covered / 100,
      status: covered >= due ? 'Paid' : covered > 0 ? 'Part paid' : 'Due',
    };
  });
  const remaining = Math.max(0, total - paid);
  return {
    amount: total / 100,
    months,
    final: months ? (total - (months - 1) * m) / 100 : 0,
    paid: paid / 100,
    remaining: remaining / 100,
    monthsLeft: Math.ceil(remaining / m),
    nextDue: Math.min(m, remaining) / 100,
    pct: total ? Math.min(100, (paid / total) * 100) : 0,
    schedule,
  };
}

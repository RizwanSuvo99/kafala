export const MONTHLY = 6000;
const halalas = (v) => Math.round(Number(v || 0) * 100);

/** Installment plan for one worker. All arithmetic is in halalas to avoid rounding drift. `installment` is SAR per month. */
export function plan(amount, payments = [], installment = MONTHLY) {
  const total = Math.max(0, halalas(amount));
  const m = halalas(installment) || MONTHLY * 100;
  const paid = payments.reduce((s, p) => s + halalas(p.amount), 0);
  const months = Math.ceil(total / m);
  let left = paid;
  const schedule = Array.from({ length: months }, (_, i) => {
    const due = Math.min(m, total - i * m);
    const covered = Math.min(due, Math.max(0, left));
    left -= covered;
    return { n: i + 1, amount: due / 100, covered: covered / 100,
      status: covered >= due ? 'Paid' : covered > 0 ? 'Part paid' : 'Due' };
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

export const paymentsOf = (db, id) => db.payments.filter((p) => p.workerId === id);
export const planOf = (db, w) => plan(w.amount, paymentsOf(db, w.id));

export function totals(db, workers = db.workers) {
  return workers.reduce((t, w) => {
    const p = planOf(db, w);
    t.amount += p.amount; t.paid += p.paid; t.remaining += p.remaining; t.monthly += p.nextDue;
    if (p.remaining > 0) t.withBalance += 1;
    return t;
  }, { amount: 0, paid: 0, remaining: 0, monthly: 0, withBalance: 0 });
}

const key = (y, m) => `${y}-${String(m + 1).padStart(2, '0')}`;

/** Last 6 months of recorded payments and the next 6 months projected at SAR 6,000 per worker. */
export function monthlySeries(db, now = new Date()) {
  const y = now.getFullYear(), m = now.getMonth();
  const balances = db.workers.map((w) => planOf(db, w).remaining);
  const past = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(y, m - 5 + i, 1), k = key(d.getFullYear(), d.getMonth());
    return { month: k, projected: false,
      value: db.payments.filter((p) => p.date.startsWith(k)).reduce((s, p) => s + Number(p.amount), 0) };
  });
  const future = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(y, m + 1 + i, 1);
    const value = balances.reduce((s, r) => s + Math.min(MONTHLY, Math.max(0, r - i * MONTHLY)), 0);
    return { month: key(d.getFullYear(), d.getMonth()), projected: true, value };
  });
  return [...past, ...future];
}

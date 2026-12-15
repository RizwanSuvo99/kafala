import test from 'node:test';
import assert from 'node:assert/strict';
import { plan, totals, monthlySeries } from '../lib/finance.js';
import { seed } from '../data/seed.js';
import { validateWorker } from '../lib/validate.js';

test('SAR 30,000 is 5 months of SAR 6,000', () => {
  const p = plan(30000);
  assert.equal(p.months, 5);
  assert.equal(p.final, 6000);
  assert.deepEqual(p.schedule.map((s) => s.amount), [6000, 6000, 6000, 6000, 6000]);
});
test('rounds up and shows the smaller final installment', () => {
  const p = plan(27500, [{ amount: 9000 }]);
  assert.equal(p.months, 5);
  assert.equal(p.final, 3500);
  assert.equal(p.remaining, 18500);
  assert.equal(p.monthsLeft, 4);
  assert.deepEqual(p.schedule.map((s) => s.status), ['Paid', 'Part paid', 'Due', 'Due', 'Due']);
});
test('zero and decimal amounts', () => {
  assert.equal(plan(0).months, 0);
  assert.equal(plan(6000.01).months, 2);
  assert.equal(plan(6000.01).final, 0.01);
});
test('sample data is 20 valid workers with consistent balances', () => {
  const db = seed();
  assert.equal(db.workers.length, 20);
  for (const w of db.workers) assert.deepEqual(validateWorker(w, { others: db.workers.filter((o) => o.id !== w.id) }), {}, w.id);
  const t = totals(db);
  assert.equal(t.amount - t.paid, t.remaining);
  const future = monthlySeries(db, new Date(2026, 11, 13)).filter((m) => m.projected);
  assert.equal(future[0].value, t.monthly);
});
test('honours a custom installment', () => {
  const p = plan(12000, [], 5000);
  assert.equal(p.months, 3);
  assert.equal(p.final, 2000);
  assert.equal(plan(12000).months, 2);
});

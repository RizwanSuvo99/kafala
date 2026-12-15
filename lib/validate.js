import { todayRiyadh } from './dates.js';

const money = (v) => /^\d+(\.\d{1,2})?$/.test(String(v).trim());
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '') && !Number.isNaN(Date.parse(v));

export function validateWorker(w, { paid = 0, others = [] } = {}) {
  const e = {};
  const required = ['name', 'gender', 'location', 'homeAddress', 'employer', 'jobTitle', 'employmentStatus', 'kafalaStatus'];
  required.forEach((k) => { if (!String(w[k] ?? '').trim()) e[k] = 'This field is required.'; });
  if (!(Number.isInteger(Number(w.age)) && w.age >= 18 && w.age <= 65)) e.age = 'Enter an age from 18 to 65.';
  if (!/^[A-Z0-9]{6,12}$/i.test(w.passport || '')) e.passport = 'Use 6 to 12 letters and digits.';
  else if (others.some((o) => o.passport.toUpperCase() === w.passport.toUpperCase())) e.passport = 'Another worker already has this passport number.';
  if (!/^2\d{9}$/.test(w.iqama || '')) e.iqama = 'An Iqama number has 10 digits and starts with 2.';
  else if (others.some((o) => o.iqama === w.iqama)) e.iqama = 'Another worker already has this Iqama number.';
  if (!/^\+9665\d{8}$/.test((w.mobile || '').replace(/\s/g, ''))) e.mobile = 'Use the format +966 5X XXX XXXX.';
  if (!isDate(w.iqamaExpiry)) e.iqamaExpiry = 'Enter a date.';
  if (!isDate(w.contractStart)) e.contractStart = 'Enter a date.';
  if (!isDate(w.contractExpiry)) e.contractExpiry = 'Enter a date.';
  else if (isDate(w.contractStart) && w.contractExpiry <= w.contractStart) e.contractExpiry = 'Expiry must be after the start date.';
  if (w.kafalaStatus === 'Completed' && !isDate(w.transferDate)) e.transferDate = 'Enter the date of the completed transfer.';
  if (!money(w.amount)) e.amount = 'Enter an amount of 0 or more, with up to 2 decimals.';
  else if (Number(w.amount) > 10000000) e.amount = 'Amount is too large.';
  else if (Number(w.amount) < paid) e.amount = `Amount cannot be lower than the SAR ${paid} already paid.`;
  return e;
}

export function validatePayment(p, remaining) {
  const e = {};
  if (!money(p.amount) || Number(p.amount) <= 0) e.amount = 'Enter an amount above 0.';
  else if (Number(p.amount) > remaining) e.amount = `Amount exceeds the remaining balance of SAR ${remaining}.`;
  if (!isDate(p.date)) e.date = 'Enter a date.';
  else if (p.date > todayRiyadh()) e.date = 'A recorded payment cannot be dated in the future.';
  return e;
}

export function validateExpense(x) {
  const e = {};
  if (!money(x.amount) || Number(x.amount) <= 0) e.amount = 'Enter an amount above 0.';
  if (!isDate(x.date)) e.date = 'Enter a date.';
  if (!x.workerId) e.workerId = 'Choose a worker.';
  return e;
}

import { registerDecorator, type ValidationOptions } from 'class-validator';

/** Validation rules for worker fields: exact messages from the frontend's lib/validate.js. */
export const M = {
  required: 'This field is required.',
  age: 'Enter an age from 18 to 65.',
  passport: 'Use 6 to 12 letters and digits.',
  iqama: 'An Iqama number has 10 digits and starts with 2.',
  mobile: 'Use the format +966 5X XXX XXXX.',
  date: 'Enter a date.',
  expiryAfterStart: 'Expiry must be after the start date.',
  transfer: 'Enter the date of the completed transfer.',
  amount: 'Enter an amount of 0 or more, with up to 2 decimals.',
  amountTooLarge: 'Amount is too large.',
  tooLong: 'Use 200 characters or fewer.',
} as const;

export type RuleCheck = (value: unknown) => string | null;

const str = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');

/** A valid calendar date written YYYY-MM-DD. */
export function isDateString(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

export const checks = {
  text: ((v) => (!str(v).trim() ? M.required : str(v).length > 200 ? M.tooLong : null)) as RuleCheck,
  optionalText: ((v) => (v === null || v === undefined || (typeof v === 'string' && v.length <= 200) ? null : M.tooLong)) as RuleCheck,
  age: ((v) => {
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
    return Number.isInteger(n) && n >= 18 && n <= 65 ? null : M.age;
  }) as RuleCheck,
  passport: ((v) => (/^[A-Z0-9]{6,12}$/i.test(str(v)) ? null : M.passport)) as RuleCheck,
  iqama: ((v) => (/^2\d{9}$/.test(str(v)) ? null : M.iqama)) as RuleCheck,
  mobile: ((v) => (/^\+9665\d{8}$/.test(str(v).replace(/\s/g, '')) ? null : M.mobile)) as RuleCheck,
  date: ((v) => (isDateString(v) ? null : M.date)) as RuleCheck,
  optionalDate: ((v) => (v === null || v === undefined || isDateString(v) ? null : M.date)) as RuleCheck,
  amount: ((v) => {
    const s = str(v).trim();
    if (!/^\d+(\.\d{1,2})?$/.test(s)) return M.amount;
    return Number(s) > 10000000 ? M.amountTooLarge : null;
  }) as RuleCheck,
  oneOf: (allowed: readonly string[]): RuleCheck => (v) => (typeof v === 'string' && allowed.includes(v) ? null : M.required),
};

/** Decorator that fails with the message `check` returns for the offending value. */
export function Rule(check: RuleCheck, options?: ValidationOptions): PropertyDecorator {
  return (target, propertyKey) => {
    registerDecorator({
      name: 'workerRule',
      target: target.constructor,
      propertyName: propertyKey as string,
      options,
      validator: {
        validate: (value: unknown) => check(value) === null,
        defaultMessage: (args) => check(args?.value) ?? 'Invalid value.',
      },
    });
  };
}

/** Cross-field rules on a complete worker (merged with stored values for PATCH). */
export function crossFieldErrors(w: {
  kafalaStatus: string;
  transferDate: string | null | undefined;
  contractStart: string;
  contractExpiry: string;
}): Record<string, string> {
  const e: Record<string, string> = {};
  if (isDateString(w.contractStart) && isDateString(w.contractExpiry) && w.contractExpiry <= w.contractStart) {
    e.contractExpiry = M.expiryAfterStart;
  }
  if (w.kafalaStatus === 'Completed' && !isDateString(w.transferDate)) e.transferDate = M.transfer;
  return e;
}

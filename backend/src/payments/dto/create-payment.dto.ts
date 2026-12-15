import { Transform } from 'class-transformer';
import { IsOptional } from 'class-validator';
import { WIRE } from '../../common/enums.js';
import { checks, isDateString, M, Rule, type RuleCheck } from '../../common/validators/worker-rules.js';

export const PM = {
  amount: 'Enter an amount above 0.',
  worker: 'Choose a worker.',
  noteTooLong: 'Use 500 characters or fewer.',
} as const;

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const blankToNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');

/** Positive, at most 2 decimals, at most 10,000,000 (exact decimal-string test, no float maths). */
export const paymentAmount: RuleCheck = (v) => {
  const s = str(v);
  if (!/^\d+(\.\d{1,2})?$/.test(s) || /^0+(\.0+)?$/.test(s)) return PM.amount;
  return Number(s) > 10_000_000 ? M.amountTooLarge : null;
};

const worker: RuleCheck = (v) => (typeof v === 'string' && v.trim() ? null : PM.worker);
const note: RuleCheck = (v) => (v === null || v === undefined || (typeof v === 'string' && v.length <= 500) ? null : PM.noteTooLong);
export const paymentDate: RuleCheck = (v) => (isDateString(v) ? null : M.date);

export class CreatePaymentDto {
  @Transform(trim) @Rule(worker) workerId: string;
  @Rule(paymentAmount) amount: number | string;
  @Rule(paymentDate) date: string;
  @Rule(checks.oneOf(WIRE.method)) method: string;
  @IsOptional() @Transform(blankToNull) @Rule(checks.optionalText) reference?: string | null;
  @IsOptional() @Transform(blankToNull) @Rule(note) note?: string | null;
}

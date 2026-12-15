import { Transform } from 'class-transformer';
import { Rule, type RuleCheck } from '../../common/validators/worker-rules.js';

const reason: RuleCheck = (v) => {
  const s = typeof v === 'string' ? v.trim() : '';
  return s.length >= 3 && s.length <= 300 ? null : 'Enter a reason of 3 to 300 characters.';
};

export class VoidPaymentDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value)) @Rule(reason) reason: string;
}

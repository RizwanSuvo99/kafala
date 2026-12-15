import { checks, M, Rule, type RuleCheck } from '../../common/validators/worker-rules.js';

const requiredAmount: RuleCheck = (v) => (v === null || v === undefined || v === '' ? M.required : checks.amount(v));

/** Body of PATCH /workers/:id/amount: a number or numeric string, same rule as the worker DTO. */
export class UpdateAmountDto {
  @Rule(requiredAmount) amount: number | string;
}

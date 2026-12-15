import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { ListQueryDto } from '../../common/dto/list-query.dto.js';
import { WIRE } from '../../common/enums.js';
import { checks, Rule } from '../../common/validators/worker-rules.js';

export class ExpenseQueryDto extends ListQueryDto {
  /** Worker uuid or W-code. */
  @IsOptional() @IsString() @MaxLength(64) workerId?: string;
  @IsOptional() @IsIn(WIRE.category) category?: string;
  @IsOptional() @IsIn(WIRE.expenseStatus) status?: string;
  @IsOptional() @Rule(checks.date) from?: string;
  @IsOptional() @Rule(checks.date) to?: string;
}

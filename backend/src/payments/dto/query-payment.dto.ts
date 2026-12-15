import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { ListQueryDto } from '../../common/dto/list-query.dto.js';
import { WIRE } from '../../common/enums.js';
import { checks, Rule } from '../../common/validators/worker-rules.js';

export class PaymentQueryDto extends ListQueryDto {
  /** Worker uuid or W-code. */
  @IsOptional() @IsString() @MaxLength(64) workerId?: string;
  @IsOptional() @Rule(checks.date) from?: string;
  @IsOptional() @Rule(checks.date) to?: string;
  @IsOptional() @IsIn(WIRE.method) method?: string;
  @IsOptional()
  @Transform(({ value }) => (value === 'true' || value === true ? true : value === 'false' || value === false ? false : value))
  @IsBoolean()
  includeVoided?: boolean;
}

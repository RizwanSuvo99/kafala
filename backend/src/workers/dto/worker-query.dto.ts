import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional, Matches } from 'class-validator';
import { ListQueryDto } from '../../common/dto/list-query.dto.js';
import { WIRE } from '../../common/enums.js';

export const IQAMA_STATUSES = ['Valid', 'Expiring soon', 'Expired'] as const;

export class WorkerQueryDto extends ListQueryDto {
  @IsOptional() @Transform(({ value }) => (typeof value === 'string' ? value.toUpperCase() : value)) @Matches(/^[A-Z]{2}$/) nationality?: string;
  @IsOptional() @IsIn(WIRE.kafalaStatus) kafalaStatus?: string;
  @IsOptional() @IsIn(WIRE.employmentStatus) employmentStatus?: string;
  @IsOptional() @IsIn(IQAMA_STATUSES) iqamaStatus?: (typeof IQAMA_STATUSES)[number];
  /** Archived workers only; requires `workers:restore` (admin). */
  @IsOptional()
  @Transform(({ value }) => (value === 'true' || value === true ? true : value === 'false' || value === false ? false : value))
  @IsBoolean()
  archived?: boolean;
}

import { IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';
import { ListQueryDto } from '../../common/dto/list-query.dto.js';

const YMD = /^\d{4}-\d{2}-\d{2}$/;

export class AuditQueryDto extends ListQueryDto {
  @IsOptional()
  @IsUUID()
  actor?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  entityType?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  entityId?: string;

  @IsOptional()
  @Matches(YMD, { message: 'Use the format YYYY-MM-DD.' })
  from?: string;

  @IsOptional()
  @Matches(YMD, { message: 'Use the format YYYY-MM-DD.' })
  to?: string;
}

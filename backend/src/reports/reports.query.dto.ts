import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

export class ExportQueryDto {
  @ApiPropertyOptional({ example: 'PK' })
  @IsOptional()
  @IsString()
  nationality?: string;
}

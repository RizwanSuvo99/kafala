import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { ROLE_KEYS, type RoleKey } from '../../roles/permissions.js';
import { NAME_MESSAGE, ROLE_MESSAGE } from './create-user.dto.js';

export class UpdateUserDto {
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: NAME_MESSAGE })
  @MinLength(1, { message: NAME_MESSAGE })
  @MaxLength(120, { message: NAME_MESSAGE })
  fullName?: string;

  @IsOptional()
  @IsIn(ROLE_KEYS, { message: ROLE_MESSAGE })
  role?: RoleKey;
}

import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { PASSWORD_RULE_MESSAGE } from '../../auth/dto/change-password.dto.js';
import { ROLE_KEYS, type RoleKey } from '../../roles/permissions.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export const ROLE_MESSAGE = 'Choose a role.';
export const NAME_MESSAGE = 'Enter the full name.';

export class CreateUserDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsEmail({}, { message: 'Enter a valid email address.' })
  @MaxLength(254, { message: 'Enter a valid email address.' })
  email: string;

  @Transform(trim)
  @IsString({ message: NAME_MESSAGE })
  @MinLength(1, { message: NAME_MESSAGE })
  @MaxLength(120, { message: NAME_MESSAGE })
  fullName: string;

  @IsIn(ROLE_KEYS, { message: ROLE_MESSAGE })
  role: RoleKey;

  /** Optional; when omitted a temporary password is generated and returned once. */
  @IsOptional()
  @IsString({ message: PASSWORD_RULE_MESSAGE })
  @MinLength(10, { message: PASSWORD_RULE_MESSAGE })
  @MaxLength(128, { message: PASSWORD_RULE_MESSAGE })
  @Matches(/\p{L}/u, { message: PASSWORD_RULE_MESSAGE })
  @Matches(/\p{Nd}/u, { message: PASSWORD_RULE_MESSAGE })
  password?: string;
}

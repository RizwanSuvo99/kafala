import { IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { PASSWORD_RULE_MESSAGE } from './change-password.dto.js';

export const RESET_INVALID = 'This reset link is invalid or has expired.';

export class ResetPasswordDto {
  @IsString({ message: RESET_INVALID })
  @MinLength(1, { message: RESET_INVALID })
  @MaxLength(256, { message: RESET_INVALID })
  token: string;

  @IsString({ message: PASSWORD_RULE_MESSAGE })
  @MinLength(10, { message: PASSWORD_RULE_MESSAGE })
  @MaxLength(128, { message: PASSWORD_RULE_MESSAGE })
  @Matches(/\p{L}/u, { message: PASSWORD_RULE_MESSAGE })
  @Matches(/\p{Nd}/u, { message: PASSWORD_RULE_MESSAGE })
  newPassword: string;
}

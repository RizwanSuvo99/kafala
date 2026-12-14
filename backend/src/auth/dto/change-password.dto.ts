import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

export const PASSWORD_RULE_MESSAGE =
  'Use at least 10 characters, with letters and digits.';

export class ChangePasswordDto {
  @IsString({ message: 'Enter your current password.' })
  @MinLength(1, { message: 'Enter your current password.' })
  @MaxLength(128, { message: 'Current password is incorrect.' })
  currentPassword: string;

  /** 10–128 characters with at least one letter and one digit. */
  @IsString({ message: PASSWORD_RULE_MESSAGE })
  @MinLength(10, { message: PASSWORD_RULE_MESSAGE })
  @MaxLength(128, { message: PASSWORD_RULE_MESSAGE })
  @Matches(/\p{L}/u, { message: PASSWORD_RULE_MESSAGE })
  @Matches(/\p{Nd}/u, { message: PASSWORD_RULE_MESSAGE })
  newPassword: string;
}

import { Transform } from 'class-transformer';
import { IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export const NAME_MESSAGE = 'Enter the company name (2 to 200 characters).';
export const TYPE_MESSAGE = 'Enter the company type (2 to 100 characters).';
export const UNIFIED_MESSAGE = 'A Unified National Number has 10 digits and starts with 7.';

export class UpdateCompanyDto {
  @IsOptional()
  @Transform(trim)
  @IsString({ message: NAME_MESSAGE })
  @MinLength(2, { message: NAME_MESSAGE })
  @MaxLength(200, { message: NAME_MESSAGE })
  name?: string;

  /** Wire name for `legalType`. */
  @IsOptional()
  @Transform(trim)
  @IsString({ message: TYPE_MESSAGE })
  @MinLength(2, { message: TYPE_MESSAGE })
  @MaxLength(100, { message: TYPE_MESSAGE })
  type?: string;

  @IsOptional()
  @Transform(trim)
  @IsString({ message: UNIFIED_MESSAGE })
  @Matches(/^7\d{9}$/, { message: UNIFIED_MESSAGE })
  unifiedNumber?: string;
}

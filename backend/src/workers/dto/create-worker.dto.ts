import { Transform } from 'class-transformer';
import { IsOptional } from 'class-validator';
import { WIRE } from '../../common/enums.js';
import { checks, Rule } from '../../common/validators/worker-rules.js';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
/** Empty / blank strings on optional fields become null. */
const blankToNull = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || null : value;
const noSpaces = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.replace(/\s/g, '') : value);
const upper = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toUpperCase() : value);
const numeric = ({ value }: { value: unknown }) =>
  typeof value === 'string' && value.trim() !== '' && !Number.isNaN(Number(value)) ? Number(value) : value;

export class CreateWorkerDto {
  @Transform(trim) @Rule(checks.text) name: string;
  /** Existence is checked against the nationalities table in the service. */
  @Transform(upper) @Rule(checks.text) nationality: string;
  @Transform(numeric) @Rule(checks.age) age: number;
  @Rule(checks.oneOf(WIRE.gender)) gender: string;
  @Transform(upper) @Rule(checks.passport) passport: string;
  @Transform(trim) @Rule(checks.iqama) iqama: string;
  @Rule(checks.date) iqamaExpiry: string;
  @Transform(noSpaces) @Rule(checks.mobile) mobile: string;
  @Transform(trim) @Rule(checks.text) location: string;
  @Transform(trim) @Rule(checks.text) homeAddress: string;
  @Transform(trim) @Rule(checks.text) employer: string;
  @IsOptional() @Transform(blankToNull) @Rule(checks.optionalText) previousEmployer?: string | null;
  @IsOptional() @Transform(blankToNull) @Rule(checks.optionalText) homeEmployer?: string | null;
  @Transform(trim) @Rule(checks.text) jobTitle: string;
  @Rule(checks.oneOf(WIRE.employmentStatus)) employmentStatus: string;
  @Rule(checks.oneOf(WIRE.kafalaStatus)) kafalaStatus: string;
  @IsOptional() @Transform(blankToNull) @Rule(checks.optionalDate) transferDate?: string | null;
  @Rule(checks.date) contractStart: string;
  @Rule(checks.date) contractExpiry: string;
  /** Only accepted with `workers:update-amount`; defaults to 0. */
  @IsOptional() @Rule(checks.amount) amount?: number | string;
  /** Only accepted with `workers:verify`; defaults to 'entered'. */
  @IsOptional() @Rule(checks.oneOf(WIRE.record)) record?: string;
}

import { plainToInstance, Transform } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, IsString, Matches, Max, Min, MinLength, validateSync } from 'class-validator';

const toBool = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? ['true', '1'].includes(value.toLowerCase()) : value;

/** Validated environment. The app fails fast at boot when any value is invalid. */
export class Env {
  @IsString()
  @MinLength(1)
  DATABASE_URL: string;

  @IsString()
  @MinLength(32, { message: 'JWT_ACCESS_SECRET must be at least 32 characters' })
  JWT_ACCESS_SECRET: string;

  /** Access token lifetime (jsonwebtoken / ms format, e.g. '15m', '30s'). */
  @Transform(({ value }) => (value === undefined || value === '' ? '15m' : value))
  @IsString()
  @Matches(/^\d+(ms|s|m|h|d)?$/, { message: "JWT_ACCESS_TTL must look like '15m', '30s' or '900'" })
  JWT_ACCESS_TTL: string = '15m';

  @Transform(toBool)
  @IsBoolean()
  REFRESH_COOKIE_SECURE: boolean;

  /** Comma-separated list of allowed browser origins. */
  @IsString()
  @MinLength(1)
  CORS_ORIGINS: string;

  @IsString()
  @MinLength(1)
  APP_TIMEZONE: string = 'Asia/Riyadh';

  @Transform(toBool)
  @IsBoolean()
  ALLOW_SAMPLE_RESET: boolean;

  @Transform(({ value }) => (value === undefined || value === '' ? 4000 : Number(value)))
  @IsInt()
  @Min(1)
  @Max(65535)
  PORT: number = 4000;

  /**
   * Interface the API listens on. Defaults to 127.0.0.1 when NODE_ENV=production (only the local reverse proxy can
   * reach it, so X-Forwarded-For cannot be spoofed by calling the port directly); otherwise every interface.
   */
  @Transform(({ value }) => (value === '' ? undefined : value))
  @IsOptional()
  @IsString()
  HOST?: string;

  /** Requests per minute per client and route. POST /auth/refresh allows 3 x this (its own throttler). */
  @Transform(({ value }) => (value === undefined || value === '' ? 100 : Number(value)))
  @IsInt()
  @Min(1)
  THROTTLE_LIMIT: number = 100;

  /** Requests per minute per client on login / change-password and forgot/reset-password. */
  @Transform(({ value }) => (value === undefined || value === '' ? 5 : Number(value)))
  @IsInt()
  @Min(1)
  LOGIN_THROTTLE_LIMIT: number = 5;

  /**
   * Number of reverse-proxy hops to trust for the client IP (Express 'trust proxy'). 0 = off.
   * A hop count only, never `true` (that would let any client spoof X-Forwarded-For).
   */
  @Transform(({ value }) => (value === undefined || value === '' ? 0 : /^\d+$/.test(String(value)) ? Number(value) : NaN))
  @IsInt({ message: 'TRUST_PROXY must be a hop count (0 = off), e.g. 1 behind one Nginx' })
  @Min(0, { message: 'TRUST_PROXY must be a hop count (0 = off), e.g. 1 behind one Nginx' })
  @Max(10, { message: 'TRUST_PROXY must be a hop count (0 = off), e.g. 1 behind one Nginx' })
  TRUST_PROXY: number = 0;

  /** Public base URL of the web app, used in password reset links. */
  @Transform(({ value }) => (value === undefined || value === '' ? 'http://localhost:3000' : value))
  @IsString()
  APP_URL: string = 'http://localhost:3000';

  /** When set, reset emails go through this SMTP server (e.g. smtps://user:pass@host:465); otherwise they are logged. */
  @Transform(({ value }) => (value === '' ? undefined : value))
  @IsOptional()
  @IsString()
  SMTP_URL?: string;

  @Transform(({ value }) => (value === undefined || value === '' ? 'Kafala <no-reply@localhost>' : value))
  @IsString()
  MAIL_FROM: string = 'Kafala <no-reply@localhost>';

  @IsOptional()
  @IsString()
  NODE_ENV?: string;

  @IsOptional()
  @IsString()
  SWAGGER?: string;
}

export function validateEnv(config: Record<string, unknown>): Env {
  const env = plainToInstance(Env, config, { enableImplicitConversion: false, exposeDefaultValues: true });
  const errors = validateSync(env, { skipMissingProperties: false });
  if (errors.length > 0) {
    const lines = errors.map((e) => `${e.property}: ${Object.values(e.constraints ?? {}).join('; ')}`);
    throw new Error(`Invalid environment configuration:\n  ${lines.join('\n  ')}`);
  }
  if (env.NODE_ENV === 'production') {
    const problems = productionProblems(env);
    if (problems.length > 0) {
      throw new Error(`Invalid environment configuration for NODE_ENV=production:\n  ${problems.join('\n  ')}`);
    }
    env.HOST ??= '127.0.0.1';
  }
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: env.APP_TIMEZONE });
  } catch {
    throw new Error(`Invalid environment configuration:\n  APP_TIMEZONE: unknown time zone "${env.APP_TIMEZONE}"`);
  }
  return env;
}

/** Minimum JWT_ACCESS_SECRET length in production: 64 characters, what `openssl rand -hex 32` prints. */
export const PROD_SECRET_MIN_LENGTH = 64;

/** Settings that are fine for development but unsafe in production (a copied .env.example, plain-HTTP cookies). */
function productionProblems(env: Env): string[] {
  const out: string[] = [];
  const secret = env.JWT_ACCESS_SECRET;
  if (/change_?me/i.test(secret)) {
    out.push('JWT_ACCESS_SECRET: still the example value (contains CHANGE_ME); generate one with: openssl rand -hex 32');
  } else if (secret.length < PROD_SECRET_MIN_LENGTH) {
    out.push(`JWT_ACCESS_SECRET: must be at least ${PROD_SECRET_MIN_LENGTH} characters in production (64 hex characters); generate one with: openssl rand -hex 32`);
  }
  if (env.REFRESH_COOKIE_SECURE !== true) {
    out.push('REFRESH_COOKIE_SECURE: must be true in production (the refresh cookie must only travel over HTTPS)');
  }
  if (!/^https:\/\//i.test(env.APP_URL)) {
    out.push(`APP_URL: must start with https:// in production (reset links point there); got "${env.APP_URL}"`);
  }
  return out;
}

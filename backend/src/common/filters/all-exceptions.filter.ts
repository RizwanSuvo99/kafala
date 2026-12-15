import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';

const CODES: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  405: 'METHOD_NOT_ALLOWED',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  422: 'UNPROCESSABLE_ENTITY',
  429: 'TOO_MANY_REQUESTS',
  500: 'INTERNAL_ERROR',
  503: 'SERVICE_UNAVAILABLE',
};

const GENERIC_500 = 'Something went wrong. Please try again.';

interface ErrorBody {
  status: number;
  code?: string;
  message: string;
  fields?: Record<string, string>;
  /** Per-record problems (POST /admin/import: `[{ path, message }]`). */
  problems?: unknown[];
}

function isPrismaKnownError(e: unknown): e is { code: string; meta?: unknown } {
  return (
    typeof e === 'object' &&
    e !== null &&
    (e as { name?: string }).name === 'PrismaClientKnownRequestError' &&
    typeof (e as { code?: unknown }).code === 'string'
  );
}

/** Unique indexes whose violation is reported against a specific form field (wire field names). */
const UNIQUE_FIELDS: Record<string, { field: string; message: string }> = {
  users_email_key: {
    field: 'email',
    message: 'An account with this email already exists.',
  },
  workers_iqama_active_key: {
    field: 'iqama',
    message: 'Another worker already has this Iqama number.',
  },
  workers_passport_active_key: {
    field: 'passport',
    message: 'Another worker already has this passport number.',
  },
};

/**
 * Names of the violated constraint/index, from every shape we have seen:
 * - Prisma 7 + adapter-pg: `meta.driverAdapterError.cause.constraint.index` (and `originalMessage`)
 * - classic engines: `meta.target` (index name string or column list)
 * - raw node-postgres errors: `constraint`
 */
function violatedConstraintNames(e: unknown): string[] {
  const names: string[] = [];
  const add = (v: unknown) => {
    if (typeof v === 'string') names.push(v);
    else if (Array.isArray(v)) v.forEach(add);
  };
  const err = e as { meta?: Record<string, unknown>; constraint?: unknown };
  const meta = err.meta ?? {};
  const cause =
    (meta.driverAdapterError as { cause?: Record<string, unknown> } | undefined)
      ?.cause ?? {};
  const constraint = cause.constraint as { index?: unknown } | undefined;
  add(constraint?.index);
  add(meta.target);
  add(err.constraint);
  const message =
    typeof cause.originalMessage === 'string' ? cause.originalMessage : '';
  const quoted = /unique constraint "([^"]+)"/.exec(message);
  if (quoted) add(quoted[1]);
  return names;
}

/** True for a unique violation: Prisma P2002, or SQLSTATE 23505 surfaced raw (P2010 / pg error). */
function isUniqueViolation(e: unknown): boolean {
  if (typeof e !== 'object' || e === null) return false;
  const err = e as {
    code?: unknown;
    meta?: { driverAdapterError?: { cause?: { originalCode?: unknown } } };
  };
  if (isPrismaKnownError(e) && err.code === 'P2002') return true;
  return (
    err.code === '23505' ||
    err.meta?.driverAdapterError?.cause?.originalCode === '23505'
  );
}

function uniqueViolation(
  e: unknown,
): { field: string; message: string } | null {
  for (const name of violatedConstraintNames(e)) {
    if (UNIQUE_FIELDS[name]) return UNIQUE_FIELDS[name];
  }
  return null;
}

export const REQUEST_TOO_LARGE = 'The request is too large.';
export const INVALID_JSON = 'The request body is not valid JSON.';

/**
 * A body-parser / http-errors failure (oversized or malformed body) with a client status: `{ status, type }`,
 * e.g. type 'entity.too.large' (413) or 'entity.parse.failed' (400). Nest's Express adapter wraps these in an
 * HttpException whose `cause` is the original error; older adapters pass them through raw.
 */
function bodyParserError(e: unknown): { status: number } | null {
  const candidates = [e, e instanceof HttpException ? (e as { cause?: unknown }).cause : undefined];
  for (const c of candidates) {
    if (typeof c !== 'object' || c === null) continue;
    const { status, statusCode, type } = c as { status?: unknown; statusCode?: unknown; type?: unknown };
    const code = typeof status === 'number' ? status : statusCode;
    if (typeof code === 'number' && code >= 400 && code < 500 && typeof type === 'string') return { status: code };
  }
  return null;
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exceptions');

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const body = this.toBody(exception);
    res.status(body.status).json({
      error: {
        status: body.status,
        code: body.code ?? CODES[body.status] ?? 'ERROR',
        message: body.message,
        ...(body.fields ? { fields: body.fields } : {}),
        ...(body.problems ? { problems: body.problems } : {}),
      },
    });
  }

  private toBody(exception: unknown): ErrorBody {
    // Fixed copy (translated in the UI), never the parser's own text; the import route renders its own errors.
    const parser = bodyParserError(exception);
    if (parser) {
      return { status: parser.status, message: parser.status === 413 ? REQUEST_TOO_LARGE : INVALID_JSON };
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const response = exception.getResponse();
      let message = exception.message;
      let fields: Record<string, string> | undefined;
      let code: string | undefined;
      let problems: unknown[] | undefined;
      if (typeof response === 'object' && response !== null) {
        const r = response as Record<string, unknown>;
        if (typeof r.message === 'string') message = r.message;
        else if (Array.isArray(r.message))
          message = String(r.message[0] ?? message);
        if (r.fields && typeof r.fields === 'object')
          fields = r.fields as Record<string, string>;
        if (typeof r.code === 'string') code = r.code;
        if (Array.isArray(r.problems)) problems = r.problems;
      }
      if (status >= 500) this.logger.error(message, exception.stack);
      return { status, code, message, fields, problems };
    }

    if (isUniqueViolation(exception)) {
      const hit = uniqueViolation(exception);
      return hit
        ? {
            status: 409,
            code: 'CONFLICT',
            message: hit.message,
            fields: { [hit.field]: hit.message },
          }
        : { status: 409, code: 'CONFLICT', message: 'Already exists.' };
    }

    if (isPrismaKnownError(exception)) {
      if (exception.code === 'P2025') {
        return { status: 404, code: 'NOT_FOUND', message: 'Not found.' };
      }
    }

    const err = exception as Error;
    this.logger.error(err?.message ?? String(exception), err?.stack);
    return { status: HttpStatus.INTERNAL_SERVER_ERROR, message: GENERIC_500 };
  }
}

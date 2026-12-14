import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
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
}

function isPrismaKnownError(e: unknown): e is { code: string; meta?: unknown } {
  return (
    typeof e === 'object' &&
    e !== null &&
    (e as { name?: string }).name === 'PrismaClientKnownRequestError' &&
    typeof (e as { code?: unknown }).code === 'string'
  );
}

/** Maps the unique-index name/columns reported by Prisma to a wire field + message. */
function uniqueViolation(meta: unknown): { field: string; message: string } | null {
  const haystack = JSON.stringify(meta ?? {}).toLowerCase();
  if (haystack.includes('passport')) {
    return { field: 'passportNumber', message: 'Another worker already has this passport number.' };
  }
  if (haystack.includes('iqama')) {
    return { field: 'iqamaNumber', message: 'Another worker already has this Iqama number.' };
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
      },
    });
  }

  private toBody(exception: unknown): ErrorBody {
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const response = exception.getResponse();
      let message = exception.message;
      let fields: Record<string, string> | undefined;
      let code: string | undefined;
      if (typeof response === 'object' && response !== null) {
        const r = response as Record<string, unknown>;
        if (typeof r.message === 'string') message = r.message;
        else if (Array.isArray(r.message)) message = String(r.message[0] ?? message);
        if (r.fields && typeof r.fields === 'object') fields = r.fields as Record<string, string>;
        if (typeof r.code === 'string') code = r.code;
      }
      if (status >= 500) this.logger.error(message, exception.stack);
      return { status, code, message, fields };
    }

    if (isPrismaKnownError(exception)) {
      if (exception.code === 'P2002') {
        const hit = uniqueViolation(exception.meta);
        return hit
          ? { status: 409, code: 'CONFLICT', message: hit.message, fields: { [hit.field]: hit.message } }
          : { status: 409, code: 'CONFLICT', message: 'Already exists.' };
      }
      if (exception.code === 'P2025') {
        return { status: 404, code: 'NOT_FOUND', message: 'Not found.' };
      }
    }

    const err = exception as Error;
    this.logger.error(err?.message ?? String(exception), err?.stack);
    return { status: HttpStatus.INTERNAL_SERVER_ERROR, message: GENERIC_500 };
  }
}

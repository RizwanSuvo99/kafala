import { CallHandler, ExecutionContext, HttpException, Injectable, Logger, NestInterceptor } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Observable, tap } from 'rxjs';

/** The URL without its query string: search terms (names, Iqama and passport numbers) never reach the log. */
export const pathOnly = (url: string): string => url.split('?')[0];

@Injectable()
export class RequestLogInterceptor implements NestInterceptor {
  private readonly logger = new Logger('HTTP');

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const http = context.switchToHttp();
    const req = http.getRequest<Request & { user?: { id?: string } }>();
    const res = http.getResponse<Response>();
    const started = Date.now();
    const log = (status: number) =>
      this.logger.log(
        `${req.method} ${pathOnly(req.originalUrl)} ${status} ${Date.now() - started}ms user=${req.user?.id ?? '-'}`,
      );
    return next.handle().pipe(
      tap({
        next: () => log(res.statusCode),
        error: (err: unknown) => log(err instanceof HttpException ? err.getStatus() : 500),
      }),
    );
  }
}

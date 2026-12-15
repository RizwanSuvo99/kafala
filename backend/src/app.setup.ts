import { BadRequestException, VersioningType, ValidationPipe, type INestApplication, type ValidationError } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import express from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { validateEnv, type Env } from './config/env.js';
import type { AccessClaims } from './auth/auth-user.js';
import { SESSION_ENDED } from './auth/token.service.js';

export const PHOTO_MAX_BYTES = 150 * 1024;
export const IMPORT_MAX_BYTES = 20 * 1024 * 1024;

function firstMessages(errors: ValidationError[], prefix = ''): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const e of errors) {
    const path = prefix ? `${prefix}.${e.property}` : e.property;
    if (e.constraints) fields[path] = Object.values(e.constraints)[0];
    if (e.children?.length) Object.assign(fields, firstMessages(e.children, path));
  }
  return fields;
}

/** Shared by main.ts and the e2e helper so tests run the real pipeline. */
export function configureApp(app: INestApplication): void {
  const config = app.get<ConfigService<Env, true>>(ConfigService);

  // Read at app-creation time (like the throttle limits) so tests can set it per app;
  // ConfigModule's validated snapshot is taken once per process.
  const trustProxy = validateEnv(process.env).TRUST_PROXY;
  if (trustProxy > 0) {
    // Behind Nginx: take req.ip from X-Forwarded-For, trusting exactly this many hops (throttling, audit IPs).
    (app as NestExpressApplication).set('trust proxy', trustProxy);
  }

  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.use(helmet());
  app.use(cookieParser());
  // Photo upload: raw image bytes, 150 KB max, on this route only. Errors are rendered as the API envelope
  // here because body-parser failures happen before Nest's exception filter.
  const rawImage = express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: PHOTO_MAX_BYTES });
  app.use('/api/v1/workers/:idOrCode/photo', (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.method !== 'PUT') return next();
    rawImage(req, res, (err?: unknown) => {
      if (!err) return next();
      const tooLarge = (err as { type?: string }).type === 'entity.too.large';
      const status = tooLarge ? 413 : 400;
      res.status(status).json({
        error: {
          status,
          code: tooLarge ? 'PAYLOAD_TOO_LARGE' : 'BAD_REQUEST',
          message: tooLarge ? 'The photo is too large.' : 'Upload a JPEG, PNG or WebP image.',
        },
      });
    });
  });
  // Backup import: JSON up to 20 MB (photos inline), on this route only; everywhere else Nest's default
  // JSON limit applies. Registered before Nest's own parser, which then skips the already-parsed body.
  // Parsing 20 MB happens before the guards, so the access token is verified first (same JwtService, secret
  // and claims as JwtAuthGuard) and anonymous callers get 401 without the body being read. The guards still
  // run afterwards (active user, token_version, admin:import permission).
  const importJson = express.json({ limit: IMPORT_MAX_BYTES });
  const jwt = app.get(JwtService, { strict: false });
  app.use('/api/v1/admin/import', (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.method !== 'POST') return next();
    const [scheme, token] = (req.headers.authorization ?? '').split(' ');
    const verified = scheme === 'Bearer' && token ? jwt.verifyAsync<AccessClaims>(token).then(() => true, () => false) : Promise.resolve(false);
    void verified.then((ok) => {
      if (!ok) {
        res.status(401).json({ error: { status: 401, code: 'UNAUTHORIZED', message: SESSION_ENDED } });
        return;
      }
      importJson(req, res, (err?: unknown) => {
        if (!err) return next();
        const tooLarge = (err as { type?: string }).type === 'entity.too.large';
        const status = tooLarge ? 413 : 400;
        res.status(status).json({
          error: {
            status,
            code: tooLarge ? 'PAYLOAD_TOO_LARGE' : 'BAD_REQUEST',
            message: tooLarge ? 'The file is too large.' : 'This is not a supported backup file.',
          },
        });
      });
    });
  });
  app.enableCors({
    origin: config
      .get('CORS_ORIGINS', { infer: true })
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean),
    credentials: true,
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      exceptionFactory: (errors) =>
        new BadRequestException({ message: 'Please correct the highlighted fields.', fields: firstMessages(errors) }),
    }),
  );

  const nodeEnv = config.get('NODE_ENV', { infer: true });
  if (!(nodeEnv === 'production' && config.get('SWAGGER', { infer: true }) !== 'true')) {
    const doc = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('Kafala API').setVersion('1').addBearerAuth().build(),
    );
    SwaggerModule.setup('api/docs', app, doc);
  }
}

import { BadRequestException, VersioningType, ValidationPipe, type INestApplication, type ValidationError } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { validateEnv, type Env } from './config/env.js';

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

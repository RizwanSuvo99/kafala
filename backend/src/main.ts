import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { AppModule } from './app.module.js';
import { configureApp } from './app.setup.js';
import type { Env } from './config/env.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  configureApp(app);
  const config = app.get<ConfigService<Env, true>>(ConfigService);
  const port = config.get('PORT', { infer: true });
  // HOST defaults to 127.0.0.1 in production (validateEnv); unset elsewhere = every interface, as before.
  const host = config.get('HOST', { infer: true });
  await (host ? app.listen(port, host) : app.listen(port));
}
await bootstrap();

import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';

export interface TestAppOptions {
  /** Requests allowed per minute per client (default: effectively unlimited). */
  throttleLimit?: number;
}

/** Builds the app exactly like main.ts does (same configureApp), against the test database. */
export async function createTestApp(options: TestAppOptions = {}): Promise<INestApplication> {
  process.env.THROTTLE_LIMIT = String(options.throttleLimit ?? 100000);
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  return app;
}

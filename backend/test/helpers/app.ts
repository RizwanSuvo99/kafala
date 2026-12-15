import { Test } from '@nestjs/testing';
import type { INestApplication, Type } from '@nestjs/common';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { CLOCK, type Clock } from '../../src/common/clock.js';

export interface TestAppOptions {
  /** Requests allowed per minute per client (default: effectively unlimited). */
  throttleLimit?: number;
  /** Per-minute limit on login / change-password (default: effectively unlimited). */
  loginThrottleLimit?: number;
  /** Replaces the injected CLOCK (e.g. a FakeClock to advance time). */
  clock?: Clock;
  /** Extra controllers mounted next to AppModule (test-only probe routes). */
  controllers?: Type<unknown>[];
  /** Provider overrides (e.g. a capturing MAILER). */
  overrides?: { provide: unknown; useValue: unknown }[];
}

/** Builds the app exactly like main.ts does (same configureApp), against the test database. */
export async function createTestApp(
  options: TestAppOptions = {},
): Promise<INestApplication> {
  process.env.THROTTLE_LIMIT = String(options.throttleLimit ?? 100000);
  process.env.LOGIN_THROTTLE_LIMIT = String(
    options.loginThrottleLimit ?? 100000,
  );
  let builder = Test.createTestingModule({
    imports: [AppModule],
    controllers: options.controllers ?? [],
  });
  if (options.clock)
    builder = builder.overrideProvider(CLOCK).useValue(options.clock);
  for (const o of options.overrides ?? [])
    builder = builder.overrideProvider(o.provide).useValue(o.useValue);
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  return app;
}

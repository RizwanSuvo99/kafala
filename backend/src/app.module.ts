import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { validateEnv } from './config/env.js';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter.js';
import { RequestLogInterceptor } from './common/interceptors/request-log.interceptor.js';
import { DatabaseModule } from './database/database.module.js';
import { HealthModule } from './health/health.module.js';
import { FinanceModule } from './finance/finance.module.js';
import { AuthModule } from './auth/auth.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: (c) => validateEnv(c) as unknown as Record<string, unknown> }),
    ThrottlerModule.forRootAsync({
      // Read at app-creation time (not import time) so tests can set THROTTLE_LIMIT per app.
      useFactory: () => [{ ttl: 60_000, limit: validateEnv(process.env).THROTTLE_LIMIT }],
    }),
    DatabaseModule,
    HealthModule,
    FinanceModule,
    AuthModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_INTERCEPTOR, useClass: RequestLogInterceptor },
  ],
})
export class AppModule {}

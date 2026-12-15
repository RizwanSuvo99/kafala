import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, Reflector } from '@nestjs/core';
import { AUTH_RATE_LIMIT, REFRESH_RATE_LIMIT } from './common/decorators/public.decorator.js';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { validateEnv } from './config/env.js';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter.js';
import { RequestLogInterceptor } from './common/interceptors/request-log.interceptor.js';
import { DatabaseModule } from './database/database.module.js';
import { HealthModule } from './health/health.module.js';
import { FinanceModule } from './finance/finance.module.js';
import { AuthModule } from './auth/auth.module.js';
import { RolesModule } from './roles/roles.module.js';
import { AuditModule } from './audit/audit.module.js';
import { UsersModule } from './users/users.module.js';
import { CompanyModule } from './company/company.module.js';
import { SettingsModule } from './settings/settings.module.js';
import { NationalitiesModule } from './nationalities/nationalities.module.js';
import { WorkersModule } from './workers/workers.module.js';
import { ExpensesModule } from './expenses/expenses.module.js';
import { PaymentsModule } from './payments/payments.module.js';
import { DashboardModule } from './dashboard/dashboard.module.js';
import { ReportsModule } from './reports/reports.module.js';
import { AdminModule } from './admin/admin.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: (c) => validateEnv(c) as unknown as Record<string, unknown> }),
    ThrottlerModule.forRootAsync({
      // Read at app-creation time (not import time) so tests can set THROTTLE_LIMIT per app.
      useFactory: () => {
        const env = validateEnv(process.env);
        const reflector = new Reflector();
        return [
          { name: 'default', ttl: 60_000, limit: env.THROTTLE_LIMIT },
          // Strict limit, only on routes marked @AuthRateLimit() (login, change-password).
          {
            name: 'auth',
            ttl: 60_000,
            limit: env.LOGIN_THROTTLE_LIMIT,
            skipIf: (ctx) => !reflector.get<boolean>(AUTH_RATE_LIMIT, ctx.getHandler()),
          },
          // Only on POST /auth/refresh (@RefreshRateLimit(), which also skips 'default'): more generous than default.
          {
            name: 'refresh',
            ttl: 60_000,
            limit: env.THROTTLE_LIMIT * 3,
            skipIf: (ctx) => !reflector.get<boolean>(REFRESH_RATE_LIMIT, ctx.getHandler()),
          },
        ];
      },
    }),
    DatabaseModule,
    HealthModule,
    FinanceModule,
    AuthModule,
    RolesModule,
    AuditModule,
    UsersModule,
    SettingsModule,
    CompanyModule,
    NationalitiesModule,
    WorkersModule,
    PaymentsModule,
    ExpensesModule,
    DashboardModule,
    ReportsModule,
    AdminModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_INTERCEPTOR, useClass: RequestLogInterceptor },
  ],
})
export class AppModule {}

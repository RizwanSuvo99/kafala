import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { CLOCK, systemClock } from '../common/clock.js';
import { PermissionsGuard } from '../common/guards/permissions.guard.js';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import type { Env } from '../config/env.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { createMailer, MAILER } from './mailer.js';
import { PasswordResetService } from './password-reset.service.js';
import { PasswordService } from './password.service.js';
import { TokenService } from './token.service.js';

@Module({
  imports: [
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => {
        const ttl = config.get('JWT_ACCESS_TTL', { infer: true });
        return {
          secret: config.get('JWT_ACCESS_SECRET', { infer: true }),
          signOptions: {
            algorithm: 'HS256',
            // A bare number means seconds (a digit-only string would mean milliseconds to jsonwebtoken).
            expiresIn: (/^\d+$/.test(ttl) ? Number(ttl) : ttl) as number,
          },
          verifyOptions: { algorithms: ['HS256'] },
        };
      },
    }),
  ],
  controllers: [AuthController],
  providers: [
    { provide: CLOCK, useValue: systemClock },
    PasswordService,
    TokenService,
    AuthService,
    PasswordResetService,
    {
      provide: MAILER,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        createMailer({
          NODE_ENV: config.get('NODE_ENV', { infer: true }),
          SMTP_URL: config.get('SMTP_URL', { infer: true }),
          MAIL_FROM: config.get('MAIL_FROM', { infer: true }),
        }),
    },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    // Must stay AFTER JwtAuthGuard: it reads req.user.permissions that guard attaches.
    { provide: APP_GUARD, useClass: PermissionsGuard },
  ],
  exports: [AuthService, PasswordResetService, PasswordService, TokenService, CLOCK],
})
export class AuthModule {}

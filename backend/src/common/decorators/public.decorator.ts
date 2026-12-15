import { applyDecorators, SetMetadata } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';

export const IS_PUBLIC = 'auth:isPublic';
/** Skips the global JwtAuthGuard (no access token required). */
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const ALLOW_WHILE_PASSWORD_CHANGE = 'auth:allowWhilePasswordChange';
/** Lets a user whose `mustChangePassword` is set reach this route (otherwise 403 PASSWORD_CHANGE_REQUIRED). */
export const AllowWhilePasswordChangeRequired = () =>
  SetMetadata(ALLOW_WHILE_PASSWORD_CHANGE, true);

export const AUTH_RATE_LIMIT = 'auth:strictRateLimit';
/** Also applies the strict 'auth' throttler (LOGIN_THROTTLE_LIMIT per minute, default 5) to this route. */
export const AuthRateLimit = () => SetMetadata(AUTH_RATE_LIMIT, true);

export const REFRESH_RATE_LIMIT = 'auth:refreshRateLimit';
/**
 * POST /auth/refresh: the 'refresh' throttler (3 x THROTTLE_LIMIT per minute) instead of the default one. Every open
 * tab refreshes, so the default limit could end sessions for many users behind one shared IP.
 */
export const RefreshRateLimit = () =>
  applyDecorators(SetMetadata(REFRESH_RATE_LIMIT, true), SkipThrottle({ default: true }));

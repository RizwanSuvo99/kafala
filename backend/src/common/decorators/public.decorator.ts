import { SetMetadata } from '@nestjs/common';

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

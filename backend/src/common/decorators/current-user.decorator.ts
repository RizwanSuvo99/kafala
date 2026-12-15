import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthUser } from '../../auth/auth-user.js';

export type AuthedRequest = Request & {
  user?: AuthUser;
  /** The `tv` claim of the access token that authenticated this request. */
  tokenVersion?: number;
};

/** The AuthUser that JwtAuthGuard attached to the request. */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthUser =>
    ctx.switchToHttp().getRequest<AuthedRequest>().user!,
);

import {
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { AccessClaims } from '../../auth/auth-user.js';
import { AuthService } from '../../auth/auth.service.js';
import { SESSION_ENDED } from '../../auth/token.service.js';
import type { AuthedRequest } from '../decorators/current-user.decorator.js';
import {
  ALLOW_WHILE_PASSWORD_CHANGE,
  IS_PUBLIC,
} from '../decorators/public.decorator.js';

export const PASSWORD_CHANGE_REQUIRED = 'PASSWORD_CHANGE_REQUIRED';

/**
 * Global guard. Validates the Bearer access JWT, then checks against the database that the user is
 * ACTIVE and that `tv` equals token_version, so disabling a user or "log out everywhere" applies on
 * the very next request. Attaches the AuthUser (with permissions) to the request.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(JwtService) private readonly jwt: JwtService,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets))
      return true;

    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const [scheme, token] = (req.headers.authorization ?? '').split(' ');
    if (scheme !== 'Bearer' || !token)
      throw new UnauthorizedException(SESSION_ENDED);

    let claims: AccessClaims;
    try {
      claims = await this.jwt.verifyAsync<AccessClaims>(token);
    } catch {
      throw new UnauthorizedException(SESSION_ENDED);
    }
    const loaded = await this.auth.loadAuthUser(claims.sub);
    if (
      !loaded ||
      loaded.status !== 'ACTIVE' ||
      loaded.tokenVersion !== claims.tv
    ) {
      throw new UnauthorizedException(SESSION_ENDED);
    }
    if (
      loaded.user.mustChangePassword &&
      !this.reflector.getAllAndOverride<boolean>(
        ALLOW_WHILE_PASSWORD_CHANGE,
        targets,
      )
    ) {
      throw new ForbiddenException({
        code: PASSWORD_CHANGE_REQUIRED,
        message: 'Change your password to continue.',
      });
    }
    req.user = loaded.user;
    req.tokenVersion = claims.tv;
    return true;
  }
}

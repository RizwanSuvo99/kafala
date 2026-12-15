import {
  ForbiddenException,
  Inject,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Permission } from '../../roles/permissions.js';
import type { AuthedRequest } from '../decorators/current-user.decorator.js';
import { IS_PUBLIC } from '../decorators/public.decorator.js';
import { REQUIRE_PERMISSIONS } from '../decorators/require-permissions.decorator.js';

/**
 * Global guard, registered AFTER JwtAuthGuard. Uses the permissions JwtAuthGuard already loaded onto
 * req.user (one query per request). No @RequirePermissions metadata means any authenticated user passes.
 */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets))
      return true;
    const required = this.reflector.getAllAndMerge<Permission[]>(
      REQUIRE_PERMISSIONS,
      targets,
    );
    if (!required || required.length === 0) return true;
    const held = ctx.switchToHttp().getRequest<AuthedRequest>().user
      ?.permissions;
    if (!held || !required.every((p) => held.includes(p))) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'You do not have permission to do this.',
      });
    }
    return true;
  }
}

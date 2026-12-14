import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC, Public } from '../decorators/public.decorator.js';
import { RequirePermissions } from '../decorators/require-permissions.decorator.js';
import { ROLE_GRANTS, type RoleKey } from '../../roles/permissions.js';
import { PermissionsGuard } from './permissions.guard.js';

class Plain {
  open() {}
  @RequirePermissions('workers:create')
  createWorker() {}
  @RequirePermissions('expenses:create')
  createExpense() {}
  @RequirePermissions('expenses:delete')
  deleteExpense() {}
  @Public()
  @RequirePermissions('users:manage')
  publicRoute() {}
}

@RequirePermissions('workers:read')
class Guarded {
  @RequirePermissions('workers:create')
  both() {}
}

function ctx(cls: new () => object, method: string, role: RoleKey | null): ExecutionContext {
  const user = role ? { permissions: ROLE_GRANTS[role] } : undefined;
  return {
    getHandler: () => (cls.prototype as Record<string, () => void>)[method],
    getClass: () => cls,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

describe('PermissionsGuard', () => {
  const guard = new PermissionsGuard(new Reflector());

  it('allows a handler with no decorator for any authenticated user', () => {
    expect(guard.canActivate(ctx(Plain, 'open', 'viewer'))).toBe(true);
  });
  it('denies viewer on workers:create with the exact message and code', () => {
    const run = () => guard.canActivate(ctx(Plain, 'createWorker', 'viewer'));
    expect(run).toThrow(ForbiddenException);
    let response: unknown;
    try {
      run();
    } catch (e) {
      response = (e as ForbiddenException).getResponse();
    }
    expect(response).toEqual({
      code: 'FORBIDDEN',
      message: 'You do not have permission to do this.',
    });
  });
  it('allows hr on expenses:create', () => {
    expect(guard.canActivate(ctx(Plain, 'createExpense', 'hr'))).toBe(true);
  });
  it('denies hr on expenses:delete', () => {
    expect(() => guard.canActivate(ctx(Plain, 'deleteExpense', 'hr'))).toThrow(ForbiddenException);
  });
  it('skips @Public() routes', () => {
    expect(new Reflector().get(IS_PUBLIC, ctx(Plain, 'publicRoute', null).getHandler())).toBe(true);
    expect(guard.canActivate(ctx(Plain, 'publicRoute', null))).toBe(true);
  });
  it('merges class and handler permissions (all required)', () => {
    expect(guard.canActivate(ctx(Guarded, 'both', 'hr'))).toBe(true);
    expect(() => guard.canActivate(ctx(Guarded, 'both', 'viewer'))).toThrow(ForbiddenException);
  });
});

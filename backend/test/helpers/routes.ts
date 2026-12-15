import type { Permission } from '../../src/roles/permissions.js';

export type RouteAccess = Permission | 'any' | 'public';
export type HttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete';

export interface RouteSpec {
  method: HttpMethod;
  /** Path as Express reports it, without the /api/v1 prefix. */
  path: string;
  /** A permission key, 'any' (every signed-in user) or 'public' (no token needed). */
  permission: RouteAccess;
  /** The request must come from a fresh login (the call invalidates the caller's own token). */
  freshLogin?: boolean;
}

/** Every HTTP route of the API (spec section 6). The RBAC matrix test fails if the router has a route not listed here. */
export const ROUTES: RouteSpec[] = [
  // auth
  { method: 'post', path: '/auth/login', permission: 'public' },
  { method: 'post', path: '/auth/refresh', permission: 'public' },
  { method: 'post', path: '/auth/logout', permission: 'public' },
  { method: 'post', path: '/auth/logout-all', permission: 'any', freshLogin: true },
  { method: 'get', path: '/auth/me', permission: 'any' },
  { method: 'patch', path: '/auth/me/preferences', permission: 'any' },
  { method: 'post', path: '/auth/change-password', permission: 'any', freshLogin: true },
  { method: 'get', path: '/auth/forgot-password', permission: 'public' },
  { method: 'post', path: '/auth/forgot-password', permission: 'public' },
  { method: 'post', path: '/auth/reset-password', permission: 'public' },
  // users and roles
  { method: 'get', path: '/users', permission: 'users:manage' },
  { method: 'post', path: '/users', permission: 'users:manage' },
  { method: 'patch', path: '/users/:id', permission: 'users:manage' },
  { method: 'patch', path: '/users/:id/status', permission: 'users:manage' },
  { method: 'post', path: '/users/:id/reset-password-link', permission: 'users:manage' },
  { method: 'get', path: '/roles', permission: 'users:manage' },
  // audit
  { method: 'get', path: '/audit', permission: 'audit:read' },
  // company, settings, nationalities (reference data: every role holds company:read)
  { method: 'get', path: '/company', permission: 'company:read' },
  { method: 'patch', path: '/company', permission: 'company:update' },
  { method: 'get', path: '/settings', permission: 'any' },
  { method: 'get', path: '/nationalities', permission: 'any' },
  // workers
  { method: 'get', path: '/workers', permission: 'workers:read' },
  { method: 'post', path: '/workers', permission: 'workers:create' },
  { method: 'get', path: '/workers/:idOrCode', permission: 'workers:read' },
  { method: 'get', path: '/workers/:idOrCode/activity', permission: 'workers:read' },
  { method: 'patch', path: '/workers/:idOrCode', permission: 'workers:update' },
  { method: 'patch', path: '/workers/:idOrCode/amount', permission: 'workers:update-amount' },
  { method: 'post', path: '/workers/:idOrCode/archive', permission: 'workers:archive' },
  { method: 'post', path: '/workers/:idOrCode/restore', permission: 'workers:restore' },
  { method: 'get', path: '/workers/:idOrCode/photo', permission: 'workers:read' },
  { method: 'put', path: '/workers/:idOrCode/photo', permission: 'workers:update' },
  { method: 'delete', path: '/workers/:idOrCode/photo', permission: 'workers:update' },
  // payments
  { method: 'get', path: '/payments', permission: 'payments:read' },
  { method: 'get', path: '/payments/:idOrCode', permission: 'payments:read' },
  { method: 'post', path: '/payments', permission: 'payments:create' },
  { method: 'patch', path: '/payments/:idOrCode', permission: 'payments:update' },
  { method: 'post', path: '/payments/:idOrCode/void', permission: 'payments:void' },
  // expenses
  { method: 'get', path: '/expenses', permission: 'expenses:read' },
  { method: 'get', path: '/expenses/:idOrCode', permission: 'expenses:read' },
  { method: 'post', path: '/expenses', permission: 'expenses:create' },
  { method: 'patch', path: '/expenses/:idOrCode', permission: 'expenses:update' },
  { method: 'delete', path: '/expenses/:idOrCode', permission: 'expenses:delete' },
  // dashboard and reports
  { method: 'get', path: '/dashboard', permission: 'dashboard:read' },
  { method: 'get', path: '/reports/summary', permission: 'reports:read' },
  { method: 'get', path: '/reports/export-data', permission: 'reports:export' },
  // admin
  { method: 'get', path: '/admin/backup', permission: 'admin:backup' },
  { method: 'post', path: '/admin/import', permission: 'admin:import' },
  { method: 'post', path: '/admin/sample-reset', permission: 'admin:sample-reset' },
  // health
  { method: 'get', path: '/health', permission: 'public' },
];

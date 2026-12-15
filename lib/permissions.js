// Permission keys mirrored from backend/src/roles/permissions.ts (spec §6). Keep the two lists in sync.

export const PERMS = Object.freeze({
  WORKERS_READ: 'workers:read',
  PAYMENTS_READ: 'payments:read',
  EXPENSES_READ: 'expenses:read',
  DASHBOARD_READ: 'dashboard:read',
  REPORTS_READ: 'reports:read',
  REPORTS_EXPORT: 'reports:export',
  COMPANY_READ: 'company:read',
  WORKERS_CREATE: 'workers:create',
  WORKERS_UPDATE: 'workers:update',
  WORKERS_ARCHIVE: 'workers:archive',
  WORKERS_RESTORE: 'workers:restore',
  WORKERS_VERIFY: 'workers:verify',
  WORKERS_UPDATE_AMOUNT: 'workers:update-amount',
  PAYMENTS_CREATE: 'payments:create',
  PAYMENTS_UPDATE: 'payments:update',
  PAYMENTS_VOID: 'payments:void',
  EXPENSES_CREATE: 'expenses:create',
  EXPENSES_UPDATE: 'expenses:update',
  EXPENSES_DELETE: 'expenses:delete',
  USERS_MANAGE: 'users:manage',
  COMPANY_UPDATE: 'company:update',
  AUDIT_READ: 'audit:read',
  ADMIN_BACKUP: 'admin:backup',
  ADMIN_IMPORT: 'admin:import',
  ADMIN_SAMPLE_RESET: 'admin:sample-reset',
});

/** True when the signed-in user (from /auth/me or a session) holds `perm`. */
export function can(user, perm) {
  return Boolean(user && Array.isArray(user.permissions) && user.permissions.includes(perm));
}

/** English role labels (translated with t() in the UI), keyed by the backend role key. */
export const ROLE_LABELS = Object.freeze({ admin: 'Administrator', hr: 'HR', finance: 'Finance', viewer: 'Viewer' });

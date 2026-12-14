/** Permission keys and the role grant table (spec section 6). Seeded into the database; not editable in the UI. */
export const PERMISSIONS = [
  'workers:read',
  'payments:read',
  'expenses:read',
  'dashboard:read',
  'reports:read',
  'reports:export',
  'company:read',
  'workers:create',
  'workers:update',
  'workers:archive',
  'workers:restore',
  'workers:verify',
  'workers:update-amount',
  'payments:create',
  'payments:update',
  'payments:void',
  'expenses:create',
  'expenses:update',
  'expenses:delete',
  'users:manage',
  'company:update',
  'audit:read',
  'admin:backup',
  'admin:import',
  'admin:sample-reset',
] as const;

export type Permission = (typeof PERMISSIONS)[number];
export type RoleKey = 'admin' | 'hr' | 'finance' | 'viewer';

export const ROLE_KEYS: RoleKey[] = ['admin', 'hr', 'finance', 'viewer'];

export const ROLE_NAMES: Record<RoleKey, string> = {
  admin: 'Admin',
  hr: 'HR',
  finance: 'Finance',
  viewer: 'Viewer',
};

const READ: Permission[] = [
  'workers:read',
  'payments:read',
  'expenses:read',
  'dashboard:read',
  'reports:read',
  'reports:export',
  'company:read',
];

export const ROLE_GRANTS: Record<RoleKey, Permission[]> = {
  admin: [...PERMISSIONS],
  hr: [...READ, 'workers:create', 'workers:update', 'expenses:create', 'expenses:update'],
  finance: [
    ...READ,
    'workers:update-amount',
    'payments:create',
    'payments:update',
    'payments:void',
    'expenses:create',
    'expenses:update',
    'expenses:delete',
  ],
  viewer: [...READ],
};

export const PERMISSION_DESCRIPTIONS: Record<Permission, string> = {
  'workers:read': 'View workers',
  'payments:read': 'View payments',
  'expenses:read': 'View expenses',
  'dashboard:read': 'View the dashboard',
  'reports:read': 'View reports',
  'reports:export': 'Export reports',
  'company:read': 'View company details',
  'workers:create': 'Add workers',
  'workers:update': 'Edit worker identity, Iqama, employment, Kafala status and photo',
  'workers:archive': 'Archive workers',
  'workers:restore': 'Restore archived workers',
  'workers:verify': 'Mark a worker record as verified by admin',
  'workers:update-amount': 'Edit the future Kafala amount',
  'payments:create': 'Record payments',
  'payments:update': 'Edit payments',
  'payments:void': 'Void payments',
  'expenses:create': 'Add expenses',
  'expenses:update': 'Edit expenses',
  'expenses:delete': 'Delete expenses',
  'users:manage': 'Manage users',
  'company:update': 'Edit company details',
  'audit:read': 'View the audit log',
  'admin:backup': 'Create and download backups',
  'admin:import': 'Import data',
  'admin:sample-reset': 'Reset sample data',
};

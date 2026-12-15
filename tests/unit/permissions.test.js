import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PERMS, can } from '@/lib/permissions.js';

describe('permissions', () => {
  it('PERMS mirrors backend/src/roles/permissions.ts exactly', () => {
    const src = readFileSync(resolve(process.cwd(), 'backend/src/roles/permissions.ts'), 'utf8');
    const block = src.split('export const PERMISSIONS = [')[1].split('] as const')[0];
    const backend = [...block.matchAll(/'([^']+)'/g)].map((m) => m[1]);
    expect(Object.values(PERMS).sort()).toEqual([...backend].sort());
  });

  it('can() checks the user permission list', () => {
    const user = { permissions: [PERMS.WORKERS_READ] };
    expect(can(user, PERMS.WORKERS_READ)).toBe(true);
    expect(can(user, PERMS.USERS_MANAGE)).toBe(false);
    expect(can(null, PERMS.WORKERS_READ)).toBe(false);
  });
});

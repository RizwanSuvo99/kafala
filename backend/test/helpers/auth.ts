import type { INestApplication } from '@nestjs/common';
import argon2 from 'argon2';
import request from 'supertest';
import { seedReference } from '../../prisma/seed.js';
import { PrismaService } from '../../src/database/prisma.service.js';
import type { RoleKey } from '../../src/roles/permissions.js';
import type { AuthUser } from '../../src/auth/auth-user.js';

/** Password used by every helper-created user. */
export const TEST_PASSWORD = 'Test-passw0rd-123';

let cachedHash: string | undefined;

/** Ensures `<role>@test.local` exists (active, no forced password change) and returns its id. */
export async function ensureUser(
  app: INestApplication,
  role: RoleKey,
  overrides: {
    email?: string;
    mustChangePassword?: boolean;
    status?: 'ACTIVE' | 'DISABLED';
  } = {},
): Promise<string> {
  const prisma = app.get(PrismaService);
  if ((await prisma.role.count()) === 0) await seedReference(prisma);
  const roleRow = await prisma.role.findUniqueOrThrow({ where: { key: role } });
  cachedHash ??= await argon2.hash(TEST_PASSWORD, { type: argon2.argon2id });
  const email = overrides.email ?? `${role}@test.local`;
  const user = await prisma.user.upsert({
    where: { email },
    update: {},
    create: {
      email,
      fullName: `Test ${role}`,
      passwordHash: cachedHash,
      roleId: roleRow.id,
      mustChangePassword: overrides.mustChangePassword ?? false,
      status: overrides.status ?? 'ACTIVE',
    },
  });
  return user.id;
}

/** Extracts the `kafala_rt=...` pair from a response's Set-Cookie headers ('' when absent). */
export function refreshCookie(res: request.Response): string {
  const raw = res.headers['set-cookie'] as unknown as
    string[] | string | undefined;
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const hit = list.find((c) => c.startsWith('kafala_rt='));
  return hit ? hit.split(';')[0] : '';
}

/** Logs in as `<role>@test.local` (creating it if missing). */
export async function loginAs(
  app: INestApplication,
  role: RoleKey,
): Promise<{ token: string; cookie: string; user: AuthUser }> {
  await ensureUser(app, role);
  const res = await request(app.getHttpServer())
    .post('/api/v1/auth/login')
    .send({ email: `${role}@test.local`, password: TEST_PASSWORD });
  if (res.status !== 200)
    throw new Error(
      `loginAs(${role}) failed: ${res.status} ${JSON.stringify(res.body)}`,
    );
  return {
    token: res.body.data.accessToken,
    cookie: refreshCookie(res),
    user: res.body.data.user,
  };
}

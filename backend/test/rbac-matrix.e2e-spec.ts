import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp } from './helpers/app.js';
import { loginAs } from './helpers/auth.js';
import { createTestPrisma, resetDb } from './helpers/db.js';
import { ROUTES, type RouteSpec } from './helpers/routes.js';
import { ROLE_GRANTS, ROLE_KEYS, type RoleKey } from '../src/roles/permissions.js';

// Sample reset answers 403 when the server flag is off, even for admin. Turn it on so the matrix
// sees only the permission decision (the flag-off 403 is covered in admin.e2e-spec.ts).
process.env.ALLOW_SAMPLE_RESET = 'true';

const ID = '00000000-0000-0000-0000-000000000000';
const PREFIX = '/api/v1';
const PERMISSION_DENIED = 'You do not have permission to do this.';

const concrete = (path: string) => path.replace(/:\w+/g, ID);
const key = (r: Pick<RouteSpec, 'method' | 'path'>) => `${r.method.toUpperCase()} ${r.path}`;

/** A minimal request that passes the guards but fails body validation / lookup, so no field-level 403 can occur. */
function send(app: INestApplication, r: RouteSpec, token?: string): request.Test {
  const http = request(app.getHttpServer());
  let t = http[r.method](`${PREFIX}${concrete(r.path)}`).set('X-Requested-With', 'kafala');
  if (token) t = t.set('Authorization', `Bearer ${token}`);
  return r.method === 'get' || r.method === 'delete' ? t : t.send({});
}

/** Every route registered on the Express router, as "METHOD /path" without the version prefix. */
function registeredRoutes(app: INestApplication): string[] {
  const root = app.getHttpAdapter().getInstance() as {
    router?: { stack: unknown[] };
    _router?: { stack: unknown[] };
  };
  const stack = (root.router ?? root._router)?.stack as
    | { route?: { path: string; methods: Record<string, boolean> } }[]
    | undefined;
  if (!stack) throw new Error('Cannot read the Express router stack');
  const out: string[] = [];
  for (const layer of stack) {
    if (!layer.route) continue;
    // Swagger UI assets (non-production only) are not API routes.
    if (layer.route.path.startsWith('/api/docs')) continue;
    for (const m of Object.keys(layer.route.methods))
      out.push(`${m.toUpperCase()} ${layer.route.path.replace(PREFIX, '')}`);
  }
  return out;
}

describe('RBAC matrix (e2e)', () => {
  let app: INestApplication;
  const tokens = {} as Record<RoleKey, string>;

  beforeAll(async () => {
    const p = createTestPrisma();
    await resetDb(p);
    await p.$disconnect();
    app = await createTestApp();
    for (const role of ROLE_KEYS) tokens[role] = (await loginAs(app, role)).token;
  });
  afterAll(async () => {
    await app.close();
  });

  it('lists every route the Nest router registers, and nothing stale', () => {
    const registered = registeredRoutes(app).sort();
    expect(registered.length).toBeGreaterThan(40);
    expect(ROUTES.map(key).sort()).toEqual(registered);
  });

  it('has no duplicate ROUTES entries and only known permissions', () => {
    expect(new Set(ROUTES.map(key)).size).toBe(ROUTES.length);
    const known = new Set(ROLE_GRANTS.admin as string[]);
    for (const r of ROUTES)
      if (r.permission !== 'any' && r.permission !== 'public')
        expect(known.has(r.permission), key(r)).toBe(true);
  });

  const protectedRoutes = ROUTES.filter((r) => r.permission !== 'public');
  // Routes that end the caller's own sessions (logout-all) run last so they cannot invalidate the shared tokens.
  const ordered = [...protectedRoutes].sort((a, b) => Number(!!a.freshLogin) - Number(!!b.freshLogin));
  const matrix = ordered.flatMap((r) => ROLE_KEYS.map((role) => [r, role] as const));
  const grants = (role: RoleKey) => ROLE_GRANTS[role] as readonly string[];

  it.each(matrix)('%o as %s', async (r, role) => {
    const token = r.freshLogin ? (await loginAs(app, role)).token : tokens[role];
    const res = await send(app, r, token);
    const allowed = r.permission === 'any' || grants(role).includes(r.permission);
    const label = `${role} ${key(r)} -> ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`;
    if (allowed) {
      expect(res.status, label).not.toBe(403);
      expect(res.status, label).not.toBe(401);
      expect(res.status, label).toBeLessThan(500);
    } else {
      expect(res.status, label).toBe(403);
      expect(res.body?.error?.message, label).toBe(PERMISSION_DENIED);
    }
  });

  it.each(protectedRoutes.map((r) => [key(r), r] as const))(
    'rejects an anonymous caller on %s with 401',
    async (_k, r) => {
      const res = await send(app, r);
      expect(res.status).toBe(401);
    },
  );

  it.each(ROUTES.filter((r) => r.permission === 'public').map((r) => [key(r), r] as const))(
    'serves public route %s without a token',
    async (_k, r) => {
      const res = await send(app, r);
      expect(res.status).not.toBe(403);
      expect(res.status).toBeLessThan(500);
      if (r.path !== '/auth/refresh') expect(res.status).not.toBe(401);
    },
  );
});

import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { ROLE_GRANTS } from '../src/roles/permissions.js';
import { loginAs } from './helpers/auth.js';
import { createTestApp } from './helpers/app.js';
import { createTestPrisma, resetDb } from './helpers/db.js';

describe('GET /roles (e2e)', () => {
  let app: INestApplication;
  beforeAll(async () => {
    const p = createTestPrisma();
    await resetDb(p);
    await p.$disconnect();
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
  });

  it('admin gets the roles in order with their permissions', async () => {
    const { token } = await loginAs(app, 'admin');
    const res = await request(app.getHttpServer()).get('/api/v1/roles').set('Authorization', `Bearer ${token}`).expect(200);
    expect(res.body.data.map((r: { key: string }) => r.key)).toEqual(['admin', 'hr', 'finance', 'viewer']);
    const hr = res.body.data[1];
    expect(hr.name).toBe('HR');
    expect([...hr.permissions].sort((a: string, b: string) => a.localeCompare(b))).toEqual([...ROLE_GRANTS.hr].sort((a, b) => a.localeCompare(b)));
  });

  it('hr is forbidden', async () => {
    const { token } = await loginAs(app, 'hr');
    const res = await request(app.getHttpServer()).get('/api/v1/roles').set('Authorization', `Bearer ${token}`).expect(403);
    expect(res.body.error.message).toBe('You do not have permission to do this.');
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('no token is 401', async () => {
    await request(app.getHttpServer()).get('/api/v1/roles').expect(401);
  });
});

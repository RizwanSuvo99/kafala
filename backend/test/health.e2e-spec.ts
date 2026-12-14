import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp } from './helpers/app.js';

describe('health and cross-cutting behaviour (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
  });

  it('GET /api/v1/health returns the ok envelope with db up', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/health').expect(200);
    expect(res.body).toEqual({ data: { status: 'ok', db: 'up' } });
  });

  it('unknown route returns the error envelope without a stack', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/nope').expect(404);
    expect(res.body.error.status).toBe(404);
    expect(res.body.error).not.toHaveProperty('stack');
    expect(res.body).not.toHaveProperty('stack');
  });

  it('sets security headers via helmet', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('serves swagger docs', async () => {
    await request(app.getHttpServer()).get('/api/docs').expect(200);
  });
});

describe('throttling (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp({ throttleLimit: 3 });
  });
  afterAll(async () => {
    await app.close();
  });

  it('returns 429 in the error envelope once the limit is exceeded', async () => {
    const server = app.getHttpServer();
    for (let i = 0; i < 3; i++) await request(server).get('/api/v1/health').expect(200);
    const res = await request(server).get('/api/v1/health').expect(429);
    expect(res.body.error.status).toBe(429);
  });
});

import { Logger, type INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp } from './helpers/app.js';
import { loginAs } from './helpers/auth.js';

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

  it('a JSON body over the default limit gets 413 with a fixed message, not a 500 (M2)', async () => {
    const errors = vi.spyOn(Logger.prototype, 'error');
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ email: 'a@b.c', password: 'x'.repeat(200 * 1024) }))
      .expect(413);
    expect(res.body).toEqual({ error: { status: 413, code: 'PAYLOAD_TOO_LARGE', message: 'The request is too large.' } });
    expect(errors).not.toHaveBeenCalled(); // a client error, not logged as a server failure
    errors.mockRestore();
  });

  it('malformed JSON gets 400 with a fixed message, not the parser text (M2)', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email": "a@b.c",')
      .expect(400);
    expect(res.body).toEqual({ error: { status: 400, code: 'BAD_REQUEST', message: 'The request body is not valid JSON.' } });
  });

  it('the request log has the path only, never the query string (M3)', async () => {
    const { token } = await loginAs(app, 'viewer');
    const lines: string[] = [];
    const spy = vi.spyOn(Logger.prototype, 'log').mockImplementation(function (this: unknown, msg: unknown) {
      lines.push(String(msg));
    });
    await request(app.getHttpServer())
      .get('/api/v1/workers?q=2412345678&page=1')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    spy.mockRestore();
    const hit = lines.filter((l) => l.startsWith('GET /api/v1/workers'));
    expect(hit).toHaveLength(1);
    expect(hit[0]).toMatch(/^GET \/api\/v1\/workers 200 \d+ms user=/);
    expect(lines.join('\n')).not.toContain('2412345678');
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

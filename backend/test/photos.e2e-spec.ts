import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { seedSample } from '../prisma/seed.js';
import { createTestApp } from './helpers/app.js';
import { loginAs } from './helpers/auth.js';
import { createTestPrisma, resetDb } from './helpers/db.js';
import { PrismaService } from '../src/database/prisma.service.js';

const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('fake-jpeg-body')]);
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('fake-png')]);

describe('Worker photos (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let admin: string;
  let hr: string;
  let viewer: string;
  let id: string;
  const api = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const url = () => `/api/v1/workers/${id}/photo`;
  const put = (body: Buffer, type = 'image/jpeg', t = admin) => api().put(url()).set(auth(t)).set('Content-Type', type).send(body);

  beforeAll(async () => {
    const p = createTestPrisma();
    await resetDb(p);
    await p.$disconnect();
    app = await createTestApp();
    prisma = app.get(PrismaService);
    admin = (await loginAs(app, 'admin')).token;
    hr = (await loginAs(app, 'hr')).token;
    viewer = (await loginAs(app, 'viewer')).token;
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE TABLE "public"."workers" RESTART IDENTITY CASCADE');
    await prisma.$executeRawUnsafe('ALTER SEQUENCE "public"."worker_code_seq" RESTART WITH 1');
    await seedSample(prisma, { today: '2026-12-15' });
    id = (await prisma.worker.findFirstOrThrow({ where: { archivedAt: null }, orderBy: { code: 'asc' } })).id;
  });

  it('stores a JPEG and streams the same bytes back with safe headers', async () => {
    await put(jpeg).expect(204);
    const res = await api().get(url()).set(auth(viewer)).buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    }).expect(200);
    expect(Buffer.compare(res.body as Buffer, jpeg)).toBe(0);
    expect(res.headers['content-type']).toBe('image/jpeg');
    expect(res.headers['cache-control']).toBe('private, max-age=86400');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('exposes photoUrl, bumps updated_at and audits without bytes', async () => {
    const before = await prisma.worker.findUniqueOrThrow({ where: { id } });
    await new Promise((r) => setTimeout(r, 20));
    await put(png, 'image/png').expect(204);
    const after = await prisma.worker.findUniqueOrThrow({ where: { id } });
    expect(after.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime());
    const w = await api().get(`/api/v1/workers/${id}`).set(auth(admin)).expect(200);
    expect(w.body.data.photoUrl).toBe(`/api/v1/workers/${id}/photo?v=${after.updatedAt.getTime()}`);
    const rows = await prisma.auditLog.findMany({ where: { action: 'worker.photo_updated', entityId: id } });
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows[0].changes)).not.toContain('fake-png');
  });

  it('rejects a PNG sent as image/jpeg, wrong types and empty bodies with 415', async () => {
    for (const res of [await put(png, 'image/jpeg'), await put(Buffer.from('GIF89a..'), 'image/gif'), await put(Buffer.alloc(0))]) {
      expect(res.status).toBe(415);
      expect(res.body.error.message).toBe('Upload a JPEG, PNG or WebP image.');
    }
    expect(await prisma.workerPhoto.count()).toBe(0);
  });

  it('rejects a 200 KB upload with 413', async () => {
    const big = Buffer.concat([jpeg, Buffer.alloc(200 * 1024)]);
    const res = await put(big).expect(413);
    expect(res.body.error).toMatchObject({ status: 413, code: 'PAYLOAD_TOO_LARGE', message: 'The photo is too large.' });
  });

  it('enforces permissions and authentication', async () => {
    await put(jpeg, 'image/jpeg', viewer).expect(403);
    await api().delete(url()).set(auth(viewer)).expect(403);
    await api().get(url()).expect(401);
    await put(jpeg, 'image/jpeg', hr).expect(204);
  });

  it('404s GET without a photo; DELETE removes it, audits once and is idempotent', async () => {
    const none = await api().get(url()).set(auth(admin)).expect(404);
    expect(none.body.error.message).toBe('No photo.');
    await api().delete(url()).set(auth(admin)).expect(204);
    expect(await prisma.auditLog.count({ where: { action: 'worker.photo_removed' } })).toBe(0);
    await put(jpeg).expect(204);
    await api().delete(url()).set(auth(admin)).expect(204);
    await api().get(url()).set(auth(admin)).expect(404);
    expect(await prisma.auditLog.count({ where: { action: 'worker.photo_removed', entityId: id } })).toBe(1);
  });

  it('409s on archived workers', async () => {
    await api().post(`/api/v1/workers/${id}/archive`).set(auth(admin)).expect(200);
    const res = await put(jpeg).expect(409);
    expect(res.body.error.message).toBe('Restore this worker before editing.');
    await api().delete(url()).set(auth(admin)).expect(409);
    await put(jpeg, 'image/jpeg', hr).expect(404);
  });
});

import { ROLE_GRANTS, PERMISSIONS } from '../src/roles/permissions.js';
import { seedAdmin, seedReference, seedSample } from '../prisma/seed.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { createTestPrisma, resetDb } from './helpers/db.js';

describe('seeds', () => {
  let prisma: PrismaClient;
  beforeAll(() => {
    prisma = createTestPrisma();
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    await resetDb(prisma);
  });

  it('role grants match spec section 6', () => {
    expect(PERMISSIONS).toHaveLength(25);
    expect(PERMISSIONS).toContain('admin:import');
    expect(ROLE_GRANTS.admin).toHaveLength(25);
    expect(ROLE_GRANTS.hr).toContain('expenses:create');
    expect(ROLE_GRANTS.hr).not.toContain('expenses:delete');
    expect(ROLE_GRANTS.hr).not.toContain('workers:update-amount');
    expect(ROLE_GRANTS.finance).toContain('workers:update-amount');
    expect(ROLE_GRANTS.viewer.every((p) => p.endsWith(':read') || p === 'reports:export')).toBe(true);
  });

  it('seedReference prunes grants and permissions no longer in the tables', async () => {
    await seedReference(prisma);
    const viewer = await prisma.role.findUniqueOrThrow({ where: { key: 'viewer' } });
    const extra = await prisma.permission.findUniqueOrThrow({ where: { key: 'users:manage' } });
    await prisma.rolePermission.create({ data: { roleId: viewer.id, permissionId: extra.id } });
    const stale = await prisma.permission.create({ data: { key: 'legacy:thing', description: 'old' } });
    await prisma.rolePermission.create({ data: { roleId: viewer.id, permissionId: stale.id } });
    await seedReference(prisma);
    const keys = (await prisma.rolePermission.findMany({ where: { roleId: viewer.id }, include: { permission: true } })).map((r) => r.permission.key).sort();
    expect(keys).toEqual([...ROLE_GRANTS.viewer].sort());
    expect(await prisma.permission.findUnique({ where: { key: 'legacy:thing' } })).toBeNull();
  });

  it('seedReference is idempotent', async () => {
    const counts = async () => ({
      roles: await prisma.role.count(),
      permissions: await prisma.permission.count(),
      rolePermissions: await prisma.rolePermission.count(),
      nationalities: await prisma.nationality.count(),
      company: await prisma.companyProfile.count(),
      settings: await prisma.appSettings.count(),
    });
    await seedReference(prisma);
    const first = await counts();
    await seedReference(prisma);
    expect(await counts()).toEqual(first);
    expect(first).toMatchObject({ roles: 4, permissions: 25, nationalities: 3, company: 1, settings: 1 });
    const total = Object.values(ROLE_GRANTS).reduce((n, g) => n + g.length, 0);
    expect(first.rolePermissions).toBe(total);
    const s = await prisma.appSettings.findFirstOrThrow();
    expect(Number(s.installmentAmount)).toBe(6000);
    expect(s.iqamaAlertDays).toBe(90);
  });

  it('seedAdmin creates once, never resets an existing password', async () => {
    await seedReference(prisma);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const r1 = await seedAdmin(prisma, 'Admin@Kafala.local');
    expect(r1.created).toBe(true);
    expect(r1.generatedPassword).toHaveLength(20);
    const u1 = await prisma.user.findFirstOrThrow({ include: { role: true } });
    expect(u1.role.key).toBe('admin');
    expect(u1.mustChangePassword).toBe(true);
    expect(u1.passwordHash.startsWith('$argon2id$')).toBe(true);
    const r2 = await seedAdmin(prisma, 'admin@kafala.local', 'another-password-123');
    expect(r2.created).toBe(false);
    const u2 = await prisma.user.findFirstOrThrow();
    expect(u2.passwordHash).toBe(u1.passwordHash);
    expect(await prisma.user.count()).toBe(1);
    log.mockRestore();
  });

  it('seedSample loads 20 workers, 41 payments, 5 expenses and refuses a second run', async () => {
    await seedReference(prisma);
    await seedSample(prisma, { today: '2026-12-15' });
    expect(await prisma.worker.count()).toBe(20);
    expect(await prisma.payment.count()).toBe(41);
    expect(await prisma.expense.count()).toBe(5);
    const w = await prisma.worker.aggregate({ _sum: { amount: true } });
    const p = await prisma.payment.aggregate({ _sum: { amount: true } });
    expect(Number(w._sum.amount)).toBe(644500);
    expect(Number(p._sum.amount)).toBe(246000);
    const codes = (await prisma.worker.findMany({ select: { code: true }, orderBy: { code: 'asc' } })).map((x) => x.code);
    expect(codes).toEqual(Array.from({ length: 20 }, (_, i) => `W${String(i + 1).padStart(2, '0')}`));
    const [{ n }] = await prisma.$queryRaw<{ n: bigint }[]>`SELECT nextval('worker_code_seq') AS n`;
    expect(Number(n)).toBe(21);
    expect(await prisma.worker.count({ where: { recordStatus: 'sample' } })).toBe(20);
    await expect(seedSample(prisma, { today: '2026-12-15' })).rejects.toThrow(/workers already exist/);
    expect(await prisma.worker.count()).toBe(20);
  });
});

import { UsersService } from './users.service.js';

describe('UsersService.update', () => {
  it('a rename-only update never writes roleId', async () => {
    const row = {
      id: 'u1', email: 'a@b.c', fullName: 'Old', status: 'ACTIVE', language: 'en',
      mustChangePassword: false, lastLoginAt: null, createdAt: new Date(),
      role: { key: 'viewer' },
    };
    const update = vi.fn().mockResolvedValue({ ...row, fullName: 'New' });
    const tx = { user: { findUnique: vi.fn().mockResolvedValue(row), update }, role: { findUniqueOrThrow: vi.fn() } };
    const prisma = { tx: (fn: (t: unknown) => unknown) => fn(tx) };
    const audit = { record: vi.fn() };
    const svc = new UsersService(prisma as never, audit as never, {} as never, {} as never, {} as never);
    await svc.update('actor', 'u1', { fullName: 'New' }, null);
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0][0].data).toEqual({ fullName: 'New' });
    expect(tx.role.findUniqueOrThrow).not.toHaveBeenCalled();
  });
});

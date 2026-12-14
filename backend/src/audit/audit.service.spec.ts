import { Prisma } from '../generated/prisma/client.js';
import { AuditService, diff } from './audit.service.js';

describe('diff', () => {
  it('returns only changed fields', () => {
    expect(
      diff({ a: 1, b: 'x', c: 2 }, { a: 1, b: 'y', c: 3 }, ['a', 'b', 'c']),
    ).toEqual({ b: { from: 'x', to: 'y' }, c: { from: 2, to: 3 } });
  });

  it('never contains passwordHash, tokens or photo data even when listed', () => {
    const out = diff(
      { passwordHash: 'old', refreshToken: 'a', photoData: 'p', name: 'a' },
      { passwordHash: 'new', refreshToken: 'b', photoData: 'q', name: 'b' },
      ['passwordHash', 'refreshToken', 'photoData', 'name'],
    );
    expect(out).toEqual({ name: { from: 'a', to: 'b' } });
    expect(JSON.stringify(out)).not.toMatch(/passwordHash/);
  });

  it('serialises Decimal and Date values and compares by value', () => {
    const out = diff(
      { amount: new Prisma.Decimal('10.50'), at: new Date('2026-01-01T00:00:00Z') },
      { amount: new Prisma.Decimal('12.00'), at: new Date('2026-01-01T00:00:00Z') },
      ['amount', 'at'],
    );
    expect(out).toEqual({ amount: { from: '10.5', to: '12' } });
  });
});

describe('record', () => {
  it('scrubs nested sensitive keys before writing', async () => {
    const create = vi.fn();
    const svc = new AuditService({} as never, {} as never);
    await svc.record({ auditLog: { create } } as never, {
      actorId: null,
      action: 'x.y',
      entityType: 'x',
      summary: 's',
      changes: { a: { passwordHash: 'x', token: 'y', ok: 1 }, list: [{ photoData: 'p', n: 2 }] },
    });
    expect(create.mock.calls[0][0].data.changes).toEqual({ a: { ok: 1 }, list: [{ n: 2 }] });
  });
});

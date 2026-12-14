import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { RESETTABLE_DATABASES, resetDb } from './db.js';

/** A stub client whose current_database() is `name`; records every write it is asked to run. */
function stubClient(name: string) {
  const queryRaw = vi.fn((strings: TemplateStringsArray) =>
    Promise.resolve(
      strings.join('').includes('current_database()')
        ? [{ db: name }]
        : [{ tablename: 'workers' }],
    ),
  );
  const executeRawUnsafe = vi.fn(() => Promise.resolve(0));
  const client = {
    $queryRaw: queryRaw,
    $executeRawUnsafe: executeRawUnsafe,
  } as unknown as PrismaClient;
  return { client, executeRawUnsafe };
}

describe('resetDb safety guard', () => {
  it.each(['kafala', 'kafala_shadow', 'postgres', 'kafala_test_old'])(
    'refuses to touch database %s and runs no statement',
    async (name) => {
      const { client, executeRawUnsafe } = stubClient(name);
      await expect(resetDb(client)).rejects.toThrow(/refusing to reset/i);
      expect(executeRawUnsafe).not.toHaveBeenCalled();
    },
  );

  it.each([...RESETTABLE_DATABASES])('resets %s', async (name) => {
    const { client, executeRawUnsafe } = stubClient(name);
    await resetDb(client);
    expect(executeRawUnsafe.mock.calls[0]).toEqual([
      'TRUNCATE TABLE "public"."workers" RESTART IDENTITY CASCADE',
    ]);
  });
});

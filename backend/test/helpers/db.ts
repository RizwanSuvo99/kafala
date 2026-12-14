import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';

/** The Postgres sequences that generate worker / payment / expense codes. */
export const CODE_SEQUENCES = [
  'worker_code_seq',
  'payment_code_seq',
  'expense_code_seq',
] as const;

/** A PrismaClient for e2e tests. setup-env.ts has already pointed DATABASE_URL at the test database. */
export function createTestPrisma(): PrismaClient {
  const url = process.env.DATABASE_URL;
  if (!url || url !== process.env.TEST_DATABASE_URL) {
    throw new Error('createTestPrisma() must run against TEST_DATABASE_URL.');
  }
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
}

/** The only databases resetDb() may wipe (Vitest e2e and Playwright). */
export const RESETTABLE_DATABASES = ['kafala_test', 'kafala_e2e'] as const;

/**
 * Empties every application table (everything except `_prisma_migrations`) and restarts
 * identities plus the three code sequences, so each test starts from a clean database.
 * Throws (before running any statement) unless the connected database is in RESETTABLE_DATABASES.
 */
export async function resetDb(prisma: PrismaClient): Promise<void> {
  // Guard against a misconfigured URL: never truncate the dev (or any other) database.
  const [{ db }] = await prisma.$queryRaw<
    { db: string }[]
  >`SELECT current_database() AS db`;
  if (!(RESETTABLE_DATABASES as readonly string[]).includes(db)) {
    throw new Error(
      `resetDb: refusing to reset database "${db}"; only ${RESETTABLE_DATABASES.join(', ')} may be reset.`,
    );
  }
  const rows = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (rows.length > 0) {
    const tables = rows.map((r) => `"public"."${r.tablename}"`).join(', ');
    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE ${tables} RESTART IDENTITY CASCADE`,
    );
  }
  for (const seq of CODE_SEQUENCES) {
    await prisma.$executeRawUnsafe(
      `ALTER SEQUENCE "public"."${seq}" RESTART WITH 1`,
    );
  }
}

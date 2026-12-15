// Resets kafala_e2e and loads the Playwright fixtures: reference data, the sample dataset and one user per role.
// Run by e2e/support/db.js with backend's tsx (cwd backend/) and DATABASE_URL set to kafala_e2e.
// resetDb() refuses any database other than kafala_test / kafala_e2e.
import { createRequire } from 'node:module';
import { PrismaClient } from '../../backend/src/generated/prisma/client.js';
import { seedReference, seedSample } from '../../backend/prisma/seed.js';
import { resetDb } from '../../backend/test/helpers/db.js';
import { USERS } from './users.js';

// This file lives outside backend/, so backend-only packages are loaded through backend's node_modules.
const backendRequire = createRequire(new URL('../../backend/package.json', import.meta.url));
const argon2 = backendRequire('argon2') as typeof import('argon2');
const { PrismaPg } = backendRequire('@prisma/adapter-pg') as typeof import('@prisma/adapter-pg');

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url || new URL(url).pathname !== '/kafala_e2e') throw new Error('seed-e2e: DATABASE_URL must point at kafala_e2e.');
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  try {
    await resetDb(prisma);
    await seedReference(prisma);
    await seedSample(prisma, { today: new Date().toISOString().slice(0, 10) });
    for (const u of Object.values(USERS)) {
      const role = await prisma.role.findUniqueOrThrow({ where: { key: u.role } });
      await prisma.user.create({
        data: {
          email: u.email,
          fullName: u.fullName,
          passwordHash: await argon2.hash(u.password, { type: argon2.argon2id }),
          roleId: role.id,
          mustChangePassword: Boolean((u as { mustChangePassword?: boolean }).mustChangePassword),
        },
      });
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

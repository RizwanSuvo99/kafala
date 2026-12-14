import 'dotenv/config';
import { randomInt } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import argon2 from 'argon2';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { fromWire } from '../src/common/enums.js';
import { PERMISSIONS, PERMISSION_DESCRIPTIONS, ROLE_GRANTS, ROLE_KEYS, ROLE_NAMES } from '../src/roles/permissions.js';
import { COMPANY } from './company-data.js';
import { buildSample } from './sample-data.js';

const NATIONALITIES = [
  { code: 'BD', label: 'Bangladesh', adjective: 'Bangladeshi', slug: 'bangladesh', sortOrder: 1 },
  { code: 'PK', label: 'Pakistan', adjective: 'Pakistani', slug: 'pakistan', sortOrder: 2 },
  { code: 'IN', label: 'India', adjective: 'Indian', slug: 'india', sortOrder: 3 },
];

const d = (s: string) => new Date(`${s}T00:00:00Z`);

/** Roles, permissions, grants, nationalities, company row and settings. Safe to run repeatedly. */
export async function seedReference(prisma: PrismaClient): Promise<void> {
  await prisma.$transaction(async (tx) => {
    for (const key of PERMISSIONS) {
      const description = PERMISSION_DESCRIPTIONS[key];
      await tx.permission.upsert({ where: { key }, update: { description }, create: { key, description } });
    }
    // Permissions no longer defined (their role grants cascade).
    await tx.permission.deleteMany({ where: { key: { notIn: [...PERMISSIONS] } } });
    for (const key of ROLE_KEYS) {
      const role = await tx.role.upsert({ where: { key }, update: { name: ROLE_NAMES[key] }, create: { key, name: ROLE_NAMES[key] } });
      const perms = await tx.permission.findMany({ where: { key: { in: ROLE_GRANTS[key] } } });
      // Prune grants dropped from ROLE_GRANTS.
      await tx.rolePermission.deleteMany({ where: { roleId: role.id, permissionId: { notIn: perms.map((p) => p.id) } } });
      for (const p of perms) {
        await tx.rolePermission.upsert({
          where: { roleId_permissionId: { roleId: role.id, permissionId: p.id } },
          update: {},
          create: { roleId: role.id, permissionId: p.id },
        });
      }
    }
    for (const n of NATIONALITIES) {
      await tx.nationality.upsert({ where: { code: n.code }, update: n, create: n });
    }
    // Company/settings: create only if missing so owner edits are never overwritten by a re-seed.
    await tx.companyProfile.upsert({
      where: { id: 1 },
      update: {},
      create: { id: 1, name: COMPANY.name, legalType: COMPANY.type, unifiedNumber: COMPANY.unifiedNumber },
    });
    await tx.appSettings.upsert({ where: { id: 1 }, update: {}, create: { id: 1, installmentAmount: 6000, iqamaAlertDays: 90 } });
  });
}

const PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
function generatePassword(length = 20): string {
  return Array.from({ length }, () => PASSWORD_ALPHABET[randomInt(PASSWORD_ALPHABET.length)]).join('');
}

export interface SeedAdminResult {
  created: boolean;
  generatedPassword?: string;
}

/** Creates the first admin. Does nothing if the user exists (an existing password is never reset). */
export async function seedAdmin(
  prisma: PrismaClient,
  email: string,
  password?: string,
  fullName = 'Administrator',
): Promise<SeedAdminResult> {
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) return { created: false };
  const role = await prisma.role.findUniqueOrThrow({ where: { key: 'admin' } });
  const plain = password || generatePassword(20);
  const passwordHash = await argon2.hash(plain, { type: argon2.argon2id });
  await prisma.user.create({
    data: { email, fullName, passwordHash, roleId: role.id, mustChangePassword: true },
  });
  if (!password) {
    console.log(`Generated admin password for ${email} (shown once, store this now): ${plain}`);
    return { created: true, generatedPassword: plain };
  }
  return { created: true };
}

/** Loads the invented sample dataset (port of data/seed.js). Rejects if any worker already exists. */
export async function seedSample(prisma: PrismaClient, opts: { today: string }): Promise<void> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(opts.today)) throw new Error(`seedSample: invalid today "${opts.today}"`);
  const sample = buildSample();
  await prisma.$transaction(async (tx) => {
    if ((await tx.worker.count()) > 0) throw new Error('seedSample: workers already exist; refusing to load sample data.');
    const ids = new Map<string, string>();
    for (const w of sample.workers) {
      const row = await tx.worker.create({
        data: {
          code: w.code,
          name: w.name,
          nationalityCode: w.nationality,
          age: w.age,
          gender: fromWire.gender(w.gender),
          passport: w.passport,
          iqama: w.iqama,
          iqamaExpiry: d(w.iqamaExpiry),
          mobile: w.mobile,
          location: w.location,
          homeAddress: w.homeAddress,
          employer: w.employer,
          previousEmployer: w.previousEmployer,
          homeEmployer: w.homeEmployer,
          jobTitle: w.jobTitle,
          employmentStatus: fromWire.employmentStatus(w.employmentStatus),
          kafalaStatus: fromWire.kafalaStatus(w.kafalaStatus),
          transferDate: w.transferDate ? d(w.transferDate) : null,
          contractStart: d(w.contractStart),
          contractExpiry: d(w.contractExpiry),
          amount: w.amount,
          recordStatus: fromWire.record('sample'),
        },
      });
      ids.set(w.code, row.id);
    }
    // Codes were set explicitly (W01-W20); make the next generated one W21.
    await tx.$executeRaw`SELECT setval('worker_code_seq', ${sample.workers.length}::bigint, true)`;
    for (const p of sample.payments) {
      await tx.payment.create({
        data: {
          workerId: ids.get(p.workerCode)!,
          amount: p.amount,
          paidOn: d(p.date),
          method: fromWire.method(p.method),
          reference: p.reference,
          note: p.note,
        },
      });
    }
    for (const x of sample.expenses) {
      await tx.expense.create({
        data: {
          workerId: ids.get(x.workerCode)!,
          category: fromWire.category(x.category),
          amount: x.amount,
          incurredOn: d(x.date),
          status: fromWire.expenseStatus(x.status),
          note: x.note,
        },
      });
    }
  });
}

function createCliPrisma(): PrismaClient {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set.');
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
}

async function main(): Promise<void> {
  const withSample = process.argv.includes('--sample');
  const prisma = createCliPrisma();
  try {
    await seedReference(prisma);
    console.log('Reference data seeded (roles, permissions, nationalities, company, settings).');
    const email = process.env.SEED_ADMIN_EMAIL;
    if (email) {
      const r = await seedAdmin(prisma, email, process.env.SEED_ADMIN_PASSWORD || undefined, process.env.SEED_ADMIN_NAME || 'Administrator');
      console.log(r.created ? `Admin user created: ${email} (must change password at first login).` : `Admin user ${email} already exists; left unchanged.`);
    } else {
      console.log('SEED_ADMIN_EMAIL not set; no admin user created.');
    }
    if (withSample) {
      await seedSample(prisma, { today: new Date().toISOString().slice(0, 10) });
      console.log('Sample data loaded (20 workers, 41 payments, 5 expenses).');
    }
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}

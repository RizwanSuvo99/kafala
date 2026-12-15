// Database helpers for the Playwright suite. Every helper refuses to run against anything but kafala_e2e.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { BACKEND, ROOT, e2eDatabaseUrl } from './env.js';

const backendRequire = createRequire(resolve(BACKEND, 'package.json'));
const TSX = resolve(BACKEND, 'node_modules/.bin/tsx');

function run(cmd, args) {
  const r = spawnSync(cmd, args, {
    cwd: BACKEND,
    stdio: ['ignore', 'inherit', 'inherit'],
    env: { ...process.env, DATABASE_URL: e2eDatabaseUrl(), PRISMA_HIDE_UPDATE_MESSAGE: '1' },
  });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed with status ${r.status}`);
}

/** Applies every migration to kafala_e2e. */
export function migrate() {
  run(resolve(BACKEND, 'node_modules/.bin/prisma'), ['migrate', 'deploy']);
}

/** Empties kafala_e2e and loads reference data, the 20-worker sample and the e2e users. */
export function resetAndSeed() {
  run(TSX, [resolve(ROOT, 'e2e/support/seed-e2e.ts')]);
}

/** Runs `fn(client)` with a pg client connected to kafala_e2e (checked by name before anything else). */
export async function withDb(fn) {
  const { Client } = backendRequire('pg');
  const client = new Client({ connectionString: e2eDatabaseUrl() });
  await client.connect();
  try {
    const { rows } = await client.query('SELECT current_database() AS db');
    if (rows[0].db !== 'kafala_e2e') throw new Error(`Refusing to touch database "${rows[0].db}".`);
    return await fn(client);
  } finally {
    await client.end();
  }
}

/** Deletes every worker, photo, payment and expense (users, roles, settings and the audit log stay). */
export function truncateBusinessData() {
  return withDb(async (c) => {
    await c.query('TRUNCATE TABLE payments, expenses, worker_photos, workers RESTART IDENTITY CASCADE');
    for (const seq of ['worker_code_seq', 'payment_code_seq', 'expense_code_seq']) await c.query(`ALTER SEQUENCE ${seq} RESTART WITH 1`);
  });
}

/** Number of payments (voided ones included) stored for the worker with this code. */
export function paymentCount(workerCode) {
  return withDb(async (c) => {
    const { rows } = await c.query('SELECT count(*)::int AS n FROM payments p JOIN workers w ON w.id = p.worker_id WHERE w.code = $1', [workerCode]);
    return rows[0].n;
  });
}

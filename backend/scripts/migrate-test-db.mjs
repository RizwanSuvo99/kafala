// Applies all migrations to the test database (TEST_DATABASE_URL), never the dev database.
// Usage: npm run db:test:migrate   (also run automatically by the e2e globalSetup)
import { spawnSync } from 'node:child_process';
import { config } from 'dotenv';

config({ quiet: true });
const url = process.env.TEST_DATABASE_URL;
if (!url) {
  console.error('TEST_DATABASE_URL is not set (see backend/.env.example).');
  process.exit(1);
}
const result = spawnSync('npx', ['prisma', 'migrate', 'deploy'], {
  stdio: 'inherit',
  env: { ...process.env, DATABASE_URL: url, PRISMA_HIDE_UPDATE_MESSAGE: '1' },
});
process.exit(result.status ?? 1);

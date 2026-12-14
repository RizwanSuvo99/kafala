import { config } from 'dotenv';

// Load backend/.env without overriding variables already set by the caller.
config({ quiet: true });

if (!process.env.TEST_DATABASE_URL) {
  throw new Error('TEST_DATABASE_URL is required to run e2e tests (see .env.example).');
}
// E2E tests must never touch the dev database.
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.NODE_ENV = 'test';

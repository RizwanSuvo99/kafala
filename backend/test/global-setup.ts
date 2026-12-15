import { execFileSync } from 'node:child_process';

/** Runs once before the e2e suite: brings kafala_test up to the latest migration. */
export default function setup(): void {
  execFileSync('node', ['scripts/migrate-test-db.mjs'], { stdio: 'inherit' });
}

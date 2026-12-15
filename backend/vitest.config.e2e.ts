import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // Loads .env and points DATABASE_URL at TEST_DATABASE_URL (never the dev db).
    setupFiles: ['./test/setup-env.ts'],
    // Applies migrations to TEST_DATABASE_URL once before any e2e file runs.
    globalSetup: ['./test/global-setup.ts'],
    // e2e files share one test database, so run them one at a time.
    fileParallelism: false,
  },
});

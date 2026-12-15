// Runs once before the suite (after the web servers are up): brings kafala_e2e to the latest migration and seeds it
// (reference data, the 20-worker sample, one user per role with a known test password and no forced password change,
// plus the separate `firstlogin` user who must change it). Each spec file reseeds again in its beforeAll.
import { migrate, resetAndSeed } from './support/db.js';

export default function globalSetup() {
  migrate();
  resetAndSeed();
}

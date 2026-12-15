// Test fixtures for the throwaway kafala_e2e database. These passwords are deliberately fake and are not secrets.
// Shared by seed-e2e.ts (which creates the users) and the specs (which sign in with them).
export const USERS = {
  admin: { email: 'admin@e2e.test', password: 'Fake-e2e-admin-pw-1', role: 'admin', fullName: 'E2E Admin' },
  hr: { email: 'hr@e2e.test', password: 'Fake-e2e-hr-pw-1', role: 'hr', fullName: 'E2E HR' },
  finance: { email: 'finance@e2e.test', password: 'Fake-e2e-finance-pw-1', role: 'finance', fullName: 'E2E Finance' },
  viewer: { email: 'viewer@e2e.test', password: 'Fake-e2e-viewer-pw-1', role: 'viewer', fullName: 'E2E Viewer' },
  // The only user that must change the password at first login.
  firstlogin: { email: 'firstlogin@e2e.test', password: 'Fake-e2e-first-pw-1', role: 'hr', fullName: 'E2E First Login', mustChangePassword: true },
};

import { generateTemporaryPassword } from './temp-password.js';

describe('generateTemporaryPassword', () => {
  it('is 16 chars with a letter and a digit, and differs per call', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const p = generateTemporaryPassword();
      expect(p).toHaveLength(16);
      expect(p).toMatch(/[A-Za-z]/);
      expect(p).toMatch(/\d/);
      seen.add(p);
    }
    expect(seen.size).toBe(200);
  });
});

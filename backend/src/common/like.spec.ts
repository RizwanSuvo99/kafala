import { escapeLike } from './like.js';

describe('escapeLike', () => {
  it('escapes wildcards and the escape character', () => {
    expect(escapeLike('50%_off\\x')).toBe('50\\%\\_off\\\\x');
  });
  it('leaves plain text alone', () => {
    expect(escapeLike('ann@test.local')).toBe('ann@test.local');
  });
});

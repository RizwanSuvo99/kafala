// Client-side mirror of the backend password rule (backend/src/auth/dto/change-password.dto.ts) for instant feedback.
// The server stays the authority; its message is the same string.
export const PASSWORD_RULE_MESSAGE = 'Use at least 10 characters, with letters and digits.';
export const PASSWORDS_DIFFER_MESSAGE = 'The passwords do not match.';

export const meetsPasswordRule = (pw) =>
  typeof pw === 'string' && pw.length >= 10 && pw.length <= 128 && /\p{L}/u.test(pw) && /\p{Nd}/u.test(pw);

/** Field errors for a new password + confirmation pair ({} when both are fine). */
export function checkNewPassword(newPassword, confirm) {
  const errors = {};
  if (!meetsPasswordRule(newPassword)) errors.newPassword = PASSWORD_RULE_MESSAGE;
  else if (newPassword !== confirm) errors.confirm = PASSWORDS_DIFFER_MESSAGE;
  return errors;
}

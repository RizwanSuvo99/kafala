// Open-redirect guard for the `next` query parameter on the login page.
// Only a same-origin relative path is accepted: it starts with a single '/', is not protocol-relative ('//'),
// has no backslash (browsers treat '/\evil' like '//evil') and no control or whitespace characters.
// The auth pages themselves are not valid targets (that would loop back to the login screen).

const AUTH_PAGES = ['/login', '/forgot-password', '/reset-password'];

export function safeNext(raw) {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2048) return '/';
  if (raw[0] !== '/' || raw[1] === '/' || raw.includes('\\')) return '/';
  if (/[\u0000- \u007f]/.test(raw)) return '/';
  const path = raw.split(/[?#]/)[0];
  if (AUTH_PAGES.includes(path)) return '/';
  return raw;
}

export default safeNext;

// Open-redirect guard for the `next` query parameter (login, forced password change).
// The value is resolved with the browser's own URL parser against a sentinel origin, so parser tricks
// ('/\t/evil', '/\n/evil', '/\\evil', '//evil') are judged exactly as the router would see them.
// Accepted only if it stays on the sentinel origin and its path is not protocol-relative ('//').
// The auth pages themselves are not valid targets (that would loop back to the login screen).

const BASE = 'http://x.invalid';
const AUTH_PAGES = ['/login', '/forgot-password', '/reset-password'];

export function safeNext(raw) {
  if (typeof raw !== 'string' || !raw.startsWith('/') || raw.length > 2048) return '/';
  let u;
  try {
    u = new URL(raw, BASE);
  } catch {
    return '/';
  }
  if (u.origin !== BASE || u.pathname.startsWith('//')) return '/';
  if (AUTH_PAGES.includes(u.pathname)) return '/';
  return u.pathname + u.search + u.hash;
}

/** Appends `next=<target>` to `url` (slashes kept readable); a target of '/' adds nothing. */
export function withNext(url, target) {
  if (!target || target === '/') return url;
  return `${url}${url.includes('?') ? '&' : '?'}next=${encodeURIComponent(target).replace(/%2F/g, '/')}`;
}

/** Where a user who must change the password goes first; `next` is carried through and honoured afterwards. */
export const firstLoginUrl = (target) => withNext('/account?first=1', target);

export default safeNext;

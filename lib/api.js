// Browser API client for the NestJS backend (spec §9).
// - The access token lives in memory only; the refresh token is an httpOnly cookie on /api/v1/auth.
// - A 401 from any non-/auth call triggers one refresh, then one retry of the original request.
// - Refreshes are serialised across tabs with the Web Locks API and the result is shared over a
//   BroadcastChannel for 10 s, so two tabs (or a reload) never present the same refresh cookie twice
//   outside the server's 10 s grace window.

const BASE = '/api/v1';
const LOCK_NAME = 'kafala-refresh';
const CHANNEL_NAME = 'kafala-auth';
const SHARE_WINDOW_MS = 10_000;
const NETWORK_MESSAGE = 'Could not reach the server. Check your connection and try again.';
const SERVER_MESSAGE = 'Something went wrong. Please try again.';
/** The rate limiter's own text ("ThrottlerException: Too Many Requests") is not UI copy; every 429 shows this. */
const TOO_MANY_MESSAGE = 'Too many requests. Please wait a minute and try again.';

export class ApiError extends Error {
  constructor({ status, code, message, fields, problems }) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.fields = fields;
    this.problems = problems;
  }
}

/* ---------- token + session state ---------- */

let accessToken = null;
/** Bumped by clearSession (here or in another tab); a refresh that started in an older epoch is discarded. */
let epoch = 0;
const sessionEndedListeners = new Set();

export function setAccessToken(t) {
  accessToken = t || null;
  if (accessToken) {
    // A new session (e.g. login) supersedes any refresh still in flight: its answer must not replace this token.
    epoch += 1;
    getChannel(); // a signed-in tab listens for other tabs' refreshes and logouts
  }
}

export function getAccessToken() {
  return accessToken;
}

/** Subscribe to "the session is over" (refresh failed, or another tab logged out). Returns an unsubscribe function. */
export function onSessionEnded(cb) {
  sessionEndedListeners.add(cb);
  return () => sessionEndedListeners.delete(cb);
}

function notifySessionEnded() {
  for (const cb of [...sessionEndedListeners]) {
    try {
      cb();
    } catch {
      /* a listener error must not break the request path */
    }
  }
}

/** Drops this tab's token and any shared refresh result, and invalidates refreshes already in flight. */
function forget() {
  accessToken = null;
  shared = null;
  epoch += 1;
}

/**
 * Logout / user switch: forget the session here and tell other tabs to do the same
 * (they fire their onSessionEnded listeners). Does not fire this tab's listeners.
 */
export function clearSession() {
  forget();
  try {
    getChannel()?.postMessage({ type: 'logout' });
  } catch {
    /* best effort */
  }
}

/** Ends the session once: only the first caller whose failed token is still current fires the listeners. */
function endSession(failedToken) {
  if (accessToken !== failedToken) return;
  forget();
  notifySessionEnded();
}

/* ---------- refresh (lock + shared result) ---------- */

/** Last successful refresh seen by this tab (its own or broadcast by another tab): {accessToken, user, at}. */
let shared = null;
let channel;
let inflight = null;
let inflightEpoch = 0;

function getChannel() {
  if (channel !== undefined) return channel;
  channel = null;
  if (typeof BroadcastChannel === 'function') {
    try {
      channel = new BroadcastChannel(CHANNEL_NAME);
      channel.onmessage = (e) => {
        const m = e?.data;
        if (m?.type === 'refreshed' && m.accessToken && typeof m.at === 'number') {
          if (!shared || m.at > shared.at) shared = { accessToken: m.accessToken, user: m.user, at: m.at };
        } else if (m?.type === 'logout') {
          forget();
          notifySessionEnded();
        }
      };
    } catch {
      channel = null;
    }
  }
  return channel;
}

/**
 * A shared result is reused only if it was obtained after this call started waiting (so it is the refresh this
 * call queued behind, never one from before a logout), is under 10 s old, and is not the token that just failed.
 */
function freshShared(staleToken, startedAt) {
  return shared &&
    shared.at >= startedAt &&
    Date.now() - shared.at < SHARE_WINDOW_MS &&
    shared.accessToken !== staleToken
    ? shared
    : null;
}

async function doRefresh(staleToken, startedAt, myEpoch) {
  if (myEpoch !== epoch) return null; // logged out while waiting for the lock
  const reuse = freshShared(staleToken, startedAt);
  if (reuse) return { accessToken: reuse.accessToken, user: reuse.user };

  let res;
  try {
    res = await fetch(`${BASE}/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'X-Requested-With': 'kafala', Accept: 'application/json' },
    });
  } catch {
    throw new ApiError({ status: 0, code: 'NETWORK_ERROR', message: NETWORK_MESSAGE });
  }
  // Transient failures keep the session: only the server refusing the refresh (a 4xx other than 429) ends it.
  // 429: rate limited; the next action (or the retry state) tries again.
  if (res.status === 429) {
    throw new ApiError({ status: 429, code: 'TOO_MANY_REQUESTS', message: TOO_MANY_MESSAGE });
  }
  // 5xx (including a gateway error when the API is down behind the proxy): offline, not signed out.
  if (res.status >= 500) {
    throw new ApiError({ status: 0, code: 'NETWORK_ERROR', message: NETWORK_MESSAGE });
  }
  if (!res.ok) return null;
  const body = await res.json().catch(() => null);
  const data = body?.data;
  if (!data?.accessToken || myEpoch !== epoch) return null;

  const result = { accessToken: data.accessToken, user: data.user };
  shared = { ...result, at: Date.now() };
  try {
    getChannel()?.postMessage({ type: 'refreshed', ...shared });
  } catch {
    /* sharing is best effort */
  }
  return result;
}

/**
 * Restores or renews the session from the refresh cookie.
 * Resolves to {accessToken, user}, or null when the server rejects the refresh with a 4xx other than 429 (or the
 * session was cleared meanwhile). Rejects, keeping the session, when the failure is transient: ApiError{status:0}
 * when the server cannot be reached or answers 5xx, ApiError{status:429} when rate limited.
 */
export function refreshSession(staleToken = accessToken) {
  // One refresh per tab at a time, but never share one that started before a clearSession (it resolves null).
  if (inflight && inflightEpoch === epoch) return inflight;
  getChannel(); // start listening before we queue for the lock
  const startedAt = Date.now();
  const myEpoch = epoch;
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  const run = () => doRefresh(staleToken, startedAt, myEpoch);
  const p = (locks?.request ? locks.request(LOCK_NAME, run) : run())
    .then((result) => {
      if (!result || myEpoch !== epoch) return null;
      accessToken = result.accessToken;
      return result;
    })
    .finally(() => {
      if (inflight === p) inflight = null; // an older-epoch refresh must not clear a newer one's slot
    });
  inflight = p;
  inflightEpoch = myEpoch;
  return p;
}

/* ---------- requests ---------- */

function buildQuery(params) {
  if (!params) return '';
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    const values = Array.isArray(v) ? v : [v];
    for (const item of values) {
      if (item === undefined || item === null || item === '') continue;
      qs.append(k, String(item));
    }
  }
  const s = qs.toString();
  return s ? `?${s}` : '';
}

function isBinaryBody(b) {
  return (
    (typeof FormData !== 'undefined' && b instanceof FormData) ||
    (typeof Blob !== 'undefined' && b instanceof Blob) ||
    (typeof URLSearchParams !== 'undefined' && b instanceof URLSearchParams) ||
    b instanceof ArrayBuffer ||
    ArrayBuffer.isView(b)
  );
}

async function toError(res) {
  let body = null;
  try {
    body = await res.json();
  } catch {
    /* not JSON (e.g. a proxy error page) */
  }
  const e = body?.error;
  if (res.status === 429) return new ApiError({ status: 429, code: 'TOO_MANY_REQUESTS', message: TOO_MANY_MESSAGE });
  return new ApiError({
    status: res.status,
    code: e?.code ?? 'HTTP_ERROR',
    message: e?.message ?? (res.status >= 500 ? SERVER_MESSAGE : `Request failed (${res.status}).`),
    fields: e?.fields,
    problems: e?.problems,
  });
}

async function parse(res, as) {
  if (as === 'blob') return res.blob();
  if (res.status === 204) return { data: null, meta: undefined };
  const text = await res.text();
  if (!text) return { data: null, meta: undefined };
  const body = JSON.parse(text);
  return { data: body?.data ?? null, meta: body?.meta };
}

/**
 * Low-level request. opts: {params, body (JSON), raw (Blob/BodyInit), contentType, idempotencyKey, signal, as: 'json'|'blob'}.
 */
async function request(method, path, opts = {}) {
  const { params, body, raw, contentType, idempotencyKey, signal, as = 'json' } = opts;
  const url = `${BASE}${path}${buildQuery(params)}`;
  const isAuthCall = path.startsWith('/auth/');

  const send = async (token) => {
    const headers = new Headers({ Accept: as === 'blob' ? '*/*' : 'application/json' });
    let payload;
    if (raw !== undefined) {
      payload = raw;
      if (contentType) headers.set('Content-Type', contentType);
    } else if (isBinaryBody(body)) {
      payload = body; // FormData / Blob / etc.: the browser sets the Content-Type (and multipart boundary)
    } else if (body !== undefined) {
      payload = JSON.stringify(body);
      headers.set('Content-Type', 'application/json');
    }
    if (token) headers.set('Authorization', `Bearer ${token}`);
    if (idempotencyKey) headers.set('Idempotency-Key', idempotencyKey);
    if (isAuthCall) headers.set('X-Requested-With', 'kafala');
    try {
      return await fetch(url, {
        method,
        headers,
        body: payload,
        signal,
        credentials: isAuthCall ? 'include' : 'same-origin',
      });
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      throw new ApiError({ status: 0, code: 'NETWORK_ERROR', message: NETWORK_MESSAGE });
    }
  };

  const token = accessToken;
  let res = await send(token);

  if (res.status === 401 && !isAuthCall) {
    // The session already ended (another request's refresh failed, or logout) since this one was sent.
    if (token !== null && accessToken === null) throw await toError(res);
    // Another request in this tab may already have renewed the token while this one was in flight.
    const session = accessToken && accessToken !== token
      ? { accessToken }
      : await refreshSession(token);
    if (!session) {
      endSession(token);
      throw await toError(res);
    }
    res = await send(session.accessToken);
    if (res.status === 401) {
      endSession(session.accessToken);
      throw await toError(res);
    }
  }

  if (!res.ok) throw await toError(res);
  return parse(res, as);
}

export const api = {
  get: (path, params, { signal } = {}) => request('GET', path, { params, signal }),
  post: (path, body, { idempotencyKey, signal } = {}) => request('POST', path, { body, idempotencyKey, signal }),
  patch: (path, body, { signal } = {}) => request('PATCH', path, { body, signal }),
  put: (path, blob, contentType, { signal } = {}) => request('PUT', path, { raw: blob, contentType, signal }),
  del: (path, { signal } = {}) => request('DELETE', path, { signal }),
  /** GET a binary resource (e.g. a worker photo) as a Blob. */
  blob: (path, params, { signal } = {}) => request('GET', path, { params, signal, as: 'blob' }),
};

export default api;

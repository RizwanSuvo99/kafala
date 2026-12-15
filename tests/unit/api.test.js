import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/* ---------- helpers ---------- */

function json(status, body) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
  });
}
const unauthorized = () => json(401, { error: { status: 401, code: 'UNAUTHORIZED', message: 'Unauthorized' } });
const refreshed = (token) => json(200, { data: { accessToken: token, user: { id: 'u1', fullName: 'Admin' } } });

/** A real mutex with the shape of navigator.locks.request(name, cb). */
function makeLocks() {
  const tails = new Map();
  return {
    request: vi.fn((name, cb) => {
      const prev = tails.get(name) ?? Promise.resolve();
      const run = prev.then(() => cb({ name }));
      tails.set(name, run.catch(() => {}));
      return run;
    }),
  };
}

/** An in-memory BroadcastChannel shared by every module instance ("tab") in a test. */
function installBroadcastChannel() {
  const channels = new Set();
  class FakeBC {
    constructor(name) {
      this.name = name;
      this.onmessage = null;
      channels.add(this);
    }
    postMessage(data) {
      for (const c of channels) {
        if (c !== this && c.name === this.name) c.onmessage?.({ data });
      }
    }
    close() {
      channels.delete(this);
    }
  }
  vi.stubGlobal('BroadcastChannel', FakeBC);
}

const urlOf = (call) => String(call[0]);
const refreshCalls = (fetchMock) => fetchMock.mock.calls.filter((c) => urlOf(c).endsWith('/api/v1/auth/refresh'));

async function loadApi() {
  vi.resetModules();
  return import('@/lib/api.js');
}

let locks;
beforeEach(() => {
  locks = makeLocks();
  vi.stubGlobal('navigator', { ...globalThis.navigator, locks });
  installBroadcastChannel();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

/* ---------- tests ---------- */

describe('api client', () => {
  it('retries the original request with the new token after a 401 and a successful refresh', async () => {
    const { api, setAccessToken, getAccessToken } = await loadApi();
    setAccessToken('old');
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(unauthorized())
      .mockResolvedValueOnce(refreshed('new'))
      .mockResolvedValueOnce(json(201, { data: { id: 'p1', amount: 500 } }));
    vi.stubGlobal('fetch', fetchMock);

    const res = await api.post('/payments', { amount: 500 });

    expect(res.data).toEqual({ id: 'p1', amount: 500 });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const [, retryInit] = fetchMock.mock.calls[2];
    expect(urlOf(fetchMock.mock.calls[2])).toBe('/api/v1/payments');
    expect(new Headers(retryInit.headers).get('Authorization')).toBe('Bearer new');
    expect(retryInit.body).toBe(JSON.stringify({ amount: 500 })); // typed values kept
    expect(getAccessToken()).toBe('new');
  });

  it('calls onSessionEnded once when the refresh fails', async () => {
    const { api, setAccessToken, onSessionEnded, ApiError } = await loadApi();
    setAccessToken('old');
    const ended = vi.fn();
    onSessionEnded(ended);
    const fetchMock = vi.fn().mockImplementation(async (url) =>
      String(url).endsWith('/auth/refresh') ? unauthorized() : unauthorized(),
    );
    vi.stubGlobal('fetch', fetchMock);

    const results = await Promise.allSettled([api.get('/workers'), api.get('/payments')]);

    for (const r of results) {
      expect(r.status).toBe('rejected');
      expect(r.reason).toBeInstanceOf(ApiError);
      expect(r.reason.status).toBe(401);
    }
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it('makes exactly one refresh call for two concurrent 401s', async () => {
    const { api, setAccessToken } = await loadApi();
    setAccessToken('old');
    const fetchMock = vi.fn().mockImplementation(async (url, init) => {
      if (String(url).endsWith('/auth/refresh')) {
        await new Promise((r) => setTimeout(r, 10));
        return refreshed('new');
      }
      const auth = new Headers(init.headers).get('Authorization');
      return auth === 'Bearer new' ? json(200, { data: [String(url)] }) : unauthorized();
    });
    vi.stubGlobal('fetch', fetchMock);

    const [a, b] = await Promise.all([api.get('/workers'), api.get('/payments')]);

    expect(a.data).toEqual(['/api/v1/workers']);
    expect(b.data).toEqual(['/api/v1/payments']);
    expect(refreshCalls(fetchMock)).toHaveLength(1);
    expect(locks.request).toHaveBeenCalledWith('kafala-refresh', expect.any(Function));
  });

  it('two tabs refreshing at once make one refresh call (lock + shared result)', async () => {
    const tabA = await loadApi();
    const tabB = await loadApi();
    expect(tabA).not.toBe(tabB);
    tabA.setAccessToken('old-a');
    tabB.setAccessToken('old-b');
    const fetchMock = vi.fn().mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 10));
      return refreshed('shared');
    });
    vi.stubGlobal('fetch', fetchMock);

    const [ra, rb] = await Promise.all([tabA.refreshSession(), tabB.refreshSession()]);

    expect(ra.accessToken).toBe('shared');
    expect(rb.accessToken).toBe('shared');
    expect(tabB.getAccessToken()).toBe('shared');
    expect(refreshCalls(fetchMock)).toHaveLength(1);
  });

  it('does not reuse a shared result older than 10 s', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const tabA = await loadApi();
      const tabB = await loadApi();
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(refreshed('first'))
        .mockResolvedValueOnce(refreshed('second'));
      vi.stubGlobal('fetch', fetchMock);

      await tabA.refreshSession();
      vi.setSystemTime(Date.now() + 10_001);
      const rb = await tabB.refreshSession();

      expect(rb.accessToken).toBe('second');
      expect(refreshCalls(fetchMock)).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('falls back to a single in-tab refresh when navigator.locks is missing', async () => {
    vi.stubGlobal('navigator', { ...globalThis.navigator, locks: undefined });
    const { refreshSession } = await loadApi();
    const fetchMock = vi.fn().mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 5));
      return refreshed('t');
    });
    vi.stubGlobal('fetch', fetchMock);

    const [a, b] = await Promise.all([refreshSession(), refreshSession()]);

    expect(a.accessToken).toBe('t');
    expect(b.accessToken).toBe('t');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('after clearSession (logout), refreshSession within 10 s makes a real refresh call', async () => {
    const tab1 = await loadApi();
    const tab2 = await loadApi();
    tab1.setAccessToken('A1');
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(refreshed('T1')) // tab 2 bootstraps; T1 is broadcast to tab 1
      .mockResolvedValueOnce(unauthorized()); // tab 1 after logout: the cookie is gone
    vi.stubGlobal('fetch', fetchMock);

    await tab2.refreshSession();
    tab1.clearSession();
    const r = await tab1.refreshSession();

    expect(r).toBeNull();
    expect(tab1.getAccessToken()).toBeNull();
    expect(refreshCalls(fetchMock)).toHaveLength(2);
  });

  it('after clearSession, refreshSession does not reuse an in-flight refresh from the old session', async () => {
    const { refreshSession, clearSession, getAccessToken } = await loadApi();
    const releases = [];
    const fetchMock = vi.fn().mockImplementation(() => new Promise((r) => releases.push(r)));
    vi.stubGlobal('fetch', fetchMock);

    const old = refreshSession();
    await vi.waitFor(() => expect(releases).toHaveLength(1));
    clearSession();
    const fresh = refreshSession();
    expect(fresh).not.toBe(old);

    releases[0](refreshed('late'));
    expect(await old).toBeNull();
    // The old refresh settling must not drop the new one from the single-flight slot.
    expect(refreshSession()).toBe(fresh);
    await vi.waitFor(() => expect(releases).toHaveLength(2));
    releases[1](refreshed('new'));

    expect((await fresh).accessToken).toBe('new');
    expect(getAccessToken()).toBe('new');
    expect(refreshCalls(fetchMock)).toHaveLength(2);
  });

  it('setAccessToken (login) during an in-flight refresh: its late answer does not replace or clear the new token', async () => {
    const { refreshSession, setAccessToken, getAccessToken } = await loadApi();
    let release;
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => new Promise((r) => { release = r; })));

    const p = refreshSession();
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    setAccessToken('from-login');
    release(refreshed('late'));

    expect(await p).toBeNull();
    expect(getAccessToken()).toBe('from-login');
  });

  it.each([502, 503, 504])('a %i from /auth/refresh is offline (ApiError status 0), not signed out', async (status) => {
    const { refreshSession, ApiError } = await loadApi();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('Bad gateway', { status })));

    const err = await refreshSession().catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(0);
  });

  it('a shared result from before this call started waiting is not reused', async () => {
    const tab1 = await loadApi();
    const tab2 = await loadApi();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(unauthorized()) // tab 1 starts signed out (and is listening from now on)
      .mockResolvedValueOnce(refreshed('T1'))
      .mockResolvedValueOnce(refreshed('T2'));
    vi.stubGlobal('fetch', fetchMock);

    expect(await tab1.refreshSession()).toBeNull();
    await tab2.refreshSession();
    await new Promise((r) => setTimeout(r, 2));
    const r = await tab1.refreshSession(); // staleToken null, T1 is < 10 s old but predates this call

    expect(r.accessToken).toBe('T2');
    expect(refreshCalls(fetchMock)).toHaveLength(3);
  });

  it('a logout broadcast from another tab clears this tab and fires onSessionEnded', async () => {
    const tab1 = await loadApi();
    const tab2 = await loadApi();
    const ended1 = vi.fn();
    const ended2 = vi.fn();
    tab1.onSessionEnded(ended1);
    tab2.onSessionEnded(ended2);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(refreshed('T1')));
    await tab2.refreshSession(); // both tabs now hold a channel; tab 2 has T1
    tab1.setAccessToken('T1');

    tab2.clearSession();

    expect(tab2.getAccessToken()).toBeNull();
    expect(tab1.getAccessToken()).toBeNull();
    expect(ended1).toHaveBeenCalledTimes(1);
    expect(ended2).not.toHaveBeenCalled(); // the tab that logs out handles its own UI
  });

  it('clearSession during an in-flight refresh discards its result', async () => {
    const { refreshSession, clearSession, getAccessToken } = await loadApi();
    let release;
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => new Promise((r) => { release = () => r(refreshed('late')); })));

    const p = refreshSession();
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    clearSession();
    release();

    expect(await p).toBeNull();
    expect(getAccessToken()).toBeNull();
  });

  it('retry also 401: onSessionEnded once and no second refresh', async () => {
    const { api, setAccessToken, onSessionEnded } = await loadApi();
    setAccessToken('old');
    const ended = vi.fn();
    onSessionEnded(ended);
    const fetchMock = vi.fn().mockImplementation(async (url) => {
      if (String(url).endsWith('/auth/refresh')) {
        await new Promise((r) => setTimeout(r, 5));
        return refreshed('new');
      }
      return unauthorized(); // even the new token is rejected (e.g. user deactivated)
    });
    vi.stubGlobal('fetch', fetchMock);

    const results = await Promise.allSettled([api.get('/workers'), api.get('/payments'), api.get('/expenses')]);

    expect(results.every((r) => r.status === 'rejected' && r.reason.status === 401)).toBe(true);
    expect(refreshCalls(fetchMock)).toHaveLength(1);
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it('a 401 after the session already ended does not refresh again', async () => {
    const { api, setAccessToken, clearSession } = await loadApi();
    setAccessToken('old');
    const fetchMock = vi.fn().mockImplementation(async () => {
      clearSession(); // logout happens while the request is in flight
      return unauthorized();
    });
    vi.stubGlobal('fetch', fetchMock);

    const err = await api.get('/workers').catch((e) => e);

    expect(err.status).toBe(401);
    expect(refreshCalls(fetchMock)).toHaveLength(0);
  });

  it('post and patch pass FormData and Blob bodies through unchanged', async () => {
    const { api } = await loadApi();
    const fetchMock = vi.fn().mockImplementation(async () => json(200, { data: { ok: true } }));
    vi.stubGlobal('fetch', fetchMock);
    const form = new FormData();
    form.append('file', 'x');
    const blob = new Blob(['{}'], { type: 'application/json' });

    await api.post('/admin/import', form);
    await api.patch('/x', blob);

    const [postInit, patchInit] = fetchMock.mock.calls.map((c) => c[1]);
    expect(postInit.body).toBe(form);
    expect(new Headers(postInit.headers).has('Content-Type')).toBe(false);
    expect(patchInit.body).toBe(blob);
  });

  it('a network error gives ApiError status 0', async () => {
    const { api, ApiError } = await loadApi();
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));

    const err = await api.get('/workers').catch((e) => e);

    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(0);
    expect(err.message).toBe('Could not reach the server. Check your connection and try again.');
  });

  it('maps a 400 envelope to err.fields', async () => {
    const { api, ApiError } = await loadApi();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(400, {
      error: {
        status: 400,
        code: 'VALIDATION_FAILED',
        message: 'Please fix the highlighted fields.',
        fields: { amount: 'Amount must be greater than 0.' },
      },
    })));

    const err = await api.post('/payments', { amount: 0 }).catch((e) => e);

    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(400);
    expect(err.code).toBe('VALIDATION_FAILED');
    expect(err.message).toBe('Please fix the highlighted fields.');
    expect(err.fields).toEqual({ amount: 'Amount must be greater than 0.' });
  });

  it('maps problems from a 422 import envelope', async () => {
    const { api } = await loadApi();
    const problems = [{ path: 'workers[0].iqama', message: 'Iqama is required.' }];
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(422, {
      error: { status: 422, code: 'IMPORT_INVALID', message: 'The file has problems.', problems },
    })));

    const err = await api.post('/admin/import', {}).catch((e) => e);

    expect(err.problems).toEqual(problems);
  });

  it('sends idempotencyKey as the Idempotency-Key header', async () => {
    const { api } = await loadApi();
    const fetchMock = vi.fn().mockResolvedValue(json(201, { data: { id: 'p1' } }));
    vi.stubGlobal('fetch', fetchMock);

    await api.post('/payments', { amount: 1 }, { idempotencyKey: 'key-123' });

    const [, init] = fetchMock.mock.calls[0];
    expect(new Headers(init.headers).get('Idempotency-Key')).toBe('key-123');
    expect(new Headers(init.headers).get('Content-Type')).toBe('application/json');
  });

  it('sends the refresh request with X-Requested-With: kafala and credentials include', async () => {
    const { refreshSession, getAccessToken } = await loadApi();
    const fetchMock = vi.fn().mockResolvedValue(refreshed('fresh'));
    vi.stubGlobal('fetch', fetchMock);

    const s = await refreshSession();

    expect(s).toEqual({ accessToken: 'fresh', user: { id: 'u1', fullName: 'Admin' } });
    expect(getAccessToken()).toBe('fresh');
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe('/api/v1/auth/refresh');
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('include');
    expect(new Headers(init.headers).get('X-Requested-With')).toBe('kafala');
  });

  it('refreshSession returns null when the refresh is rejected', async () => {
    const { refreshSession } = await loadApi();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(unauthorized()));
    expect(await refreshSession()).toBeNull();
  });

  it('refreshSession: 429 rejects with status 429 and keeps the session (not null)', async () => {
    const { refreshSession, setAccessToken, getAccessToken, onSessionEnded, ApiError } = await loadApi();
    setAccessToken('old');
    const ended = vi.fn();
    onSessionEnded(ended);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(429, { error: { status: 429, message: 'ThrottlerException: Too Many Requests' } })));

    const err = await refreshSession().catch((e) => e);

    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(429);
    expect(err.code).toBe('TOO_MANY_REQUESTS');
    expect(err.message).toBe('Too many requests. Please wait a minute and try again.');
    expect(getAccessToken()).toBe('old');
    expect(ended).not.toHaveBeenCalled();
  });

  it.each([500, 501, 502, 503, 504])('refreshSession: %i rejects with status 0 (offline), not a sign-out', async (status) => {
    const { refreshSession, setAccessToken, getAccessToken } = await loadApi();
    setAccessToken('old');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('oops', { status })));

    const err = await refreshSession().catch((e) => e);

    expect(err.status).toBe(0);
    expect(err.message).toBe('Could not reach the server. Check your connection and try again.');
    expect(getAccessToken()).toBe('old');
  });

  it.each([400, 401, 403, 404, 409])('refreshSession: %i resolves null (the session is over)', async (status) => {
    const { refreshSession } = await loadApi();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(status, { error: { status, message: 'x' } })));
    expect(await refreshSession()).toBeNull();
  });

  it('a 401 whose refresh gets 429: the call rejects with 429, the session stays, the next action retries the refresh', async () => {
    const { api, setAccessToken, getAccessToken, onSessionEnded } = await loadApi();
    setAccessToken('old');
    const ended = vi.fn();
    onSessionEnded(ended);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(unauthorized())
      .mockResolvedValueOnce(json(429, { error: { status: 429, message: 'ThrottlerException: Too Many Requests' } }))
      .mockResolvedValueOnce(unauthorized())
      .mockResolvedValueOnce(refreshed('new'))
      .mockResolvedValueOnce(json(200, { data: [] }));
    vi.stubGlobal('fetch', fetchMock);

    const err = await api.get('/workers').catch((e) => e);
    expect(err.status).toBe(429);
    expect(ended).not.toHaveBeenCalled();
    expect(getAccessToken()).toBe('old');

    const res = await api.get('/workers');
    expect(res.data).toEqual([]);
    expect(getAccessToken()).toBe('new');
    expect(ended).not.toHaveBeenCalled();
  });

  it('never refresh-retries /auth/* calls', async () => {
    const { api, onSessionEnded } = await loadApi();
    const ended = vi.fn();
    onSessionEnded(ended);
    const fetchMock = vi.fn().mockResolvedValue(json(401, {
      error: { status: 401, code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect.' },
    }));
    vi.stubGlobal('fetch', fetchMock);

    const err = await api.post('/auth/login', { email: 'a@b.c', password: 'x' }).catch((e) => e);

    expect(err.status).toBe(401);
    expect(err.message).toBe('Email or password is incorrect.');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(ended).not.toHaveBeenCalled();
  });

  it('serialises params: skips empty values, repeats array keys', async () => {
    const { api } = await loadApi();
    const fetchMock = vi.fn().mockResolvedValue(json(200, { data: [], meta: { page: 2 } }));
    vi.stubGlobal('fetch', fetchMock);

    const res = await api.get('/workers', { page: 2, q: '', sort: undefined, status: null, nat: ['BD', 'PK'] });

    expect(urlOf(fetchMock.mock.calls[0])).toBe('/api/v1/workers?page=2&nat=BD&nat=PK');
    expect(res).toEqual({ data: [], meta: { page: 2 } });
  });

  it('patch, put and del use the right method, body and content type; 204 gives data null', async () => {
    const { api, setAccessToken } = await loadApi();
    setAccessToken('tok');
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json(200, { data: { ok: 1 } }))
      .mockResolvedValueOnce(json(200, { data: { ok: 2 } }))
      .mockResolvedValueOnce(json(204));
    vi.stubGlobal('fetch', fetchMock);
    const blob = new Blob(['x'], { type: 'image/png' });

    await api.patch('/workers/W01', { phone: '1' });
    await api.put('/workers/W01/photo', blob, 'image/png');
    const del = await api.del('/expenses/e1');

    const [p, u, d] = fetchMock.mock.calls.map((c) => c[1]);
    expect(p.method).toBe('PATCH');
    expect(p.body).toBe('{"phone":"1"}');
    expect(u.method).toBe('PUT');
    expect(u.body).toBe(blob);
    expect(new Headers(u.headers).get('Content-Type')).toBe('image/png');
    expect(new Headers(u.headers).get('Authorization')).toBe('Bearer tok');
    expect(d.method).toBe('DELETE');
    expect(del).toEqual({ data: null, meta: undefined });
  });

  it('api.blob returns a Blob and refresh-retries on 401', async () => {
    const { api, setAccessToken } = await loadApi();
    setAccessToken('old');
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(unauthorized())
      .mockResolvedValueOnce(refreshed('new'))
      .mockResolvedValueOnce(new Response('img', { status: 200, headers: { 'Content-Type': 'image/jpeg' } }));
    vi.stubGlobal('fetch', fetchMock);

    const b = await api.blob('/workers/W01/photo');

    // Response is Node's (undici) under jsdom, so compare by shape rather than the jsdom Blob class.
    expect(Object.prototype.toString.call(b)).toBe('[object Blob]');
    expect(b.type).toBe('image/jpeg');
    expect(await b.text()).toBe('img');
    expect(new Headers(fetchMock.mock.calls[2][1].headers).get('Authorization')).toBe('Bearer new');
  });

  it('a 429 (rate limit) gives a readable, translatable message instead of the throttler text', async () => {
    const { api } = await loadApi();
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(json(429, { error: { status: 429, code: 'TOO_MANY_REQUESTS', message: 'ThrottlerException: Too Many Requests' } }))
      .mockResolvedValueOnce(new Response('Too Many Requests', { status: 429 })));

    const a = await api.get('/workers').catch((e) => e);
    const b = await api.get('/workers').catch((e) => e);

    for (const err of [a, b]) {
      expect(err.status).toBe(429);
      expect(err.code).toBe('TOO_MANY_REQUESTS');
      expect(err.message).toBe('Too many requests. Please wait a minute and try again.');
    }
  });

  it('a non-JSON error response still gives an ApiError with the status', async () => {
    const { api, ApiError } = await loadApi();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('Bad Gateway', { status: 502 })));

    const err = await api.get('/workers').catch((e) => e);

    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(502);
  });
});

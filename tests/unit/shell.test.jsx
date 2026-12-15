import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const nav = vi.hoisted(() => ({ path: '/', search: '', replace: null, push: null }));
vi.mock('next/navigation', () => ({
  usePathname: () => nav.path,
  useRouter: () => ({ replace: nav.replace, push: nav.push }),
  useSearchParams: () => new URLSearchParams(nav.search),
}));
vi.mock('next/link', async () => {
  const React = await import('react');
  return { default: ({ href, children, ...p }) => React.createElement('a', { href, ...p }, children) };
});

const { default: StoreProvider } = await import('@/components/StoreProvider');
const { default: Shell } = await import('@/components/Shell');
const { Avatar } = await import('@/components/ui');
const { clearSession } = await import('@/lib/api');

const json = (status, body) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const ADMIN = {
  id: 'u1', email: 'admin@kafala.local', fullName: 'Amal Admin', role: 'admin', mustChangePassword: false, language: 'en',
  permissions: ['workers:read', 'users:manage', 'audit:read'],
};
const VIEWER = { ...ADMIN, id: 'u2', fullName: 'Vera Viewer', role: 'viewer', permissions: ['workers:read'] };
const NATIONALITIES = [
  { code: 'BD', label: 'Bangladesh', adjective: 'Bangladeshi', slug: 'bangladesh' },
  { code: 'PK', label: 'Pakistan', adjective: 'Pakistani', slug: 'pakistan' },
];

/** A fake backend: /auth/refresh restores `user` (or 401 / network error), reference data loads. */
function server(user, { offline = false, refreshStatus, settings = { sampleResetEnabled: false } } = {}) {
  return vi.fn(async (url) => {
    const u = String(url);
    if (u.endsWith('/auth/refresh')) {
      if (offline) throw new TypeError('Failed to fetch');
      if (refreshStatus) return json(refreshStatus, { error: { status: refreshStatus, code: 'X', message: 'ThrottlerException: Too Many Requests' } });
      return user ? json(200, { data: { accessToken: 'tok', user } }) : json(401, { error: { status: 401, code: 'UNAUTHORIZED', message: 'Your session has ended.' } });
    }
    if (u.endsWith('/auth/logout')) return json(204);
    if (u.endsWith('/company')) return json(200, { data: { name: 'ACME Factory', type: 'LLC', unifiedNumber: '1' } });
    if (u.endsWith('/settings')) return json(200, { data: typeof settings === 'function' ? settings() : settings });
    if (u.endsWith('/nationalities')) return json(200, { data: NATIONALITIES });
    return json(404, { error: { status: 404, code: 'NOT_FOUND', message: 'Not found.' } });
  });
}

const renderShell = () => render(<StoreProvider><Shell><p>page body</p></Shell></StoreProvider>);

beforeEach(() => {
  nav.path = '/';
  nav.search = '';
  nav.replace = vi.fn();
  nav.push = vi.fn();
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  clearSession();
  vi.unstubAllGlobals();
});

describe('Shell auth gate', () => {
  it('with no session redirects to /login?next=/finance', async () => {
    nav.path = '/finance';
    vi.stubGlobal('fetch', server(null));
    renderShell();
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith('/login?next=/finance'));
    expect(screen.queryByText('page body')).toBeNull();
  });

  it('a user who must change the password is sent to /account?first=1, carrying next', async () => {
    nav.path = '/workers';
    vi.stubGlobal('fetch', server({ ...ADMIN, mustChangePassword: true }));
    renderShell();
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith('/account?first=1&next=/workers'));
    expect(screen.queryByText('page body')).toBeNull();
  });

  it('when the server cannot be reached it shows a retry state, not the login redirect', async () => {
    nav.path = '/finance';
    vi.stubGlobal('fetch', server(null, { offline: true }));
    renderShell();
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it.each([429, 500])('a %i from the startup refresh shows the retry state, not the login redirect', async (status) => {
    nav.path = '/finance';
    vi.stubGlobal('fetch', server(null, { refreshStatus: status }));
    renderShell();
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.getByText(status === 429
      ? 'Too many requests. Please wait a minute and try again.'
      : 'Could not reach the server. Check your connection and try again.')).toBeTruthy();
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('public pages render without the sidebar and without waiting for a session', () => {
    nav.path = '/login';
    vi.stubGlobal('fetch', server(null));
    renderShell();
    expect(screen.getByText('page body')).toBeTruthy();
    expect(screen.queryByRole('navigation')).toBeNull();
  });
});

describe('Shell navigation and header', () => {
  it('a viewer session renders no "Users" link', async () => {
    vi.stubGlobal('fetch', server(VIEWER));
    renderShell();
    expect(await screen.findByText('page body')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Users' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Audit' })).toBeNull();
  });

  it('an admin session renders the Users and Audit links', async () => {
    vi.stubGlobal('fetch', server(ADMIN));
    renderShell();
    expect(await screen.findByRole('link', { name: 'Users' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Audit' })).toBeTruthy();
  });

  it('nationality links come from /nationalities', async () => {
    vi.stubGlobal('fetch', server(ADMIN));
    renderShell();
    const link = await screen.findByRole('link', { name: 'Bangladeshi Workers' });
    expect(link.getAttribute('href')).toBe('/nationality/bangladesh');
    expect(screen.getByRole('link', { name: 'Pakistani Workers' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Indian Workers' })).toBeNull();
  });

  it('Escape closes the drawer and returns focus to the Menu button', async () => {
    vi.stubGlobal('fetch', server(ADMIN));
    renderShell();
    const menu = await screen.findByRole('button', { name: /Menu/ });
    fireEvent.click(menu);
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
    screen.getByRole('link', { name: 'Dashboard' }).focus();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
    expect(document.activeElement).toBe(menu);
  });

  it('on /worker/W01 "All Workers" has aria-current="page"', async () => {
    nav.path = '/worker/W01';
    vi.stubGlobal('fetch', server(ADMIN));
    renderShell();
    const link = await screen.findByRole('link', { name: 'All Workers' });
    expect(link.getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'Dashboard' }).getAttribute('aria-current')).toBeNull();
  });

  it('the header shows the full name, the translated role and a Logout button that signs out to /login', async () => {
    vi.stubGlobal('fetch', server(ADMIN));
    renderShell();
    expect(await screen.findByText('Amal Admin')).toBeTruthy();
    expect(screen.getByText('Administrator')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Logout' }));
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith('/login'));
    expect(nav.replace).not.toHaveBeenCalledWith(expect.stringContaining('next='));
    expect(fetch.mock.calls.some(([u, init]) => String(u).endsWith('/auth/logout') && init.method === 'POST')).toBe(true);
  });

  it('in Arabic the role label is translated', async () => {
    vi.stubGlobal('fetch', server({ ...VIEWER, language: 'ar' }));
    renderShell();
    expect(await screen.findByText('مشاهد')).toBeTruthy();
  });
});

describe('Avatar (Review Focus 6)', () => {
  it('ignores worker.photo and renders the SVG fallback', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { container } = render(<Avatar worker={{ name: 'x', photoUrl: null, photo: 'https://evil.example/x.png' }} />);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('svg')).not.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a photoUrl that is not the API photo path is never fetched', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { container } = render(<Avatar worker={{ name: 'x', photoUrl: 'https://evil.example/x.png' }} />);
    expect(container.querySelector('img')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('loads the API photo as a blob URL and revokes it on unmount', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('img', { status: 200, headers: { 'Content-Type': 'image/png' } }));
    vi.stubGlobal('fetch', fetchMock);
    const create = vi.fn(() => 'blob:photo-1');
    const revoke = vi.fn();
    vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL: create, revokeObjectURL: revoke }));

    const { container, unmount } = render(<Avatar worker={{ name: 'x', photoUrl: '/api/v1/workers/abc/photo?v=1' }} />);
    await waitFor(() => expect(container.querySelector('img')?.getAttribute('src')).toBe('blob:photo-1'));
    expect(String(fetchMock.mock.calls[0][0])).toBe('/api/v1/workers/abc/photo?v=1');
    unmount();
    expect(revoke).toHaveBeenCalledWith('blob:photo-1');
  });
});

describe('sample-data banner (M4)', () => {
  const BANNER = 'All names, numbers and amounts marked as sample data are invented and are not verified records.';

  it('shows on a deep link to any page when GET /settings says hasSampleData', async () => {
    nav.path = '/workers';
    vi.stubGlobal('fetch', server(ADMIN, { settings: { sampleResetEnabled: false, hasSampleData: true } }));
    renderShell();
    expect(await screen.findByText(BANNER)).toBeTruthy();
  });

  it('stays hidden when there is no sample data', async () => {
    nav.path = '/workers';
    vi.stubGlobal('fetch', server(ADMIN, { settings: { sampleResetEnabled: false, hasSampleData: false } }));
    renderShell();
    await screen.findByText('page body');
    await waitFor(() => expect(fetch.mock.calls.some(([u]) => String(u).endsWith('/settings'))).toBe(true));
    expect(screen.queryByText(BANNER)).toBeNull();
  });

  it('refreshSampleData re-reads /settings and hides the banner (e.g. after archiving the last sample worker)', async () => {
    const { useStore } = await import('@/components/StoreProvider');
    let sample = true;
    let store;
    function Probe() { store = useStore(); return null; }
    nav.path = '/workers';
    vi.stubGlobal('fetch', server(ADMIN, { settings: () => ({ sampleResetEnabled: false, hasSampleData: sample }) }));
    render(<StoreProvider><Shell><Probe /><p>page body</p></Shell></StoreProvider>);
    expect(await screen.findByText(BANNER)).toBeTruthy();
    sample = false;
    await store.refreshSampleData();
    await waitFor(() => expect(screen.queryByText(BANNER)).toBeNull());
  });
});

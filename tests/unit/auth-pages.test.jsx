import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const nav = vi.hoisted(() => ({ path: '/login', search: '', replace: null, push: null }));
vi.mock('next/navigation', () => ({
  usePathname: () => nav.path,
  useRouter: () => ({ replace: nav.replace, push: nav.push }),
  useSearchParams: () => new URLSearchParams(nav.search),
}));
vi.mock('next/link', async () => {
  const React = await import('react');
  return { default: ({ href, children, ...p }) => React.createElement('a', { href, ...p }, children) };
});

const { default: StoreProvider, useStore } = await import('@/components/StoreProvider');
const { default: LoginPage } = await import('@/app/login/page');
const { default: ForgotPage } = await import('@/app/forgot-password/page');
const { default: ResetPage } = await import('@/app/reset-password/page');
const { default: AccountPage } = await import('@/app/account/page');
const { clearSession } = await import('@/lib/api');
const { safeNext } = await import('@/lib/safeNext');

const json = (status, body) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const USER = { id: 'u1', email: 'a@b.c', fullName: 'Amal', role: 'hr', permissions: [], mustChangePassword: false, language: 'en' };

/** routes: { 'POST /auth/login': (body) => Response, ... }; refresh defaults to 401 (signed out). */
function server(routes = {}) {
  return vi.fn(async (url, init = {}) => {
    const path = String(url).replace('/api/v1', '').split('?')[0];
    const key = `${init.method ?? 'GET'} ${path}`;
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    if (routes[key]) return routes[key](body);
    if (key === 'POST /auth/refresh') return json(401, { error: { status: 401, code: 'UNAUTHORIZED', message: 'Your session has ended.' } });
    if (key.startsWith('GET ')) return json(200, { data: path === '/nationalities' ? [] : {} });
    return json(404, { error: { status: 404, code: 'NOT_FOUND', message: 'Not found.' } });
  });
}
const calls = (key) => fetch.mock.calls.filter(([u, i = {}]) => `${i.method ?? 'GET'} ${String(u).replace('/api/v1', '').split('?')[0]}` === key);
const inStore = (ui) => render(<StoreProvider>{ui}</StoreProvider>);
const type = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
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

describe('safeNext (open-redirect guard)', () => {
  it.each([
    ['/finance', '/finance'],
    ['/finance?x=1#y', '/finance?x=1#y'],
    ['/worker/W01?tab=pay#x', '/worker/W01?tab=pay#x'],
    [null, '/'],
    ['', '/'],
    ['//evil.example', '/'],
    ['//evil', '/'],
    ['/\\evil', '/'],
    ['/\\evil.example', '/'],
    ['https://evil', '/'],
    ['https://evil.example/x', '/'],
    ['javascript:alert(1)', '/'],
    ['finance', '/'],
    ['/\t/evil.com', '/'],
    ['/\n/evil.com', '/'],
    ['/\r\n/evil.com', '/'],
    ['/%2F%2Fevil', '/%2F%2Fevil'],
    ['/%2F/evil.example', '/%2F/evil.example'],
    ['/login', '/'],
    ['/login?next=/x', '/'],
  ])('%s -> %s', (input, out) => expect(safeNext(input)).toBe(out));
});

describe('login page', () => {
  it('signs in and goes to a safe `next`', async () => {
    nav.search = 'next=/finance';
    vi.stubGlobal('fetch', server({ 'POST /auth/login': () => json(200, { data: { accessToken: 'tok', user: USER } }) }));
    inStore(<LoginPage />);
    type('Email', 'a@b.c');
    type('Password', 'secret-123');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith('/finance'));
    expect(calls('POST /auth/login')[0][1].body).toBe(JSON.stringify({ email: 'a@b.c', password: 'secret-123' }));
  });

  it('a slow startup refresh that answers 401 after a successful login does not sign the user out', async () => {
    nav.search = 'next=/finance';
    let releaseRefresh;
    vi.stubGlobal('fetch', server({
      'POST /auth/refresh': () => new Promise((r) => { releaseRefresh = r; }),
      'POST /auth/login': () => json(200, { data: { accessToken: 'tok', user: USER } }),
    }));
    const Probe = () => <output data-testid="who">{useStore().session?.user?.fullName ?? 'none'}</output>;
    inStore(<><LoginPage /><Probe /></>);
    await vi.waitFor(() => expect(releaseRefresh).toBeTypeOf('function'));
    type('Email', 'a@b.c');
    type('Password', 'secret-123');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(screen.getByTestId('who').textContent).toBe('Amal'));

    releaseRefresh(json(401, { error: { status: 401, code: 'UNAUTHORIZED', message: 'Your session has ended. Please sign in again.' } }));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByTestId('who').textContent).toBe('Amal');
    expect(nav.replace).toHaveBeenCalledWith('/finance');
  });

  it('ignores an off-site `next` and goes to /', async () => {
    nav.search = 'next=//evil.example';
    vi.stubGlobal('fetch', server({ 'POST /auth/login': () => json(200, { data: { accessToken: 'tok', user: USER } }) }));
    inStore(<LoginPage />);
    type('Email', 'a@b.c');
    type('Password', 'secret-123');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith('/'));
  });

  it('a user who must change the password goes to /account?first=1, carrying next', async () => {
    nav.search = 'next=/finance';
    vi.stubGlobal('fetch', server({ 'POST /auth/login': () => json(200, { data: { accessToken: 'tok', user: { ...USER, mustChangePassword: true } } }) }));
    inStore(<LoginPage />);
    type('Email', 'a@b.c');
    type('Password', 'secret-123');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith('/account?first=1&next=/finance'));
  });

  it('shows the server message, and the button is disabled while pending (one request on double click)', async () => {
    let release;
    vi.stubGlobal('fetch', server({ 'POST /auth/login': () => new Promise((r) => { release = r; }) }));
    inStore(<LoginPage />);
    type('Email', 'a@b.c');
    type('Password', 'wrong');
    const button = screen.getByRole('button', { name: 'Sign in' });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(await screen.findByRole('button', { name: 'Signing in…' })).toHaveProperty('disabled', true);
    release(json(423, { error: { status: 423, code: 'LOCKED', message: 'Too many failed attempts. Try again in 15 minutes.' } }));
    expect(await screen.findByText('Too many failed attempts. Try again in 15 minutes.')).toBeTruthy();
    expect(calls('POST /auth/login')).toHaveLength(1);
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('links to Forgot password? and the email input is LTR', () => {
    vi.stubGlobal('fetch', server());
    inStore(<LoginPage />);
    expect(screen.getByLabelText('Email').getAttribute('dir')).toBe('ltr');
    expect(screen.getByRole('link', { name: 'Forgot password?' }).getAttribute('href')).toBe('/forgot-password');
  });
});

describe('forgot and reset pages', () => {
  it('forgot password always shows the same confirmation', async () => {
    vi.stubGlobal('fetch', server({ 'POST /auth/forgot-password': () => json(202, { data: { ok: true } }) }));
    inStore(<ForgotPage />);
    type('Email', 'nobody@b.c');
    fireEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect(await screen.findByText(/If an account exists for that email/)).toBeTruthy();
  });

  it('forgot password says to ask an administrator when the server sends no reset email', async () => {
    vi.stubGlobal('fetch', server({ 'GET /auth/forgot-password': () => json(200, { data: { resetEmailEnabled: false } }) }));
    inStore(<ForgotPage />);
    expect(await screen.findByText('Ask an administrator for a reset link.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send reset link' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Back to sign in' }).getAttribute('href')).toBe('/login');
  });

  it('forgot password keeps the form when reset emails are enabled', async () => {
    vi.stubGlobal('fetch', server({ 'GET /auth/forgot-password': () => json(200, { data: { resetEmailEnabled: true } }) }));
    inStore(<ForgotPage />);
    await waitFor(() => expect(calls('GET /auth/forgot-password')).toHaveLength(1));
    expect(screen.getByRole('button', { name: 'Send reset link' })).toBeTruthy();
    expect(screen.queryByText('Ask an administrator for a reset link.')).toBeNull();
  });

  it('reset password posts the token and returns to /login with a notice', async () => {
    nav.search = 'token=abc123';
    vi.stubGlobal('fetch', server({ 'POST /auth/reset-password': () => json(204) }));
    inStore(<ResetPage />);
    type('New password', 'newpass1234');
    type('Confirm new password', 'newpass1234');
    fireEvent.click(screen.getByRole('button', { name: 'Set new password' }));
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith('/login?reset=1'));
    expect(nav.replace.mock.calls[0][0]).toBe('/reset-password'); // the token left the address bar first
    expect(calls('POST /auth/reset-password')[0][1].body).toBe(JSON.stringify({ token: 'abc123', newPassword: 'newpass1234' }));
  });

  it('reset password checks that the two passwords match before sending', async () => {
    nav.search = 'token=abc123';
    vi.stubGlobal('fetch', server());
    inStore(<ResetPage />);
    type('New password', 'newpass1234');
    type('Confirm new password', 'newpass9999');
    fireEvent.click(screen.getByRole('button', { name: 'Set new password' }));
    expect(await screen.findByText('The passwords do not match.')).toBeTruthy();
    expect(calls('POST /auth/reset-password')).toHaveLength(0);
  });
});

describe('account page', () => {
  const signedIn = (user, routes = {}) => server({
    'POST /auth/refresh': () => json(200, { data: { accessToken: 'tok2', user } }),
    ...routes,
  });

  it('with ?first=1 shows the notice; changing the password refreshes the session and goes to next', async () => {
    nav.path = '/account';
    nav.search = 'first=1&next=/finance';
    let refreshUser = { ...USER, mustChangePassword: true };
    vi.stubGlobal('fetch', server({
      'POST /auth/refresh': () => json(200, { data: { accessToken: 'tok', user: refreshUser } }),
      'POST /auth/change-password': () => { refreshUser = { ...USER, mustChangePassword: false }; return json(204); },
    }));
    inStore(<AccountPage />);
    expect(await screen.findByText(/Choose a new password before you continue/)).toBeTruthy();
    type('Current password', 'oldpass1234');
    type('New password', 'newpass1234');
    type('Confirm new password', 'newpass1234');
    fireEvent.click(screen.getByRole('button', { name: 'Change password' }));
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith('/finance'));
    expect(calls('POST /auth/change-password')).toHaveLength(1);
    expect(calls('POST /auth/refresh').length).toBeGreaterThanOrEqual(2);
  });

  it('after a forced change an off-site next is ignored', async () => {
    nav.search = 'first=1&next=//evil.example';
    let refreshUser = { ...USER, mustChangePassword: true };
    vi.stubGlobal('fetch', server({
      'POST /auth/refresh': () => json(200, { data: { accessToken: 'tok', user: refreshUser } }),
      'POST /auth/change-password': () => { refreshUser = { ...USER, mustChangePassword: false }; return json(204); },
    }));
    inStore(<AccountPage />);
    await screen.findByText(/Choose a new password before you continue/);
    type('Current password', 'oldpass1234');
    type('New password', 'newpass1234');
    type('Confirm new password', 'newpass1234');
    fireEvent.click(screen.getByRole('button', { name: 'Change password' }));
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith('/'));
  });

  it('shows a server field error under the matching input', async () => {
    vi.stubGlobal('fetch', signedIn(USER, {
      'POST /auth/change-password': () => json(400, { error: { status: 400, code: 'VALIDATION', message: 'Current password is incorrect.', fields: { currentPassword: 'Current password is incorrect.' } } }),
    }));
    inStore(<AccountPage />);
    await screen.findByText('a@b.c');
    type('Current password', 'oldpass1234');
    type('New password', 'newpass1234');
    type('Confirm new password', 'newpass1234');
    fireEvent.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByText('Current password is incorrect.')).toBeTruthy();
    expect(screen.getByLabelText(/Current password/).getAttribute('aria-invalid')).toBe('true');
  });

  it('changing the language persists it on the server', async () => {
    vi.stubGlobal('fetch', signedIn(USER, { 'PATCH /auth/me/preferences': () => json(200, { data: { ...USER, language: 'ar' } }) }));
    inStore(<AccountPage />);
    await screen.findByText('a@b.c');
    fireEvent.change(screen.getByLabelText('Language'), { target: { value: 'ar' } });
    await waitFor(() => expect(calls('PATCH /auth/me/preferences')).toHaveLength(1));
    expect(calls('PATCH /auth/me/preferences')[0][1].body).toBe(JSON.stringify({ language: 'ar' }));
  });

  it('"Sign out of all devices" calls logout-all and goes to /login', async () => {
    vi.stubGlobal('fetch', signedIn(USER, { 'POST /auth/logout-all': () => json(204) }));
    inStore(<AccountPage />);
    await screen.findByText('a@b.c');
    fireEvent.click(screen.getByRole('button', { name: 'Sign out of all devices' }));
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith('/login'));
    expect(calls('POST /auth/logout-all')).toHaveLength(1);
  });
});

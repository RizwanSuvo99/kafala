import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

// A tiny URL store so router.replace really changes what useSearchParams returns.
const url = vi.hoisted(() => ({ search: '', subs: new Set(), parsed: null }));
vi.mock('next/navigation', async () => {
  const React = await import('react');
  const get = () => {
    if (!url.parsed || url.parsed.s !== url.search) url.parsed = { s: url.search, p: new URLSearchParams(url.search) };
    return url.parsed.p;
  };
  return {
    usePathname: () => '/users',
    useRouter: () => ({
      push: () => {},
      replace: (to) => { url.search = to.includes('?') ? to.split('?')[1] : ''; url.subs.forEach((f) => f()); },
    }),
    useSearchParams: () => React.useSyncExternalStore((f) => { url.subs.add(f); return () => url.subs.delete(f); }, get, get),
  };
});

const ME = '11111111-1111-4111-8111-111111111111';
const OTHER_ADMIN = '22222222-2222-4222-8222-222222222222';
const HR = '33333333-3333-4333-8333-333333333333';

const store = vi.hoisted(() => ({ perms: [], notify: null }));
vi.mock('@/components/StoreProvider', () => {
  const t = (s, vars = {}) => Object.entries(vars).reduce((o, [k, v]) => o.replace(`{${k}}`, v), s);
  return {
    COMPANY_NAME_KEY: 'k',
    useStore: () => ({
      t, lang: 'en', notify: store.notify,
      can: (p) => store.perms.includes(p),
      session: { user: { id: '11111111-1111-4111-8111-111111111111', fullName: 'Me Admin', role: 'admin' } },
    }),
    default: ({ children }) => children,
  };
});

const calls = vi.hoisted(() => ({ api: null }));
vi.mock('@/lib/api', async (orig) => {
  const real = await orig();
  calls.api = { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), del: vi.fn(), blob: vi.fn() };
  return { ...real, api: calls.api, default: calls.api };
});

const { ApiError } = await import('@/lib/api');
const { default: Users } = await import('@/app/users/page');
const { UserForm, validateUser } = await import('@/components/UserForm');

const user = (id, fullName, email, role, status = 'ACTIVE', lastLoginAt = null) => ({
  id, fullName, email, role, status, language: 'en', mustChangePassword: false, lastLoginAt, createdAt: '2026-12-01T08:00:00.000Z',
});
const USERS = [
  user(ME, 'Me Admin', 'me@example.com', 'admin', 'ACTIVE', '2026-12-14T09:30:00.000Z'),
  user(OTHER_ADMIN, 'Other Admin', 'other@example.com', 'admin'),
  user(HR, 'Hana HR', 'hana@example.com', 'hr', 'DISABLED'),
];
const ROLES = [
  { key: 'admin', name: 'Admin', permissions: [] }, { key: 'hr', name: 'HR', permissions: [] },
  { key: 'finance', name: 'Finance', permissions: [] }, { key: 'viewer', name: 'Viewer', permissions: [] },
];
const TEMP = 'Tmp7secretXq29Lk';
const LINK = 'http://localhost:3000/reset-password?token=very-secret-token';

const userCalls = () => calls.api.get.mock.calls.filter(([p]) => p === '/users');
const rowOf = (email) => screen.getByText(email).closest('tr');

beforeAll(() => { HTMLDialogElement.prototype.showModal ??= function showModal() { this.open = true; }; });
beforeEach(() => {
  url.search = '';
  store.perms = ['users:manage', 'audit:read'];
  store.notify = vi.fn();
  for (const fn of Object.values(calls.api)) fn.mockReset();
  calls.api.get.mockImplementation((path) => {
    if (path === '/roles') return Promise.resolve({ data: ROLES });
    if (path === '/users') return Promise.resolve({ data: USERS, meta: { page: 1, pageSize: 20, total: USERS.length, sort: 'fullName' } });
    return Promise.reject(new Error(`unexpected ${path}`));
  });
});
afterEach(cleanup);

describe('users page', () => {
  it('lists name, email, role, status and last login', async () => {
    render(<Users />);
    const row = (await screen.findByText('hana@example.com')).closest('tr');
    expect(within(row).getByText('Hana HR')).toBeTruthy();
    expect(within(row).getByText('HR')).toBeTruthy();
    expect(within(row).getByText('Disabled')).toBeTruthy();
    expect(within(row).getByText('Never')).toBeTruthy();
    expect(within(rowOf('me@example.com')).getByText('Administrator')).toBeTruthy();
  });

  it('shows the temporary password once, copies it, and drops it when the dialog closes', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    calls.api.post.mockResolvedValue({ data: { ...user('44444444-4444-4444-8444-444444444444', 'New Person', 'new@example.com', 'finance'), temporaryPassword: TEMP } });
    render(<Users />);
    await screen.findByText('me@example.com');
    fireEvent.click(screen.getByRole('button', { name: '+ Add user' }));
    const form = await screen.findByRole('dialog');
    fireEvent.change(within(form).getByLabelText('Email'), { target: { value: 'new@example.com' } });
    fireEvent.change(within(form).getByLabelText('Full name'), { target: { value: 'New Person' } });
    fireEvent.change(within(form).getByLabelText('Role'), { target: { value: 'finance' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls.api.post).toHaveBeenCalledWith('/users', { email: 'new@example.com', fullName: 'New Person', role: 'finance' }));
    const box = await screen.findByDisplayValue(TEMP);
    expect(box.readOnly).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(TEMP));
    expect(await screen.findByText('Copied')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByDisplayValue(TEMP)).toBeNull());
    expect(document.body.innerHTML).not.toContain(TEMP);
    expect(url.search).not.toContain(TEMP);
    // The list is refreshed for the new user.
    await waitFor(() => expect(userCalls().length).toBeGreaterThan(1));
  });

  it('client validation uses the server messages and sends nothing', async () => {
    render(<Users />);
    await screen.findByText('me@example.com');
    fireEvent.click(screen.getByRole('button', { name: '+ Add user' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Enter a valid email address.')).toBeTruthy();
    expect(screen.getByText('Enter the full name.')).toBeTruthy();
    expect(screen.getByText('Choose a role.')).toBeTruthy();
    expect(calls.api.post).not.toHaveBeenCalled();
  });

  it('a reset link is shown once and cleared on close', async () => {
    calls.api.post.mockResolvedValue({ data: { link: LINK } });
    render(<Users />);
    await screen.findByText('other@example.com');
    fireEvent.click(within(rowOf('other@example.com')).getByRole('button', { name: 'Reset link' }));
    await waitFor(() => expect(calls.api.post.mock.calls[0]?.[0]).toBe(`/users/${OTHER_ADMIN}/reset-password-link`));
    expect(await screen.findByDisplayValue(LINK)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByDisplayValue(LINK)).toBeNull());
    expect(document.body.innerHTML).not.toContain('very-secret-token');
  });

  it('shows the 409 last-admin message as a toast', async () => {
    calls.api.patch.mockRejectedValue(new ApiError({ status: 409, code: 'CONFLICT', message: 'At least one active administrator is required.' }));
    render(<Users />);
    await screen.findByText('other@example.com');
    fireEvent.click(within(rowOf('other@example.com')).getByRole('button', { name: 'Disable' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Disable' }));
    await waitFor(() => expect(calls.api.patch).toHaveBeenCalledWith(`/users/${OTHER_ADMIN}/status`, { status: 'DISABLED' }));
    await waitFor(() => expect(store.notify).toHaveBeenCalledWith('At least one active administrator is required.'));
  });

  it('enables a disabled user', async () => {
    calls.api.patch.mockResolvedValue({ data: { ...USERS[2], status: 'ACTIVE' } });
    render(<Users />);
    await screen.findByText('hana@example.com');
    const row = rowOf('hana@example.com');
    expect(within(row).queryByRole('button', { name: 'Reset link' })).toBeNull();
    fireEvent.click(within(row).getByRole('button', { name: 'Enable' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Enable' }));
    await waitFor(() => expect(calls.api.patch).toHaveBeenCalledWith(`/users/${HR}/status`, { status: 'ACTIVE' }));
  });

  it('edits a role with PATCH /users/:id', async () => {
    calls.api.patch.mockResolvedValue({ data: { ...USERS[1], role: 'viewer' } });
    render(<Users />);
    await screen.findByText('other@example.com');
    fireEvent.click(within(rowOf('other@example.com')).getByRole('button', { name: 'Edit role' }));
    const form = await screen.findByRole('dialog');
    fireEvent.change(within(form).getByLabelText('Role'), { target: { value: 'viewer' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls.api.patch).toHaveBeenCalledWith(`/users/${OTHER_ADMIN}`, { role: 'viewer' }));
  });

  it('has no Disable or role edit on your own row', async () => {
    render(<Users />);
    const row = (await screen.findByText('me@example.com')).closest('tr');
    expect(within(row).queryByRole('button', { name: 'Disable' })).toBeNull();
    expect(within(row).queryByRole('button', { name: 'Edit role' })).toBeNull();
    // A reset link for yourself would skip the current-password check on /account and sign you out everywhere.
    expect(within(row).queryByRole('button', { name: 'Reset link' })).toBeNull();
    expect(within(rowOf('other@example.com')).getByRole('button', { name: 'Reset link' })).toBeTruthy();
    expect(within(rowOf('other@example.com')).getByRole('button', { name: 'Disable' })).toBeTruthy();
  });

  it('the Disabled badge has its own tone', async () => {
    render(<Users />);
    const row = (await screen.findByText('hana@example.com')).closest('tr');
    expect(within(row).getByText('Disabled').className).toContain('bg-red-50');
  });

  it('validateUser checks the role against the keys from GET /roles', () => {
    const roles = [{ key: 'admin' }, { key: 'viewer' }];
    expect(validateUser({ role: 'finance' }, { create: false, roles }).role).toBe('Choose a role.');
    expect(validateUser({ role: 'viewer' }, { create: false, roles }).role).toBeUndefined();
    expect(validateUser({ role: 'toString' }, { create: false, roles }).role).toBe('Choose a role.');
  });

  it('a user id that is not a UUID shows the generic error instead of closing silently', async () => {
    const onClose = vi.fn();
    render(<UserForm user={{ ...USERS[1], id: '../admin/backup' }} roles={ROLES} onClose={onClose} />);
    const form = screen.getByRole('dialog');
    fireEvent.change(within(form).getByLabelText('Role'), { target: { value: 'viewer' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(store.notify).toHaveBeenCalledWith('Something went wrong. Please try again.'));
    expect(calls.api.patch).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('role filter and debounced search go to the request', async () => {
    render(<Users />);
    await screen.findByText('me@example.com');
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'hr' } });
    await waitFor(() => expect(userCalls().at(-1)[1].role).toBe('hr'));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'hana' } });
    await waitFor(() => expect(userCalls().at(-1)[1].q).toBe('hana'), { timeout: 1500 });
    expect(userCalls().at(-1)[1].role).toBe('hr');
    expect(userCalls().at(-1)[1].page).toBe(1);
  });

  it('ignores an unknown role in the URL', async () => {
    url.search = 'role=superuser&status=ZZZ';
    render(<Users />);
    await screen.findByText('me@example.com');
    expect(userCalls()[0][1].role).toBeFalsy();
    expect(userCalls()[0][1].status).toBeFalsy();
  });

  it('a Viewer sees the no-permission message and no request goes out', async () => {
    store.perms = ['workers:read'];
    render(<Users />);
    expect(await screen.findByText('You do not have permission to do this.')).toBeTruthy();
    await new Promise((r) => setTimeout(r, 30));
    expect(calls.api.get).not.toHaveBeenCalled();
  });
});

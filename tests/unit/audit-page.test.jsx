import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const url = vi.hoisted(() => ({ search: '', subs: new Set(), parsed: null, defer: false }));
vi.mock('next/navigation', async () => {
  const React = await import('react');
  const get = () => {
    if (!url.parsed || url.parsed.s !== url.search) url.parsed = { s: url.search, p: new URLSearchParams(url.search) };
    return url.parsed.p;
  };
  return {
    usePathname: () => '/audit',
    useRouter: () => ({
      push: () => {},
      replace: (to) => {
        const apply = () => { url.search = to.includes('?') ? to.split('?')[1] : ''; url.subs.forEach((f) => f()); };
        // Next's router.replace is a transition: the new search params arrive after the call returns.
        if (url.defer) setTimeout(apply, 20); else apply();
      },
    }),
    useSearchParams: () => React.useSyncExternalStore((f) => { url.subs.add(f); return () => url.subs.delete(f); }, get, get),
  };
});

const store = vi.hoisted(() => ({ perms: [] }));
vi.mock('@/components/StoreProvider', () => {
  const t = (s, vars = {}) => Object.entries(vars).reduce((o, [k, v]) => o.replace(`{${k}}`, v), s);
  return {
    COMPANY_NAME_KEY: 'k',
    useStore: () => ({ t, lang: 'en', notify: () => {}, can: (p) => store.perms.includes(p), session: { user: { id: 'me' } } }),
    default: ({ children }) => children,
  };
});

const calls = vi.hoisted(() => ({ api: null }));
vi.mock('@/lib/api', async (orig) => {
  const real = await orig();
  calls.api = { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), del: vi.fn(), blob: vi.fn() };
  return { ...real, api: calls.api, default: calls.api };
});

const { default: Audit } = await import('@/app/audit/page');

const ROWS = [
  {
    id: '12', at: '2026-12-14T09:30:00.000Z', actor: { id: 'a1', fullName: 'Me Admin' }, action: 'user.updated', entityType: 'user', entityId: 'u2',
    summary: 'Updated user other@example.com.',
    changes: { role: { from: 'admin', to: 'viewer' }, fullName: { from: '<b>Old</b>', to: '<img src=x onerror=alert(1)>' } },
  },
  {
    id: '11', at: '2026-12-13T08:00:00.000Z', actor: null, action: 'user.created', entityType: 'user', entityId: 'u3',
    summary: 'Created user new@example.com.', changes: { email: 'new@example.com', role: 'finance' },
  },
  { id: '10', at: '2026-12-12T08:00:00.000Z', actor: { id: 'a1', fullName: 'Me Admin' }, action: 'admin.backup', entityType: 'admin', entityId: null, summary: 'Downloaded a backup.', changes: null },
];

const auditCalls = () => calls.api.get.mock.calls.filter(([p]) => p === '/audit');

beforeEach(() => {
  url.search = '';
  url.defer = false;
  store.perms = ['audit:read'];
  for (const fn of Object.values(calls.api)) fn.mockReset();
  calls.api.get.mockImplementation((path) => (path === '/audit'
    ? Promise.resolve({ data: ROWS, meta: { page: 1, pageSize: 20, total: ROWS.length, sort: '-at' } })
    : Promise.reject(new Error(`unexpected ${path}`))));
});
afterEach(cleanup);

describe('audit page', () => {
  it('lists time, actor, action and summary', async () => {
    render(<Audit />);
    const row = (await screen.findByText('Updated user other@example.com.')).closest('tr');
    expect(within(row).getByText('Me Admin')).toBeTruthy();
    expect(within(row).getByText('user.updated')).toBeTruthy();
    expect(within(row).getByText(/2026/)).toBeTruthy();
    expect(within(screen.getByText('Created user new@example.com.').closest('tr')).getByText('System')).toBeTruthy();
  });

  it('the filters send entityType, from and to', async () => {
    render(<Audit />);
    await screen.findByText('Updated user other@example.com.');
    fireEvent.change(screen.getByLabelText('Record type'), { target: { value: 'user' } });
    await waitFor(() => expect(auditCalls().at(-1)[1].entityType).toBe('user'));
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-01' } });
    await waitFor(() => expect(auditCalls().at(-1)[1].from).toBe('2026-12-01'));
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-12-14' } });
    await waitFor(() => expect(auditCalls().at(-1)[1].to).toBe('2026-12-14'));
    expect(auditCalls().at(-1)[1]).toMatchObject({ entityType: 'user', from: '2026-12-01', to: '2026-12-14', page: 1 });
  });

  it('from after to blocks the request', async () => {
    render(<Audit />);
    await screen.findByText('Updated user other@example.com.');
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-10' } });
    await waitFor(() => expect(auditCalls().at(-1)[1].from).toBe('2026-12-10'));
    const before = auditCalls().length;
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-12-01' } });
    expect(await screen.findByText('The end date must be on or after the start date.')).toBeTruthy();
    await new Promise((r) => setTimeout(r, 50));
    expect(auditCalls().length).toBe(before);
  });

  it('two filter changes before the URL updates both stick', async () => {
    render(<Audit />);
    await screen.findByText('Updated user other@example.com.');
    url.defer = true;
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-01' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-12-14' } });
    await waitFor(() => expect(auditCalls().at(-1)[1]).toMatchObject({ from: '2026-12-01', to: '2026-12-14' }));
    expect(new URLSearchParams(url.search).get('from')).toBe('2026-12-01');
  });

  it('ignores an unknown entity type and a malformed date in the URL', async () => {
    url.search = 'entityType=../users&from=yesterday';
    render(<Audit />);
    await screen.findByText('Updated user other@example.com.');
    expect(auditCalls()[0][1].entityType).toBeFalsy();
    expect(auditCalls()[0][1].from).toBeFalsy();
  });

  it('an expanded row lists the changes as key / from / to text', async () => {
    render(<Audit />);
    const row = (await screen.findByText('Updated user other@example.com.')).closest('tr');
    fireEvent.click(within(row).getByRole('button', { name: 'Details' }));
    const list = await screen.findByRole('table', { name: 'Changes' });
    const cells = within(list).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell').map((c) => c.textContent));
    expect(cells).toEqual([
      ['role', 'admin', 'viewer'],
      ['fullName', '<b>Old</b>', '<img src=x onerror=alert(1)>'],
    ]);
    expect(list.querySelector('b')).toBeNull();
    expect(list.querySelector('img')).toBeNull();
    fireEvent.click(within(row).getByRole('button', { name: 'Hide details' }));
    await waitFor(() => expect(screen.queryByRole('table', { name: 'Changes' })).toBeNull());
  });

  it('plain values (no from/to) show in the To column', async () => {
    render(<Audit />);
    const row = (await screen.findByText('Created user new@example.com.')).closest('tr');
    fireEvent.click(within(row).getByRole('button', { name: 'Details' }));
    const list = await screen.findByRole('table', { name: 'Changes' });
    const cells = within(list).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell').map((c) => c.textContent));
    expect(cells).toEqual([['email', '—', 'new@example.com'], ['role', '—', 'finance']]);
    // A row without changes has nothing to expand.
    expect(within(screen.getByText('Downloaded a backup.').closest('tr')).queryByRole('button', { name: 'Details' })).toBeNull();
  });

  it('without audit:read shows the no-permission message and makes no request', async () => {
    store.perms = ['workers:read'];
    render(<Audit />);
    expect(await screen.findByText('You do not have permission to do this.')).toBeTruthy();
    await new Promise((r) => setTimeout(r, 30));
    expect(calls.api.get).not.toHaveBeenCalled();
  });
});

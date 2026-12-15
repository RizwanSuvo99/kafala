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
    usePathname: () => '/kafala',
    useRouter: () => ({
      push: () => {},
      replace: (to) => { url.search = to.includes('?') ? to.split('?')[1] : ''; url.subs.forEach((f) => f()); },
    }),
    useSearchParams: () => React.useSyncExternalStore((f) => { url.subs.add(f); return () => url.subs.delete(f); }, get, get),
  };
});

const store = vi.hoisted(() => ({ perms: [] }));
vi.mock('@/components/StoreProvider', () => {
  const t = (s, vars = {}) => Object.entries(vars).reduce((o, [k, v]) => o.replace(`{${k}}`, v), s);
  return {
    COMPANY_NAME_KEY: 'k',
    useStore: () => ({
      t, lang: 'en', notify: () => {}, money: (v) => `SAR ${v}`,
      can: (p) => store.perms.includes(p),
      company: { name: 'ACME' }, settings: { installmentAmount: 6000 },
      nationalities: [{ code: 'BD', label: 'Bangladesh', adjective: 'Bangladeshi', slug: 'bangladesh' }],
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

const { default: Kafala } = await import('@/app/kafala/page');

const mk = (n, kafalaStatus = 'Active') => ({
  id: `id-${n}`, code: `W0${n}`, name: `Worker ${n}`, nationality: 'BD', age: 30, gender: 'Male', passport: `BD123456${n}`, iqama: `21234567${n}0`,
  iqamaExpiry: '2027-06-01', mobile: '+966512345678', location: 'Riyadh', homeAddress: 'Dhaka', employer: `Employer ${n}`,
  previousEmployer: null, homeEmployer: null, jobTitle: 'Welder', employmentStatus: 'Active', kafalaStatus, transferDate: null,
  contractStart: '2025-01-01', contractExpiry: '2027-01-01', amount: 12000, record: 'entered', photoUrl: null, iqamaStatus: 'Valid', archivedAt: null,
  plan: { amount: 12000, months: 2, final: 6000, paid: 0, remaining: 12000, monthsLeft: 2, nextDue: 6000, pct: 0 },
});
const ALL = [mk(1), mk(2, 'Pending')];
const DASH = { data: { byKafalaStatus: { Active: 7, Pending: 5, Expired: 2, Completed: 1 } } };
let dash = DASH;

function route() {
  calls.api.get.mockImplementation((path, params) => {
    if (path === '/dashboard') return Promise.resolve(dash);
    const rows = params?.kafalaStatus ? ALL.filter((w) => w.kafalaStatus === params.kafalaStatus) : ALL;
    return Promise.resolve({ data: rows, meta: { page: 1, pageSize: 20, total: rows.length, sort: 'code' } });
  });
}
const workerCalls = () => calls.api.get.mock.calls.filter(([p]) => p === '/workers');
const dashCalls = () => calls.api.get.mock.calls.filter(([p]) => p === '/dashboard');

beforeAll(() => { HTMLDialogElement.prototype.showModal ??= function showModal() { this.open = true; }; });
beforeEach(() => {
  url.search = '';
  dash = DASH;
  for (const fn of Object.values(calls.api)) fn.mockReset();
  route();
});
afterEach(cleanup);

describe('Kafala page', () => {
  it('status buttons show counts from /dashboard byKafalaStatus', async () => {
    store.perms = ['workers:read', 'dashboard:read'];
    render(<Kafala />);
    expect(await screen.findByRole('button', { name: 'Pending (5)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Active (7)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Expired (2)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Completed (1)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'All statuses (15)' })).toBeTruthy();
    expect(await screen.findByText('Worker 1')).toBeTruthy();
  });

  it('clicking Pending requests kafalaStatus=Pending and shows only those rows', async () => {
    store.perms = ['workers:read', 'dashboard:read'];
    render(<Kafala />);
    await screen.findByText('Worker 1');
    fireEvent.click(screen.getByRole('button', { name: 'Pending (5)' }));
    await waitFor(() => expect(workerCalls().at(-1)[1]).toMatchObject({ kafalaStatus: 'Pending', page: 1, pageSize: 20 }));
    await waitFor(() => expect(screen.queryByText('Worker 1')).toBeNull());
    expect(screen.getByText('Worker 2')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Pending (5)' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('a Viewer sees no Edit button', async () => {
    store.perms = ['workers:read', 'dashboard:read'];
    render(<Kafala />);
    await screen.findByText('Worker 1');
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });

  it('Edit -> save reloads the list and the counts exactly once', async () => {
    store.perms = ['workers:read', 'dashboard:read', 'workers:update'];
    calls.api.patch.mockResolvedValue({ data: { ...ALL[0], kafalaStatus: 'Pending' } });
    render(<Kafala />);
    await screen.findByText('Worker 1');
    const w0 = workerCalls().length; const d0 = dashCalls().length;
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
    const dlg = await screen.findByRole('button', { name: 'Save' });
    fireEvent.change(within(dlg.closest('form')).getByLabelText(/Worker name/), { target: { value: 'Renamed' } });
    fireEvent.submit(dlg.closest('form'));
    await waitFor(() => expect(calls.api.patch).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(workerCalls().length).toBe(w0 + 1));
    await waitFor(() => expect(dashCalls().length).toBe(d0 + 1));
    await new Promise((r) => setTimeout(r, 50));
    expect(workerCalls().length).toBe(w0 + 1);
    expect(dashCalls().length).toBe(d0 + 1);
  });
});

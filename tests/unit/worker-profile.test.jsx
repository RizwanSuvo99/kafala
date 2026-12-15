import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const nav = vi.hoisted(() => ({ push: null }));
vi.mock('next/navigation', () => ({
  useParams: () => ({ id: 'W01' }),
  usePathname: () => '/worker/W01',
  useRouter: () => ({ push: nav.push, replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(''),
}));

const store = vi.hoisted(() => ({ perms: [], notify: null }));
vi.mock('@/components/StoreProvider', () => {
  const t = (s, vars = {}) => Object.entries(vars).reduce((o, [k, v]) => o.replace(`{${k}}`, v), s);
  return {
    COMPANY_NAME_KEY: 'k',
    useStore: () => ({
      t, lang: 'en', notify: store.notify, money: (v) => `SAR ${v}`,
      can: (p) => store.perms.includes(p),
      company: { name: 'ACME Factory' }, settings: { installmentAmount: 6000 },
      nationalities: [{ code: 'BD', label: 'Bangladesh', adjective: 'Bangladeshi', slug: 'bangladesh' }],
    }),
    default: ({ children }) => children,
  };
});

const calls = vi.hoisted(() => ({ api: null }));
vi.mock('@/lib/api', async (orig) => {
  const real = await orig();
  calls.api = { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), del: vi.fn(), blob: vi.fn(() => new Promise(() => {})) };
  return { ...real, api: calls.api, default: calls.api };
});

const { default: Profile } = await import('@/app/worker/[id]/page');
const { ApiError } = await import('@/lib/api');

const READ = ['workers:read', 'payments:read', 'expenses:read', 'dashboard:read', 'reports:read', 'reports:export', 'company:read'];
const ADMIN = [...READ, 'workers:create', 'workers:update', 'workers:archive', 'workers:restore', 'workers:update-amount', 'payments:create', 'payments:update', 'payments:void', 'expenses:create', 'expenses:update', 'expenses:delete'];

const WORKER = {
  id: '7d1c1f9e-0000-4000-8000-000000000001', code: 'W01', name: 'Rahim Uddin', nationality: 'BD', age: 30, gender: 'Male',
  passport: 'BD1234567', iqama: '2123456789', iqamaExpiry: '2027-06-01', mobile: '+966512345678', location: 'Riyadh',
  homeAddress: 'Dhaka', employer: 'ACME Factory', previousEmployer: null, homeEmployer: null, jobTitle: 'Welder',
  employmentStatus: 'Active', kafalaStatus: 'Active', transferDate: null, contractStart: '2025-01-01', contractExpiry: '2027-01-01',
  amount: 12000, record: 'entered', photoUrl: null, iqamaStatus: 'Valid', archivedAt: null,
  plan: { amount: 12000, months: 2, final: 6000, paid: 0, remaining: 12000, monthsLeft: 2, nextDue: 6000, pct: 0,
    schedule: [{ n: 1, amount: 6000, covered: 0, status: 'Due' }, { n: 2, amount: 6000, covered: 0, status: 'Due' }] },
};
const ACTIVITY = { audit: [
  { id: 2, at: '2026-12-10T09:30:00.000Z', action: 'worker.update', summary: 'Updated worker W01: name', actor: { fullName: 'Hana HR' } },
  { id: 1, at: '2026-12-01T08:00:00.000Z', action: 'worker.create', summary: 'Added worker W01: Rahim Uddin', actor: null },
], payments: [], expenses: [] };
const empty = { data: [], meta: { page: 1, pageSize: 20, total: 0, sort: '-date', totalAmount: 0 } };

function routeGets(worker = WORKER) {
  calls.api.get.mockImplementation((path) => {
    if (path === '/workers/W01') return worker instanceof Error ? Promise.reject(worker) : Promise.resolve({ data: worker });
    if (path === '/workers/W01/activity') return Promise.resolve({ data: ACTIVITY });
    return Promise.resolve(empty);
  });
}

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function showModal() { this.open = true; };
});
beforeEach(() => {
  nav.push = vi.fn();
  store.notify = vi.fn();
  for (const fn of Object.values(calls.api)) fn.mockReset?.();
  calls.api.blob.mockImplementation(() => new Promise(() => {}));
});
afterEach(cleanup);

describe('Worker profile', () => {
  it('a 404 shows "Worker not found."', async () => {
    store.perms = READ;
    routeGets(new ApiError({ status: 404, code: 'NOT_FOUND', message: 'Not found.' }));
    render(<Profile />);
    expect(await screen.findByText('Worker not found.')).toBeTruthy();
  });

  it('loads the worker, its payments and expenses by worker id, and the activity newest first', async () => {
    store.perms = READ;
    routeGets();
    render(<Profile />);
    expect(await screen.findByRole('heading', { name: 'Rahim Uddin' })).toBeTruthy();
    const items = await screen.findAllByRole('listitem');
    expect(items[0].textContent).toContain('Hana HR');
    expect(items[0].textContent).toContain('Updated worker W01: name');
    expect(items[1].textContent).toContain('—');
    const paths = calls.api.get.mock.calls.map(([p, q]) => [p, q?.workerId]);
    expect(paths).toContainEqual(['/payments', WORKER.id]);
    expect(paths).toContainEqual(['/expenses', WORKER.id]);
  });

  it('a Viewer sees no edit, archive or money buttons', async () => {
    store.perms = READ;
    routeGets();
    render(<Profile />);
    await screen.findByRole('heading', { name: 'Rahim Uddin' });
    for (const name of ['Edit worker', 'Archive worker', 'Update amount', 'Record payment', '+ Add expense']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
    expect(screen.getByRole('button', { name: 'Profile PDF' })).toBeTruthy();
  });

  it('Archive confirms, posts, notifies and goes back to /workers', async () => {
    store.perms = ADMIN;
    routeGets();
    calls.api.post.mockResolvedValue({ data: { ...WORKER, archivedAt: '2026-12-15T10:00:00.000Z' } });
    render(<Profile />);
    fireEvent.click(await screen.findByRole('button', { name: 'Archive worker' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('This hides the worker from lists and totals. Payments and expenses are kept. An administrator can restore it.')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Archive' }));
    await waitFor(() => expect(calls.api.post).toHaveBeenCalledWith(`/workers/${WORKER.id}/archive`));
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith('/workers'));
    expect(store.notify).toHaveBeenCalledWith('Worker archived.');
  });

  it('an archived worker (admin view) shows the Archived badge and hides edit and money actions', async () => {
    store.perms = ADMIN;
    routeGets({ ...WORKER, archivedAt: '2026-12-15T10:00:00.000Z' });
    render(<Profile />);
    expect(await screen.findByText('Archived')).toBeTruthy();
    for (const name of ['Edit worker', 'Archive worker', 'Update amount', 'Record payment', '+ Add expense']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
  });
});

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const nav = vi.hoisted(() => ({ push: null, replace: null, search: '' }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/workers',
  useRouter: () => ({ push: nav.push, replace: nav.replace }),
  useSearchParams: () => new URLSearchParams(nav.search),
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

const { WorkerForm } = await import('@/components/forms');

const HR = ['workers:read', 'workers:create', 'workers:update'];
const ADMIN = [...HR, 'workers:update-amount', 'workers:verify'];

const WORKER = {
  id: '7d1c1f9e-0000-4000-8000-000000000001', code: 'W01', name: 'Rahim Uddin', nationality: 'BD', age: 30, gender: 'Male',
  passport: 'BD1234567', iqama: '2123456789', iqamaExpiry: '2027-06-01', mobile: '+966512345678', location: 'Riyadh',
  homeAddress: 'Dhaka', employer: 'ACME Factory', previousEmployer: null, homeEmployer: null, jobTitle: 'Welder',
  employmentStatus: 'Active', kafalaStatus: 'Active', transferDate: null, contractStart: '2025-01-01', contractExpiry: '2027-01-01',
  amount: 12000, record: 'entered', photoUrl: null, iqamaStatus: 'Valid',
  plan: { amount: 12000, months: 2, final: 6000, paid: 0, remaining: 12000, monthsLeft: 2, nextDue: 6000, pct: 0 },
};

const label = (re) => screen.getByLabelText(re);
const type = (re, value) => fireEvent.change(label(re), { target: { value } });
const save = () => fireEvent.submit(screen.getByRole('button', { name: 'Save' }).closest('form'));

beforeAll(() => {
  // jsdom has no modal dialog support.
  HTMLDialogElement.prototype.showModal ??= function showModal() { this.open = true; };
});
beforeEach(() => {
  nav.push = vi.fn();
  nav.replace = vi.fn();
  nav.search = '';
  store.notify = vi.fn();
  for (const fn of Object.values(calls.api)) fn.mockReset?.();
  calls.api.blob.mockImplementation(() => new Promise(() => {}));
});
afterEach(cleanup);

describe('WorkerForm (edit)', () => {
  it('HR: amount is read-only, the record select is disabled, and PATCH sends only the changed field (no amount)', async () => {
    store.perms = HR;
    calls.api.patch.mockResolvedValue({ data: { ...WORKER, name: 'Rahim U.' } });
    const onSaved = vi.fn();
    const onClose = vi.fn();
    render(<WorkerForm worker={WORKER} onClose={onClose} onSaved={onSaved} />);
    expect(label(/Future Kafala amount/).readOnly).toBe(true);
    expect(label(/Record status/).disabled).toBe(true);
    type(/Worker name/, 'Rahim U.');
    save();
    await waitFor(() => expect(calls.api.patch).toHaveBeenCalledTimes(1));
    const [path, body] = calls.api.patch.mock.calls[0];
    expect(path).toBe(`/workers/${WORKER.id}`);
    expect(body).toEqual({ name: 'Rahim U.' });
    expect('amount' in body).toBe(false);
    expect('record' in body).toBe(false);
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ name: 'Rahim U.' })));
    expect(onClose).toHaveBeenCalled();
    expect(nav.push).not.toHaveBeenCalled();
  });

  it('Admin: amount is editable and sent as a number', async () => {
    store.perms = ADMIN;
    calls.api.patch.mockResolvedValue({ data: { ...WORKER, amount: 18000 } });
    render(<WorkerForm worker={WORKER} onClose={() => {}} onSaved={() => {}} />);
    expect(label(/Future Kafala amount/).readOnly).toBe(false);
    expect(label(/Record status/).disabled).toBe(false);
    type(/Future Kafala amount/, '18000');
    save();
    await waitFor(() => expect(calls.api.patch).toHaveBeenCalledTimes(1));
    expect(calls.api.patch.mock.calls[0][1]).toEqual({ amount: 18000 });
  });

  it('a removed photo is deleted through the API (no other change means no PATCH)', async () => {
    store.perms = HR;
    calls.api.del.mockResolvedValue({ data: null });
    const withPhoto = { ...WORKER, photoUrl: `/api/v1/workers/${WORKER.id}/photo?v=1` };
    const onSaved = vi.fn();
    render(<WorkerForm worker={withPhoto} onClose={() => {}} onSaved={onSaved} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove photo' }));
    save();
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(calls.api.patch).not.toHaveBeenCalled();
    expect(calls.api.del).toHaveBeenCalledWith(`/workers/${WORKER.id}/photo`);
  });

  it('shows a server field error under the matching input and keeps the dialog open', async () => {
    store.perms = HR;
    const { ApiError } = await import('@/lib/api');
    const msg = 'Another worker already has this Iqama number.';
    calls.api.patch.mockRejectedValue(new ApiError({ status: 409, code: 'CONFLICT', message: msg, fields: { iqama: msg } }));
    const onClose = vi.fn();
    render(<WorkerForm worker={WORKER} onClose={onClose} onSaved={() => {}} />);
    type(/Iqama number/, '2999999999');
    save();
    expect(await screen.findByText(msg)).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('WorkerForm (create)', () => {
  const fill = () => {
    type(/Worker name/, 'New Person');
    type(/^Age/, '28');
    type(/Passport number/, 'AB123456');
    type(/Iqama number/, '2111111111');
    type(/Iqama expiry date/, '2027-05-01');
    type(/Mobile number/, '+966500000001');
    type(/Current location in Saudi Arabia/, 'Jeddah');
    type(/Home country address/, 'Sylhet');
    type(/Job title/, 'Driver');
    type(/Contract start date/, '2026-01-01');
    type(/Contract expiry date/, '2028-01-01');
  };

  it('POSTs the worker and navigates to the new profile', async () => {
    store.perms = HR;
    calls.api.post.mockResolvedValue({ data: { ...WORKER, id: 'new-id', code: 'W21', name: 'New Person' } });
    const onSaved = vi.fn();
    render(<WorkerForm onClose={() => {}} onSaved={onSaved} />);
    fill();
    save();
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith('/worker/W21'));
    const [path, body] = calls.api.post.mock.calls[0];
    expect(path).toBe('/workers');
    expect(body).toMatchObject({ name: 'New Person', age: 28, employer: 'ACME Factory', nationality: 'BD' });
    expect('amount' in body).toBe(false);
    expect('record' in body).toBe(false);
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ code: 'W21' }));
    expect(calls.api.put).not.toHaveBeenCalled();
  });

  it('Admin create sends amount and record', async () => {
    store.perms = ADMIN;
    calls.api.post.mockResolvedValue({ data: { ...WORKER, id: 'new-id', code: 'W22' } });
    render(<WorkerForm onClose={() => {}} onSaved={() => {}} />);
    fill();
    type(/Future Kafala amount/, '24000');
    save();
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith('/worker/W22'));
    expect(calls.api.post.mock.calls[0][1]).toMatchObject({ amount: 24000, record: 'entered' });
  });
});

describe('WorkerDirectory', () => {
  const load = async () => (await import('@/components/WorkerDirectory')).default;
  const page = (rows, total = rows.length) => ({ data: rows, meta: { page: 1, pageSize: 12, total, sort: 'code' } });

  it('lists API workers linking to /worker/<code>, hides "+ Add new worker" without workers:create', async () => {
    store.perms = ['workers:read'];
    calls.api.get.mockResolvedValue(page([WORKER]));
    const WorkerDirectory = await load();
    render(<WorkerDirectory title="All Workers" />);
    expect((await screen.findByText('Rahim Uddin')).closest('a').getAttribute('href')).toBe('/worker/W01');
    expect(calls.api.get.mock.calls[0][0]).toBe('/workers');
    expect(calls.api.get.mock.calls[0][1]).toMatchObject({ pageSize: 12, sort: 'code', page: 1 });
    expect(screen.queryByRole('button', { name: /Add new worker/ })).toBeNull();
    expect(screen.queryByLabelText('Show archived')).toBeNull();
  });

  it('debounces search by 300 ms into the URL and offers Show archived to admins', async () => {
    store.perms = [...ADMIN, 'workers:restore'];
    calls.api.get.mockResolvedValue(page([]));
    const WorkerDirectory = await load();
    render(<WorkerDirectory title="All Workers" />);
    expect(screen.getByRole('button', { name: /Add new worker/ })).toBeTruthy();
    expect(screen.getByLabelText('Show archived')).toBeTruthy();
    vi.useFakeTimers();
    try {
      fireEvent.change(screen.getByPlaceholderText('Search by name, ID, Iqama or passport'), { target: { value: 'W0' } });
      fireEvent.change(screen.getByPlaceholderText('Search by name, ID, Iqama or passport'), { target: { value: 'W01' } });
      vi.advanceTimersByTime(299);
      expect(nav.replace).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(nav.replace).toHaveBeenCalledTimes(1);
      expect(nav.replace).toHaveBeenCalledWith('/workers?q=W01', { scroll: false });
    } finally {
      vi.useRealTimers();
    }
  });

  it('ignores unknown kafalaStatus, nationality and sort values from the URL', async () => {
    store.perms = ['workers:read'];
    nav.search = 'kafalaStatus=Bogus&nationality=XX&sort=password';
    calls.api.get.mockResolvedValue(page([]));
    const WorkerDirectory = await load();
    render(<WorkerDirectory title="All Workers" />);
    await waitFor(() => expect(calls.api.get).toHaveBeenCalled());
    const params = calls.api.get.mock.calls[0][1];
    expect(params.kafalaStatus).toBe('');
    expect(params.nationality).toBe('');
    expect(params.sort).toBe('code');
    nav.search = 'kafalaStatus=Expired&nationality=BD';
    cleanup();
    calls.api.get.mockClear();
    render(<WorkerDirectory title="All Workers" />);
    await waitFor(() => expect(calls.api.get).toHaveBeenCalled());
    expect(calls.api.get.mock.calls[0][1]).toMatchObject({ kafalaStatus: 'Expired', nationality: 'BD' });
  });
});

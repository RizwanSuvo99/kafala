import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

vi.mock('next/navigation', () => ({
  usePathname: () => '/worker/W01',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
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
      company: { name: 'ACME Factory' }, settings: { installmentAmount: 6000 }, nationalities: [],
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

const { default: PaymentTable } = await import('@/components/PaymentTable');
const { ApiError } = await import('@/lib/api');

const READ = ['workers:read', 'payments:read', 'expenses:read', 'dashboard:read', 'reports:read', 'reports:export', 'company:read'];
const VIEWER = READ;
const FINANCE = [...READ, 'workers:update-amount', 'payments:create', 'payments:update', 'payments:void', 'expenses:create', 'expenses:update', 'expenses:delete'];

const WORKER = { id: '7d1c1f9e-0000-4000-8000-000000000001', code: 'W01', name: 'Rahim Uddin', plan: { remaining: 6000 } };
const PAYMENT = {
  id: '9a1c1f9e-0000-4000-8000-0000000000aa', code: 'P0001', workerId: WORKER.id, worker: { id: WORKER.id, code: 'W01', name: WORKER.name },
  amount: 1500, date: '2026-11-02', method: 'Cash', reference: 'R-77', note: null,
  voidedAt: null, voidedBy: null, voidReason: null, createdAt: '2026-11-02T08:00:00.000Z', createdBy: null,
};
const VOIDED = { ...PAYMENT, id: '9a1c1f9e-0000-4000-8000-0000000000bb', code: 'P0002', amount: 700, voidedAt: '2026-11-03T08:00:00.000Z', voidReason: 'Entered twice' };
const page = (rows) => ({ data: rows, meta: { page: 1, pageSize: 20, total: rows.length, sort: '-date', totalAmount: 1500 } });

beforeAll(() => {
  // jsdom has no modal dialog support.
  HTMLDialogElement.prototype.showModal ??= function showModal() { this.open = true; };
});
beforeEach(() => {
  store.notify = vi.fn();
  for (const fn of Object.values(calls.api)) fn.mockReset?.();
  calls.api.get.mockResolvedValue(page([PAYMENT]));
});
afterEach(cleanup);

const renderTable = (props = {}) => render(<PaymentTable query={{ workerId: WORKER.id }} worker={WORKER} {...props} />);

describe('PaymentTable', () => {
  it('loads /payments for the query with pagination params', async () => {
    store.perms = FINANCE;
    renderTable();
    await screen.findByText('SAR 1500');
    const [path, params] = calls.api.get.mock.calls[0];
    expect(path).toBe('/payments');
    expect(params).toMatchObject({ workerId: WORKER.id, page: 1 });
    expect(params.includeVoided).toBeUndefined();
  });

  it('a Finance session shows Edit and Void on a payment row', async () => {
    store.perms = FINANCE;
    renderTable();
    await screen.findByText('SAR 1500');
    expect(screen.getByRole('button', { name: 'Edit' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Void' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
  });

  it('a Viewer session shows neither Edit nor Void', async () => {
    store.perms = VIEWER;
    renderTable();
    await screen.findByText('SAR 1500');
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Void' })).toBeNull();
  });

  it('Void with an empty reason shows "Enter a reason." and makes no API call', async () => {
    store.perms = FINANCE;
    renderTable();
    await screen.findByText('SAR 1500');
    fireEvent.click(screen.getByRole('button', { name: 'Void' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('The balance will go back up by SAR 1500.')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Void' }));
    expect(await within(dialog).findByText('Enter a reason.')).toBeTruthy();
    expect(calls.api.post).not.toHaveBeenCalled();
  });

  it('Void with a reason posts it, then reloads the list and reports the change', async () => {
    store.perms = FINANCE;
    calls.api.post.mockResolvedValue({ data: { ...PAYMENT, voidedAt: '2026-12-15T09:00:00.000Z' } });
    const onChanged = vi.fn();
    renderTable({ onChanged });
    await screen.findByText('SAR 1500');
    fireEvent.click(screen.getByRole('button', { name: 'Void' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: '  Entered twice  ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Void' }));
    await waitFor(() => expect(calls.api.post).toHaveBeenCalledWith(`/payments/${PAYMENT.id}/void`, { reason: 'Entered twice' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    await waitFor(() => expect(calls.api.get).toHaveBeenCalledTimes(2));
  });

  it('a server reason error is shown under the reason field', async () => {
    store.perms = FINANCE;
    const msg = 'Enter a reason of 3 to 300 characters.';
    calls.api.post.mockRejectedValue(new ApiError({ status: 400, code: 'VALIDATION_FAILED', message: 'Please correct the highlighted fields.', fields: { reason: msg } }));
    renderTable();
    await screen.findByText('SAR 1500');
    fireEvent.click(screen.getByRole('button', { name: 'Void' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: 'no' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Void' }));
    expect(await within(dialog).findByText(msg)).toBeTruthy();
  });

  it('"Show voided" requests voided rows and shows them struck through with a Voided badge and no actions', async () => {
    store.perms = FINANCE;
    renderTable();
    await screen.findByText('SAR 1500');
    calls.api.get.mockResolvedValue(page([PAYMENT, VOIDED]));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show voided' }));
    const cell = await screen.findByText('SAR 700');
    expect(calls.api.get.mock.calls.at(-1)[1]).toMatchObject({ includeVoided: 'true' });
    expect(cell.closest('td').className).toContain('line-through');
    const row = cell.closest('tr');
    expect(within(row).getByText('Voided')).toBeTruthy();
    expect(within(row).queryByRole('button', { name: 'Void' })).toBeNull();
    expect(within(row).queryByRole('button', { name: 'Edit' })).toBeNull();
  });

  it('shows the empty state when there are no payments', async () => {
    store.perms = FINANCE;
    calls.api.get.mockResolvedValue(page([]));
    renderTable();
    expect(await screen.findByText('No payments recorded yet.')).toBeTruthy();
  });
});

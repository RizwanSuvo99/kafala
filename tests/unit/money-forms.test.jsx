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
    usePathname: () => '/finance',
    useRouter: () => ({
      push: () => {},
      replace: (to) => { url.search = to.includes('?') ? to.split('?')[1] : ''; url.subs.forEach((f) => f()); },
    }),
    useSearchParams: () => React.useSyncExternalStore((f) => { url.subs.add(f); return () => url.subs.delete(f); }, get, get),
  };
});

const store = vi.hoisted(() => ({ perms: [], notify: null, settings: null }));
vi.mock('@/components/StoreProvider', () => {
  const t = (s, vars = {}) => Object.entries(vars).reduce((o, [k, v]) => o.replace(`{${k}}`, v), s);
  return {
    COMPANY_NAME_KEY: 'k',
    useStore: () => ({
      t, lang: 'en', notify: store.notify, money: (v) => `SAR ${v}`,
      can: (p) => store.perms.includes(p),
      company: { name: 'ACME' }, settings: store.settings, nationalities: [],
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

const { PaymentForm, AmountForm, ExpenseForm } = await import('@/components/forms');
const { default: ExpenseTable } = await import('@/components/ExpenseTable');
const { default: Finance } = await import('@/app/finance/page');
const { ApiError } = await import('@/lib/api');

const READ = ['workers:read', 'payments:read', 'expenses:read', 'dashboard:read', 'reports:read', 'reports:export', 'company:read'];
const FINANCE = [...READ, 'workers:update-amount', 'payments:create', 'payments:update', 'payments:void', 'expenses:create', 'expenses:update', 'expenses:delete'];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };

// SAR 12,000 at SAR 6,000 a month with SAR 3,000 paid: the first installment still owes SAR 3,000.
const WORKER = {
  id: '7d1c1f9e-0000-4000-8000-000000000001', code: 'W01', name: 'Rahim Uddin', amount: 12000,
  plan: { amount: 12000, months: 2, final: 6000, paid: 3000, remaining: 9000, monthsLeft: 2, nextDue: 6000, pct: 25 },
};
const PAYMENT = {
  id: '9a1c1f9e-0000-4000-8000-0000000000aa', code: 'P0001', workerId: WORKER.id, worker: { id: WORKER.id, code: 'W01', name: WORKER.name },
  amount: 1500, date: '2026-11-02', method: 'Cash', reference: 'R-77', note: null, voidedAt: null,
};
const EXPENSE = {
  id: 'e1c1f9e0-0000-4000-8000-0000000000cc', workerId: WORKER.id, worker: { id: WORKER.id, code: 'W01', name: WORKER.name },
  category: 'Iqama renewal', amount: 650, date: '2026-10-01', status: 'Planned', note: null,
};
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }));

beforeAll(() => {
  // jsdom has no modal dialog support.
  HTMLDialogElement.prototype.showModal ??= function showModal() { this.open = true; };
});
beforeEach(() => {
  store.perms = FINANCE;
  store.notify = vi.fn();
  store.settings = { installmentAmount: 6000, iqamaAlertDays: 90 };
  url.search = '';
  for (const fn of Object.values(calls.api)) fn.mockReset?.();
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('PaymentForm (create)', () => {
  it('shows the remaining balance and defaults the amount to the next due amount', () => {
    render(<PaymentForm mode="create" worker={WORKER} onClose={() => {}} />);
    expect(screen.getByText('SAR 9000')).toBeTruthy();
    expect(screen.getByLabelText(/Amount/).value).toBe('3000');
  });

  it('a double click on Save posts once, with a UUID Idempotency-Key', async () => {
    const d = deferred();
    calls.api.post.mockReturnValue(d.promise);
    const onSaved = vi.fn();
    render(<PaymentForm mode="create" worker={WORKER} onClose={() => {}} onSaved={onSaved} />);
    save();
    fireEvent.submit(screen.getByRole('button', { name: 'Saving…' }).closest('form'));
    expect(calls.api.post).toHaveBeenCalledTimes(1);
    const [path, body, opts] = calls.api.post.mock.calls[0];
    expect(path).toBe('/payments');
    expect(body).toMatchObject({ workerId: WORKER.id, amount: 3000, method: 'Bank transfer' });
    expect(opts.idempotencyKey).toMatch(UUID);
    d.resolve({ data: { ...PAYMENT, amount: 3000 } });
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });

  it('a retry after a network error sends the same Idempotency-Key', async () => {
    calls.api.post.mockRejectedValueOnce(new ApiError({ status: 0, code: 'NETWORK', message: 'Could not reach the server. Check your connection and try again.' }));
    calls.api.post.mockResolvedValueOnce({ data: PAYMENT });
    render(<PaymentForm mode="create" worker={WORKER} onClose={() => {}} />);
    save();
    await waitFor(() => expect(store.notify).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' }).disabled).toBe(false));
    save();
    await waitFor(() => expect(calls.api.post).toHaveBeenCalledTimes(2));
    const [a, b] = calls.api.post.mock.calls.map((c) => c[2].idempotencyKey);
    expect(a).toMatch(UUID);
    expect(b).toBe(a);
  });

  it('reopening the dialog uses a new Idempotency-Key', async () => {
    calls.api.post.mockResolvedValue({ data: PAYMENT });
    const first = render(<PaymentForm mode="create" worker={WORKER} onClose={() => {}} />);
    save();
    await waitFor(() => expect(calls.api.post).toHaveBeenCalledTimes(1));
    first.unmount();
    render(<PaymentForm mode="create" worker={WORKER} onClose={() => {}} />);
    save();
    await waitFor(() => expect(calls.api.post).toHaveBeenCalledTimes(2));
    const [a, b] = calls.api.post.mock.calls.map((c) => c[2].idempotencyKey);
    expect(b).not.toBe(a);
  });

  it('the date max and default are today in Asia/Riyadh, not the browser date', () => {
    const tz = process.env.TZ;
    process.env.TZ = 'America/New_York'; // the browser still thinks it is 14 December
    try {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-12-14T22:30:00Z'));
      render(<PaymentForm mode="create" worker={WORKER} onClose={() => {}} />);
      const date = screen.getByLabelText(/Payment date/);
      expect(date.max).toBe('2026-12-15');
      expect(date.value).toBe('2026-12-15');
    } finally {
      process.env.TZ = tz;
    }
  });
});

describe('PaymentForm (create) after an unconfirmed attempt', () => {
  const NET = () => new ApiError({ status: 0, code: 'NETWORK', message: 'Could not reach the server. Check your connection and try again.' });

  it('a network failure locks the details and the retry resends them unchanged with the same key', async () => {
    calls.api.post.mockRejectedValueOnce(NET()).mockResolvedValueOnce({ data: PAYMENT });
    const onSaved = vi.fn();
    render(<PaymentForm mode="create" worker={WORKER} onClose={() => {}} onSaved={onSaved} />);
    fireEvent.change(screen.getByLabelText(/Amount/), { target: { value: '1500' } });
    fireEvent.change(screen.getByLabelText(/Note/), { target: { value: 'first' } });
    save();
    expect(await screen.findByText('We could not confirm the previous attempt. Save again to finish it.')).toBeTruthy();
    for (const label of [/Amount/, /Payment date/, /Reference/, /Note/]) expect(screen.getByLabelText(label).readOnly).toBe(true);
    expect(screen.getByLabelText(/Method/).disabled).toBe(true);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' }).disabled).toBe(false));
    save();
    await waitFor(() => expect(calls.api.post).toHaveBeenCalledTimes(2));
    const [a, b] = calls.api.post.mock.calls;
    expect(b[1]).toEqual(a[1]);
    expect(b[2].idempotencyKey).toBe(a[2].idempotencyKey);
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(PAYMENT));
  });

  it('a 409 "already used" answer reports the payment as recorded and finishes', async () => {
    calls.api.post.mockRejectedValue(new ApiError({ status: 409, code: 'CONFLICT', message: 'This request was already used with different details.' }));
    const onSaved = vi.fn();
    const onClose = vi.fn();
    render(<PaymentForm mode="create" worker={WORKER} onClose={onClose} onSaved={onSaved} />);
    save();
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(store.notify).toHaveBeenCalledWith('This payment was already recorded.');
    expect(onClose).toHaveBeenCalled();
  });

  it('waits for the settings before offering the next due amount', () => {
    store.settings = null;
    const view = render(<PaymentForm mode="create" worker={WORKER} onClose={() => {}} />);
    expect(screen.queryByLabelText(/Amount/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Save' }).disabled).toBe(true);
    store.settings = { installmentAmount: 5000 };
    view.rerender(<PaymentForm mode="create" worker={WORKER} onClose={() => {}} />);
    // SAR 3,000 paid against SAR 5,000 installments: SAR 2,000 is still due on the first one.
    expect(screen.getByLabelText(/Amount/).value).toBe('2000');
  });
});

describe('PaymentForm (edit)', () => {
  it('prefills, PATCHes only the changed fields and sends no Idempotency-Key', async () => {
    calls.api.patch.mockResolvedValue({ data: { ...PAYMENT, amount: 1600 } });
    const onSaved = vi.fn();
    render(<PaymentForm mode="edit" worker={PAYMENT.worker} payment={PAYMENT} onClose={() => {}} onSaved={onSaved} />);
    expect(screen.getByLabelText(/Reference/).value).toBe('R-77');
    fireEvent.change(screen.getByLabelText(/Amount/), { target: { value: '1600' } });
    save();
    await waitFor(() => expect(calls.api.patch).toHaveBeenCalledWith(`/payments/${PAYMENT.id}`, { amount: 1600 }));
    expect(calls.api.patch.mock.calls[0][2]).toBeUndefined();
    expect(calls.api.post).not.toHaveBeenCalled();
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });
});

describe('AmountForm', () => {
  it('previews the plan with the configured installment and PATCHes the amount', async () => {
    calls.api.patch.mockResolvedValue({ data: { ...WORKER, amount: 15000 } });
    const onSaved = vi.fn();
    render(<AmountForm worker={WORKER} onClose={() => {}} onSaved={onSaved} />);
    fireEvent.change(screen.getByLabelText(/Future Kafala amount/), { target: { value: '15000' } });
    expect(screen.getByText('Final installment SAR 3000')).toBeTruthy();
    expect(screen.getByText('SAR 12000')).toBeTruthy(); // remaining = 15000 - 3000
    save();
    await waitFor(() => expect(calls.api.patch).toHaveBeenCalledWith(`/workers/${WORKER.id}/amount`, { amount: 15000 }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });

  it('shows the server "already paid" message under Amount', async () => {
    const msg = 'Amount cannot be lower than the SAR 5000 already paid.';
    calls.api.patch.mockRejectedValue(new ApiError({ status: 400, code: 'VALIDATION_FAILED', message: 'Please correct the highlighted fields.', fields: { amount: msg } }));
    render(<AmountForm worker={WORKER} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText(/Future Kafala amount/), { target: { value: '4000' } });
    save();
    const err = await screen.findByText(msg);
    expect(err.closest('label').textContent).toContain('Future Kafala amount');
  });
});

describe('ExpenseForm', () => {
  it('create without a fixed worker searches /workers?q= and posts the chosen worker', async () => {
    calls.api.get.mockResolvedValue({ data: [WORKER], meta: { page: 1, pageSize: 10, total: 1 } });
    calls.api.post.mockResolvedValue({ data: EXPENSE });
    render(<ExpenseForm mode="create" onClose={() => {}} />);
    const box = screen.getByRole('combobox', { name: /Worker/ });
    fireEvent.change(box, { target: { value: 'Rah' } });
    await waitFor(() => expect(calls.api.get).toHaveBeenCalledWith('/workers', expect.objectContaining({ q: 'Rah', pageSize: 10 }), expect.anything()));
    const option = await screen.findByRole('option', { name: /W01.*Rahim Uddin/ });
    expect(option).toBeTruthy();
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(box.value).toContain('Rahim Uddin');
    fireEvent.change(screen.getByLabelText(/^Amount/), { target: { value: '650' } });
    save();
    await waitFor(() => expect(calls.api.post).toHaveBeenCalledWith('/expenses', expect.objectContaining({ workerId: WORKER.id, amount: 650, status: 'Paid' })));
  });

  it('a picked worker is not searched for again on refocus, and only the active option is selected', async () => {
    calls.api.get.mockResolvedValue({ data: [WORKER, { ...WORKER, id: 'w2', code: 'W02', name: 'Karim' }], meta: { page: 1, pageSize: 10, total: 2 } });
    render(<ExpenseForm mode="create" onClose={() => {}} />);
    const box = screen.getByRole('combobox', { name: /Worker/ });
    fireEvent.change(box, { target: { value: 'W0' } });
    await screen.findByRole('option', { name: /Karim/ });
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(within(screen.getByRole('listbox')).getAllByRole('option').map((o) => o.getAttribute('aria-selected'))).toEqual(['true', 'false']);
    fireEvent.keyDown(box, { key: 'Enter' });
    fireEvent.blur(box);
    fireEvent.focus(box);
    await new Promise((r) => setTimeout(r, 450));
    expect(calls.api.get.mock.calls.every((c) => !String(c[1]?.q ?? '').includes('·'))).toBe(true);
    expect(within(screen.getByRole('listbox')).getAllByRole('option').map((o) => o.getAttribute('aria-selected'))).toEqual(['false', 'false']);
  });

  it('create without a chosen worker shows "Choose a worker." and makes no call', async () => {
    calls.api.get.mockResolvedValue({ data: [], meta: { page: 1, pageSize: 10, total: 0 } });
    render(<ExpenseForm mode="create" onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText(/^Amount/), { target: { value: '650' } });
    save();
    expect(await screen.findByText('Choose a worker.')).toBeTruthy();
    expect(calls.api.post).not.toHaveBeenCalled();
  });

  it('edit PATCHes only the changed fields, including the status', async () => {
    calls.api.patch.mockResolvedValue({ data: { ...EXPENSE, status: 'Paid' } });
    render(<ExpenseForm mode="edit" expense={EXPENSE} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText(/Status/), { target: { value: 'Paid' } });
    save();
    await waitFor(() => expect(calls.api.patch).toHaveBeenCalledWith(`/expenses/${EXPENSE.id}`, { status: 'Paid' }));
  });
});

describe('ExpenseTable', () => {
  it('a query change goes back to page 1 without a stale-page fetch', async () => {
    calls.api.get.mockResolvedValue({ data: [EXPENSE], meta: { page: 1, pageSize: 20, total: 45 } });
    const view = render(<ExpenseTable query={{}} />);
    await screen.findByText('SAR 650');
    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    await waitFor(() => expect(calls.api.get.mock.calls.at(-1)[1]).toMatchObject({ page: 2 }));
    const before = calls.api.get.mock.calls.length;
    view.rerender(<ExpenseTable query={{ status: 'Paid' }} />);
    await waitFor(() => expect(calls.api.get.mock.calls.length).toBeGreaterThan(before));
    const after = calls.api.get.mock.calls.slice(before).map((c) => c[1]);
    expect(after).toEqual([expect.objectContaining({ status: 'Paid', page: 1 })]);
  });
});

describe('Finance page', () => {
  const DASH = { data: { totals: { amount: 644500, paid: 246000, remaining: 398500, monthly: 108000, withBalance: 18 } } };
  const route = () => calls.api.get.mockImplementation((path) => {
    if (path === '/dashboard') return Promise.resolve(DASH);
    if (path === '/workers') return Promise.resolve({ data: [WORKER], meta: { page: 1, pageSize: 20, total: 1 } });
    return Promise.resolve({ data: [EXPENSE], meta: { page: 1, pageSize: 20, total: 1, totalAmount: 999 } });
  });

  it('shows KPIs from /dashboard totals and the installment table from /workers', async () => {
    route();
    render(<Finance />);
    expect(await screen.findByText('SAR 644500')).toBeTruthy();
    expect(screen.getByText('SAR 398500')).toBeTruthy();
    const row = (await screen.findAllByRole('link', { name: 'Rahim Uddin' }))[0].closest('tr');
    expect(within(row).getByText('2 × 6,000')).toBeTruthy();
    const params = calls.api.get.mock.calls.find((c) => c[0] === '/workers')[1];
    expect(params).toMatchObject({ page: 1, pageSize: 20 });
  });

  it('a Finance session sees Record payment, Update amount and + Add expense', async () => {
    route();
    render(<Finance />);
    await screen.findAllByRole('link', { name: 'Rahim Uddin' });
    expect(screen.getByRole('button', { name: 'Record payment' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Update amount' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '+ Add expense' })).toBeTruthy();
    await screen.findByText('SAR 650');
    expect(screen.getByRole('button', { name: 'Edit' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeTruthy();
  });

  it('a Viewer session sees none of the money controls', async () => {
    store.perms = READ;
    route();
    render(<Finance />);
    await screen.findAllByRole('link', { name: 'Rahim Uddin' });
    await screen.findByText('SAR 650');
    for (const name of ['Record payment', 'Update amount', '+ Add expense', 'Edit', 'Delete']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
  });

  it('the expense filters are sent to /expenses', async () => {
    route();
    render(<Finance />);
    await screen.findByText('SAR 650');
    fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'Work permit' } });
    await waitFor(() => expect(calls.api.get.mock.calls.filter((c) => c[0] === '/expenses').at(-1)[1]).toMatchObject({ category: 'Work permit', page: 1 }));
  });
});

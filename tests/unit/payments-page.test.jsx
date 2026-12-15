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
    usePathname: () => '/payments',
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

const { ApiError } = await import('@/lib/api');
const { default: Payments } = await import('@/app/payments/page');

const W1 = { id: '7d1c1f9e-0000-4000-8000-000000000001', code: 'W01', name: 'Rahim Uddin' };
const W2 = { id: '7d1c1f9e-0000-4000-8000-000000000002', code: 'W02', name: 'Karim Ali' };
const pay = (n, w, extra = {}) => ({ id: `p${n}`, code: `P000${n}`, workerId: w.id, worker: w, amount: 6000, method: 'Bank transfer', date: '2026-05-01', reference: null, note: null, voidedAt: null, ...extra });
const paymentCalls = () => calls.api.get.mock.calls.filter(([p]) => p === '/payments');

beforeAll(() => { window.scrollTo = () => {}; });
beforeEach(() => {
  url.search = ''; store.perms = ['payments:read', 'workers:read'];
  calls.api.get.mockReset();
  calls.api.get.mockImplementation((path, params) => {
    if (path === '/workers') return Promise.resolve({ data: [W1, W2], meta: { page: 1, pageSize: 10, total: 2 } });
    if (path === `/workers/${W1.id}`) return Promise.resolve({ data: W1 });
    if (path === '/payments') {
      const rows = params?.workerId ? [pay(1, W1), pay(2, W1)] : [pay(1, W1), pay(2, W1), pay(3, W2)];
      return Promise.resolve({ data: rows, meta: { page: 1, pageSize: 20, total: rows.length, totalAmount: params?.workerId ? 12000 : 18000 } });
    }
    return Promise.reject(new Error(`unexpected ${path}`));
  });
});
afterEach(cleanup);

describe('payment history page', () => {
  it('shows Total recorded from meta.totalAmount', async () => {
    render(<Payments />);
    expect(await screen.findByText('SAR 18000')).toBeTruthy();
    expect(paymentCalls()).toHaveLength(1);
  });

  it('filtering by a worker sends workerId, keeps one request, and shows the new total', async () => {
    render(<Payments />);
    await screen.findByText('SAR 18000');
    fireEvent.focus(screen.getByRole('combobox', { name: 'Worker' }));
    fireEvent.click(await screen.findByRole('option', { name: /W01/ }));
    expect(await screen.findByText('SAR 12000')).toBeTruthy();
    expect(url.search).toContain(`workerId=${W1.id}`);
    expect(paymentCalls()).toHaveLength(2);
    expect(paymentCalls()[1][1].workerId).toBe(W1.id);
  });

  it('resolves the worker label from the URL and can clear it', async () => {
    url.search = `workerId=${W1.id}`;
    render(<Payments />);
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Worker' }).value).toBe('W01 · Rahim Uddin'));
    expect(calls.api.get.mock.calls.filter(([p]) => p === `/workers/${W1.id}`)).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    await waitFor(() => expect(url.search).not.toContain('workerId'));
    expect(await screen.findByText('SAR 18000')).toBeTruthy();
  });

  it('from after to shows the error and makes no request for it', async () => {
    render(<Payments />);
    await screen.findByText('SAR 18000');
    const before = paymentCalls().length;
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-06-10' } });
    await waitFor(() => expect(paymentCalls().length).toBe(before + 1));
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-06-01' } });
    expect(await screen.findByText('The end date must be on or after the start date.')).toBeTruthy();
    await new Promise((r) => setTimeout(r, 50));
    expect(paymentCalls().length).toBe(before + 1);
  });

  it('method and Show voided go to the request once each', async () => {
    render(<Payments />);
    await screen.findByText('SAR 18000');
    fireEvent.change(screen.getByLabelText('Method'), { target: { value: 'SADAD' } });
    await waitFor(() => expect(paymentCalls().at(-1)[1].method).toBe('SADAD'));
    expect(paymentCalls()).toHaveLength(2);
    fireEvent.click(screen.getByLabelText('Show voided'));
    await waitFor(() => expect(paymentCalls().at(-1)[1].includeVoided).toBe('true'));
    expect(paymentCalls()).toHaveLength(3);
    expect(url.search).toContain('voided=1');
  });

  it('ignores an unknown method in the URL', async () => {
    url.search = 'method=Bitcoin';
    render(<Payments />);
    await screen.findByText('SAR 18000');
    expect(paymentCalls()[0][1].method).toBeFalsy();
  });

  it('ignores a non-UUID workerId (no path traversal)', async () => {
    url.search = 'workerId=../admin/backup';
    render(<Payments />);
    await screen.findByText('SAR 18000');
    expect(calls.api.get.mock.calls.every(([p]) => p === '/payments')).toBe(true);
    expect(paymentCalls()[0][1].workerId).toBeFalsy();
  });

  it('hides rows and total while the range is invalid', async () => {
    url.search = 'from=2026-06-10&to=2026-06-01';
    render(<Payments />);
    expect(await screen.findByText('The end date must be on or after the start date.')).toBeTruthy();
    expect(paymentCalls()).toHaveLength(0);
    expect(screen.queryByText('SAR 18000')).toBeNull();
  });

  it('drops a workerId whose worker is gone (404)', async () => {
    const id = '7d1c1f9e-0000-4000-8000-0000000000ff';
    url.search = `workerId=${id}`;
    const base = calls.api.get.getMockImplementation();
    calls.api.get.mockImplementation((path, params) => (path === `/workers/${id}` ? Promise.reject(new ApiError({ status: 404, code: 'NOT_FOUND', message: 'Not found' })) : base(path, params)));
    render(<Payments />);
    await waitFor(() => expect(url.search).not.toContain('workerId'));
  });
});

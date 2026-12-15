import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const url = vi.hoisted(() => ({ search: '', subs: new Set(), parsed: null }));
vi.mock('next/navigation', async () => {
  const React = await import('react');
  const get = () => {
    if (!url.parsed || url.parsed.s !== url.search) url.parsed = { s: url.search, p: new URLSearchParams(url.search) };
    return url.parsed.p;
  };
  return {
    usePathname: () => '/',
    useRouter: () => ({ push: () => {}, replace: (to) => { url.search = to.includes('?') ? to.split('?')[1] : ''; url.subs.forEach((f) => f()); } }),
    useSearchParams: () => React.useSyncExternalStore((f) => { url.subs.add(f); return () => url.subs.delete(f); }, get, get),
  };
});

const store = vi.hoisted(() => ({ setHasSampleData: null }));
vi.mock('@/components/StoreProvider', () => {
  const t = (s, vars = {}) => Object.entries(vars).reduce((o, [k, v]) => o.replace(`{${k}}`, v), s);
  return {
    useStore: () => ({ t, lang: 'en', money: (v) => `SAR ${v}`, setHasSampleData: store.setHasSampleData }),
    default: ({ children }) => children,
  };
});

const calls = vi.hoisted(() => ({ api: null }));
vi.mock('@/lib/api', async (orig) => {
  const real = await orig();
  calls.api = { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), del: vi.fn(), blob: vi.fn() };
  return { ...real, api: calls.api, default: calls.api };
});
const { default: Dashboard } = await import('@/app/page');

const DATA = {
  totals: { amount: 111111, paid: 22222, remaining: 88889, monthly: 33333, withBalance: 7, paidInPeriod: 4444 },
  headcount: { total: 12, byNationality: { BD: 5, PK: 4, IN: 3 }, activeEmployment: 10, pendingTransfers: 2, completedTransfers: 1 },
  byKafalaStatus: { Active: 8, Pending: 2, Expired: 1, Completed: 1 },
  progress: [{ key: 'all', amount: 100, paid: 20, remaining: 80, pct: 20 }],
  monthly: [{ month: '2026-12', value: 10, projected: false }, { month: '2027-01', value: 20, projected: true }],
  iqamaAlerts: [{ id: 'u1', code: 'W07', name: 'Rahim Uddin', nationality: 'BD', iqamaExpiry: '2026-12-30', iqamaStatus: 'Expiring soon' }],
  recentActivity: [{ at: '2026-12-14T09:00:00.000Z', actor: 'Admin User', action: 'payment.create', summary: 'Recorded payment P0001', entityType: 'payment', entityId: 'x' }],
  hasSampleData: true,
};

beforeEach(() => { url.search = ''; store.setHasSampleData = vi.fn(); calls.api.get.mockResolvedValue({ data: DATA }); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('Dashboard', () => {
  it('renders KPIs, paid in period, alerts link and recent activity, and pushes hasSampleData', async () => {
    render(<Dashboard />);
    expect(await screen.findByText('SAR 111111')).toBeTruthy();
    expect(screen.getByText('SAR 33333')).toBeTruthy();
    expect(screen.getByText('SAR 88889')).toBeTruthy();
    expect(screen.getByText(/Paid in period: SAR 4444/)).toBeTruthy();
    expect(screen.getByRole('link', { name: /Rahim Uddin/ }).getAttribute('href')).toBe('/worker/W07');
    expect(screen.getByText('Recorded payment P0001')).toBeTruthy();
    expect(screen.getByText('Admin User')).toBeTruthy();
    await waitFor(() => expect(store.setHasSampleData).toHaveBeenCalledWith(true));
    expect(calls.api.get.mock.calls[0][0]).toBe('/dashboard');
  });

  it('requests the range from the URL', async () => {
    url.search = 'from=2026-01-01&to=2026-06-30';
    render(<Dashboard />);
    await screen.findByText('SAR 111111');
    expect(calls.api.get.mock.calls[0][1]).toEqual({ from: '2026-01-01', to: '2026-06-30' });
  });

  it('shows an error and sends no request when from is after to', async () => {
    url.search = 'from=2026-06-30&to=2026-01-01';
    render(<Dashboard />);
    expect(await screen.findByText('The end date must be on or after the start date.')).toBeTruthy();
    expect(calls.api.get).not.toHaveBeenCalled();
  });

  it('changing the From input updates the request', async () => {
    render(<Dashboard />);
    await screen.findByText('SAR 111111');
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-03-01' } });
    await waitFor(() => expect(calls.api.get.mock.calls.at(-1)[1].from).toBe('2026-03-01'));
  });
});

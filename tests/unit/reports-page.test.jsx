import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const store = vi.hoisted(() => ({ perms: [], notify: vi.fn() }));
vi.mock('@/components/StoreProvider', () => ({
  useStore: () => ({ t: (s, v = {}) => Object.entries(v).reduce((o, [k, x]) => o.replace(`{${k}}`, x), s), money: (v) => `SAR ${v}`, notify: store.notify, can: (p) => store.perms.includes(p), nationalities: [{ code: 'BD', label: 'Bangladesh' }, { code: 'PK', label: 'Pakistan' }] }),
}));
const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/lib/api', () => ({ api, ApiError: class extends Error {} }));
const exp = vi.hoisted(() => ({ exportExcel: vi.fn(), exportPdf: vi.fn() }));
vi.mock('@/lib/export', () => exp);

const { default: Reports } = await import('@/app/reports/page');
const SUMMARY = [{ nationality: 'BD', workers: 3, amount: 36000, paid: 6000, remaining: 30000 }, { nationality: 'PK', workers: 2, amount: 24000, paid: 0, remaining: 24000 }];

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  store.perms = ['reports:read', 'reports:export']; store.notify.mockReset(); exp.exportExcel.mockReset(); exp.exportPdf.mockReset(); api.get.mockReset();
  api.get.mockImplementation((path) => (path === '/reports/summary' ? Promise.resolve({ data: SUMMARY }) : Promise.resolve({ data: { workers: [] } })));
});
afterEach(cleanup);

describe('Reports page', () => {
  it('shows the API summary and passes the nationality to export-data', async () => {
    render(<Reports />);
    await screen.findByText('SAR 36000');
    fireEvent.change(screen.getByLabelText('Nationality'), { target: { value: 'PK' } });
    expect(screen.getByText(/2 workers shown/)).toBeTruthy();
    fireEvent.click(screen.getByText('Export to Excel'));
    await waitFor(() => expect(exp.exportExcel).toHaveBeenCalledWith({ workers: [] }));
    expect(api.get).toHaveBeenCalledWith('/reports/export-data', { nationality: 'PK' });
  });
  it('disables both buttons with "Preparing…" while the export runs', async () => {
    let done; exp.exportPdf.mockReturnValue(new Promise((r) => { done = r; }));
    render(<Reports />);
    await screen.findByText('SAR 36000');
    fireEvent.click(screen.getByText('Export to PDF'));
    await screen.findByText('Preparing…');
    expect(screen.getByText('Export to Excel').disabled).toBe(true);
    done(); await screen.findByText('Export to PDF');
  });
  it('notifies and resets the button when the export-data fetch fails', async () => {
    api.get.mockImplementation((path) => (path === '/reports/summary' ? Promise.resolve({ data: SUMMARY }) : Promise.reject(new Error('Network down'))));
    render(<Reports />);
    await screen.findByText('SAR 36000');
    fireEvent.click(screen.getByText('Export to Excel'));
    await waitFor(() => expect(store.notify).toHaveBeenCalledWith('Network down'));
    expect(screen.getByText('Export to Excel').disabled).toBe(false);
    expect(exp.exportExcel).not.toHaveBeenCalled();
  });
  it('hides exports without reports:export and the summary without reports:read', async () => {
    store.perms = ['reports:read']; const a = render(<Reports />);
    await screen.findByText('SAR 36000');
    expect(screen.queryByText('Export to Excel')).toBeNull(); a.unmount();
    store.perms = ['reports:export']; render(<Reports />);
    expect(screen.getByText('Export to Excel')).toBeTruthy();
    expect(screen.queryByText('Summary by nationality')).toBeNull();
    expect(api.get).not.toHaveBeenCalledWith('/reports/summary', undefined);
  });
});

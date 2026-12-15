import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const { default: StoreProvider } = await import('@/components/StoreProvider');
const { default: CompanyProfile } = await import('@/app/company/page');
const { clearSession } = await import('@/lib/api');

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
let env;
const patchBody = () => {
  const c = fetch.mock.calls.find(([u, o]) => o?.method === 'PATCH' && String(u).endsWith('/company'));
  return c && JSON.parse(c[1].body);
};

beforeAll(() => { HTMLDialogElement.prototype.showModal ??= function showModal() { this.open = true; }; });
beforeEach(() => {
  localStorage.clear();
  env = { perms: ['company:update', 'dashboard:read'], company: { name: 'ACME Trading', type: 'Limited Liability Company', unifiedNumber: '7001234567' }, patch: null };
  vi.stubGlobal('fetch', vi.fn(async (url, opts = {}) => {
    const u = String(url);
    if (u.endsWith('/auth/refresh')) return json(200, { data: { accessToken: 'tok', user: { id: 'u1', email: 'a@b.c', fullName: 'Amal', role: 'admin', mustChangePassword: false, language: 'en', permissions: env.perms } } });
    if (u.endsWith('/settings')) return json(200, { data: { installmentAmount: 6000, sampleResetEnabled: false } });
    if (u.endsWith('/nationalities')) return json(200, { data: [] });
    if (u.includes('/dashboard')) return json(200, { data: { headcount: { total: 17 }, hasSampleData: false } });
    if (u.endsWith('/company') && opts.method === 'PATCH') return env.patch(JSON.parse(opts.body));
    if (u.endsWith('/company')) return json(200, { data: env.company });
    return json(404, { error: { status: 404, code: 'NOT_FOUND', message: 'Not found.' } });
  }));
});
afterEach(() => { cleanup(); clearSession(); vi.unstubAllGlobals(); });

describe('Company profile', () => {
  it('shows the store company values and the workforce count', async () => {
    env.perms = ['dashboard:read'];
    render(<StoreProvider><CompanyProfile /></StoreProvider>);
    expect(await screen.findByRole('heading', { name: 'ACME Trading' })).toBeTruthy();
    expect(screen.getByText('7001234567')).toBeTruthy();
    expect(await screen.findByText('17')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });

  it('Edit PATCHes only the changed fields and updates the displayed values', async () => {
    env.patch = (body) => json(200, { data: { ...env.company, ...body } });
    render(<StoreProvider><CompanyProfile /></StoreProvider>);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog');
    const name = within(dialog).getByLabelText('Company name');
    expect(name.value).toBe('ACME Trading');
    fireEvent.change(name, { target: { value: 'ACME Holding' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(patchBody()).toEqual({ name: 'ACME Holding' }));
    expect(await screen.findByRole('heading', { name: 'ACME Holding' })).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(localStorage.getItem('kafala-company-name')).toBe('ACME Holding');
  });

  it('checks the Unified National Number before saving and shows server field errors', async () => {
    env.patch = () => json(400, { error: { status: 400, code: 'VALIDATION', message: 'Please check the highlighted fields.', fields: { type: 'Enter the company type (2 to 100 characters).' } } });
    render(<StoreProvider><CompanyProfile /></StoreProvider>);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/^Unified National Number/), { target: { value: '123' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('A Unified National Number has 10 digits and starts with 7.')).toBeTruthy();
    expect(patchBody()).toBeUndefined();
    fireEvent.change(within(dialog).getByLabelText(/^Unified National Number/), { target: { value: '7001234567' } });
    fireEvent.change(within(dialog).getByLabelText(/^Company type/), { target: { value: 'LLC Co' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('Enter the company type (2 to 100 characters).')).toBeTruthy();
    expect(patchBody()).toEqual({ type: 'LLC Co' });
  });
});

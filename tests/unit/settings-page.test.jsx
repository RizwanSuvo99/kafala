import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const saved = vi.hoisted(() => ({ saveFile: null }));
vi.mock('@/lib/save', () => ({ saveFile: (...a) => saved.saveFile(...a) }));

const { default: StoreProvider, useStore } = await import('@/components/StoreProvider');
const { default: Settings } = await import('@/app/settings/page');
const { clearSession } = await import('@/lib/api');

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const ADMIN = ['admin:backup', 'admin:import', 'admin:sample-reset', 'dashboard:read', 'workers:read', 'workers:restore', 'company:update'];
const HR = ['dashboard:read', 'workers:read', 'workers:create'];

let env;
const calls = () => fetch.mock.calls.map(([u, o]) => `${o?.method ?? 'GET'} ${String(u).replace(/^.*\/api\/v1/, '')}`);
const bodyOf = (method, path) => {
  const c = fetch.mock.calls.find(([u, o]) => (o?.method ?? 'GET') === method && String(u).includes(path));
  return c && JSON.parse(c[1].body);
};

beforeAll(() => { HTMLDialogElement.prototype.showModal ??= function showModal() { this.open = true; }; });
beforeEach(() => {
  localStorage.clear();
  saved.saveFile = vi.fn(async () => {});
  env = { perms: ADMIN, sampleResetEnabled: true, total: 0, archived: 0, hasSampleData: false, importResult: null, resetResult: null };
  vi.stubGlobal('fetch', vi.fn(async (url, opts = {}) => {
    const u = String(url);
    const method = opts.method ?? 'GET';
    if (u.endsWith('/auth/refresh')) return json(200, { data: { accessToken: 'tok', user: { id: 'u1', email: 'a@b.c', fullName: 'Amal', role: 'admin', mustChangePassword: false, language: 'en', permissions: env.perms } } });
    if (u.endsWith('/settings')) return json(200, { data: { installmentAmount: 6000, iqamaAlertDays: 60, sampleResetEnabled: env.sampleResetEnabled } });
    if (u.endsWith('/company')) return json(200, { data: { name: 'ACME', type: 'Limited Liability Company', unifiedNumber: '7000000000' } });
    if (u.endsWith('/nationalities')) return json(200, { data: [] });
    if (u.includes('/dashboard')) return json(200, { data: { headcount: { total: env.total }, hasSampleData: env.hasSampleData } });
    if (u.includes('/workers') && u.includes('archived=true')) return json(200, { data: [], meta: { page: 1, pageSize: 1, total: env.archived, sort: 'code' } });
    if (u.endsWith('/auth/me/preferences') && method === 'PATCH') return json(200, { data: { language: JSON.parse(opts.body).language } });
    if (u.endsWith('/admin/backup')) return new Response('{"version":2}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (u.endsWith('/admin/import')) return env.importResult();
    if (u.endsWith('/admin/sample-reset')) return env.resetResult();
    return json(404, { error: { status: 404, code: 'NOT_FOUND', message: 'Not found.' } });
  }));
});
afterEach(() => { cleanup(); clearSession(); vi.unstubAllGlobals(); });

// Renders only once the store holds GET /settings, so "hidden" assertions run after settings have loaded.
const SettingsLoaded = () => (useStore().settings ? <p>settings-loaded</p> : null);
const renderPage = async () => {
  render(<StoreProvider><Settings /><SettingsLoaded /></StoreProvider>);
  await screen.findByRole('heading', { name: 'Settings' });
};
const chooseFile = (content) => {
  const input = document.querySelector('input[type="file"]');
  const file = new File([content], 'backup.json', { type: 'application/json' });
  fireEvent.change(input, { target: { files: [file] } });
};

describe('Settings page', () => {
  it('Admin sees the Backup and import card; downloading saves the /admin/backup blob', async () => {
    await renderPage();
    expect(await screen.findByRole('heading', { name: 'Backup and import' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Download backup' }));
    await waitFor(() => expect(saved.saveFile).toHaveBeenCalled());
    const [blob, name] = saved.saveFile.mock.calls[0];
    expect(JSON.parse(await blob.text()).version).toBe(2);
    expect(name).toMatch(/^backup-\d{4}-\d{2}-\d{2}\.json$/);
    expect(screen.getByText('Records are stored on the company server. Only signed-in staff can see them, according to their role.')).toBeTruthy();
  });

  it('HR sees no Backup card and no admin calls are made', async () => {
    env.perms = HR;
    await renderPage();
    await waitFor(() => expect(calls()).toContain('GET /company'));
    expect(screen.queryByRole('heading', { name: 'Backup and import' })).toBeNull();
    expect(screen.queryByText('Download backup')).toBeNull();
    expect(calls().some((c) => c.includes('archived=true'))).toBe(false);
  });

  it('Import is disabled while workers exist (active or archived) and enabled when both counts are 0', async () => {
    env.total = 3;
    await renderPage();
    await screen.findByText('Import is only possible while the database is empty.');
    expect(document.querySelector('input[type="file"]').disabled).toBe(true);
    cleanup();
    env.total = 0; env.archived = 1;
    await renderPage();
    await screen.findByText('Import is only possible while the database is empty.');
    expect(document.querySelector('input[type="file"]').disabled).toBe(true);
    cleanup();
    env.archived = 0;
    await renderPage();
    await waitFor(() => expect(document.querySelector('input[type="file"]').disabled).toBe(false));
    expect(screen.queryByText('Import is only possible while the database is empty.')).toBeNull();
  });

  it('a 422 shows the problems list in a modal', async () => {
    env.importResult = () => json(422, { error: { status: 422, code: 'IMPORT_INVALID', message: 'The file was not imported.', problems: [
      { path: 'workers[0].iqama', message: 'Another worker already has this Iqama number.' },
      { path: 'payments[2].code', message: 'Use a payment code like P000001.' },
    ] } });
    await renderPage();
    await waitFor(() => expect(document.querySelector('input[type="file"]').disabled).toBe(false));
    chooseFile('{"version":1,"workers":[],"payments":[],"expenses":[]}');
    const confirm = await screen.findByRole('dialog');
    expect(within(confirm).getByText('Import this backup?')).toBeTruthy();
    fireEvent.click(within(confirm).getByRole('button', { name: 'Import' }));
    const report = await screen.findByRole('dialog');
    expect(within(report).getByText('The file was not imported.')).toBeTruthy();
    expect(within(report).getByText('workers[0].iqama')).toBeTruthy();
    expect(within(report).getByText('Another worker already has this Iqama number.')).toBeTruthy();
    expect(within(report).getByText('payments[2].code')).toBeTruthy();
    expect(bodyOf('POST', '/admin/import')).toEqual({ version: 1, workers: [], payments: [], expenses: [] });
  });

  it('shows the server 409 message, and a successful import reloads reference data and the sample flag', async () => {
    env.importResult = () => json(409, { error: { status: 409, code: 'CONFLICT', message: 'Import is only possible while the database is empty.' } });
    await renderPage();
    await waitFor(() => expect(document.querySelector('input[type="file"]').disabled).toBe(false));
    chooseFile('{"version":2,"workers":[],"payments":[],"expenses":[]}');
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Import' }));
    expect(await screen.findByText('Import is only possible while the database is empty.', { selector: '[role="status"] *' })).toBeTruthy();

    env.importResult = () => { env.total = 2; return json(201, { data: { workers: 2, payments: 1, expenses: 0 } }); };
    const before = calls().filter((c) => c === 'GET /settings').length;
    chooseFile('{"version":2,"workers":[],"payments":[],"expenses":[]}');
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Import' }));
    await screen.findByText('Backup imported: 2 workers, 1 payments, 0 expenses.');
    await waitFor(() => expect(calls().filter((c) => c === 'GET /settings').length).toBe(before + 1));
    await waitFor(() => expect(document.querySelector('input[type="file"]').disabled).toBe(true));
  });

  it('rejects a file that is not JSON without calling the server', async () => {
    await renderPage();
    await waitFor(() => expect(document.querySelector('input[type="file"]').disabled).toBe(false));
    chooseFile('not json');
    await screen.findByText('That file is not a valid backup.');
    expect(calls().some((c) => c.includes('/admin/import'))).toBe(false);
  });

  it('refuses a file over the 20 MB import limit without reading or sending it', async () => {
    await renderPage();
    await waitFor(() => expect(document.querySelector('input[type="file"]').disabled).toBe(false));
    const file = new File(['{}'], 'big.json', { type: 'application/json' });
    Object.defineProperty(file, 'size', { value: 20 * 1024 * 1024 + 1 });
    const read = vi.spyOn(file, 'text');
    fireEvent.change(document.querySelector('input[type="file"]'), { target: { files: [file] } });
    await screen.findByText('The backup file is too large (maximum 20 MB).');
    expect(read).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls().some((c) => c.includes('/admin/import'))).toBe(false);
  });

  it('hides Reset to sample data unless sampleResetEnabled', async () => {
    env.sampleResetEnabled = false;
    await renderPage();
    await screen.findByRole('heading', { name: 'Backup and import' });
    await screen.findByText('settings-loaded');
    expect(screen.queryByRole('button', { name: 'Reset to sample data' })).toBeNull();
  });

  it('Reset to sample data asks for confirmation before calling the server', async () => {
    env.resetResult = () => { env.hasSampleData = true; return json(201, { data: { workers: 20, payments: 5, expenses: 3 } }); };
    await renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Reset to sample data' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Reset all data?')).toBeTruthy();
    expect(within(dialog).getByText('All workers, photos, payments and expenses will be deleted and replaced by the sample data. Users and the audit log are kept.')).toBeTruthy();
    expect(calls().some((c) => c.includes('/admin/sample-reset'))).toBe(false);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(calls().some((c) => c.includes('/admin/sample-reset'))).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Reset to sample data' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Reset' }));
    await waitFor(() => expect(calls()).toContain('POST /admin/sample-reset'));
    await screen.findByText('Sample data loaded: 20 workers, 5 payments, 3 expenses.');
  });

  it('the Language card saves the preference with PATCH /auth/me/preferences', async () => {
    await renderPage();
    await waitFor(() => expect(calls()).toContain('GET /settings'));
    fireEvent.click(screen.getByRole('button', { name: 'العربية' }));
    await waitFor(() => expect(bodyOf('PATCH', '/auth/me/preferences')).toEqual({ language: 'ar' }));
  });
});

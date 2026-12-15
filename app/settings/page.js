'use client';
import { useEffect, useState } from 'react';
import { useStore } from '@/components/StoreProvider';
import { Button, Card, Confirm, Modal, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { saveFile } from '@/lib/save';
import { todayRiyadh } from '@/lib/dates';
import { PERMS } from '@/lib/permissions';
import { useApi } from '@/lib/useApi';

const NOT_EMPTY = 'Import is only possible while the database is empty.';
/** Same as IMPORT_MAX_BYTES in backend/src/app.setup.ts (the JSON body limit of POST /admin/import). */
const IMPORT_MAX_BYTES = 20 * 1024 * 1024;
const counts = (t, msg, c) => t(msg, { w: c.workers, p: c.payments, e: c.expenses });

export default function Settings() {
  const { t, lang, setLang, can } = useStore();
  const admin = can(PERMS.ADMIN_BACKUP) || can(PERMS.ADMIN_IMPORT) || can(PERMS.ADMIN_SAMPLE_RESET);
  return <>
    <PageHeader title={t('Settings')} />
    <Card title={t('Language')}><div className="flex gap-2">{[['en', 'English'], ['ar', 'العربية']].map(([c, l]) => <Button key={c} variant={lang === c ? 'primary' : 'secondary'} onClick={() => setLang(c)}>{l}</Button>)}</div></Card>
    {admin && <BackupCard />}
    {!admin && <Card><p className="max-w-2xl text-sm text-stone-600">{t('Records are stored on the company server. Only signed-in staff can see them, according to their role.')}</p></Card>}
  </>;
}

/** Admin only: download a v2 backup, import into an empty database, reset to the sample data (dev/demo servers). */
function BackupCard() {
  const { t, can, notify, settings, reloadReference, setHasSampleData } = useStore();
  const [confirm, setConfirm] = useState(null);
  const [problems, setProblems] = useState(null);
  const [busy, setBusy] = useState('');
  const mayImport = can(PERMS.ADMIN_IMPORT);
  // Client-side hint only: the server re-checks (409) and also counts payments, expenses and deleted rows.
  const dash = useApi(can(PERMS.DASHBOARD_READ) ? '/dashboard' : null);
  const archived = useApi(mayImport && can(PERMS.WORKERS_RESTORE) ? '/workers' : null, { archived: 'true', pageSize: 1 });
  const known = dash.data && archived.meta && !dash.loading && !archived.loading;
  const empty = known && dash.data.headcount.total === 0 && archived.meta.total === 0;

  // Keeps the sample-data banner in step after an import or a sample reset.
  useEffect(() => { if (dash.data) setHasSampleData?.(!!dash.data.hasSampleData); }, [dash.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = () => { reloadReference(); dash.reload(); archived.reload(); };
  const run = (kind, task) => async () => {
    setBusy(kind);
    try { await task(); }
    catch (err) {
      if (err?.status === 422 && Array.isArray(err.problems)) setProblems(err.problems);
      else notify(t(err?.message || 'Something went wrong. Please try again.'));
    } finally { setBusy(''); }
  };

  const download = run('backup', async () => {
    const blob = await api.blob('/admin/backup');
    await saveFile(blob, `backup-${todayRiyadh()}.json`);
  });
  const chooseFile = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > IMPORT_MAX_BYTES) return notify(t('The backup file is too large (maximum 20 MB).'));
    let data;
    try { data = JSON.parse(await file.text()); } catch { data = null; }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return notify(t('That file is not a valid backup.'));
    setConfirm({
      title: 'Import this backup?', message: 'The records in this file will be added to the empty database.', action: 'Import',
      run: run('import', async () => {
        const { data: c } = await api.post('/admin/import', data);
        notify(counts(t, 'Backup imported: {w} workers, {p} payments, {e} expenses.', c));
        refresh();
      }),
    });
  };
  const reset = () => setConfirm({
    title: 'Reset all data?', message: 'All workers, photos, payments and expenses will be deleted and replaced by the sample data. Users and the audit log are kept.', action: 'Reset',
    run: run('reset', async () => {
      const { data: c } = await api.post('/admin/sample-reset');
      notify(counts(t, 'Sample data loaded: {w} workers, {p} payments, {e} expenses.', c));
      refresh();
    }),
  });

  const importDisabled = !empty || Boolean(busy);
  return <>
    <Card title={t('Backup and import')}>
      <div className="flex flex-wrap items-center gap-2">
        {can(PERMS.ADMIN_BACKUP) && <Button variant="primary" disabled={Boolean(busy)} onClick={download}>{t(busy === 'backup' ? 'Preparing…' : 'Download backup')}</Button>}
        {mayImport && <label aria-disabled={importDisabled} className={`rounded-md border border-stone-300 px-3.5 py-2 text-sm font-medium ${importDisabled ? 'cursor-not-allowed opacity-45' : 'cursor-pointer'}`}>
          {t(busy === 'import' ? 'Importing…' : 'Import backup')}<input type="file" accept="application/json,.json" className="sr-only" disabled={importDisabled} onChange={chooseFile} /></label>}
        {can(PERMS.ADMIN_SAMPLE_RESET) && settings?.sampleResetEnabled && <Button variant="danger" disabled={Boolean(busy)} onClick={reset}>{t('Reset to sample data')}</Button>}
      </div>
      {mayImport && known && !empty && <p className="mt-3 text-sm text-stone-600">{t(NOT_EMPTY)}</p>}
      <p className="mt-4 max-w-2xl text-sm text-stone-600">{t('Records are stored on the company server. Only signed-in staff can see them, according to their role.')}</p>
    </Card>
    {confirm && <Confirm title={t(confirm.title)} message={t(confirm.message)} action={confirm.action} onConfirm={confirm.run} onClose={() => setConfirm(null)} />}
    {problems && <Modal title={t('The file was not imported.')} onClose={() => setProblems(null)} wide>
      <p className="text-sm text-stone-600">{t('Fix these problems in the file and try again.')}</p>
      <ul className="mt-3 divide-y divide-stone-200 rounded-lg border border-stone-200 text-sm">
        {problems.map((p, i) => <li key={i} className="grid gap-1 px-3 py-2 sm:grid-cols-[14rem_1fr]">
          <code dir="ltr" className="break-all text-stone-600">{p.path}</code><span>{t(p.message)}</span></li>)}
      </ul>
      <div className="mt-5 flex justify-end"><Button onClick={() => setProblems(null)}>{t('Close')}</Button></div>
    </Modal>}
  </>;
}

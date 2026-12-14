'use client';
import { useState } from 'react';
import { isBackup, useStore } from '@/components/StoreProvider';
import { Button, Card, Confirm, PageHeader } from '@/components/ui';
import { saveFile } from '@/lib/save';
import { todayISO } from '@/lib/dates';

export default function Settings() {
  const { t, db, lang, setLang, reset, replaceAll, notify } = useStore();
  const [confirm, setConfirm] = useState(null);
  const restore = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!isBackup(data)) throw new Error('invalid');
      setConfirm({ title: 'Restore this backup?', message: 'Current records will be replaced.', action: 'Restore', run: () => replaceAll(data) });
    } catch { notify(t('That file is not a valid backup.')); }
  };
  return <>
    <PageHeader title={t('Settings')} />
    <Card title={t('Language')}><div className="flex gap-2">{[['en', 'English'], ['ar', 'العربية']].map(([c, l]) => <Button key={c} variant={lang === c ? 'primary' : 'secondary'} onClick={() => setLang(c)}>{l}</Button>)}</div></Card>
    <Card title={t('Backup and restore')}>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" onClick={() => saveFile(new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' }), `backup-${todayISO()}.json`).catch(() => notify(t('Export failed. Please try again.')))}>{t('Download backup')}</Button>
        <label className="cursor-pointer rounded-md border border-stone-300 px-3.5 py-2 text-sm font-medium">{t('Restore from backup')}<input type="file" accept="application/json,.json" className="sr-only" onChange={restore} /></label>
        <Button variant="danger" onClick={() => setConfirm({ title: 'Reset all data?', message: 'Your changes will be replaced by the 20 sample workers.', action: 'Reset', run: reset })}>{t('Reset to sample data')}</Button>
      </div>
      <p className="mt-4 max-w-2xl text-sm text-stone-600">{t('Data is saved in this browser only. There is no sign-in, so do not enter real personal data until a secured server and database are added.')}</p>
    </Card>
    {confirm && <Confirm title={t(confirm.title)} message={t(confirm.message)} action={confirm.action} onConfirm={confirm.run} onClose={() => setConfirm(null)} />}
  </>;
}

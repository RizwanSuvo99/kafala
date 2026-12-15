'use client';
import { useState } from 'react';
import { useStore } from '@/components/StoreProvider';
import { Button, Card, ErrorState, Flag, LoadingState, PageHeader, inputClass } from '@/components/ui';
import { NATIONS } from '@/data/options';
import { api } from '@/lib/api';
import { PERMS } from '@/lib/permissions';
import { useApi } from '@/lib/useApi';
import { exportExcel, exportPdf } from '@/lib/export';

export default function Reports() {
  const { t, money, notify, can, nationalities } = useStore();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(null);
  const canRead = can(PERMS.REPORTS_READ);
  const { data: rows, error, loading, reload } = useApi(canRead ? '/reports/summary' : null);
  const options = nationalities?.length ? nationalities.map((n) => [n.code, n.label]) : Object.entries(NATIONS).map(([c, n]) => [c, n.label]);
  const labelOf = (c) => options.find(([k]) => k === c)?.[1] ?? NATIONS[c]?.label ?? c;
  const shown = rows ? rows.filter((r) => !code || r.nationality === code).reduce((n, r) => n + r.workers, 0) : null;

  const run = async (kind, fn) => {
    if (busy) return;
    setBusy(kind);
    try {
      const { data } = await api.get('/reports/export-data', code ? { nationality: code } : undefined);
      await fn(data);
    } catch (e) {
      console.error(e);
      notify(t(e?.message || 'Export failed. Please try again.'));
    } finally { setBusy(null); }
  };
  const label = (kind, text) => (busy === kind ? t('Preparing…') : t(text));
  return <>
    <PageHeader title={t('Reports')} />
    {can(PERMS.REPORTS_EXPORT) && <Card title={t('Choose which workers to include.')}>
      <div className="flex flex-wrap items-center gap-2">
        <select value={code} onChange={(e) => setCode(e.target.value)} aria-label={t('Nationality')} className={`${inputClass} max-w-xs`}>
          <option value="">{t('All nationalities')}</option>{options.map(([c, l]) => <option key={c} value={c}>{t(l)}</option>)}</select>
        <Button variant="primary" disabled={!!busy} onClick={() => run('excel', exportExcel)}>{label('excel', 'Export to Excel')}</Button>
        <Button disabled={!!busy} onClick={() => run('pdf', exportPdf)}>{label('pdf', 'Export to PDF')}</Button>
      </div>
      <p className="mt-3 text-sm text-stone-600">{shown != null && <>{t('{n} workers shown', { n: shown })}. </>}{t('Excel includes workers, payments and company expenses. PDF reports are in English.')}</p>
    </Card>}
    {canRead && <Card title={t('Summary by nationality')}>
      {error ? <ErrorState error={error} onRetry={reload} /> : loading && !rows ? <LoadingState /> : rows && <div className="overflow-x-auto"><table className="w-full whitespace-nowrap text-sm tabular-nums">
        <thead className="text-stone-500"><tr>{['Nationality', 'Workers', 'Kafala amount', 'Paid', 'Remaining'].map((h) => <th key={h} className="py-2 pe-4 font-medium">{t(h)}</th>)}</tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.nationality} className="border-t border-stone-100"><td className="py-2 pe-4"><span className="flex items-center gap-2">{NATIONS[r.nationality] && <Flag code={r.nationality} />}{t(labelOf(r.nationality))}</span></td><td className="pe-4">{r.workers}</td><td className="pe-4">{money(r.amount)}</td><td className="pe-4">{money(r.paid)}</td><td className="font-semibold">{money(r.remaining)}</td></tr>))}</tbody>
      </table></div>}
    </Card>}
  </>;
}

'use client';
import { useState } from 'react';
import { useStore } from '@/components/StoreProvider';
import { Button, Card, Flag, PageHeader, inputClass } from '@/components/ui';
import { NATIONS } from '@/data/options';
import { totals } from '@/lib/finance';
import { exportExcel, exportPdf } from '@/lib/export';

export default function Reports() {
  const { t, db, money, notify } = useStore();
  const [code, setCode] = useState('');
  const list = db.workers.filter((w) => !code || w.nationality === code);
  const run = (fn) => fn(db, list).catch((e) => { console.error(e); notify(t('Export failed. Please try again.')); });
  return <>
    <PageHeader title={t('Reports')} />
    <Card title={t('Choose which workers to include.')}>
      <div className="flex flex-wrap items-center gap-2">
        <select value={code} onChange={(e) => setCode(e.target.value)} aria-label={t('Nationality')} className={`${inputClass} max-w-xs`}>
          <option value="">{t('All nationalities')}</option>{Object.entries(NATIONS).map(([c, n]) => <option key={c} value={c}>{t(n.label)}</option>)}</select>
        <Button variant="primary" onClick={() => run(exportExcel)}>{t('Export to Excel')}</Button>
        <Button onClick={() => run(exportPdf)}>{t('Export to PDF')}</Button>
      </div>
      <p className="mt-3 text-sm text-stone-600">{t('{n} workers shown', { n: list.length })}. {t('Excel includes workers, payments and company expenses. PDF reports are in English.')}</p>
    </Card>
    <Card title={t('Summary by nationality')}>
      <div className="overflow-x-auto"><table className="w-full whitespace-nowrap text-sm tabular-nums">
        <thead className="text-stone-500"><tr>{['Nationality', 'Workers', 'Kafala amount', 'Paid', 'Remaining'].map((h) => <th key={h} className="py-2 pe-4 font-medium">{t(h)}</th>)}</tr></thead>
        <tbody>{Object.entries(NATIONS).map(([c, n]) => { const ws = db.workers.filter((w) => w.nationality === c), s = totals(db, ws); return (
          <tr key={c} className="border-t border-stone-100"><td className="py-2 pe-4"><span className="flex items-center gap-2"><Flag code={c} />{t(n.label)}</span></td><td className="pe-4">{ws.length}</td><td className="pe-4">{money(s.amount)}</td><td className="pe-4">{money(s.paid)}</td><td className="font-semibold">{money(s.remaining)}</td></tr>); })}</tbody>
      </table></div>
    </Card>
  </>;
}

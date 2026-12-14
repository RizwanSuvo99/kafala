'use client';
import { useState } from 'react';
import { useStore } from './StoreProvider';
import { Button, PageHeader, inputClass } from './ui';
import WorkerCard from './WorkerCard';
import { WorkerForm } from './forms';
import { NATIONS, KAFALA } from '@/data/options';

export default function WorkerDirectory({ title, nationality }) {
  const { t, db } = useStore();
  const [q, setQ] = useState('');
  const [nation, setNation] = useState('');
  const [status, setStatus] = useState('');
  const [adding, setAdding] = useState(false);
  const code = nationality || nation;
  const list = db.workers.filter((w) => (!code || w.nationality === code) && (!status || w.kafalaStatus === status) && w.name.toLowerCase().includes(q.trim().toLowerCase()));
  return <>
    <PageHeader title={t(title)}><Button variant="primary" onClick={() => setAdding(true)}>+ {t('Add new worker')}</Button></PageHeader>
    <div className="grid gap-2 sm:grid-cols-3">
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search by name')} aria-label={t('Search by name')} className={inputClass} />
      <select value={code} disabled={!!nationality} onChange={(e) => setNation(e.target.value)} aria-label={t('Nationality')} className={inputClass}>
        <option value="">{t('All nationalities')}</option>{Object.entries(NATIONS).map(([c, n]) => <option key={c} value={c}>{t(n.label)}</option>)}</select>
      <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label={t('Kafala status')} className={inputClass}>
        <option value="">{t('All statuses')}</option>{KAFALA.map((s) => <option key={s} value={s}>{t(s)}</option>)}</select>
    </div>
    <p className="text-sm text-stone-600">{t('{n} workers shown', { n: list.length })}</p>
    {list.length ? <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{list.map((w) => <WorkerCard key={w.id} worker={w} />)}</div>
      : <div className="rounded-xl border border-dashed border-stone-300 p-10 text-center text-sm text-stone-600">{t('No worker matches these filters.')}<div className="mt-3"><Button onClick={() => { setQ(''); setNation(''); setStatus(''); }}>{t('Clear filters')}</Button></div></div>}
    {adding && <WorkerForm onClose={() => setAdding(false)} />}
  </>;
}

'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useStore } from '@/components/StoreProvider';
import { Badge, Button, Card, Flag, PageHeader } from '@/components/ui';
import { WorkerForm } from '@/components/forms';
import { KAFALA } from '@/data/options';
import { iqamaStatus } from '@/lib/dates';

export default function Kafala() {
  const { t, db } = useStore();
  const [filter, setFilter] = useState('');
  const [editing, setEditing] = useState(null);
  const list = db.workers.filter((w) => !filter || w.kafalaStatus === filter);
  return <>
    <PageHeader title={t('Kafala Management')} />
    <p className="rounded-md border border-gold-500 bg-amber-50/60 p-3 text-sm">{t('This system keeps internal records only. It does not carry out or confirm a Kafala transfer; transfers must be completed through the official Saudi government channels.')}</p>
    <div className="flex flex-wrap gap-2">{['', ...KAFALA].map((s) => (
      <Button key={s} aria-pressed={filter === s} variant={filter === s ? 'primary' : 'secondary'} onClick={() => setFilter(s)}>{t(s || 'All statuses')} ({db.workers.filter((w) => !s || w.kafalaStatus === s).length})</Button>))}</div>
    <Card>
      <div className="overflow-x-auto"><table className="w-full whitespace-nowrap text-sm">
        <thead className="text-stone-500"><tr>{['Worker', 'Current employer in Saudi Arabia', 'Kafala status', 'Kafala transfer date', 'Iqama status', 'Charged to worker', 'Actions'].map((h) => <th key={h} className="py-2 pe-4 font-medium">{t(h)}</th>)}</tr></thead>
        <tbody>{list.map((w) => <tr key={w.id} className="border-t border-stone-100">
          <td className="py-2.5 pe-4"><Link href={`/worker/${w.id}`} className="flex items-center gap-2 font-medium text-brand-800 underline"><Flag code={w.nationality} />{w.name}</Link></td>
          <td className="max-w-64 truncate pe-4" title={w.employer}><bdi>{w.employer}</bdi></td>
          <td className="pe-4"><Badge status={w.kafalaStatus} /></td><td className="pe-4 tabular-nums" dir="ltr">{w.transferDate || '-'}</td>
          <td className="pe-4"><Badge status={iqamaStatus(w)} /></td><td className="pe-4 tabular-nums">0</td>
          <td><Button onClick={() => setEditing(w)}>{t('Edit')}</Button></td></tr>)}</tbody>
      </table></div>
    </Card>
    {editing && <WorkerForm worker={editing} onClose={() => setEditing(null)} />}
  </>;
}

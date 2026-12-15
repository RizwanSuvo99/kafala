'use client';
import Link from 'next/link';
import { Suspense, useEffect, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useStore } from '@/components/StoreProvider';
import { Badge, Button, Card, ErrorState, Flag, LoadingState, PageHeader, Pagination, inputClass } from '@/components/ui';
import { WorkerForm } from '@/components/forms';
import { KAFALA } from '@/data/options';
import { useApi } from '@/lib/useApi';
import { PERMS } from '@/lib/permissions';

const PAGE_SIZE = 20;

// useSearchParams needs a Suspense boundary in the App Router (Next 16).
export default function Kafala() {
  return <Suspense fallback={<LoadingState />}><KafalaView /></Suspense>;
}

function KafalaView() {
  const { t, can } = useStore();
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const latest = useRef(sp);
  latest.current = sp;

  // Filter, search and page live in the URL; unknown values are ignored.
  const q = sp.get('q') ?? '';
  const filter = KAFALA.includes(sp.get('kafalaStatus')) ? sp.get('kafalaStatus') : '';
  const page = Math.max(1, Number.parseInt(sp.get('page'), 10) || 1);

  /** Merges `patch` into the URL; any change other than the page goes back to page 1 in the same update. */
  const setParams = (patch) => {
    const next = new URLSearchParams(latest.current.toString());
    if (!('page' in patch)) next.delete('page');
    for (const [k, v] of Object.entries(patch)) {
      if (v === '' || v == null || (k === 'page' && v === 1)) next.delete(k);
      else next.set(k, String(v));
    }
    const s = next.toString();
    router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
  };

  // Search box: typed text is pushed to the URL after 300 ms; a URL change (back/forward) updates the box.
  const [text, setText] = useState(q);
  const committed = useRef(q);
  useEffect(() => {
    if (q !== committed.current) { committed.current = q; setText(q); }
  }, [q]);
  useEffect(() => {
    const value = text.trim();
    if (value === committed.current) return undefined;
    const id = setTimeout(() => { committed.current = value; setParams({ q: value }); }, 300);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  const { data, meta, error, loading, reload } = useApi('/workers', { kafalaStatus: filter, q, page, pageSize: PAGE_SIZE, sort: 'code' });
  const counts = useApi('/dashboard');
  const list = data ?? [];
  const byStatus = counts.data?.byKafalaStatus;
  const countOf = (s) => (byStatus ? (s ? byStatus[s] ?? 0 : KAFALA.reduce((n, k) => n + (byStatus[k] ?? 0), 0)) : null);

  // A page past the end moves back to the last page.
  useEffect(() => {
    if (!loading && !error && meta && page > 1 && list.length === 0) setParams({ page: Math.max(1, Math.ceil(meta.total / PAGE_SIZE)) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, error, meta, page, list.length]);

  const [editing, setEditing] = useState(null);
  const canEdit = can(PERMS.WORKERS_UPDATE);
  // One reload per save: the table and the status counts.
  const saved = () => { reload(); counts.reload(); };
  const clear = () => { setText(''); committed.current = ''; setParams({ q: '', kafalaStatus: '' }); };

  return <>
    <PageHeader title={t('Kafala Management')} />
    <p className="rounded-md border border-gold-500 bg-amber-50/60 p-3 text-sm">{t('This system keeps internal records only. It does not carry out or confirm a Kafala transfer; transfers must be completed through the official Saudi government channels.')}</p>
    <div className="flex flex-wrap gap-2">{['', ...KAFALA].map((s) => (
      <Button key={s} aria-pressed={filter === s} variant={filter === s ? 'primary' : 'secondary'} onClick={() => setParams({ kafalaStatus: s })}>{t(s || 'All statuses')}{countOf(s) != null && ` (${countOf(s)})`}</Button>))}</div>
    <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder={t('Search by name, ID, Iqama or passport')} aria-label={t('Search by name, ID, Iqama or passport')} className={`${inputClass} sm:max-w-sm`} />
    <Card>
      {error ? <ErrorState error={error} onRetry={reload} />
        : loading && !data ? <LoadingState />
        : list.length ? <div className={`overflow-x-auto ${loading ? 'opacity-60' : ''}`} aria-busy={loading}><table className="w-full whitespace-nowrap text-sm">
        <thead className="text-stone-500"><tr>{['Worker', 'Current employer in Saudi Arabia', 'Kafala status', 'Kafala transfer date', 'Iqama status', 'Charged to worker', ...(canEdit ? ['Actions'] : [])].map((h) => <th key={h} className="py-2 pe-4 font-medium">{t(h)}</th>)}</tr></thead>
        <tbody>{list.map((w) => <tr key={w.id} className="border-t border-stone-100">
          <td className="py-2.5 pe-4"><Link href={`/worker/${w.code}`} className="flex items-center gap-2 font-medium text-brand-800 underline"><Flag code={w.nationality} />{w.name}</Link></td>
          <td className="max-w-64 truncate pe-4" title={w.employer}><bdi>{w.employer}</bdi></td>
          <td className="pe-4"><Badge status={w.kafalaStatus} /></td><td className="pe-4 tabular-nums" dir="ltr">{w.transferDate || '-'}</td>
          <td className="pe-4"><Badge status={w.iqamaStatus} /></td><td className="pe-4 tabular-nums">0</td>
          {canEdit && <td><Button onClick={() => setEditing(w)}>{t('Edit')}</Button></td>}</tr>)}</tbody>
      </table></div>
        : <div className="p-6 text-center text-sm text-stone-600">{t('No worker matches these filters.')}<div className="mt-3"><Button onClick={clear}>{t('Clear filters')}</Button></div></div>}
    </Card>
    <Pagination meta={meta} onPage={(n) => setParams({ page: n })} />
    {editing && <WorkerForm worker={editing} onClose={() => setEditing(null)} onSaved={saved} />}
  </>;
}

'use client';
import { Suspense, useEffect, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useStore } from './StoreProvider';
import { Button, ErrorState, LoadingState, PageHeader, Pagination, inputClass } from './ui';
import WorkerCard from './WorkerCard';
import { WorkerForm } from './forms';
import { NATIONS, KAFALA } from '@/data/options';
import { api } from '@/lib/api';
import { useApi } from '@/lib/useApi';
import { PERMS } from '@/lib/permissions';

const PAGE_SIZE = 12;
const SORTS = [['name', 'Name'], ['code', 'ID'], ['iqamaExpiry', 'Iqama expiry'], ['-remaining', 'Remaining balance']];
const DEFAULT_SORT = 'code';

// useSearchParams needs a Suspense boundary in the App Router (Next 16), or the whole route bails out to client rendering.
export default function WorkerDirectory(props) {
  return <Suspense fallback={<LoadingState />}><Directory {...props} /></Suspense>;
}

/** Filters, sort, page and the archived view live in the URL, so back/refresh keep the view. */
function Directory({ title, nationality }) {
  const { t, can, notify, nationalities } = useStore();
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const latest = useRef(sp);
  latest.current = sp;

  const canRestore = can(PERMS.WORKERS_RESTORE);
  const q = sp.get('q') ?? '';
  // Unknown URL values are ignored (treated as "all"), like an unknown sort.
  const nationCodes = nationalities?.length ? nationalities.map((n) => n.code) : Object.keys(NATIONS);
  const nation = nationality || (nationCodes.includes(sp.get('nationality')) ? sp.get('nationality') : '');
  const status = KAFALA.includes(sp.get('kafalaStatus')) ? sp.get('kafalaStatus') : '';
  const sort = SORTS.some(([v]) => v === sp.get('sort')) ? sp.get('sort') : DEFAULT_SORT;
  const page = Math.max(1, Number.parseInt(sp.get('page'), 10) || 1);
  const archived = canRestore && sp.get('archived') === '1';

  /** Merges `patch` into the URL (empty values removed); any change other than the page goes back to page 1. */
  const setParams = (patch) => {
    const next = new URLSearchParams(latest.current.toString());
    if (!('page' in patch)) next.delete('page');
    for (const [k, v] of Object.entries(patch)) {
      if (v === '' || v == null || v === false || (k === 'page' && v === 1) || (k === 'sort' && v === DEFAULT_SORT)) next.delete(k);
      else next.set(k, v === true ? '1' : String(v));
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

  const { data, meta, error, loading, reload } = useApi('/workers', {
    q, nationality: nation, kafalaStatus: status, sort, page, pageSize: PAGE_SIZE, archived: archived ? 'true' : undefined,
  });
  const list = data ?? [];

  // A page past the end (e.g. after a restore emptied it) moves back to the last page.
  useEffect(() => {
    if (!loading && !error && meta && page > 1 && list.length === 0) {
      setParams({ page: Math.max(1, Math.ceil(meta.total / PAGE_SIZE)) });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, error, meta, page, list.length]);

  const [adding, setAdding] = useState(false);
  const [restoring, setRestoring] = useState(null);
  const restore = async (w) => {
    setRestoring(w.id);
    try {
      await api.post(`/workers/${w.id}/restore`);
      notify(t('Worker restored.'));
      reload();
    } catch (err) {
      // 409: an active worker now holds the same passport or Iqama; the field message says which.
      notify(t(Object.values(err?.fields || {})[0] || err?.message || 'Something went wrong. Please try again.'));
    } finally {
      setRestoring(null);
    }
  };

  const nations = nationalities?.length ? nationalities.map((n) => [n.code, n.label]) : Object.entries(NATIONS).map(([c, n]) => [c, n.label]);
  const clear = () => { setText(''); committed.current = ''; setParams({ q: '', nationality: '', kafalaStatus: '' }); };

  return <>
    <PageHeader title={t(title)}>{can(PERMS.WORKERS_CREATE) && !archived && <Button variant="primary" onClick={() => setAdding(true)}>+ {t('Add new worker')}</Button>}</PageHeader>
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
      <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder={t('Search by name, ID, Iqama or passport')} aria-label={t('Search by name, ID, Iqama or passport')} className={inputClass} />
      <select value={nation} disabled={!!nationality} onChange={(e) => setParams({ nationality: e.target.value })} aria-label={t('Nationality')} className={inputClass}>
        <option value="">{t('All nationalities')}</option>{nations.map(([c, label]) => <option key={c} value={c}>{t(label)}</option>)}</select>
      <select value={status} onChange={(e) => setParams({ kafalaStatus: e.target.value })} aria-label={t('Kafala status')} className={inputClass}>
        <option value="">{t('All statuses')}</option>{KAFALA.map((s) => <option key={s} value={s}>{t(s)}</option>)}</select>
      <select value={sort} onChange={(e) => setParams({ sort: e.target.value })} aria-label={t('Sort by')} className={inputClass}>
        {SORTS.map(([v, label]) => <option key={v} value={v}>{t('Sort by')}: {t(label)}</option>)}</select>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm text-stone-600">{meta ? t('{n} workers shown', { n: meta.total }) : ' '}</p>
      {canRestore && <label className="flex items-center gap-2 text-sm text-stone-700">
        <input type="checkbox" checked={archived} onChange={(e) => setParams({ archived: e.target.checked })} className="size-4 accent-brand-800" />{t('Show archived')}</label>}
    </div>
    {error ? <ErrorState error={error} onRetry={reload} />
      : loading && !data ? <LoadingState />
      : list.length ? <div className={`grid gap-4 sm:grid-cols-2 xl:grid-cols-3 ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>{list.map((w) => archived
        ? <div key={w.id} className="flex min-w-0 flex-col gap-2"><WorkerCard worker={w} />
            <Button disabled={restoring === w.id} onClick={() => restore(w)}>{t('Restore')}</Button></div>
        : <WorkerCard key={w.id} worker={w} />)}</div>
      : <div className="rounded-xl border border-dashed border-stone-300 p-10 text-center text-sm text-stone-600">{t('No worker matches these filters.')}<div className="mt-3"><Button onClick={clear}>{t('Clear filters')}</Button></div></div>}
    <Pagination meta={meta} onPage={(n) => setParams({ page: n })} />
    {adding && <WorkerForm onClose={() => setAdding(false)} onSaved={reload} />}
  </>;
}

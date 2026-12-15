'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useStore } from './StoreProvider';
import { Badge, Confirm, ErrorState, LoadingState, Pagination } from './ui';
import { api } from '@/lib/api';
import { useApi, useOnChange, usePage } from '@/lib/useApi';

const PAGE_SIZE = 20;

/**
 * Company-side expenses for `query` ({workerId?, category?, status?}), loaded from /expenses with pagination.
 * The Worker column is hidden when the table is for one worker. Edit calls `onEdit(expense)` (shown with `canEdit`);
 * Delete (shown with `canDelete`) is a confirm dialog, then a soft DELETE. `reloadKey` changes make the table reload;
 * `onChanged` runs after a delete (the table has already reloaded itself, so the parent should not bump `reloadKey`).
 */
export default function ExpenseTable({ query = {}, canEdit, canDelete, onEdit, reloadKey, onChanged }) {
  const { t, money, notify } = useStore();
  const [page, setPage] = usePage(JSON.stringify(query));
  const [target, setTarget] = useState(null);
  const { data, meta, error, loading, reload } = useApi('/expenses', { ...query, page, pageSize: PAGE_SIZE });
  useOnChange(reloadKey, reload);

  const showWorker = !query.workerId;
  const edit = canEdit && onEdit;
  const actions = edit || canDelete;
  const rows = data ?? [];
  const remove = async (x) => {
    try {
      await api.del(`/expenses/${x.id}`);
      notify(t('Deleted'));
      reload();
      onChanged?.();
    } catch (err) {
      notify(t(err?.message || 'Something went wrong. Please try again.'));
    }
  };

  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (loading && !data) return <LoadingState />;
  if (!rows.length) return <p className="text-sm text-stone-600">{t('No company expenses recorded.')}</p>;
  return <>
    <div className={`overflow-x-auto ${loading ? 'opacity-60' : ''}`} aria-busy={loading}><table className="w-full whitespace-nowrap text-sm tabular-nums">
      <thead className="text-stone-500"><tr>{['Date', ...(showWorker ? ['Worker'] : []), 'Category', 'Amount', 'Status', 'Note', ...(actions ? ['Actions'] : [])].map((h) => <th key={h} className="py-2 pe-4 font-medium">{t(h)}</th>)}</tr></thead>
      <tbody>{rows.map((x) => <tr key={x.id} className="border-t border-stone-100"><td className="py-2 pe-4" dir="ltr">{x.date}</td>
        {showWorker && <td className="pe-4"><Link className="text-brand-800 underline" href={`/worker/${x.worker?.code ?? x.workerId}`}>{x.worker?.name ?? x.workerId}</Link></td>}
        <td className="pe-4">{t(x.category)}</td><td className="pe-4 font-semibold">{money(x.amount)}</td><td className="pe-4"><Badge status={x.status} /></td><td className="pe-4"><bdi>{x.note || '-'}</bdi></td>
        {actions && <td><div className="flex gap-3">
          {edit && <button type="button" className="text-brand-800 underline" onClick={() => onEdit(x)}>{t('Edit')}</button>}
          {canDelete && <button type="button" className="text-red-700 underline" onClick={() => setTarget(x)}>{t('Delete')}</button>}</div></td>}
      </tr>)}</tbody>
    </table></div>
    {meta?.totalAmount != null && <p className="mt-3 text-sm">{t('Total expenses')}: <b className="tabular-nums">{money(meta.totalAmount)}</b></p>}
    <Pagination meta={meta} onPage={setPage} />
    {target && <Confirm title={t('Delete this expense?')} message={`${t(target.category)} · ${money(target.amount)}`} onConfirm={() => remove(target)} onClose={() => setTarget(null)} />}
  </>;
}

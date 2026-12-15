'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useStore } from './StoreProvider';
import { Badge, Button, ErrorState, Field, LoadingState, Modal, Pagination } from './ui';
import { PaymentForm, useForm } from './forms';
import { api } from '@/lib/api';
import { useApi, useOnChange, usePage } from '@/lib/useApi';
import { PERMS } from '@/lib/permissions';

const PAGE_SIZE = 20;

/**
 * Payments for `query` ({workerId?, method?, from?, to?}), newest first, loaded from /payments with pagination.
 * Row actions: Edit (payments:update) and Void with a reason (payments:void); `readOnly` hides both.
 * "Show voided" is the table's own checkbox unless the parent controls it with `includeVoided` + `onIncludeVoidedChange`.
 * `onMeta(meta)` reports each loaded page's meta (e.g. `totalAmount`) so the parent needs no second request; `paused`
 * skips loading while the query is not valid (the last rows stay on screen).
 * `reloadKey` changes make the table reload; `onChanged` runs after an edit or void (the table has already reloaded
 * itself, so the parent should not bump `reloadKey` for it).
 */
export default function PaymentTable({ query = {}, worker, showWorker, readOnly, reloadKey, onChanged, includeVoided, onIncludeVoidedChange, onMeta, paused }) {
  const { t, money, can } = useStore();
  const [ownVoided, setOwnVoided] = useState(false);
  const controlled = onIncludeVoidedChange != null;
  const showVoided = controlled ? !!includeVoided : ownVoided;
  const setShowVoided = controlled ? onIncludeVoidedChange : setOwnVoided;
  const [page, setPage] = usePage(JSON.stringify([query, showVoided]));
  const [editing, setEditing] = useState(null);
  const [voiding, setVoiding] = useState(null);
  const { data, meta, error, loading, reload } = useApi(paused ? null : '/payments', {
    ...query, includeVoided: showVoided ? 'true' : undefined, page, pageSize: PAGE_SIZE,
  });
  useOnChange(reloadKey, reload);
  useEffect(() => { if (meta) onMeta?.(meta); }, [meta]); // eslint-disable-line react-hooks/exhaustive-deps

  const canEdit = !readOnly && can(PERMS.PAYMENTS_UPDATE);
  const canVoid = !readOnly && can(PERMS.PAYMENTS_VOID);
  const actions = canEdit || canVoid || showVoided;
  const changed = () => { reload(); onChanged?.(); };
  const rows = data ?? [];

  return <>
    <div className="mb-3 flex justify-end">
      <label className="flex items-center gap-2 text-sm text-stone-700">
        <input type="checkbox" checked={showVoided} onChange={(e) => setShowVoided(e.target.checked)} className="size-4 accent-brand-800" />{t('Show voided')}</label>
    </div>
    {error ? <ErrorState error={error} onRetry={reload} />
      : loading && !data ? <LoadingState />
      : !rows.length ? <p className="text-sm text-stone-600">{t('No payments recorded yet.')}</p>
      : <div className={`max-h-[32rem] overflow-auto ${loading ? 'opacity-60' : ''}`} aria-busy={loading}><table className="w-full whitespace-nowrap text-sm tabular-nums">
        <thead className="sticky top-0 bg-white text-stone-500"><tr>{['Date', ...(showWorker ? ['Worker'] : []), 'Amount', 'Method', 'Reference', 'Note', ...(actions ? ['Actions'] : [])].map((h) => <th key={h} className="py-2 pe-4 font-medium">{t(h)}</th>)}</tr></thead>
        <tbody>{rows.map((p) => {
          const voided = !!p.voidedAt;
          const strike = voided ? 'line-through text-stone-500' : '';
          return <tr key={p.id} className="border-t border-stone-100">
            <td className={`py-2 pe-4 ${strike}`} dir="ltr">{p.date}</td>
            {showWorker && <td className="pe-4"><Link className="text-brand-800 underline" href={`/worker/${p.worker?.code ?? p.workerId}`}>{p.worker?.name ?? p.workerId}</Link></td>}
            <td className={`pe-4 font-semibold ${strike}`}>{money(p.amount)}</td><td className={`pe-4 ${strike}`}>{t(p.method)}</td>
            <td className={`pe-4 ${strike}`}><bdi>{p.reference || '-'}</bdi></td><td className={`pe-4 ${strike}`}><bdi>{p.note || '-'}</bdi></td>
            {actions && <td>{voided ? <span title={p.voidReason || undefined}><Badge status="Voided" /></span> : <div className="flex gap-3">
              {canEdit && <button type="button" className="text-brand-800 underline" onClick={() => setEditing(p)}>{t('Edit')}</button>}
              {canVoid && <button type="button" className="text-red-700 underline" onClick={() => setVoiding(p)}>{t('Void')}</button>}</div>}</td>}
          </tr>;
        })}</tbody>
      </table></div>}
    <Pagination meta={meta} onPage={setPage} />
    {editing && <PaymentForm mode="edit" worker={worker ?? editing.worker} payment={editing} onClose={() => setEditing(null)} onSaved={changed} />}
    {voiding && <VoidDialog payment={voiding} onClose={() => setVoiding(null)} onVoided={changed} />}
  </>;
}

/** Confirm dialog with a required reason (3–300 characters on the server). */
function VoidDialog({ payment, onClose, onVoided }) {
  const { t, money } = useStore();
  const f = useForm({ reason: '' });
  const validate = (v) => (v.reason.trim() ? {} : { reason: 'Enter a reason.' });
  const save = async (v) => {
    await api.post(`/payments/${payment.id}/void`, { reason: v.reason.trim() });
    onVoided();
    onClose();
  };
  return <Modal title={t('Void this payment?')} onClose={onClose}>
    <form noValidate onSubmit={f.submit(validate, save)} className="grid gap-3">
      <p className="text-sm text-stone-600">{t('The balance will go back up by {v}.', { v: money(payment.amount) })}</p>
      <Field label="Reason" error={f.error('reason')}><input maxLength={300} {...f.bind('reason')} /></Field>
      <div className="mt-2 flex justify-end gap-2"><Button onClick={onClose}>{t('Cancel')}</Button>
        <Button type="submit" variant="danger" disabled={f.pending}>{t('Void')}</Button></div>
    </form>
  </Modal>;
}

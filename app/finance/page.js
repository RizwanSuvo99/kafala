'use client';
import Link from 'next/link';
import { Suspense, useEffect, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useStore } from '@/components/StoreProvider';
import { Button, Card, ErrorState, Field, LoadingState, PageHeader, Pagination, inputClass } from '@/components/ui';
import ExpenseTable from '@/components/ExpenseTable';
import { AmountForm, ExpenseForm, PaymentForm } from '@/components/forms';
import { EXPENSE_TYPES } from '@/data/options';
import { MONTHLY } from '@/lib/finance';
import { useApi } from '@/lib/useApi';
import { PERMS } from '@/lib/permissions';

const PAGE_SIZE = 20;
const EXPENSE_STATUSES = ['Paid', 'Planned'];

// useSearchParams needs a Suspense boundary in the App Router (Next 16).
export default function Finance() {
  return <Suspense fallback={<LoadingState />}><FinanceView /></Suspense>;
}

function FinanceView() {
  const { t, money, can, settings } = useStore();
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const latest = useRef(sp);
  latest.current = sp;
  const installment = settings?.installmentAmount ?? MONTHLY;

  // The installment table's search and page live in the URL.
  const q = sp.get('q') ?? '';
  const page = Math.max(1, Number.parseInt(sp.get('page'), 10) || 1);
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

  const dash = useApi('/dashboard');
  const { data, meta, error, loading, reload } = useApi('/workers', { q, page, pageSize: PAGE_SIZE, sort: 'code' });
  const list = data ?? [];

  // A page past the end moves back to the last page.
  useEffect(() => {
    if (!loading && !error && meta && page > 1 && list.length === 0) setParams({ page: Math.max(1, Math.ceil(meta.total / PAGE_SIZE)) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, error, meta, page, list.length]);

  const [dialog, setDialog] = useState(null);
  const [expenseKey, setExpenseKey] = useState(0);
  const [category, setCategory] = useState('');
  const [status, setStatus] = useState('');
  const close = () => setDialog(null);
  // One reload each after a payment or amount change: the table and the KPIs.
  const moneySaved = () => { reload(); dash.reload(); };

  const canAmount = can(PERMS.WORKERS_UPDATE_AMOUNT);
  const canPay = can(PERMS.PAYMENTS_CREATE);
  const actions = canAmount || canPay;
  const sum = dash.data?.totals;
  const head = (cols) => <thead className="text-stone-500"><tr>{cols.map((h) => <th key={h} className="py-2 pe-4 font-medium">{t(h)}</th>)}</tr></thead>;
  const planText = (p) => (p.months === 0 ? '-' : p.final < installment && p.months > 1
    ? `${p.months - 1} × ${installment.toLocaleString('en-US')} + ${p.final.toLocaleString('en-US')}`
    : `${p.months} × ${p.final.toLocaleString('en-US')}`);
  const filter = (label, value, set, options, all) => (
    <Field label={label}><select value={value} onChange={(e) => set(e.target.value)} className={inputClass}>
      <option value="">{t(all)}</option>{options.map((o) => <option key={o} value={o}>{t(o)}</option>)}</select></Field>);

  return <>
    <PageHeader title={t('Financial Management')} />
    {dash.error ? <ErrorState error={dash.error} onRetry={dash.reload} />
      : <dl className="grid gap-3 sm:grid-cols-4" aria-busy={dash.loading}>{[['Total future Kafala amount', sum?.amount], ['Paid', sum?.paid], ['Total remaining balance', sum?.remaining], ['Total monthly amount', sum?.monthly]].map(([k, v]) => (
        <div key={k} className="rounded-xl border border-stone-200 border-t-4 border-t-gold-500 p-3"><dt className="text-xs text-stone-600">{t(k)}</dt><dd className="text-xl font-bold tabular-nums text-brand-900">{v == null ? '…' : money(v)}</dd></div>))}</dl>}
    <Card title={`${t('Installment plan')} · ${money(installment)} · ${t('Company-paid')}`}>
      <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder={t('Search by name, ID, Iqama or passport')} aria-label={t('Search by name, ID, Iqama or passport')} className={`${inputClass} mb-3 sm:max-w-sm`} />
      {error ? <ErrorState error={error} onRetry={reload} />
        : loading && !data ? <LoadingState />
        : !list.length ? <p className="text-sm text-stone-600">{t('No worker matches these filters.')}</p>
        : <div className={`overflow-x-auto ${loading ? 'opacity-60' : ''}`} aria-busy={loading}><table className="w-full whitespace-nowrap text-sm tabular-nums">
          {head(['Worker', 'Future Kafala amount', 'Months', 'Installment plan', 'Paid', 'Remaining', ...(actions ? ['Actions'] : [])])}
          <tbody>{list.map((w) => { const p = w.plan; return <tr key={w.id} className="border-t border-stone-100">
            <td className="py-2 pe-4"><Link href={`/worker/${w.code}`} className="font-medium text-brand-800 underline">{w.name}</Link></td>
            <td className="pe-4">{money(p.amount)}</td><td className="pe-4">{p.months}</td>
            <td className="pe-4" dir="ltr">{planText(p)}</td>
            <td className="pe-4">{money(p.paid)}</td><td className="pe-4 font-semibold">{money(p.remaining)}</td>
            {actions && <td className="flex gap-2 py-1.5">
              {canAmount && <Button onClick={() => setDialog({ type: 'amount', w })}>{t('Update amount')}</Button>}
              {canPay && <Button variant="primary" disabled={p.remaining <= 0} onClick={() => setDialog({ type: 'pay', w })}>{t('Record payment')}</Button>}</td>}</tr>; })}</tbody>
        </table></div>}
      <Pagination meta={meta} onPage={(n) => setParams({ page: n })} />
    </Card>
    <Card title={t('Company-side expenses')} action={can(PERMS.EXPENSES_CREATE) && <Button variant="primary" onClick={() => setDialog({ type: 'expense' })}>+ {t('Add expense')}</Button>}>
      <p className="mb-3 max-w-3xl text-sm text-stone-600">{t('Record lawful employer-paid fees and other costs here. They are kept apart from the Kafala balance. Amounts are as entered by the administrator and are not verified government rates.')}</p>
      <div className="mb-3 grid gap-3 sm:max-w-md sm:grid-cols-2">
        {filter('Category', category, setCategory, EXPENSE_TYPES, 'All categories')}
        {filter('Status', status, setStatus, EXPENSE_STATUSES, 'All statuses')}
      </div>
      <ExpenseTable query={{ category, status }} canEdit={can(PERMS.EXPENSES_UPDATE)} canDelete={can(PERMS.EXPENSES_DELETE)}
        onEdit={(x) => setDialog({ type: 'expense', x })} reloadKey={expenseKey} />
    </Card>
    {dialog?.type === 'amount' && <AmountForm worker={dialog.w} onClose={close} onSaved={moneySaved} />}
    {dialog?.type === 'pay' && <PaymentForm mode="create" worker={dialog.w} onClose={close} onSaved={moneySaved} />}
    {dialog?.type === 'expense' && <ExpenseForm mode={dialog.x ? 'edit' : 'create'} expense={dialog.x} onClose={close} onSaved={() => setExpenseKey((n) => n + 1)} />}
  </>;
}

'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useStore } from '@/components/StoreProvider';
import { Button, Card, PageHeader } from '@/components/ui';
import ExpenseTable from '@/components/ExpenseTable';
import { AmountForm, ExpenseForm, PaymentForm } from '@/components/forms';
import { MONTHLY, planOf, totals } from '@/lib/finance';
import { PERMS } from '@/lib/permissions';

export default function Finance() {
  const { t, db, money, can } = useStore();
  const [dialog, setDialog] = useState(null);
  const [expenseKey, setExpenseKey] = useState(0);
  const sum = totals(db);
  const close = () => setDialog(null);
  const head = (cols) => <thead className="text-stone-500"><tr>{cols.map((h) => <th key={h} className="py-2 pe-4 font-medium">{t(h)}</th>)}</tr></thead>;
  return <>
    <PageHeader title={t('Financial Management')} />
    <dl className="grid gap-3 sm:grid-cols-4">{[['Total future Kafala amount', sum.amount], ['Paid', sum.paid], ['Total remaining balance', sum.remaining], ['Total monthly amount', sum.monthly]].map(([k, v]) => (
      <div key={k} className="rounded-xl border border-stone-200 border-t-4 border-t-gold-500 p-3"><dt className="text-xs text-stone-600">{t(k)}</dt><dd className="text-xl font-bold tabular-nums text-brand-900">{money(v)}</dd></div>))}</dl>
    <Card title={`${t('Installment plan')} · ${money(MONTHLY)} · ${t('Company-paid')}`}>
      <div className="overflow-x-auto"><table className="w-full whitespace-nowrap text-sm tabular-nums">
        {head(['Worker', 'Future Kafala amount', 'Months', 'Installment plan', 'Paid', 'Remaining', 'Actions'])}
        <tbody>{db.workers.map((w) => { const p = planOf(db, w); return <tr key={w.id} className="border-t border-stone-100">
          <td className="py-2 pe-4"><Link href={`/worker/${w.id}`} className="font-medium text-brand-800 underline">{w.name}</Link></td>
          <td className="pe-4">{money(p.amount)}</td><td className="pe-4">{p.months}</td>
          <td className="pe-4" dir="ltr">{p.months === 0 ? '-' : p.final < MONTHLY && p.months > 1 ? `${p.months - 1} × ${MONTHLY.toLocaleString('en-US')} + ${p.final.toLocaleString('en-US')}` : `${p.months} × ${p.final.toLocaleString('en-US')}`}</td>
          <td className="pe-4">{money(p.paid)}</td><td className="pe-4 font-semibold">{money(p.remaining)}</td>
          <td className="flex gap-2 py-1.5"><Button onClick={() => setDialog({ type: 'amount', w })}>{t('Update amount')}</Button>
            <Button variant="primary" disabled={p.remaining <= 0} onClick={() => setDialog({ type: 'pay', w })}>{t('Record payment')}</Button></td></tr>; })}</tbody>
      </table></div>
    </Card>
    <Card title={t('Company-side expenses')} action={<Button variant="primary" onClick={() => setDialog({ type: 'expense' })}>+ {t('Add expense')}</Button>}>
      <p className="mb-3 max-w-3xl text-sm text-stone-600">{t('Record lawful employer-paid fees and other costs here. They are kept apart from the Kafala balance. Amounts are as entered by the administrator and are not verified government rates.')}</p>
      <ExpenseTable query={{}} canDelete={can(PERMS.EXPENSES_DELETE)} reloadKey={expenseKey} />
    </Card>
    {dialog?.type === 'amount' && <AmountForm worker={dialog.w} onClose={close} />}
    {dialog?.type === 'pay' && <PaymentForm worker={dialog.w} onClose={close} />}
    {dialog?.type === 'expense' && <ExpenseForm mode="create" onClose={close} onSaved={() => setExpenseKey((n) => n + 1)} />}
  </>;
}

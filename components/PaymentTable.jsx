'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useStore } from './StoreProvider';
import { Confirm } from './ui';

export default function PaymentTable({ payments, showWorker }) {
  const { t, db, money, deletePayment } = useStore();
  const [target, setTarget] = useState(null);
  if (!payments.length) return <p className="text-sm text-stone-600">{t('No payments recorded yet.')}</p>;
  const sorted = [...payments].sort((a, b) => b.date.localeCompare(a.date));
  return <>
    <div className="max-h-[32rem] overflow-auto"><table className="w-full whitespace-nowrap text-sm tabular-nums">
      <thead className="sticky top-0 bg-white text-stone-500"><tr>{['Date', ...(showWorker ? ['Worker'] : []), 'Amount', 'Method', 'Reference', 'Note', 'Actions'].map((h) => <th key={h} className="py-2 pe-4 font-medium">{t(h)}</th>)}</tr></thead>
      <tbody>{sorted.map((p) => <tr key={p.id} className="border-t border-stone-100">
        <td className="py-2 pe-4" dir="ltr">{p.date}</td>
        {showWorker && <td className="pe-4"><Link className="text-brand-800 underline" href={`/worker/${p.workerId}`}>{db.workers.find((w) => w.id === p.workerId)?.name ?? p.workerId}</Link></td>}
        <td className="pe-4 font-semibold">{money(p.amount)}</td><td className="pe-4">{t(p.method)}</td><td className="pe-4"><bdi>{p.reference || '-'}</bdi></td><td className="pe-4"><bdi>{p.note || '-'}</bdi></td>
        <td><button type="button" className="text-red-700 underline" onClick={() => setTarget(p)}>{t('Delete')}</button></td></tr>)}</tbody>
    </table></div>
    {target && <Confirm title={t('Delete this payment?')} message={t('The balance will go back up by {v}.', { v: money(target.amount) })} onConfirm={() => deletePayment(target.id)} onClose={() => setTarget(null)} />}
  </>;
}

'use client';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { useStore } from '@/components/StoreProvider';
import { Avatar, Badge, Button, Card, Confirm, Flag, MonthBlocks, RecordTag } from '@/components/ui';
import { AmountForm, PaymentForm, WorkerForm } from '@/components/forms';
import PaymentTable from '@/components/PaymentTable';
import { NATIONS } from '@/data/options';
import { MONTHLY, paymentsOf, planOf } from '@/lib/finance';
import { iqamaStatus } from '@/lib/dates';
import { exportProfilePdf } from '@/lib/export';

export default function Profile() {
  const { id } = useParams();
  const router = useRouter();
  const { t, db, money, deleteWorker, notify } = useStore();
  const [dialog, setDialog] = useState(null);
  const w = db.workers.find((x) => x.id === id);
  if (!w) return <Card><p>{t('Worker not found.')}</p><Link href="/workers" className="text-brand-700 underline">{t('All Workers')}</Link></Card>;
  const p = planOf(db, w);
  const close = () => setDialog(null);
  const list = (rows) => <dl className="divide-y divide-stone-100 text-sm">{rows.map(([k, v]) => (
    <div key={k} className="grid gap-0.5 py-2 sm:grid-cols-[14rem_1fr] sm:gap-3"><dt className="text-stone-500">{t(k)}</dt><dd className="min-w-0 break-words font-medium"><bdi>{v || t('Not applicable')}</bdi></dd></div>))}</dl>;
  return <>
    <Link href="/workers" className="self-start text-sm text-brand-700 underline">{t('Back')}: {t('All Workers')}</Link>
    <header className="flex flex-wrap items-center gap-4 rounded-xl border border-stone-200 border-t-4 border-t-gold-500 p-4 sm:p-5">
      <Avatar worker={w} className="size-24" />
      <div className="min-w-0 flex-1">
        <h1 className="text-2xl font-bold text-brand-900">{w.name}</h1>
        <p className="flex flex-wrap items-center gap-2 text-sm text-stone-600"><Flag code={w.nationality} />{t(NATIONS[w.nationality].label)} · <bdi>{w.jobTitle}</bdi> · <bdi>{w.id}</bdi></p>
        <div className="mt-2 flex flex-wrap gap-2"><Badge status={w.kafalaStatus} /><RecordTag record={w.record} /></div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => setDialog('edit')}>{t('Edit worker')}</Button>
        <Button onClick={() => exportProfilePdf(db, w).catch(() => notify(t('Export failed. Please try again.')))}>{t('Profile PDF')}</Button>
        <Button variant="danger" onClick={() => setDialog('delete')}>{t('Delete worker')}</Button>
      </div>
    </header>

    <Card title={t('Financial Management')} action={<div className="flex gap-2"><Button onClick={() => setDialog('amount')}>{t('Update amount')}</Button>
      <Button variant="primary" disabled={p.remaining <= 0} onClick={() => setDialog('pay')}>{t('Record payment')}</Button></div>}>
      <dl className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[['Future Kafala amount', money(p.amount)], ['Monthly amount', money(MONTHLY)], ['Months', p.months], ['Paid', money(p.paid)], ['Remaining balance', money(p.remaining)], ['Charged to worker', money(0)]].map(([k, v]) => (
          <div key={k}><dt className="text-xs text-stone-500">{t(k)}</dt><dd className="text-lg font-bold tabular-nums text-brand-900">{v}</dd></div>))}
      </dl>
      <MonthBlocks plan={p} />
      <p className="mt-3 text-sm text-stone-600">{t('Transfer is free to the worker. No sponsorship fee, fine or penalty is recorded against the worker.')}</p>
    </Card>

    <div className="grid gap-4 lg:grid-cols-2">
      <Card title={t('Personal information')}>{list([['Worker name', w.name], ['Nationality', t(NATIONS[w.nationality].label)], ['Age', w.age], ['Gender', t(w.gender)], ['Passport number', w.passport], ['Iqama number', w.iqama],
        ['Iqama expiry date', w.iqamaExpiry], ['Iqama status', <Badge key="i" status={iqamaStatus(w)} />], ['Mobile number', w.mobile], ['Current location in Saudi Arabia', w.location], ['Home country address', w.homeAddress]])}</Card>
      <Card title={t('Employment information')}>{list([['Current employer in Saudi Arabia', w.employer], ['Previous employer in Saudi Arabia', w.previousEmployer], ['Home country employer', w.homeEmployer], ['Job title', w.jobTitle],
        ['Employment status', <Badge key="e" status={w.employmentStatus} />], ['Current Kafala status', <Badge key="k" status={w.kafalaStatus} />], ['Kafala transfer date', w.transferDate], ['Contract start date', w.contractStart], ['Contract expiry date', w.contractExpiry]])}</Card>
    </div>

    <Card title={t('Installment plan')}>
      {p.months === 0 ? <p className="text-sm text-stone-600">{t('No amount entered, so there are no installments.')}</p> :
        <div className="max-h-80 overflow-auto"><table className="w-full text-sm tabular-nums"><thead className="text-stone-500"><tr>{['Installment', 'Amount', 'Paid', 'Status'].map((h) => <th key={h} className="py-1.5 pe-3 font-medium">{t(h)}</th>)}</tr></thead>
          <tbody>{p.schedule.map((s) => <tr key={s.n} className="border-t border-stone-100"><td className="py-1.5 pe-3">{s.n}</td><td className="pe-3">{money(s.amount)}</td><td className="pe-3">{money(s.covered)}</td><td><Badge status={s.status} /></td></tr>)}</tbody></table></div>}
    </Card>
    <Card title={t('Payment History')}><PaymentTable payments={paymentsOf(db, w.id)} /></Card>
    <p className="text-sm text-stone-500">{t('This system keeps internal records only. It does not carry out or confirm a Kafala transfer; transfers must be completed through the official Saudi government channels.')}</p>

    {dialog === 'edit' && <WorkerForm worker={w} onClose={close} />}
    {dialog === 'amount' && <AmountForm worker={w} onClose={close} />}
    {dialog === 'pay' && <PaymentForm worker={w} onClose={close} />}
    {dialog === 'delete' && <Confirm title={t('Delete {n}?', { n: w.name })} message={t('This also removes the payment and expense records of this worker. It cannot be undone.')} onConfirm={() => { router.push('/workers'); deleteWorker(w.id); }} onClose={close} />}
  </>;
}

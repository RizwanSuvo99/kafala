'use client';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { useStore } from '@/components/StoreProvider';
import { Avatar, Badge, Button, Card, Confirm, ErrorState, Flag, LoadingState, MonthBlocks, RecordTag } from '@/components/ui';
import { AmountForm, ExpenseForm, PaymentForm, WorkerForm } from '@/components/forms';
import PaymentTable from '@/components/PaymentTable';
import ExpenseTable from '@/components/ExpenseTable';
import { NATIONS } from '@/data/options';
import { MONTHLY } from '@/lib/finance';
import { api } from '@/lib/api';
import { useApi } from '@/lib/useApi';
import { PERMS } from '@/lib/permissions';
import { exportProfilePdf } from '@/lib/export';

/** Audit time as a local date and time, Gregorian with Latin digits in both languages (like the dashboard chart). */
const when = (iso, lang) => new Date(iso).toLocaleString(lang === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' });

export default function Profile() {
  const { id } = useParams();
  const router = useRouter();
  const { t, lang, money, notify, can, company, settings, nationalities, refreshSampleData } = useStore();
  const [dialog, setDialog] = useState(null);
  const [listKey, setListKey] = useState(0);
  const [preparing, setPreparing] = useState(false);
  const path = `/workers/${encodeURIComponent(id)}`;
  const { data: w, error, loading, reload } = useApi(path);
  const activity = useApi(w ? `${path}/activity` : null);

  if (error?.status === 404) return <Card><p>{t('Worker not found.')}</p><Link href="/workers" className="text-brand-700 underline">{t('All Workers')}</Link></Card>;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (loading && !w) return <LoadingState />;
  if (!w) return null;

  const p = w.plan;
  const monthly = settings?.installmentAmount ?? MONTHLY;
  const archived = !!w.archivedAt;
  const allowed = (perm) => !archived && can(perm);
  const nation = t(nationalities?.find((n) => n.code === w.nationality)?.label ?? NATIONS[w.nationality]?.label ?? w.nationality);
  const close = () => setDialog(null);
  // After a payment, amount or expense change: the plan, the lists and the activity feed all move.
  // A change made inside a table: that table reloads itself, so only the worker and the feed move.
  const refreshWorker = () => { reload(); activity.reload(); };
  const refresh = () => { refreshWorker(); setListKey((n) => n + 1); };
  const archive = async () => {
    try {
      await api.post(`/workers/${w.id}/archive`);
      notify(t('Worker archived.'));
      refreshSampleData?.();
      router.push('/workers');
    } catch (err) {
      notify(t(err?.message || 'Something went wrong. Please try again.'));
    }
  };
  const list = (rows) => <dl className="divide-y divide-stone-100 text-sm">{rows.map(([k, v]) => (
    <div key={k} className="grid gap-0.5 py-2 sm:grid-cols-[14rem_1fr] sm:gap-3"><dt className="text-stone-500">{t(k)}</dt><dd className="min-w-0 break-words font-medium"><bdi>{v || t('Not applicable')}</bdi></dd></div>))}</dl>;
  const audit = activity.data?.audit ?? [];
  return <>
    <Link href="/workers" className="self-start text-sm text-brand-700 underline">{t('Back')}: {t('All Workers')}</Link>
    <header className="flex flex-wrap items-center gap-4 rounded-xl border border-stone-200 border-t-4 border-t-gold-500 p-4 sm:p-5">
      <Avatar worker={w} className="size-24" />
      <div className="min-w-0 flex-1">
        <h1 className="text-2xl font-bold text-brand-900">{w.name}</h1>
        <p className="flex flex-wrap items-center gap-2 text-sm text-stone-600">{['BD', 'PK', 'IN'].includes(w.nationality) && <Flag code={w.nationality} />}{nation} · <bdi>{w.jobTitle}</bdi> · <bdi>{w.code}</bdi></p>
        <div className="mt-2 flex flex-wrap gap-2"><Badge status={w.kafalaStatus} /><RecordTag record={w.record} />{archived && <Badge status="Archived" />}</div>
      </div>
      <div className="flex flex-wrap gap-2">
        {allowed(PERMS.WORKERS_UPDATE) && <Button onClick={() => setDialog('edit')}>{t('Edit worker')}</Button>}
        {can(PERMS.REPORTS_EXPORT) && <Button disabled={preparing} onClick={() => { setPreparing(true); exportProfilePdf(w, { company }).catch(() => notify(t('Export failed. Please try again.'))).finally(() => setPreparing(false)); }}>{preparing ? t('Preparing…') : t('Profile PDF')}</Button>}
        {allowed(PERMS.WORKERS_ARCHIVE) && <Button variant="danger" onClick={() => setDialog('archive')}>{t('Archive worker')}</Button>}
      </div>
    </header>

    <Card title={t('Financial Management')} action={<div className="flex gap-2">
      {allowed(PERMS.WORKERS_UPDATE_AMOUNT) && <Button onClick={() => setDialog('amount')}>{t('Update amount')}</Button>}
      {allowed(PERMS.PAYMENTS_CREATE) && <Button variant="primary" disabled={p.remaining <= 0} onClick={() => setDialog('pay')}>{t('Record payment')}</Button>}</div>}>
      <dl className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[['Future Kafala amount', money(p.amount)], ['Monthly amount', money(monthly)], ['Months', p.months], ['Paid', money(p.paid)], ['Remaining balance', money(p.remaining)], ['Charged to worker', money(0)]].map(([k, v]) => (
          <div key={k}><dt className="text-xs text-stone-500">{t(k)}</dt><dd className="text-lg font-bold tabular-nums text-brand-900">{v}</dd></div>))}
      </dl>
      <MonthBlocks plan={p} />
      <p className="mt-3 text-sm text-stone-600">{t('Transfer is free to the worker. No sponsorship fee, fine or penalty is recorded against the worker.')}</p>
    </Card>

    <div className="grid gap-4 lg:grid-cols-2">
      <Card title={t('Personal information')}>{list([['Worker name', w.name], ['Nationality', nation], ['Age', w.age], ['Gender', t(w.gender)], ['Passport number', w.passport], ['Iqama number', w.iqama],
        ['Iqama expiry date', w.iqamaExpiry], ['Iqama status', <Badge key="i" status={w.iqamaStatus} />], ['Mobile number', w.mobile], ['Current location in Saudi Arabia', w.location], ['Home country address', w.homeAddress]])}</Card>
      <Card title={t('Employment information')}>{list([['Current employer in Saudi Arabia', w.employer], ['Previous employer in Saudi Arabia', w.previousEmployer], ['Home country employer', w.homeEmployer], ['Job title', w.jobTitle],
        ['Employment status', <Badge key="e" status={w.employmentStatus} />], ['Current Kafala status', <Badge key="k" status={w.kafalaStatus} />], ['Kafala transfer date', w.transferDate], ['Contract start date', w.contractStart], ['Contract expiry date', w.contractExpiry]])}</Card>
    </div>

    <Card title={t('Installment plan')}>
      {p.months === 0 ? <p className="text-sm text-stone-600">{t('No amount entered, so there are no installments.')}</p> :
        <div className="max-h-80 overflow-auto"><table className="w-full text-sm tabular-nums"><thead className="text-stone-500"><tr>{['Installment', 'Amount', 'Paid', 'Status'].map((h) => <th key={h} className="py-1.5 pe-3 font-medium">{t(h)}</th>)}</tr></thead>
          <tbody>{(p.schedule ?? []).map((s) => <tr key={s.n} className="border-t border-stone-100"><td className="py-1.5 pe-3">{s.n}</td><td className="pe-3">{money(s.amount)}</td><td className="pe-3">{money(s.covered)}</td><td><Badge status={s.status} /></td></tr>)}</tbody></table></div>}
    </Card>
    {can(PERMS.PAYMENTS_READ) && <Card title={t('Payment History')}><PaymentTable query={{ workerId: w.id }} worker={w} readOnly={archived} reloadKey={listKey} onChanged={refreshWorker} /></Card>}
    {can(PERMS.EXPENSES_READ) && <Card title={t('Company-side expenses')} action={allowed(PERMS.EXPENSES_CREATE) && <Button variant="primary" onClick={() => setDialog('expense')}>+ {t('Add expense')}</Button>}>
      <ExpenseTable query={{ workerId: w.id }} canEdit={allowed(PERMS.EXPENSES_UPDATE)} canDelete={allowed(PERMS.EXPENSES_DELETE)} onEdit={(x) => setDialog({ type: 'expense', x })} reloadKey={listKey} onChanged={refreshWorker} />
    </Card>}
    <Card title={t('Activity')}>
      {activity.error ? <ErrorState error={activity.error} onRetry={activity.reload} />
        : activity.loading && !activity.data ? <LoadingState />
        : !audit.length ? <p className="text-sm text-stone-600">{t('No activity recorded yet.')}</p>
        : <ol className="max-h-80 divide-y divide-stone-100 overflow-auto text-sm">{audit.map((a) => (
          <li key={a.id} className="grid gap-0.5 py-2 sm:grid-cols-[12rem_10rem_1fr] sm:gap-3">
            <time dateTime={a.at} className="tabular-nums text-stone-500">{when(a.at, lang)}</time>
            <span className="font-medium"><bdi>{a.actor?.fullName ?? '—'}</bdi></span>
            <span className="min-w-0 break-words"><bdi>{a.summary}</bdi></span></li>))}</ol>}
    </Card>
    <p className="text-sm text-stone-500">{t('This system keeps internal records only. It does not carry out or confirm a Kafala transfer; transfers must be completed through the official Saudi government channels.')}</p>

    {dialog === 'edit' && <WorkerForm worker={w} onClose={close} onSaved={refresh} />}
    {dialog === 'amount' && <AmountForm worker={w} onClose={close} onSaved={refresh} />}
    {dialog === 'pay' && <PaymentForm mode="create" worker={w} onClose={close} onSaved={refresh} />}
    {(dialog === 'expense' || dialog?.type === 'expense') && <ExpenseForm mode={dialog.x ? 'edit' : 'create'} worker={w} expense={dialog.x} onClose={close} onSaved={refresh} />}
    {dialog === 'archive' && <Confirm title={t('Archive {n}?', { n: w.name })} action="Archive"
      message={t('This hides the worker from lists and totals. Payments and expenses are kept. An administrator can restore it.')} onConfirm={archive} onClose={close} />}
  </>;
}

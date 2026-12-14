'use client';
import Link from 'next/link';
import { useStore } from '@/components/StoreProvider';
import { Badge, Card, Flag, PageHeader } from '@/components/ui';
import { MonthlyChart, NationalityChart, ProgressChart, StatusChart } from '@/components/charts';
import { totals } from '@/lib/finance';
import { iqamaStatus } from '@/lib/dates';

export default function Dashboard() {
  const { t, db, money } = useStore();
  const sum = totals(db);
  const count = (fn) => db.workers.filter(fn).length;
  const alerts = db.workers.filter((w) => iqamaStatus(w) !== 'Valid').sort((a, b) => a.iqamaExpiry.localeCompare(b.iqamaExpiry));
  const people = [['Total workers', db.workers.length], ['Bangladeshi', count((w) => w.nationality === 'BD'), 'BD'], ['Pakistani', count((w) => w.nationality === 'PK'), 'PK'], ['Indian', count((w) => w.nationality === 'IN'), 'IN'],
    ['Active workers', count((w) => w.employmentStatus === 'Active')], ['Pending transfers', count((w) => w.kafalaStatus === 'Pending')], ['Completed transfers', count((w) => w.kafalaStatus === 'Completed')]];
  return <>
    <PageHeader title={t('Dashboard')} />
    <div className="grid gap-3 md:grid-cols-3">
      {[['Total future Kafala amount', sum.amount, t('Company-paid to date: {v}', { v: money(sum.paid) })],
        ['Total monthly amount', sum.monthly, t('Next installment across {n} workers', { n: sum.withBalance })],
        ['Total remaining balance', sum.remaining, t('Company-paid')]].map(([label, value, note]) => (
        <div key={label} className="rounded-xl bg-brand-800 p-5 text-white">
          <p className="text-sm text-gold-300">{t(label)}</p><p className="mt-1 text-3xl font-bold tabular-nums">{money(value)}</p><p className="mt-1 text-xs text-white/75">{note}</p>
        </div>))}
    </div>
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-stone-200 bg-stone-200 sm:grid-cols-4 xl:grid-cols-7">
      {people.map(([label, value, flag], i) => <div key={label} className={`bg-white p-3 ${i === 0 ? 'col-span-2 sm:col-span-2 xl:col-span-1' : ''}`}>
        <dt className="flex items-center gap-1.5 text-xs text-stone-600">{flag && <Flag code={flag} className="h-3" />}{t(label)}</dt><dd className="text-2xl font-bold tabular-nums text-brand-900">{value}</dd></div>)}
    </dl>
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title={t('Workers by nationality')}><NationalityChart /></Card>
      <Card title={t('Kafala status')}><StatusChart /></Card>
      <Card title={t('Financial progress')}><ProgressChart /></Card>
      <Card title={t('Monthly payment overview')}><MonthlyChart /></Card>
    </div>
    <Card title={t('Iqama alerts')}>
      {alerts.length === 0 ? <p className="text-sm text-stone-600">{t('No Iqama is expired or expiring within 90 days.')}</p> :
        <ul className="divide-y divide-stone-100">{alerts.map((w) => <li key={w.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
          <Link href={`/worker/${w.id}`} className="flex items-center gap-2 font-medium text-brand-800 underline-offset-2 hover:underline"><Flag code={w.nationality} />{w.name}</Link>
          <span className="flex items-center gap-3"><span className="tabular-nums" dir="ltr">{w.iqamaExpiry}</span><Badge status={iqamaStatus(w)} /></span></li>)}</ul>}
    </Card>
  </>;
}

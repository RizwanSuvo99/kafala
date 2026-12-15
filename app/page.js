'use client';
import { Suspense, useEffect, useRef } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useStore } from '@/components/StoreProvider';
import { Badge, Card, ErrorState, Field, Flag, LoadingState, PageHeader, inputClass } from '@/components/ui';
import { MonthlyChart, NationalityChart, ProgressChart, StatusChart } from '@/components/charts';
import { todayRiyadh } from '@/lib/dates';
import { useApi } from '@/lib/useApi';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_MONTHS = 36;

/** First day of the month `offset` months from the month of `ymd`, as 'YYYY-MM-DD' (no Date parsing of local strings). */
function monthStart(ymd, offset) {
  const [y, m] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + offset, 1)).toISOString().slice(0, 10);
}
const monthSpan = (from, to) => (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7)) + 1;
const when = (iso, lang) => new Date(iso).toLocaleString(lang === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' });

// useSearchParams needs a Suspense boundary in the App Router (Next 16).
export default function Dashboard() {
  return <Suspense fallback={<LoadingState />}><DashboardView /></Suspense>;
}

function DashboardView() {
  const { t, money, lang, setHasSampleData } = useStore();
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const latest = useRef(sp);
  latest.current = sp;

  // The range lives in the URL (dates stay 'YYYY-MM-DD' strings). Unset ends show the server's default:
  // the first day of the month five months ago .. today (Asia/Riyadh).
  const today = todayRiyadh();
  const urlFrom = DATE.test(sp.get('from') ?? '') ? sp.get('from') : '';
  const urlTo = DATE.test(sp.get('to') ?? '') ? sp.get('to') : '';
  const from = urlFrom || monthStart(today, -5);
  const to = urlTo || today;
  const setParams = (patch) => {
    const next = new URLSearchParams(latest.current.toString());
    for (const [k, v] of Object.entries(patch)) { if (v) next.set(k, v); else next.delete(k); }
    const s = next.toString();
    router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
  };
  const rangeError = from > to ? 'The end date must be on or after the start date.' : '';
  const spanError = !rangeError && monthSpan(from, to) > MAX_MONTHS ? 'Choose a range of 36 months or less.' : '';
  const invalid = rangeError || spanError;

  const dash = useApi(invalid ? null : '/dashboard', { from: urlFrom, to: urlTo });
  const d = dash.data;
  useEffect(() => { if (d) setHasSampleData?.(!!d.hasSampleData); }, [d]); // eslint-disable-line react-hooks/exhaustive-deps

  const header = <PageHeader title={t('Dashboard')}>
    <div className="flex flex-wrap items-start gap-3">
      <Field label="From"><input type="date" value={from} max={to || undefined} onChange={(e) => setParams({ from: e.target.value })} className={inputClass} /></Field>
      <Field label="To" error={invalid && t(invalid)}><input type="date" value={to} min={from || undefined} aria-invalid={!!invalid} onChange={(e) => setParams({ to: e.target.value })} className={inputClass} /></Field>
    </div>
  </PageHeader>;
  if (invalid) return header;
  if (dash.error && !d) return <>{header}<ErrorState error={dash.error} onRetry={dash.reload} /></>;
  if (!d) return <>{header}<LoadingState /></>;

  const { totals: sum, headcount: h } = d;
  const people = [['Total workers', h.total], ['Bangladeshi', h.byNationality.BD, 'BD'], ['Pakistani', h.byNationality.PK, 'PK'], ['Indian', h.byNationality.IN, 'IN'],
    ['Active workers', h.activeEmployment], ['Pending transfers', h.pendingTransfers], ['Completed transfers', h.completedTransfers]];
  return <>
    {header}
    <div className="grid gap-3 md:grid-cols-3">
      {[['Total future Kafala amount', sum.amount, <>{t('Company-paid to date: {v}', { v: money(sum.paid) })}<br />{t('Paid in period: {v}', { v: money(sum.paidInPeriod) })}</>],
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
      <Card title={t('Workers by nationality')}><NationalityChart counts={h.byNationality} /></Card>
      <Card title={t('Kafala status')}><StatusChart counts={d.byKafalaStatus} /></Card>
      <Card title={t('Financial progress')}><ProgressChart rows={d.progress} /></Card>
      <Card title={t('Monthly payment overview')}><MonthlyChart series={d.monthly} /></Card>
    </div>
    <Card title={t('Iqama alerts')}>
      {d.iqamaAlerts.length === 0 ? <p className="text-sm text-stone-600">{t('No Iqama is expired or expiring within 90 days.')}</p> :
        <ul className="divide-y divide-stone-100">{d.iqamaAlerts.map((w) => <li key={w.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
          <Link href={`/worker/${encodeURIComponent(w.code)}`} className="flex items-center gap-2 font-medium text-brand-800 underline-offset-2 hover:underline"><Flag code={w.nationality} /><bdi>{w.name}</bdi></Link>
          <span className="flex items-center gap-3"><span className="tabular-nums" dir="ltr">{w.iqamaExpiry}</span><Badge status={w.iqamaStatus} /></span></li>)}</ul>}
    </Card>
    <Card title={t('Recent activity')}>
      {d.recentActivity.length === 0 ? <p className="text-sm text-stone-600">{t('No activity recorded yet.')}</p>
        : <ol className="max-h-80 divide-y divide-stone-100 overflow-auto text-sm">{d.recentActivity.map((a, i) => (
          <li key={`${a.at}-${i}`} className="grid gap-0.5 py-2 sm:grid-cols-[12rem_10rem_1fr] sm:gap-3">
            <time dateTime={a.at} className="tabular-nums text-stone-500">{when(a.at, lang)}</time>
            <span className="font-medium"><bdi>{a.actor ?? '—'}</bdi></span>
            <span className="min-w-0 break-words"><bdi>{a.summary}</bdi></span></li>))}</ol>}
    </Card>
  </>;
}

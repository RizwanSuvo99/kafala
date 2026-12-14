'use client';
import { useState } from 'react';
import { useStore } from './StoreProvider';
import { Flag } from './ui';
import { NATIONS, KAFALA } from '@/data/options';
import { monthlySeries, totals } from '@/lib/finance';

function Bars({ rows }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return <ul className="flex flex-col gap-3">{rows.map((r) => (
    <li key={r.key} title={`${r.label}: ${r.value}`} className="grid grid-cols-[7.5rem_1fr_2rem] items-center gap-2 text-sm">
      <span className="flex min-w-0 items-center gap-2">{r.icon}{r.label}</span>
      <span className="h-3.5"><span className="block h-full rounded-e" style={{ width: `${(r.value / max) * 100}%`, background: r.color }} /></span>
      <span className="text-end font-semibold tabular-nums">{r.value}</span>
    </li>))}</ul>;
}

export function NationalityChart() {
  const { t, db } = useStore();
  return <Bars rows={Object.entries(NATIONS).map(([code, n]) => ({ key: code, label: t(n.label), icon: <Flag code={code} />, color: '#0d6343', value: db.workers.filter((w) => w.nationality === code).length }))} />;
}

const STATUS_COLOR = { Active: '#059669', Pending: '#ea580c', Expired: '#dc2626', Completed: '#2563eb' };
export function StatusChart() {
  const { t, db } = useStore();
  return <Bars rows={KAFALA.map((s) => ({ key: s, label: t(s), color: STATUS_COLOR[s], value: db.workers.filter((w) => w.kafalaStatus === s).length }))} />;
}

export function ProgressChart() {
  const { t, db, money } = useStore();
  const all = totals(db);
  const rows = [['all', t('All workers'), all], ...Object.entries(NATIONS).map(([c, n]) => [c, t(n.label), totals(db, db.workers.filter((w) => w.nationality === c))])];
  return <ul className="flex flex-col gap-3">{rows.map(([key, label, v]) => {
    const pct = v.amount ? (v.paid / v.amount) * 100 : 0;
    return <li key={key} title={`${t('Paid')}: ${money(v.paid)} · ${t('Remaining')}: ${money(v.remaining)}`}>
      <div className="mb-1 flex justify-between gap-2 text-sm"><span className={key === 'all' ? 'font-semibold' : ''}>{label}</span><span className="tabular-nums text-stone-600">{pct.toFixed(0)}% · {money(v.paid)} / {money(v.amount)}</span></div>
      <div className="h-2.5 rounded bg-stone-200"><div className="h-full rounded bg-brand-600" style={{ width: `${pct}%` }} /></div>
    </li>;
  })}</ul>;
}

export function MonthlyChart() {
  const { t, db, money, lang } = useStore();
  const series = monthlySeries(db);
  const [hover, setHover] = useState(null);
  const max = Math.max(1, ...series.map((s) => s.value));
  const label = (m, long) => new Date(`${m}-15`).toLocaleDateString(lang === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB', long ? { month: 'long', year: 'numeric' } : { month: 'short' });
  const shown = hover ?? series[5];
  return <div>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm">
      <p aria-live="polite"><b className="tabular-nums">{money(shown.value)}</b> <span className="text-stone-600">{label(shown.month, true)} · {t(shown.projected ? 'Projected' : 'Recorded')}</span></p>
      <p className="flex gap-3 text-stone-600"><span className="flex items-center gap-1.5"><i className="size-3 rounded-sm bg-brand-700" />{t('Recorded')}</span><span className="flex items-center gap-1.5"><i className="size-3 rounded-sm bg-gold-500" />{t('Projected')}</span></p>
    </div>
    <div className="flex h-44 items-end gap-1 border-b border-stone-300" onMouseLeave={() => setHover(null)}>
      {series.map((s) => <button type="button" key={s.month} aria-label={`${label(s.month, true)}: ${money(s.value)}`} onMouseEnter={() => setHover(s)} onFocus={() => setHover(s)} onClick={() => setHover(s)} className="flex h-full min-w-0 flex-1 items-end justify-center">
        <span className={`w-full max-w-8 rounded-t ${s.projected ? 'bg-gold-500' : 'bg-brand-700'} ${shown.month === s.month ? '' : 'opacity-80'}`} style={{ height: `${(s.value / max) * 100}%` }} /></button>)}
    </div>
    <div className="mt-1 flex gap-1 text-center text-[11px] text-stone-500">{series.map((s) => <span key={s.month} className="min-w-0 flex-1 overflow-hidden">{label(s.month)}</span>)}</div>
  </div>;
}

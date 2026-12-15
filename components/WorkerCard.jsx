'use client';
import Link from 'next/link';
import { useStore } from './StoreProvider';
import { Avatar, Badge, Flag, MonthBlocks, RecordTag } from './ui';
import { NATIONS } from '@/data/options';

/**
 * List responses omit `plan.schedule`; MonthBlocks only needs the block sizes, which follow from the API's own
 * numbers (every month is the same installment except `final`). Nothing about the balance is recomputed here.
 */
export function blocksOf(plan) {
  if (plan.schedule) return plan;
  const { months, final, amount, paid } = plan;
  const monthly = months > 1 ? (amount - final) / (months - 1) : final;
  const schedule = Array.from({ length: months }, (_, i) => {
    const due = i === months - 1 ? final : monthly;
    return { n: i + 1, amount: due, covered: Math.min(due, Math.max(0, paid - i * monthly)) };
  });
  return { ...plan, schedule };
}

export default function WorkerCard({ worker: w }) {
  const { t, money, settings, nationalities } = useStore();
  const p = blocksOf(w.plan);
  const monthly = settings?.installmentAmount ?? (p.months > 1 ? (p.amount - p.final) / (p.months - 1) : p.final);
  const nation = nationalities?.find((n) => n.code === w.nationality)?.label ?? NATIONS[w.nationality]?.label ?? w.nationality;
  const Row = ({ k, children }) => <div className="flex items-start justify-between gap-3"><dt className="shrink-0 text-stone-500">{t(k)}</dt><dd className="min-w-0 text-end font-medium">{children}</dd></div>;
  return (
    <Link href={`/worker/${w.code}`} className="flex min-w-0 flex-col gap-3 rounded-xl border border-stone-200 bg-white p-4 transition hover:border-gold-500 hover:shadow-md">
      <div className="flex items-center gap-3">
        <Avatar worker={w} />
        <div className="min-w-0"><h3 className="truncate font-semibold text-brand-900">{w.name}</h3>
          <p className="flex items-center gap-1.5 text-sm text-stone-600"><Flag code={w.nationality} className="h-3.5" />{t(nation)}</p>
          <RecordTag record={w.record} /></div>
      </div>
      <dl className="flex flex-col gap-1.5 text-sm">
        <Row k="Saudi employer"><bdi>{w.employer}</bdi></Row>
        <Row k="Home employer"><bdi>{w.homeEmployer || t('Not applicable')}</bdi></Row>
        <Row k="Iqama status"><Badge status={w.iqamaStatus} /></Row>
        <Row k="Kafala status"><Badge status={w.kafalaStatus} /></Row>
      </dl>
      <dl className="mt-auto flex flex-col gap-1.5 rounded-lg bg-brand-50 p-3 text-sm tabular-nums">
        <Row k="Future Kafala amount">{money(p.amount)}</Row>
        <Row k="Monthly amount">{money(monthly)}</Row>
        <Row k="Months">{p.months}</Row>
        {p.months > 0 && p.final < monthly && <p className="text-xs text-gold-800">{t('Final installment {v}', { v: money(p.final) })}</p>}
        <Row k="Remaining balance">{money(p.remaining)}</Row>
      </dl>
      <div><div className="mb-1 flex justify-between text-xs text-stone-500"><span>{t('Payment progress')}</span><span className="tabular-nums">{Math.floor(p.pct)}%</span></div><MonthBlocks plan={p} /></div>
    </Link>
  );
}

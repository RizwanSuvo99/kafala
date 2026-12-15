'use client';
import { Suspense, useEffect, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useStore } from '@/components/StoreProvider';
import { Card, Field, LoadingState, PageHeader, inputClass } from '@/components/ui';
import PaymentTable from '@/components/PaymentTable';
import { WorkerPicker } from '@/components/forms';
import { METHODS } from '@/data/options';
import { useApi } from '@/lib/useApi';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

// useSearchParams needs a Suspense boundary in the App Router (Next 16).
export default function Payments() {
  return <Suspense fallback={<LoadingState />}><PaymentsView /></Suspense>;
}

function PaymentsView() {
  const { t, money } = useStore();
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const latest = useRef(sp);
  latest.current = sp;

  // Filters live in the URL; only whitelisted values are used. Dates stay 'YYYY-MM-DD' strings.
  const workerId = UUID.test(sp.get('workerId') ?? '') ? sp.get('workerId') : '';
  const from = DATE.test(sp.get('from') ?? '') ? sp.get('from') : '';
  const to = DATE.test(sp.get('to') ?? '') ? sp.get('to') : '';
  const method = METHODS.includes(sp.get('method')) ? sp.get('method') : '';
  const voided = sp.get('voided') === '1';
  const setParams = (patch) => {
    const next = new URLSearchParams(latest.current.toString());
    next.delete('page');
    for (const [k, v] of Object.entries(patch)) {
      if (v === '' || v == null || v === false) next.delete(k);
      else next.set(k, v === true ? '1' : String(v));
    }
    const s = next.toString();
    router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
  };

  const worker = useApi(workerId ? `/workers/${encodeURIComponent(workerId)}` : null);
  const workerLabel = worker.data && worker.data.id === workerId ? `${worker.data.code} · ${worker.data.name}` : undefined;
  // A worker that no longer exists is dropped from the filter.
  const gone = worker.error?.status === 404;
  useEffect(() => { if (gone) setParams({ workerId: '' }); }, [gone]); // eslint-disable-line react-hooks/exhaustive-deps
  const [total, setTotal] = useState(null);
  const rangeError = from && to && from > to ? 'The end date must be on or after the start date.' : '';
  const query = { workerId, from, to, method };

  return <>
    <PageHeader title={t('Payment History')} />
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Field label="Worker"><WorkerPicker id="payments-worker" value={workerId} label={workerLabel} clearable onChange={(id) => setParams({ workerId: id })} /></Field>
      <Field label="From"><input type="date" value={from} max={to || undefined} onChange={(e) => setParams({ from: e.target.value })} className={inputClass} /></Field>
      <Field label="To" error={rangeError && t(rangeError)}><input type="date" value={to} min={from || undefined} aria-invalid={!!rangeError} onChange={(e) => setParams({ to: e.target.value })} className={inputClass} /></Field>
      <Field label="Method"><select value={method} onChange={(e) => setParams({ method: e.target.value })} className={inputClass}>
        <option value="">{t('All methods')}</option>{METHODS.map((m) => <option key={m} value={m}>{t(m)}</option>)}</select></Field>
    </div>
    <p className="text-sm">{t('Total recorded')}: <b className="tabular-nums">{total == null || rangeError ? '…' : money(total)}</b></p>
    {!rangeError && <Card><PaymentTable query={query} showWorker includeVoided={voided} onIncludeVoidedChange={(v) => setParams({ voided: v })}
      onMeta={(m) => setTotal(m.totalAmount ?? 0)} /></Card>}
  </>;
}

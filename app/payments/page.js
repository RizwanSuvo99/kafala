'use client';
import { useState } from 'react';
import { useStore } from '@/components/StoreProvider';
import { Card, PageHeader, inputClass } from '@/components/ui';
import PaymentTable from '@/components/PaymentTable';

export default function Payments() {
  const { t, db, money } = useStore();
  const [id, setId] = useState('');
  const list = db.payments.filter((p) => !id || p.workerId === id);
  return <>
    <PageHeader title={t('Payment History')} />
    <div className="flex flex-wrap items-center justify-between gap-3">
      <select value={id} onChange={(e) => setId(e.target.value)} aria-label={t('Worker')} className={`${inputClass} max-w-xs`}>
        <option value="">{t('All workers')}</option>{db.workers.map((w) => <option key={w.id} value={w.id}>{w.name} ({w.id})</option>)}</select>
      <p className="text-sm">{t('Total recorded')}: <b className="tabular-nums">{money(list.reduce((s, p) => s + Number(p.amount), 0))}</b></p>
    </div>
    <Card><PaymentTable query={id ? { workerId: id } : {}} showWorker /></Card>
  </>;
}

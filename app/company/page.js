'use client';
import { useState } from 'react';
import { useStore } from '@/components/StoreProvider';
import { CompanyForm } from '@/components/forms';
import { Button, Card, ErrorState, Flag, LoadingState, PageHeader } from '@/components/ui';
import { PERMS } from '@/lib/permissions';
import { useApi } from '@/lib/useApi';

export default function CompanyProfile() {
  const { t, can, company, referenceError, reloadReference, setCompany } = useStore();
  const [editing, setEditing] = useState(false);
  const dash = useApi(can(PERMS.DASHBOARD_READ) ? '/dashboard' : null);
  const header = <PageHeader title={t('Company Profile')}>
    {company && can(PERMS.COMPANY_UPDATE) && <Button variant="primary" onClick={() => setEditing(true)}>{t('Edit')}</Button>}
  </PageHeader>;
  if (!company) return <>{header}{referenceError ? <ErrorState error={referenceError} onRetry={reloadReference} /> : <LoadingState />}</>;
  return <>
    {header}
    <section className="overflow-hidden rounded-xl border border-stone-200">
      <div className="bg-brand-900 p-6 text-white sm:p-8">
        <Flag code="SA" className="h-9" />
        <h2 className="mt-4 text-2xl font-bold sm:text-3xl" dir="ltr">{company.name}</h2>
        <p className="mt-2 text-gold-300">{t(company.type)}</p>
      </div>
      <dl className="divide-y divide-stone-200 border-t-4 border-gold-500">
        {[['Company name', company.name], ['Company type', t(company.type)], ['Unified National Number', company.unifiedNumber]].map(([k, v]) => (
          <div key={k} className="grid gap-1 px-6 py-4 sm:grid-cols-[16rem_1fr]"><dt className="text-sm text-stone-600">{t(k)}</dt><dd className="font-semibold"><bdi>{v}</bdi></dd></div>))}
      </dl>
    </section>
    <Card><p className="text-sm text-stone-600">{t('Only these three company details have been provided.')}</p>
      {dash.data && <p className="mt-2 text-sm">{t('Workforce on record')}: <b>{dash.data.headcount.total}</b></p>}</Card>
    {editing && <CompanyForm company={company} onClose={() => setEditing(false)} onSaved={setCompany} />}
  </>;
}

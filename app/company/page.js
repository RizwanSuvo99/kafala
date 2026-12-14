'use client';
import { useStore } from '@/components/StoreProvider';
import { Card, Flag, PageHeader } from '@/components/ui';
import { COMPANY } from '@/data/company';

export default function CompanyProfile() {
  const { t, db } = useStore();
  return <>
    <PageHeader title={t('Company Profile')} />
    <section className="overflow-hidden rounded-xl border border-stone-200">
      <div className="bg-brand-900 p-6 text-white sm:p-8">
        <Flag code="SA" className="h-9" />
        <h2 className="mt-4 text-2xl font-bold sm:text-3xl" dir="ltr">{COMPANY.name}</h2>
        <p className="mt-2 text-gold-300">{t(COMPANY.type)}</p>
      </div>
      <dl className="divide-y divide-stone-200 border-t-4 border-gold-500">
        {[['Company name', COMPANY.name], ['Company type', t(COMPANY.type)], ['Unified National Number', COMPANY.unifiedNumber]].map(([k, v]) => (
          <div key={k} className="grid gap-1 px-6 py-4 sm:grid-cols-[16rem_1fr]"><dt className="text-sm text-stone-600">{t(k)}</dt><dd className="font-semibold"><bdi>{v}</bdi></dd></div>))}
      </dl>
    </section>
    <Card><p className="text-sm text-stone-600">{t('Only these three company details have been provided.')}</p>
      <p className="mt-2 text-sm">{t('Workforce on record')}: <b>{db.workers.length}</b></p></Card>
  </>;
}

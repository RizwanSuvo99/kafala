'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { useStore } from './StoreProvider';
import { Flag } from './ui';
import { COMPANY } from '@/data/company';

const NAV = [
  ['/', 'Dashboard'], ['/company', 'Company Profile'], ['/workers', 'All Workers'],
  ['/nationality/bangladesh', 'Bangladeshi Workers', 'BD'], ['/nationality/pakistan', 'Pakistani Workers', 'PK'], ['/nationality/india', 'Indian Workers', 'IN'],
  ['/kafala', 'Kafala Management'], ['/finance', 'Financial Management'], ['/payments', 'Payment History'], ['/reports', 'Reports'], ['/settings', 'Settings'],
];

export default function Shell({ children }) {
  const { t, db, lang, setLang } = useStore();
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const hasSample = db?.workers.some((w) => w.record === 'sample');
  return (
    <div className="min-h-dvh lg:flex">
      {open && <button type="button" aria-label={t('Close')} className="fixed inset-0 z-30 bg-black/40 lg:hidden" onClick={() => setOpen(false)} />}
      <aside className={`fixed inset-y-0 start-0 z-40 w-64 shrink-0 overflow-y-auto bg-brand-900 py-5 text-white lg:sticky lg:top-0 lg:block lg:h-dvh ${open ? 'block' : 'hidden'}`}>
        <div className="border-b border-gold-500/40 px-5 pb-4">
          <Flag code="SA" className="h-6" />
          <p className="mt-2 text-sm font-semibold leading-snug" dir="ltr">{COMPANY.name}</p>
          <p className="mt-1 text-xs text-gold-300">{t('Workforce records')}</p>
        </div>
        <nav className="mt-3 flex flex-col">
          {NAV.map(([href, label, flag]) => {
            const active = path === href;
            return <Link key={href} href={href} onClick={() => setOpen(false)} aria-current={active ? 'page' : undefined}
              className={`flex items-center gap-2 border-s-4 px-4 py-2.5 text-sm ${active ? 'border-gold-500 bg-white/10 font-semibold text-gold-300' : 'border-transparent text-white/85 hover:bg-white/5'}`}>
              {flag && <Flag code={flag} className="h-3.5" />}{t(label)}</Link>;
          })}
        </nav>
      </aside>
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-3 border-b border-stone-200 px-4 py-2.5 sm:px-6">
          <button type="button" className="rounded-md border border-stone-300 px-3 py-1.5 text-sm lg:invisible" onClick={() => setOpen(true)}>☰ {t('Menu')}</button>
          <div className="flex overflow-hidden rounded-md border border-brand-800 text-sm">
            {[['en', 'English'], ['ar', 'العربية']].map(([code, label]) => (
              <button type="button" key={code} onClick={() => setLang(code)} aria-pressed={lang === code} className={`px-3 py-1 ${lang === code ? 'bg-brand-800 text-white' : 'text-brand-800'}`}>{label}</button>))}
          </div>
        </div>
        <main className="mx-auto flex max-w-7xl flex-col gap-5 px-4 py-5 sm:px-6">
          {hasSample && <p className="rounded-md border border-dashed border-gold-600 bg-amber-50/60 px-3 py-2 text-sm text-gold-800">{t('All names, numbers and amounts marked as sample data are invented and are not verified records.')}</p>}
          {db ? children : <p className="py-20 text-center text-stone-500">{t('Loading records')}…</p>}
        </main>
      </div>
    </div>
  );
}

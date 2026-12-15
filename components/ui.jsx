'use client';
import { useEffect, useRef, useState } from 'react';
import bd from 'flag-icons/flags/4x3/bd.svg';
import pk from 'flag-icons/flags/4x3/pk.svg';
import india from 'flag-icons/flags/4x3/in.svg';
import sa from 'flag-icons/flags/4x3/sa.svg';
import { COMPANY_NAME_KEY, useStore } from './StoreProvider';
import { api } from '@/lib/api';

const FLAGS = { BD: bd, PK: pk, IN: india, SA: sa };
export const Flag = ({ code, className = 'h-4' }) => (
  <img src={FLAGS[code].src ?? FLAGS[code]} alt="" className={`inline-block aspect-[4/3] rounded-[2px] ring-1 ring-black/10 ${className}`} />
);

const TONES = {
  Active: 'bg-emerald-50 text-emerald-800 ring-emerald-600/30', Valid: 'bg-emerald-50 text-emerald-800 ring-emerald-600/30', Paid: 'bg-emerald-50 text-emerald-800 ring-emerald-600/30',
  Pending: 'bg-orange-50 text-orange-800 ring-orange-600/30', 'Expiring soon': 'bg-orange-50 text-orange-800 ring-orange-600/30', 'Part paid': 'bg-orange-50 text-orange-800 ring-orange-600/30', Planned: 'bg-orange-50 text-orange-800 ring-orange-600/30',
  Expired: 'bg-red-50 text-red-800 ring-red-600/30', Voided: 'bg-red-50 text-red-800 ring-red-600/30', Disabled: 'bg-red-50 text-red-800 ring-red-600/30',
  Completed: 'bg-blue-50 text-blue-800 ring-blue-600/30',
};
export function Badge({ status }) {
  const { t } = useStore();
  return <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ${TONES[status] ?? 'bg-stone-100 text-stone-700 ring-stone-400/40'}`}>
    <span className="size-1.5 rounded-full bg-current" />{t(status)}</span>;
}

export function RecordTag({ record }) {
  const { t } = useStore();
  const label = { sample: 'Sample data', entered: 'Unverified', verified: 'Verified by admin' }[record];
  return <span className={`whitespace-nowrap rounded border px-1.5 py-0.5 text-[11px] font-medium ${record === 'verified' ? 'border-brand-700 text-brand-700' : 'border-dashed border-gold-600 text-gold-800'}`}>{t(label)}</span>;
}

const BUTTONS = {
  primary: 'bg-brand-800 text-white hover:bg-brand-900',
  secondary: 'border border-stone-300 bg-white text-stone-800 hover:border-brand-700 hover:text-brand-800',
  danger: 'border border-red-300 bg-white text-red-700 hover:bg-red-50',
};
export const Button = ({ variant = 'secondary', className = '', ...props }) => (
  <button type="button" {...props} className={`rounded-md px-3.5 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-45 ${BUTTONS[variant]} ${className}`} />
);

export const Card = ({ title, action, children, className = '' }) => (
  <section className={`min-w-0 rounded-xl border border-stone-200 bg-white p-4 sm:p-5 ${className}`}>
    {(title || action) && <header className="mb-4 flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-base font-semibold text-brand-900">{title}</h2>{action}</header>}
    {children}
  </section>
);

export const PageHeader = ({ title, children }) => (
  <div className="flex flex-wrap items-end justify-between gap-3 border-b-2 border-gold-500/60 pb-3">
    <h1 className="text-2xl font-bold tracking-tight text-brand-900">{title}</h1>
    <div className="flex flex-wrap gap-2">{children}</div>
  </div>
);

export function Field({ label, error, wide, children }) {
  const { t } = useStore();
  return <label className={`flex min-w-0 flex-col gap-1 text-sm font-medium text-stone-700 ${wide ? 'sm:col-span-2' : ''}`}>
    {t(label)}{children}{error && <span className="text-xs font-normal text-red-700">{error}</span>}</label>;
}
export const inputClass = 'w-full min-w-0 rounded-md border border-stone-300 bg-white px-3 py-2 text-sm font-normal text-stone-900 aria-[invalid=true]:border-red-500';

export function Modal({ title, onClose, children, wide }) {
  const { t } = useStore();
  const ref = useRef(null);
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); }, []);
  return (
    <dialog ref={ref} onCancel={(e) => { e.preventDefault(); onClose(); }}
      className={`m-auto max-h-[92dvh] w-[calc(100%-1.5rem)] overflow-y-auto rounded-xl bg-white p-0 text-stone-900 shadow-2xl backdrop:bg-brand-900/50 ${wide ? 'max-w-3xl' : 'max-w-md'}`}>
      <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-stone-200 bg-white px-5 py-3">
        <h2 className="text-lg font-semibold text-brand-900">{title}</h2>
        <button type="button" onClick={onClose} aria-label={t('Close')} className="text-2xl leading-none text-stone-500">×</button>
      </div>
      <div className="p-5">{children}</div>
    </dialog>
  );
}

export function Confirm({ title, message, action = 'Delete', onConfirm, onClose }) {
  const { t } = useStore();
  return <Modal title={title} onClose={onClose}>
    <p className="text-sm text-stone-600">{message}</p>
    <div className="mt-5 flex justify-end gap-2"><Button onClick={onClose}>{t('Cancel')}</Button>
      <Button variant="danger" onClick={() => { onConfirm(); onClose(); }}>{t(action)}</Button></div>
  </Modal>;
}

// Only the API's own photo path is ever loaded (Review Focus 6): never worker.photo or any other URL.
const PHOTO_PATH = /^\/api\/v1\/workers\/[A-Za-z0-9_-]+\/photo(\?[A-Za-z0-9=&._-]*)?$/;

/** Fetches the worker photo with the session token and exposes it as a blob: URL (revoked on change/unmount). */
function usePhoto(photoUrl) {
  const [src, setSrc] = useState(null);
  useEffect(() => {
    setSrc(null);
    if (typeof photoUrl !== 'string' || !PHOTO_PATH.test(photoUrl)) return undefined;
    const ctrl = new AbortController();
    let url = null;
    api.blob(photoUrl.slice('/api/v1'.length), undefined, { signal: ctrl.signal }).then((blob) => {
      if (ctrl.signal.aborted) return;
      url = URL.createObjectURL(blob);
      setSrc(url);
    }, () => {});
    return () => {
      ctrl.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [photoUrl]);
  return src;
}

export function Avatar({ worker, className = 'size-14' }) {
  const src = usePhoto(worker.photoUrl);
  return src
    ? <img src={src} alt={worker.name} className={`${className} shrink-0 rounded-lg object-cover`} />
    : <svg viewBox="0 0 48 48" role="img" aria-label={worker.name} className={`${className} shrink-0 rounded-lg bg-brand-50 text-brand-700/50`}>
        <circle cx="24" cy="19" r="9" fill="currentColor" /><path d="M7 48c1-12 8-17 17-17s16 5 17 17z" fill="currentColor" /></svg>;
}

export function LanguageSwitch() {
  const { lang, setLang } = useStore();
  return <div className="flex overflow-hidden rounded-md border border-brand-800 text-sm">
    {[['en', 'English'], ['ar', 'العربية']].map(([code, label]) => (
      <button type="button" key={code} onClick={() => setLang(code)} aria-pressed={lang === code} className={`px-3 py-1 ${lang === code ? 'bg-brand-800 text-white' : 'text-brand-800'}`}>{label}</button>))}
  </div>;
}

/** Layout for the signed-out pages: a brand-900 side panel (flag + company name) and the form card centred beside it. */
export function AuthFrame({ title, children }) {
  const { t } = useStore();
  const [name, setName] = useState('');
  useEffect(() => { try { setName(localStorage.getItem(COMPANY_NAME_KEY) || ''); } catch {} }, []);
  return (
    <div className="min-h-dvh lg:flex">
      <aside className="shrink-0 bg-brand-900 px-6 py-6 text-white lg:flex lg:w-80 lg:flex-col lg:items-start lg:justify-center lg:py-10">
        <Flag code="SA" className="h-8" />
        {name && <p className="mt-3 text-sm font-semibold leading-snug" dir="ltr">{name}</p>}
        <p className="mt-1 text-xs text-gold-300">{t('Workforce records')}</p>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex justify-end border-b border-stone-200 px-4 py-2.5 sm:px-6"><LanguageSwitch /></div>
        <main className="flex flex-1 items-center justify-center px-4 py-10">
          <Card title={title} className="w-full max-w-sm">{children}</Card>
        </main>
      </div>
    </div>
  );
}

/** One block per monthly installment, sized by its amount, so a smaller final month looks smaller. */
export function MonthBlocks({ plan }) {
  const { t } = useStore();
  return <div className="flex h-2.5 gap-0.5" role="progressbar" aria-label={t('Payment progress')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(plan.pct)}>
    {plan.schedule.length === 0 && <div className="flex-1 rounded-sm bg-stone-200" />}
    {plan.schedule.map((s) => <div key={s.n} style={{ flexGrow: s.amount }} className="min-w-0 basis-0 overflow-hidden rounded-sm bg-stone-200">
      <div className="h-full bg-brand-600" style={{ width: `${(s.covered / s.amount) * 100}%` }} /></div>)}
  </div>;
}

export const LoadingState = () => {
  const { t } = useStore();
  return <p className="py-20 text-center text-stone-500">{t('Loading records')}…</p>;
};

export function ErrorState({ error, onRetry }) {
  const { t } = useStore();
  return <div role="alert" className="py-16 text-center">
    <p className="text-sm text-red-700">{t(error?.message || 'Something went wrong. Please try again.')}</p>
    {onRetry && <Button className="mt-3" onClick={onRetry}>{t('Try again')}</Button>}
  </div>;
}

/** Previous / Page x of y / Next for a list `meta`; renders nothing for a single page. */
export function Pagination({ meta, onPage }) {
  const { t, lang } = useStore();
  const pages = Math.max(1, Math.ceil((meta?.total ?? 0) / (meta?.pageSize || 20)));
  if (pages <= 1) return null;
  const rtl = lang === 'ar';
  return <nav aria-label={t('Pagination')} className="mt-4 flex items-center justify-center gap-3 text-sm">
    <Button disabled={meta.page <= 1} onClick={() => onPage(meta.page - 1)}><span aria-hidden="true">{rtl ? '→' : '←'}</span> {t('Previous')}</Button>
    <span className="tabular-nums text-stone-600">{t('Page {x} of {y}', { x: meta.page, y: pages })}</span>
    <Button disabled={meta.page >= pages} onClick={() => onPage(meta.page + 1)}>{t('Next')} <span aria-hidden="true">{rtl ? '←' : '→'}</span></Button>
  </nav>;
}

/** A page the signed-in user's role may not open: no data is requested, only this message is shown. */
export function NoPermission({ title }) {
  const { t } = useStore();
  return <>
    <PageHeader title={t(title)} />
    <Card><p role="alert" className="text-sm text-stone-600">{t('You do not have permission to do this.')}</p></Card>
  </>;
}

'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useStore } from './StoreProvider';
import { Button, Flag, LanguageSwitch } from './ui';
import { PERMS, ROLE_LABELS } from '@/lib/permissions';
import { firstLoginUrl, withNext } from '@/lib/safeNext';

/** Pages that render without the sidebar and without a session. */
export const PUBLIC_PATHS = ['/login', '/forgot-password', '/reset-password'];

const TOP = [['/', 'Dashboard'], ['/company', 'Company Profile'], ['/workers', 'All Workers']];
const BOTTOM = [
  ['/kafala', 'Kafala Management'], ['/finance', 'Financial Management'], ['/payments', 'Payment History'], ['/reports', 'Reports'], ['/settings', 'Settings'],
  ['/users', 'Users', null, PERMS.USERS_MANAGE], ['/audit', 'Audit', null, PERMS.AUDIT_READ],
];


const Loading = ({ t }) => <p className="py-20 text-center text-stone-500">{t('Loading records')}…</p>;

export default function Shell({ children }) {
  const path = usePathname();
  if (PUBLIC_PATHS.includes(path)) return children;
  return <Gate path={path}>{children}</Gate>;
}

function Gate({ path, children }) {
  const { t, session, sessionReady, sessionError, retrySession, signedOut } = useStore();
  const router = useRouter();
  const user = session?.user;
  const mustChange = Boolean(user?.mustChangePassword) && path !== '/account';

  useEffect(() => {
    if (!sessionReady) return;
    const here = path + window.location.search;
    if (!user) router.replace(signedOut ? '/login' : withNext('/login', here));
    else if (mustChange) router.replace(firstLoginUrl(here));
  }, [sessionReady, user, mustChange, signedOut, path, router]);

  if (sessionError && !sessionReady) {
    return <div className="flex min-h-dvh flex-col items-center justify-center gap-3 px-4 text-center">
      <p className="text-sm text-stone-600">{t(sessionError.message)}</p>
      <Button variant="primary" onClick={retrySession}>{t('Try again')}</Button>
    </div>;
  }
  if (!sessionReady || !user || mustChange) return <Loading t={t} />;
  return <Frame path={path}>{children}</Frame>;
}

function Frame({ path, children }) {
  const { t, session, can, logout, nationalities, company, hasSampleData } = useStore();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const menuButton = useRef(null);
  const user = session.user;

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      menuButton.current?.focus(); // return focus to the control that opened the drawer
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  const nav = [
    ...TOP,
    ...(nationalities ?? []).map((n) => [`/nationality/${n.slug}`, `${n.adjective} Workers`, n.code]),
    ...BOTTOM.filter(([, , , perm]) => !perm || can(perm)),
  ];
  const isActive = (href) => path === href || (href === '/workers' && path.startsWith('/worker/'));
  const signOut = async () => { await logout(); router.replace('/login'); };

  return (
    <div className="min-h-dvh lg:flex">
      {open && <button type="button" aria-label={t('Close')} className="fixed inset-0 z-30 bg-black/40 lg:hidden" onClick={() => setOpen(false)} />}
      <aside className={`fixed inset-y-0 start-0 z-40 w-64 shrink-0 overflow-y-auto bg-brand-900 py-5 text-white lg:sticky lg:top-0 lg:block lg:h-dvh ${open ? 'block' : 'hidden'}`}>
        <div className="border-b border-gold-500/40 px-5 pb-4">
          <Flag code="SA" className="h-6" />
          <p className="mt-2 text-sm font-semibold leading-snug" dir="ltr">{company?.name}</p>
          <p className="mt-1 text-xs text-gold-300">{t('Workforce records')}</p>
        </div>
        <nav className="mt-3 flex flex-col">
          {nav.map(([href, label, flag]) => {
            const active = isActive(href);
            return <Link key={href} href={href} onClick={() => setOpen(false)} aria-current={active ? 'page' : undefined}
              className={`flex items-center gap-2 border-s-4 px-4 py-2.5 text-sm ${active ? 'border-gold-500 bg-white/10 font-semibold text-gold-300' : 'border-transparent text-white/85 hover:bg-white/5'}`}>
              {flag && <Flag code={flag} className="h-3.5" />}{t(label)}</Link>;
          })}
        </nav>
      </aside>
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-3 border-b border-stone-200 px-4 py-2.5 sm:px-6">
          <button type="button" ref={menuButton} aria-expanded={open} className="rounded-md border border-stone-300 px-3 py-1.5 text-sm lg:invisible" onClick={() => setOpen(true)}>☰ {t('Menu')}</button>
          <div className="flex min-w-0 items-center gap-3">
            <Link href="/account" className="min-w-0 text-end text-sm leading-tight hover:text-brand-800">
              <span className="block truncate font-medium text-stone-900">{user.fullName}</span>
              <span className="block text-xs text-stone-500">{t(ROLE_LABELS[user.role] ?? user.role)}</span>
            </Link>
            <LanguageSwitch />
            <button type="button" onClick={signOut} className="rounded-md border border-stone-300 px-3 py-1 text-sm text-stone-800 hover:border-brand-700 hover:text-brand-800">{t('Logout')}</button>
          </div>
        </div>
        <main className="mx-auto flex max-w-7xl flex-col gap-5 px-4 py-5 sm:px-6">
          {hasSampleData && <p className="rounded-md border border-dashed border-gold-600 bg-amber-50/60 px-3 py-2 text-sm text-gold-800">{t('All names, numbers and amounts marked as sample data are invented and are not verified records.')}</p>}
          {children}
        </main>
      </div>
    </div>
  );
}

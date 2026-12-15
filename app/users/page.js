'use client';
import { Suspense, useEffect, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useStore } from '@/components/StoreProvider';
import { Badge, Button, Card, Confirm, ErrorState, Field, LoadingState, NoPermission, PageHeader, Pagination, inputClass } from '@/components/ui';
import { SecretDialog, UserForm, roleKeys, userPath } from '@/components/UserForm';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/dates';
import { PERMS, ROLE_LABELS } from '@/lib/permissions';
import { useApi } from '@/lib/useApi';

const PAGE_SIZE = 20;
const STATUSES = { ACTIVE: 'Active', DISABLED: 'Disabled' };

export default function Users() {
  const { can } = useStore();
  // Checked before anything is requested: a direct visit without the permission makes no API call.
  if (!can(PERMS.USERS_MANAGE)) return <NoPermission title="Users" />;
  // useSearchParams needs a Suspense boundary in the App Router (Next 16).
  return <Suspense fallback={<LoadingState />}><UsersView /></Suspense>;
}

function UsersView() {
  const { t, lang, notify, session } = useStore();
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  // The query string the next setParams builds on. router.replace is a transition, so a second change made before the
  // URL updates must build on the first one's result, not on the stale search params (or it would drop the first).
  const latest = useRef(sp.toString());
  const seen = useRef(latest.current);
  if (sp.toString() !== seen.current) { seen.current = sp.toString(); latest.current = seen.current; }
  const myId = session?.user?.id;

  // Filters live in the URL; only whitelisted values are used.
  const q = (sp.get('q') ?? '').slice(0, 200);
  const role = Object.hasOwn(ROLE_LABELS, sp.get('role') ?? '') ? sp.get('role') : '';
  const status = Object.hasOwn(STATUSES, sp.get('status') ?? '') ? sp.get('status') : '';
  const page = Math.max(1, Number.parseInt(sp.get('page'), 10) || 1);

  /** Merges `patch` into the URL; any change other than the page goes back to page 1 in the same update. */
  const setParams = (patch) => {
    const next = new URLSearchParams(latest.current);
    if (!('page' in patch)) next.delete('page');
    for (const [k, v] of Object.entries(patch)) {
      if (v === '' || v == null || (k === 'page' && v === 1)) next.delete(k);
      else next.set(k, String(v));
    }
    const s = next.toString();
    latest.current = s;
    router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
  };

  // Search box: typed text is pushed to the URL after 300 ms; a URL change (back/forward) updates the box.
  const [text, setText] = useState(q);
  const committed = useRef(q);
  useEffect(() => {
    if (q !== committed.current) { committed.current = q; setText(q); }
  }, [q]);
  useEffect(() => {
    const value = text.trim();
    if (value === committed.current) return undefined;
    const id = setTimeout(() => { committed.current = value; setParams({ q: value }); }, 300);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  const { data, meta, error, loading, reload } = useApi('/users', { q, role, status, page, pageSize: PAGE_SIZE });
  const roles = useApi('/roles');
  const list = data ?? [];

  // A page past the end moves back to the last page.
  useEffect(() => {
    if (!loading && !error && meta && page > 1 && list.length === 0) setParams({ page: Math.max(1, Math.ceil(meta.total / PAGE_SIZE)) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, error, meta, page, list.length]);

  // dialog: null | {type:'add'} | {type:'role', user} | {type:'status', user} | {type:'secret', ...}.
  // A secret (temporary password or reset link) lives only here and is dropped when the dialog closes.
  const [dialog, setDialog] = useState(null);
  const close = () => setDialog(null);
  const [busy, setBusy] = useState(null);
  const busyRef = useRef(false);
  const fail = (err) => notify(t(err?.message || 'Something went wrong. Please try again.'));

  /** Runs one row action at a time; errors (e.g. the 409 last-admin rule) become a toast. */
  const act = async (id, fn) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(id);
    try { await fn(); } catch (err) { fail(err); } finally { busyRef.current = false; setBusy(null); }
  };

  const setStatus = (u, next) => act(u.id, async () => {
    const path = userPath(u.id);
    if (!path) throw new Error('Something went wrong. Please try again.');
    await api.patch(`${path}/status`, { status: next });
    notify(t(next === 'DISABLED' ? 'User disabled.' : 'User enabled.'));
    reload();
  });

  const resetLink = (u) => act(u.id, async () => {
    const path = userPath(u.id);
    if (!path) throw new Error('Something went wrong. Please try again.');
    const { data: res } = await api.post(`${path}/reset-password-link`);
    setDialog({ type: 'secret', title: t('Password reset link'), label: t('Reset link'), value: res.link,
      note: t('Give this link to {name}. It can be used once and expires in 1 hour.', { name: u.fullName }) });
  });

  const created = (u, temporaryPassword) => {
    reload();
    if (!temporaryPassword) return;
    setDialog({ type: 'secret', title: t('User added'), label: t('Temporary password'), value: temporaryPassword,
      note: t('Give this temporary password to {name}. They must choose a new password when they first sign in.', { name: u.fullName }) });
  };

  const clear = () => { setText(''); committed.current = ''; setParams({ q: '', role: '', status: '' }); };
  const filtered = Boolean(q || role || status);

  return <>
    <PageHeader title={t('Users')}><Button variant="primary" onClick={() => setDialog({ type: 'add' })}>+ {t('Add user')}</Button></PageHeader>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Field label="Search"><input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder={t('Search by name or email')} className={inputClass} /></Field>
      <Field label="Role"><select value={role} onChange={(e) => setParams({ role: e.target.value })} className={inputClass}>
        <option value="">{t('All roles')}</option>{roleKeys(roles.data).map((k) => <option key={k} value={k}>{t(ROLE_LABELS[k] ?? k)}</option>)}</select></Field>
      <Field label="Status"><select value={status} onChange={(e) => setParams({ status: e.target.value })} className={inputClass}>
        <option value="">{t('All statuses')}</option>{Object.entries(STATUSES).map(([k, label]) => <option key={k} value={k}>{t(label)}</option>)}</select></Field>
    </div>
    <Card>
      {error ? <ErrorState error={error} onRetry={reload} />
        : loading && !data ? <LoadingState />
        : list.length ? <div className={`overflow-x-auto ${loading ? 'opacity-60' : ''}`} aria-busy={loading}><table className="w-full whitespace-nowrap text-sm">
          <thead className="text-start text-stone-500"><tr>{['Name', 'Email', 'Role', 'Status', 'Last login', 'Actions'].map((h) => <th key={h} className="py-2 pe-4 text-start font-medium">{t(h)}</th>)}</tr></thead>
          <tbody>{list.map((u) => {
            const self = u.id === myId;
            const active = u.status === 'ACTIVE';
            return <tr key={u.id} className="border-t border-stone-100">
              <td className="min-w-32 whitespace-normal py-2.5 pe-4 font-medium"><bdi>{u.fullName}</bdi>{self && <span className="ms-2 text-xs font-normal text-stone-500">({t('you')})</span>}</td>
              <td className="min-w-48 whitespace-normal pe-4 wrap-anywhere"><bdi dir="ltr">{u.email}</bdi></td>
              <td className="pe-4">{t(ROLE_LABELS[u.role] ?? u.role)}</td>
              <td className="pe-4"><Badge status={STATUSES[u.status] ?? u.status} /></td>
              <td className="min-w-28 whitespace-normal pe-4 tabular-nums">{u.lastLoginAt ? <time dateTime={u.lastLoginAt}>{formatDateTime(u.lastLoginAt, lang)}</time> : t('Never')}</td>
              <td className="py-1.5"><div className="flex gap-2">
                {!self && <Button disabled={busy != null} onClick={() => setDialog({ type: 'role', user: u })}>{t('Edit role')}</Button>}
                {!self && <Button variant={active ? 'danger' : 'secondary'} disabled={busy != null} onClick={() => setDialog({ type: 'status', user: u })}>{t(active ? 'Disable' : 'Enable')}</Button>}
                {/* Not for yourself: it would bypass the current-password check on /account and sign you out everywhere. */}
                {active && !self && <Button disabled={busy != null} onClick={() => resetLink(u)}>{t('Reset link')}</Button>}
              </div></td>
            </tr>;
          })}</tbody>
        </table></div>
        : <div className="p-6 text-center text-sm text-stone-600">{t('No user matches these filters.')}
          {filtered && <div className="mt-3"><Button onClick={clear}>{t('Clear filters')}</Button></div>}</div>}
    </Card>
    <Pagination meta={meta} onPage={(n) => setParams({ page: n })} />

    {dialog?.type === 'add' && <UserForm roles={roles.data} onClose={close} onCreated={created} />}
    {dialog?.type === 'role' && <UserForm user={dialog.user} roles={roles.data} onClose={close} onSaved={() => { notify(t('Role updated.')); reload(); }} />}
    {dialog?.type === 'status' && (dialog.user.status === 'ACTIVE'
      ? <Confirm title={t('Disable {name}?', { name: dialog.user.fullName })} action="Disable"
        message={t('They are signed out everywhere and cannot sign in until an administrator enables the account again.')}
        onConfirm={() => setStatus(dialog.user, 'DISABLED')} onClose={close} />
      : <Confirm title={t('Enable {name}?', { name: dialog.user.fullName })} action="Enable"
        message={t('They can sign in again with their current password.')}
        onConfirm={() => setStatus(dialog.user, 'ACTIVE')} onClose={close} />)}
    {dialog?.type === 'secret' && <SecretDialog title={dialog.title} label={dialog.label} note={dialog.note} value={dialog.value} onClose={close} />}
  </>;
}

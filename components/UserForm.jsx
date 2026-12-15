'use client';
import { useRef, useState } from 'react';
import { useStore } from './StoreProvider';
import { Button, Field, Modal, inputClass } from './ui';
import { Footer, useForm } from './forms';
import { api } from '@/lib/api';
import { ROLE_LABELS } from '@/lib/permissions';

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** `/users/<id>` for a well-formed id only (ids from the API are UUIDs; anything else is never put in a path). */
export const userPath = (id) => (typeof id === 'string' && UUID.test(id) ? `/users/${encodeURIComponent(id)}` : null);

// The server's own messages (backend/src/users/dto/create-user.dto.ts), so the client and server say the same thing.
const EMAIL_MESSAGE = 'Enter a valid email address.';
const NAME_MESSAGE = 'Enter the full name.';
const ROLE_MESSAGE = 'Choose a role.';
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Role keys in display order: from GET /roles when loaded, otherwise the four known roles. */
export const roleKeys = (roles) => (Array.isArray(roles) && roles.length ? roles.map((r) => r.key) : Object.keys(ROLE_LABELS));

/** `roles`: the GET /roles list; the role must be one of its keys (the four known roles until it loads). */
export function validateUser(v, { create, roles }) {
  const e = {};
  if (create) {
    const email = v.email.trim();
    if (!EMAIL.test(email) || email.length > 254) e.email = EMAIL_MESSAGE;
    const name = v.fullName.trim();
    if (!name || name.length > 120) e.fullName = NAME_MESSAGE;
  }
  if (!roleKeys(roles).includes(v.role)) e.role = ROLE_MESSAGE;
  return e;
}

/**
 * Add user (POST /users; the server generates the temporary password) or edit a user's role (PATCH /users/:id).
 * On create, `onCreated(user, temporaryPassword)` hands the one-time password to the caller, which shows it once.
 */
export function UserForm({ user, roles, onClose, onCreated, onSaved }) {
  const { t } = useStore();
  const create = !user;
  const f = useForm(create ? { email: '', fullName: '', role: '' } : { role: user.role });

  const save = async (v) => {
    if (create) {
      const { data } = await api.post('/users', { email: v.email.trim(), fullName: v.fullName.trim(), role: v.role });
      const { temporaryPassword, ...created } = data;
      onClose();
      onCreated?.(created, temporaryPassword);
      return;
    }
    const path = userPath(user.id);
    if (!path) throw new Error('Something went wrong. Please try again.'); // shown as a toast by useForm
    if (v.role !== user.role) onSaved?.((await api.patch(path, { role: v.role })).data);
    onClose();
  };

  return <Modal title={t(create ? 'Add user' : 'Edit role')} onClose={onClose}>
    <form noValidate onSubmit={f.submit((v) => validateUser(v, { create, roles }), save)} className="grid gap-3">
      {create ? <>
        <Field label="Email" error={f.error('email')}><input type="email" dir="ltr" autoComplete="off" {...f.bind('email')} /></Field>
        <Field label="Full name" error={f.error('fullName')}><input autoComplete="off" {...f.bind('fullName')} /></Field>
      </> : <p className="text-sm text-stone-600"><bdi className="font-medium text-stone-900">{user.fullName}</bdi> · <bdi dir="ltr">{user.email}</bdi></p>}
      <Field label="Role" error={f.error('role')}><select {...f.bind('role')}>
        {create && <option value="">{t('Choose a role')}</option>}
        {roleKeys(roles).map((k) => <option key={k} value={k}>{t(ROLE_LABELS[k] ?? k)}</option>)}
      </select></Field>
      {create && <p className="text-xs text-stone-500">{t('A temporary password is created for the new user. They must change it when they first sign in.')}</p>}
      <Footer onClose={onClose} pending={f.pending} />
    </form>
  </Modal>;
}

/**
 * Shows a one-time secret (temporary password or reset link) with a Copy button. The value lives only in the
 * caller's dialog state: it is never logged, stored or put in a URL, and is gone once the dialog closes.
 */
export function SecretDialog({ title, label, note, value, onClose }) {
  const { t } = useStore();
  const box = useRef(null);
  const [copy, setCopy] = useState('');
  const doCopy = async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('no clipboard');
      await navigator.clipboard.writeText(value);
      setCopy('ok');
    } catch {
      // Fallback: select the text so the user can copy it with the keyboard.
      box.current?.focus();
      box.current?.select();
      setCopy('manual');
    }
  };
  return <Modal title={title} onClose={onClose}>
    <p className="text-sm text-stone-600">{note}</p>
    <label htmlFor="secret-value" className="mt-4 block text-sm font-medium text-stone-700">{label}</label>
    <div className="mt-1 flex gap-2">
      <input id="secret-value" ref={box} readOnly value={value} dir="ltr" autoComplete="off" spellCheck={false}
        onFocus={(e) => e.target.select()} className={`${inputClass} font-mono`} />
      <Button onClick={doCopy}>{t('Copy')}</Button>
    </div>
    <p role="status" className="mt-2 min-h-5 text-xs text-stone-600">
      {copy === 'ok' ? t('Copied') : copy === 'manual' ? t('Press Ctrl+C to copy the selected text.') : ''}</p>
    <p className="mt-2 text-xs font-medium text-gold-800">{t('This is shown only once. It cannot be shown again after you close this window.')}</p>
    <div className="mt-5 flex justify-end"><Button variant="primary" onClick={onClose}>{t('Done')}</Button></div>
  </Modal>;
}

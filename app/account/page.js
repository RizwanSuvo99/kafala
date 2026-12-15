'use client';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useStore } from '@/components/StoreProvider';
import { Button, Card, Field, PageHeader, inputClass } from '@/components/ui';
import { PASSWORD_RULE_MESSAGE, checkNewPassword } from '@/lib/password';
import { ROLE_LABELS } from '@/lib/permissions';
import { safeNext } from '@/lib/safeNext';

const EMPTY = { currentPassword: '', newPassword: '', confirm: '' };

const FirstLoginNotice = () => {
  const { t } = useStore();
  return <p role="status" className="rounded-md border border-dashed border-gold-600 bg-amber-50/60 px-3 py-2 text-sm text-gold-800">
    {t('Choose a new password before you continue. The password you were given is temporary.')}</p>;
};

/** `next`: where to go after a required (first-login) change; validated with safeNext. */
function ChangePasswordCard({ next }) {
  const { t, changePassword, notify, session } = useStore();
  const router = useRouter();
  const [values, setValues] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  const set = (k) => (e) => setValues((v) => ({ ...v, [k]: e.target.value }));
  const wasRequired = Boolean(session?.user?.mustChangePassword);

  const submit = async (e) => {
    e.preventDefault();
    if (pending) return;
    const found = values.currentPassword ? checkNewPassword(values.newPassword, values.confirm) : { currentPassword: 'Enter your current password.' };
    setErrors(found);
    setMessage('');
    if (Object.keys(found).length) return;
    setPending(true);
    try {
      const user = await changePassword(values.currentPassword, values.newPassword);
      setValues(EMPTY);
      if (!user) { router.replace('/login'); return; }
      notify(t('Password changed'));
      if (wasRequired) router.replace(safeNext(next));
    } catch (err) {
      const fields = err?.fields ?? {};
      if (Object.keys(fields).length) setErrors(fields);
      else setMessage(err?.message || 'Something went wrong. Please try again.');
    } finally {
      setPending(false);
    }
  };

  const input = (k, autoComplete) => <input type="password" autoComplete={autoComplete} className={inputClass} value={values[k]} aria-invalid={Boolean(errors[k])} onChange={set(k)} />;
  return (
    <Card title={t('Change password')}>
      <form onSubmit={submit} className="flex max-w-md flex-col gap-4" noValidate>
        <Field label="Current password" error={errors.currentPassword && t(errors.currentPassword)}>{input('currentPassword', 'current-password')}</Field>
        <Field label="New password" error={errors.newPassword && t(errors.newPassword)}>{input('newPassword', 'new-password')}</Field>
        <Field label="Confirm new password" error={errors.confirm && t(errors.confirm)}>{input('confirm', 'new-password')}</Field>
        <p className="text-xs text-stone-500">{t(PASSWORD_RULE_MESSAGE)}</p>
        {message && <p role="alert" className="text-sm text-red-700">{t(message)}</p>}
        <div><Button type="submit" variant="primary" disabled={pending}>{pending ? t('Saving…') : t('Change password')}</Button></div>
      </form>
    </Card>
  );
}

function Account() {
  const { t, lang, setLang, session, logoutAll, notify } = useStore();
  const router = useRouter();
  const params = useSearchParams();
  const [pending, setPending] = useState(false);
  const user = session?.user;

  const signOutEverywhere = async () => {
    if (pending) return;
    setPending(true);
    try {
      await logoutAll();
      router.replace('/login');
    } catch (err) {
      notify(t(err?.message || 'Something went wrong. Please try again.'));
      setPending(false);
    }
  };

  return (
    <>
      <PageHeader title={t('My account')} />
      {params.get('first') === '1' && <FirstLoginNotice />}
      {user && <Card title={t('Profile')}>
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[max-content_1fr]">
          <dt className="text-stone-500">{t('Name')}</dt><dd className="font-medium text-stone-900">{user.fullName}</dd>
          <dt className="text-stone-500">{t('Email')}</dt><dd className="text-stone-900"><span dir="ltr">{user.email}</span></dd>
          <dt className="text-stone-500">{t('Role')}</dt><dd className="text-stone-900">{t(ROLE_LABELS[user.role] ?? user.role)}</dd>
        </dl>
      </Card>}
      <ChangePasswordCard next={params.get('next')} />
      <Card title={t('Language')}>
        <Field label="Language">
          <select className={`${inputClass} max-w-xs`} value={lang} onChange={(e) => setLang(e.target.value)}>
            <option value="en">English</option>
            <option value="ar">العربية</option>
          </select>
        </Field>
      </Card>
      <Card title={t('Sessions')}>
        <p className="mb-4 text-sm text-stone-600">{t('Signs you out on every device and browser, including this one.')}</p>
        <Button variant="danger" onClick={signOutEverywhere} disabled={pending || !user || user.mustChangePassword}>{t('Sign out of all devices')}</Button>
      </Card>
    </>
  );
}

export default function AccountPage() {
  // useSearchParams (first, next) needs a Suspense boundary (Next.js 16).
  return <Suspense fallback={null}><Account /></Suspense>;
}

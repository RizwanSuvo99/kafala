'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { useStore } from '@/components/StoreProvider';
import { AuthFrame, Button, Field, inputClass } from '@/components/ui';
import { api } from '@/lib/api';
import { PASSWORD_RULE_MESSAGE, checkNewPassword } from '@/lib/password';

function ResetForm() {
  const { t } = useStore();
  const router = useRouter();
  const params = useSearchParams();
  // Read the token once, then drop it from the address bar (history, Referer, shoulder-surfing).
  const [token] = useState(() => params.get('token') || '');
  useEffect(() => {
    if (params.get('token')) router.replace('/reset-password');
  }, [params, router]);
  const [values, setValues] = useState({ newPassword: '', confirm: '' });
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  const set = (k) => (e) => setValues((v) => ({ ...v, [k]: e.target.value }));

  if (!token) {
    return <div className="flex flex-col gap-4">
      <p role="alert" className="text-sm text-red-700">{t('This reset link is invalid or has expired.')}</p>
      <Link href="/forgot-password" className="text-center text-sm text-brand-800 hover:underline">{t('Request a new link')}</Link>
    </div>;
  }

  const submit = async (e) => {
    e.preventDefault();
    if (pending) return;
    const found = checkNewPassword(values.newPassword, values.confirm);
    setErrors(found);
    setMessage('');
    if (Object.keys(found).length) return;
    setPending(true);
    try {
      await api.post('/auth/reset-password', { token, newPassword: values.newPassword });
      router.replace('/login?reset=1');
    } catch (err) {
      if (err?.fields?.newPassword) setErrors({ newPassword: err.fields.newPassword });
      else setMessage(err?.message || 'Something went wrong. Please try again.');
      setPending(false);
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <p className="text-sm text-stone-600">{t(PASSWORD_RULE_MESSAGE)}</p>
      <Field label="New password" error={errors.newPassword && t(errors.newPassword)}>
        <input type="password" autoComplete="new-password" className={inputClass} value={values.newPassword} aria-invalid={Boolean(errors.newPassword)} onChange={set('newPassword')} />
      </Field>
      <Field label="Confirm new password" error={errors.confirm && t(errors.confirm)}>
        <input type="password" autoComplete="new-password" className={inputClass} value={values.confirm} aria-invalid={Boolean(errors.confirm)} onChange={set('confirm')} />
      </Field>
      {message && <p role="alert" className="text-sm text-red-700">{t(message)}</p>}
      <Button type="submit" variant="primary" disabled={pending}>{pending ? t('Saving…') : t('Set new password')}</Button>
      <Link href="/login" className="text-center text-sm text-brand-800 hover:underline">{t('Back to sign in')}</Link>
    </form>
  );
}

export default function ResetPasswordPage() {
  const { t } = useStore();
  return (
    <AuthFrame title={t('Set a new password')}>
      <Suspense fallback={null}><ResetForm /></Suspense>
    </AuthFrame>
  );
}

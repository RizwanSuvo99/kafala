'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useStore } from '@/components/StoreProvider';
import { AuthFrame, Button, Field, inputClass } from '@/components/ui';
import { api } from '@/lib/api';

export default function ForgotPasswordPage() {
  const { t } = useStore();
  const [email, setEmail] = useState('');
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState(null);
  // false when the server sends no reset email (production without SMTP): an admin creates the link instead.
  const [emailEnabled, setEmailEnabled] = useState(true);

  useEffect(() => {
    let live = true;
    api.get('/auth/forgot-password').then((r) => { if (live && r?.data?.resetEmailEnabled === false) setEmailEnabled(false); }, () => {});
    return () => { live = false; };
  }, []);

  const submit = async (e) => {
    e.preventDefault();
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      await api.post('/auth/forgot-password', { email: email.trim() });
      setSent(true); // the same confirmation whether or not the account exists
    } catch (err) {
      setError(err);
    } finally {
      setPending(false);
    }
  };

  return (
    <AuthFrame title={t('Forgot password?')}>
      {!emailEnabled ? (
        <div className="flex flex-col gap-4">
          <p role="status" className="text-sm text-stone-700">{t('Ask an administrator for a reset link.')}</p>
          <Link href="/login" className="text-center text-sm text-brand-800 hover:underline">{t('Back to sign in')}</Link>
        </div>
      ) : sent ? (
        <div className="flex flex-col gap-4">
          <p role="status" className="text-sm text-stone-700">{t('If an account exists for that email, a link to reset the password has been sent. The link works for 1 hour.')}</p>
          <Link href="/login" className="text-center text-sm text-brand-800 hover:underline">{t('Back to sign in')}</Link>
        </div>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <p className="text-sm text-stone-600">{t('Enter your email and we will send you a link to reset your password.')}</p>
          <Field label="Email" error={error?.fields?.email && t(error.fields.email)}>
            <input type="email" dir="ltr" autoComplete="username" required className={inputClass} value={email} aria-invalid={Boolean(error?.fields?.email)} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          {error && !error.fields?.email && <p role="alert" className="text-sm text-red-700">{t(error.message)}</p>}
          <Button type="submit" variant="primary" disabled={pending || !email}>{pending ? t('Sending…') : t('Send reset link')}</Button>
          <Link href="/login" className="text-center text-sm text-brand-800 hover:underline">{t('Back to sign in')}</Link>
        </form>
      )}
    </AuthFrame>
  );
}

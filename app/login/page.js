'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { useStore } from '@/components/StoreProvider';
import { AuthFrame, Button, Field, inputClass } from '@/components/ui';
import { firstLoginUrl, safeNext } from '@/lib/safeNext';

function LoginForm() {
  const { t, login, session, sessionReady } = useStore();
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get('next'));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const user = session?.user;

  // Signed in (just now, or a restored session): leave the login page.
  useEffect(() => {
    if (sessionReady && user) router.replace(user.mustChangePassword ? firstLoginUrl(next) : next);
  }, [sessionReady, user, next, router]);

  const submit = async (e) => {
    e.preventDefault();
    if (pending) return;
    setPending(true);
    setError('');
    try {
      await login(email.trim(), password);
    } catch (err) {
      setError(err?.message || 'Something went wrong. Please try again.');
      setPending(false);
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      {params.get('reset') === '1' && <p className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{t('Your password has been reset. Sign in with your new password.')}</p>}
      <Field label="Email"><input type="email" dir="ltr" autoComplete="username" required className={inputClass} value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
      <Field label="Password"><input type="password" autoComplete="current-password" required className={inputClass} value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
      {error && <p role="alert" className="text-sm text-red-700">{t(error)}</p>}
      <Button type="submit" variant="primary" disabled={pending || !email || !password}>{pending ? t('Signing in…') : t('Sign in')}</Button>
      <Link href="/forgot-password" className="text-center text-sm text-brand-800 hover:underline">{t('Forgot password?')}</Link>
    </form>
  );
}

export default function LoginPage() {
  const { t } = useStore();
  return (
    <AuthFrame title={t('Sign in')}>
      <Suspense fallback={null}><LoginForm /></Suspense>
    </AuthFrame>
  );
}

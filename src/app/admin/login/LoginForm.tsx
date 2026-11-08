'use client';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

/** Uses the EXISTING session login API (rate-limited, generic errors). No second auth system. */
export function LoginForm() {
  const router = useRouter();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: String(form.get('email') ?? ''), password: String(form.get('password') ?? ''), next: '/admin' }),
      });
      if (res.ok) {
        router.replace('/admin');
        router.refresh();
        return;
      }
      if (res.status === 429) setError('Too many attempts. Please wait a few minutes and try again.');
      else if (res.status === 401) setError('Incorrect email or password.');
      else if (res.status >= 500) setError('The service is temporarily unavailable. Please try again shortly.');
      else setError('Please check your email and password and try again.');
    } catch {
      setError('Network error. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="adm-form" noValidate>
      <label className="adm-field">
        <span>Email</span>
        <input name="email" type="email" autoComplete="username" required maxLength={254} />
      </label>
      <label className="adm-field">
        <span>Password</span>
        <input name="password" type="password" autoComplete="current-password" required maxLength={128} />
      </label>
      {error ? <p className="adm-alert adm-alert--error" role="alert">{error}</p> : null}
      <button type="submit" className="adm-btn adm-btn--primary adm-btn--block" disabled={busy} aria-busy={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
    </form>
  );
}

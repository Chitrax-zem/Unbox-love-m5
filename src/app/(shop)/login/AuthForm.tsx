'use client';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { safeRedirectPath } from '@/lib/auth/redirect';
import { api, problemMap } from '../_components/client';

/** Uses the EXISTING session login/register APIs (rate-limited, generic errors). No second auth system. */
export function AuthForm({ next }: { next: string }) {
  const router = useRouter();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true); setError(''); setFields({});
    const body = mode === 'login'
      ? { email: String(f.get('email') ?? ''), password: String(f.get('password') ?? '') }
      : { name: String(f.get('name') ?? ''), email: String(f.get('email') ?? ''), password: String(f.get('password') ?? '') };
    const r = await api('POST', mode === 'login' ? '/api/auth/login' : '/api/auth/register', null, body);
    setBusy(false);
    if (r.ok) { router.replace(safeRedirectPath(next, '/shop')); router.refresh(); return; }
    setFields(problemMap(r.problems));
    setError(r.status === 429 ? 'Too many attempts. Please wait a few minutes and try again.' : r.status === 401 ? 'Incorrect email or password.' : r.message);
  }

  return (
    <form onSubmit={submit} className="sh-form" noValidate>
      {mode === 'register' ? <label className="sh-field"><span>Your name</span><input name="name" autoComplete="name" required maxLength={80} />{fields.name ? <small>{fields.name}</small> : null}</label> : null}
      <label className="sh-field"><span>Email</span><input name="email" type="email" autoComplete="username" required maxLength={254} />{fields.email ? <small>{fields.email}</small> : null}</label>
      <label className="sh-field"><span>Password</span><input name="password" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required maxLength={128} />{fields.password ? <small>{fields.password}</small> : null}</label>
      {error ? <p className="sh-alert sh-alert--error" role="alert">{error}</p> : null}
      <button className="sh-btn sh-btn--block" type="submit" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}</button>
      <button className="sh-btn sh-btn--ghost sh-btn--block" type="button" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(''); setFields({}); }}>
        {mode === 'login' ? 'New here? Create an account' : 'Have an account? Sign in'}
      </button>
    </form>
  );
}

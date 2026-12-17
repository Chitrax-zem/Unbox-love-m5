'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { secondsLeft, submitAuth, type Pending } from './otp-client';

export function AuthForm({ next }: { next: string }) {
  const router = useRouter();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [pending, setPending] = useState<Pending | null>(null);
  const [remaining, setRemaining] = useState(0);
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const [error, setError] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!pending) return;
    const timer = window.setInterval(() => {
      const left = secondsLeft(pending, Date.now());
      setRemaining(left);
      if (!left) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [pending]);

  function switchMode() {
    if (locked.current) return;
    setMode(pending || mode === 'register' ? 'login' : 'register');
    setPending(null);
    setError('');
    setFields({});
    setNotice('');
  }

  async function run(action: Parameters<typeof submitAuth>[0]) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError('');
    setFields({});
    setNotice('');
    try {
      const result = await submitAuth(action, next);
      if (result.kind === 'signed') {
        router.replace(result.destination);
        router.refresh();
      } else if (result.kind === 'pending') {
        setPending(result.pending);
        setRemaining(secondsLeft(result.pending, Date.now()));
        if (action.kind === 'resend') setNotice('Check your inbox and use the newest code.');
      } else {
        setError(result.message);
        setFields(result.fields ?? {});
      }
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const value = (key: string) => String(f.get(key) ?? '');
    if (pending) {
      void run({ kind: 'confirm', pending, code: value('code') });
      return;
    }
    const credentials = { email: value('email'), password: value('password') };
    void run(mode === 'login' ? { kind: mode, ...credentials } : { kind: mode, ...credentials, name: value('name') });
  }

  const alert = error ? <p className="sh-alert sh-alert--error" role="alert">{error}</p> : null;
  if (pending) return (
    <form key="otp" onSubmit={submit} method="post" className="sh-form sh-otp">
      <h1>Enter your 6-digit code</h1>
      <p className="sh-muted" id="code-help">
        Check the inbox and spam folder for <strong style={{ overflowWrap: 'anywhere' }}>{pending.email}</strong>.
        The code expires in 10 minutes.
      </p>
      <label className="sh-field">
        <span>Verification code</span>
        <input key={pending.resendAt} type="text" name="code" inputMode="numeric" autoComplete="one-time-code"
          pattern="[0-9]{6}" maxLength={6} required autoFocus aria-describedby="code-help" readOnly={busy} />
      </label>
      {alert}
      {notice ? <p role="status">{notice}</p> : null}
      <button className="sh-btn sh-btn--block" type="submit" disabled={busy}>{busy ? 'Please wait…' : 'Verify and sign in'}</button>
      <button className="sh-btn sh-btn--ghost sh-btn--block" type="button" disabled={busy || remaining > 0}
        onClick={() => void run({ kind: 'resend', pending })}>
        {remaining > 0 ? 'Resend in ' + remaining + 's' : 'Resend code'}
      </button>
      <button className="sh-btn sh-btn--ghost sh-btn--block" type="button" disabled={busy} onClick={switchMode}>Back to sign in</button>
    </form>
  );

  return (
    <form key={mode} onSubmit={submit} method="post" className="sh-form">
      <h1>{mode === 'login' ? 'Sign in' : 'Create an account'}</h1>
      <p className="sh-muted">{mode === 'login' ? 'Sign in to keep a cart and place orders.' : 'We’ll email you a code to verify your address.'}</p>
      {mode === 'register' ? <label className="sh-field"><span>Your name</span><input name="name" autoComplete="name" required maxLength={80} />{fields.name ? <small>{fields.name}</small> : null}</label> : null}
      <label className="sh-field"><span>Email</span><input name="email" type="email" autoComplete="username" required maxLength={254} />{fields.email ? <small>{fields.email}</small> : null}</label>
      <label className="sh-field"><span>Password</span><input name="password" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required maxLength={128} />{fields.password ? <small>{fields.password}</small> : null}</label>
      {alert}
      <button className="sh-btn sh-btn--block" type="submit" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}</button>
      <button className="sh-btn sh-btn--ghost sh-btn--block" type="button" disabled={busy} onClick={switchMode}>
        {mode === 'login' ? 'New here? Create an account' : 'Have an account? Sign in'}
      </button>
    </form>
  );
}

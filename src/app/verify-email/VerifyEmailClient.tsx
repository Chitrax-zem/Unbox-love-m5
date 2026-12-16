'use client';

import { useEffect, useState } from 'react';

export default function VerifyEmailClient() {
  const [token, setToken] = useState('');
  const [status, setStatus] = useState<'ready' | 'working' | 'success' | 'error'>('ready');

  useEffect(() => {
    const match = /^#token=([A-Za-z0-9_-]{43})$/.exec(window.location.hash);
    if (match) setToken(match[1]);
    // Remove the secret from the address bar/history before making the request.
    window.history.replaceState(null, '', window.location.pathname);
  }, []);

  async function confirm() {
    if (!token || status === 'working') return;
    setStatus('working');
    try {
      const response = await fetch('/api/auth/verification/confirm', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }), cache: 'no-store',
      });
      setToken('');
      setStatus(response.ok ? 'success' : 'error');
    } catch {
      setToken('');
      setStatus('error');
    }
  }

  return (
    <main className="mx-auto flex min-h-[60vh] max-w-lg flex-col items-center justify-center px-6 py-16 text-center">
      <h1 className="text-2xl font-semibold">Confirm your email</h1>
      {status === 'success' ? <p className="mt-4">Your email address is verified. You can continue shopping.</p> : null}
      {status === 'error' || !token && status === 'ready' ? <p className="mt-4">This verification link is invalid, expired, or already used. Sign in and request a new link.</p> : null}
      {status === 'ready' && token ? <button className="mt-6 rounded-full bg-rose-800 px-6 py-3 text-white" onClick={confirm}>Verify email</button> : null}
      {status === 'working' ? <p className="mt-4">Verifying…</p> : null}
      {status === 'error' ? <a className="mt-6 underline" href="/login">Return to sign in</a> : null}
      {status === 'success' ? <a className="mt-6 underline" href="/shop">Continue shopping</a> : null}
    </main>
  );
}

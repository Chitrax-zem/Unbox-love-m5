'use client';
import { useState } from 'react';

export function EmailVerificationNotice({ csrf }: { csrf: string }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function resend() {
    if (busy) return;
    setBusy(true); setMessage('');
    try {
      const r = await fetch('/api/auth/verification/resend', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf }, body: '{}', cache: 'no-store' });
      setMessage(r.ok ? 'If verification is still needed, a new email will be sent when delivery is available.' : r.status === 503 ? 'Email delivery is not configured right now. Please try again later.' : 'Could not request a new email. Please try again later.');
    } catch { setMessage('Could not request a new email. Please try again later.'); }
    finally { setBusy(false); }
  }
  return <section className="sh-card" aria-labelledby="verify-email-title">
    <h2 id="verify-email-title">Verify your email before placing an order</h2>
    <p className="sh-muted">You can continue using your account, but a verified email is required for new orders.</p>
    <button className="sh-btn" type="button" onClick={resend} disabled={busy}>{busy ? 'Please wait…' : 'Resend verification email'}</button>
    {message ? <p className="sh-muted" role="status">{message}</p> : null}
  </section>;
}

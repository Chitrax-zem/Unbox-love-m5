'use client';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { adminFetch } from '../../_components/api';

/** Marks one payment issue as handled (e.g. "refunded in Razorpay"). The server re-checks owner + CSRF and stores the note. */
export function ResolveIssueForm({ csrfToken, issueId }: { csrfToken: string; issueId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const note = String(new FormData(e.currentTarget).get('note') ?? '').trim();
    if (!note) { setErr('Add a short note about what you did.'); return; }
    setBusy(true); setErr(null);
    const res = await adminFetch<{ issue: { id: string } }>(csrfToken, 'PATCH', `/api/admin/payment-issues/${issueId}`, { note });
    setBusy(false);
    if (res.ok) router.refresh(); else setErr(res.message);
  }
  return (
    <form onSubmit={submit} className="adm-inline-form" noValidate>
      <label className="adm-field"><span className="adm-visually-hidden">Resolution note</span><input name="note" maxLength={300} placeholder="What was done (e.g. refunded in Razorpay)" /></label>
      <button className="adm-btn adm-btn--ghost" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Mark resolved'}</button>
      {err ? <p className="adm-alert adm-alert--error" role="alert">{err}</p> : null}
    </form>
  );
}

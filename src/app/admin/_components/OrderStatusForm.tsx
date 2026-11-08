'use client';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { adminFetch } from './api';

/** Offers only the transitions the server says are allowed; the server re-checks them (and CSRF + owner) on every change. */
export function OrderStatusForm({ csrfToken, orderId, allowed }: { csrfToken: string; orderId: string; allowed: string[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  if (!allowed.length) return <p className="adm-muted">No further changes are possible for this order.</p>;

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true); setMsg(null);
    const res = await adminFetch<{ order: { status: string } }>(csrfToken, 'PATCH', `/api/admin/orders/${orderId}`, { status: String(f.get('status') ?? ''), note: String(f.get('note') ?? '') });
    setBusy(false);
    if (res.ok) { setMsg({ kind: 'ok', text: 'Status updated.' }); router.refresh(); } else setMsg({ kind: 'error', text: res.message });
  }
  return (
    <form onSubmit={submit} className="adm-form" noValidate>
      <label className="adm-field"><span>New status</span><select name="status" defaultValue={allowed[0]}>{allowed.map((s) => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}</select></label>
      <label className="adm-field"><span>Note (optional, e.g. tracking number)</span><input name="note" maxLength={200} /></label>
      {msg ? <p className={`adm-alert adm-alert--${msg.kind === 'ok' ? 'ok' : 'error'}`} role={msg.kind === 'ok' ? 'status' : 'alert'}>{msg.text}</p> : null}
      <button className="adm-btn adm-btn--primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Update status'}</button>
    </form>
  );
}

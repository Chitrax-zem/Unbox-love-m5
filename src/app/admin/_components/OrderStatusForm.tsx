'use client';
import { useRouter } from 'next/navigation';
import { useState, useTransition, type FormEvent } from 'react';
import { adminFetch } from './api';
import { ConfirmDialog } from './ConfirmDialog';

type Props = { csrfToken: string; orderId: string; number: string; current: string; allowed: string[] };
const label = (s: string) => s.replace(/_/g, ' ');

export function OrderStatusForm({ csrfToken, orderId, number, current, allowed }: Props) {
  const router = useRouter();
  const [next, setNext] = useState('');
  const [note, setNote] = useState('');
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  if (!allowed.length) return <p className="adm-muted">No manual status changes are available for this order.</p>;
  const locked = busy || refreshing || stale;
  const cancelling = next === 'cancelled';

  function check(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!locked && allowed.includes(next)) setReview(true);
  }

  async function save() {
    if (locked || !review || !allowed.includes(next)) return;
    setBusy(true);
    const res = await adminFetch<unknown>(csrfToken, 'PATCH', `/api/admin/orders/${orderId}`, { status: next, note: note.trim() });
    setBusy(false);
    setReview(false);
    if (res.ok) {
      setError('');
      setNext('');
      setNote('');
      startRefresh(() => router.refresh());
    } else {
      setStale(res.status === 409);
      setError(res.message);
    }
  }

  return (
    <form onSubmit={check} className="adm-form">
      <label className="adm-field"><span>New status</span>
        <select name="status" value={next} onChange={e => setNext(e.target.value)} disabled={locked} required>
          <option value="">Choose a status</option>
          {allowed.map(s => <option key={s} value={s}>{label(s)}</option>)}
        </select>
      </label>
      <label className="adm-field"><span>Internal note (optional)</span>
        <input name="note" maxLength={200} disabled={locked} value={note} onChange={e => setNote(e.target.value)} />
      </label>
      {error && <p className="adm-alert adm-alert--error" role="alert">{error}</p>}
      {stale ? <button className="adm-btn adm-btn--ghost" type="button" onClick={() => window.location.reload()}>Reload order</button> :
        <button className="adm-btn adm-btn--primary" type="submit" disabled={locked || !next}>{busy || refreshing ? 'Saving…' : 'Review change'}</button>}
      <ConfirmDialog open={review} title={cancelling ? 'Cancel this order?' : 'Review status change'}
        confirmLabel={cancelling ? 'Cancel order' : 'Save status'} danger={cancelling} busy={busy}
        onCancel={() => setReview(false)} onConfirm={save}>
        <p>Change <strong>{number}</strong> from <strong>{label(current)}</strong> to <strong>{label(next)}</strong>?</p>
        {note.trim() && <p>{note.trim()}</p>}
        {cancelling && <p className="adm-alert adm-alert--warn">Cancellation is final. You must handle the refund and approve any restock separately.</p>}
      </ConfirmDialog>
    </form>
  );
}

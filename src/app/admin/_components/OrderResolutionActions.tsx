'use client';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { adminFetch } from './api';

type Props = {
  csrfToken: string;
  orderId: string;
  restockStatus: 'not_required' | 'pending_approval' | 'restocked';
  refundStatus: 'not_required' | 'pending' | 'refunded';
  razorpayPaymentId: string | null;
  restockApprovedAt: string | null;
  restockApprovedBy: string | null;
  restockNote: string;
  refundRecordedAt: string | null;
  refundRecordedBy: string | null;
  refundReference: string | null;
  refundNote: string;
};

export function OrderResolutionActions({ csrfToken, orderId, restockStatus, refundStatus, razorpayPaymentId, restockApprovedAt, restockApprovedBy, restockNote, refundRecordedAt, refundRecordedBy, refundReference, refundNote }: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState<'restock' | 'refund' | null>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  async function approveRestock(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const note = String(new FormData(e.currentTarget).get('restockNote') ?? '');
    if (!window.confirm('Approve restocking? This will add the cancelled order quantities back to inventory exactly once.')) return;
    setBusy('restock'); setMessage(null);
    const res = await adminFetch<{ order: unknown }>(csrfToken, 'POST', `/api/admin/orders/${orderId}/restock`, { note });
    setBusy(null);
    if (res.ok) { setMessage({ kind: 'ok', text: 'Stock restored and approval recorded.' }); router.refresh(); }
    else setMessage({ kind: 'error', text: res.message });
  }

  async function recordRefund(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const reference = String(f.get('refundReference') ?? '').trim();
    const note = String(f.get('refundNote') ?? '');
    if (!window.confirm('Have you successfully completed this refund in Razorpay? Only confirm if Razorpay shows the refund as successful.')) return;
    setBusy('refund'); setMessage(null);
    const res = await adminFetch<{ order: unknown }>(csrfToken, 'POST', `/api/admin/orders/${orderId}/refund`, { reference, note });
    setBusy(null);
    if (res.ok) { setMessage({ kind: 'ok', text: 'Refund completion recorded.' }); router.refresh(); }
    else setMessage({ kind: 'error', text: res.message });
  }

  if (restockStatus === 'not_required' && refundStatus === 'not_required') return null;
  return (
    <section className="adm-card" aria-labelledby="resolution-actions-title">
      <h2 id="resolution-actions-title">Cancellation resolution</h2>
      <p className="adm-muted adm-small">Restocking and refund completion are separate owner actions. Neither is automatic.</p>
      {restockStatus === 'pending_approval' ? (
        <form onSubmit={approveRestock} className="adm-form">
          <p><strong>Restocking:</strong> awaiting owner approval. Current stock has not been changed.</p>
          <label className="adm-field"><span>Restock note (optional)</span><input name="restockNote" maxLength={200} /></label>
          <button className="adm-btn adm-btn--primary" type="submit" disabled={busy !== null}>{busy === 'restock' ? 'Restoring…' : 'Approve restocking'}</button>
        </form>
      ) : restockStatus === 'restocked' ? (
        <p role="status"><strong>Stock restored.</strong> {restockApprovedAt ? `Approved ${new Date(restockApprovedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST` : ''}{restockApprovedBy ? ` · owner ${restockApprovedBy}` : ''}{restockNote ? ` · ${restockNote}` : ''}</p>
      ) : null}
      {refundStatus === 'pending' ? (
        <form onSubmit={recordRefund} className="adm-form">
          <p><strong>Refund:</strong> pending manual action in Razorpay. Payment ID: <code>{razorpayPaymentId ?? 'unavailable'}</code></p>
          <p className="adm-small">Complete the refund in the Razorpay dashboard first. Then record its refund reference below.</p>
          <label className="adm-field"><span>Razorpay refund reference</span><input name="refundReference" required minLength={1} maxLength={100} /></label>
          <label className="adm-field"><span>Refund note (optional)</span><input name="refundNote" maxLength={200} /></label>
          <button className="adm-btn adm-btn--primary" type="submit" disabled={busy !== null}>{busy === 'refund' ? 'Recording…' : 'Record completed refund'}</button>
        </form>
      ) : refundStatus === 'refunded' ? (
        <p role="status"><strong>Refund recorded as completed.</strong> {refundReference ? `Reference ${refundReference}` : ''}{refundRecordedAt ? ` · ${new Date(refundRecordedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST` : ''}{refundRecordedBy ? ` · owner ${refundRecordedBy}` : ''}{refundNote ? ` · ${refundNote}` : ''}</p>
      ) : null}
      {message ? <p className={`adm-alert adm-alert--${message.kind === 'ok' ? 'ok' : 'error'}`} role={message.kind === 'ok' ? 'status' : 'alert'}>{message.text}</p> : null}
    </section>
  );
}

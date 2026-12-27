'use client';
import { useRouter } from 'next/navigation';
import { useState, useTransition, type FormEvent } from 'react';
import { carriers, shipmentInfo, waybillPattern, type Shipment } from '@/lib/shop/shipment';
import { adminFetch } from './api';
import { ConfirmDialog } from './ConfirmDialog';

import { PackingList, type PackingItem } from './PackingList';

type Props = { items: PackingItem[]; instructions: string[]; csrfToken: string; orderId: string; number: string; current: string; allowed: string[] };
const label = (s: string) => s.replace(/_/g, ' ');

export function OrderStatusForm({ items, instructions, csrfToken, orderId, number, current, allowed }: Props) {
  const router = useRouter();
  const [verified, setVerified] = useState(false);
  const [next, setNext] = useState('');
  const [carrier, setCarrier] = useState<Shipment['carrier'] | ''>('');
  const [waybill, setWaybill] = useState('');
  const [note, setNote] = useState('');
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  const [checked, setChecked] = useState<number[]>([]);
  const lines = [...items.map(i => i.quantity + ' × ' + i.name + ' · ' + i.sku), ...instructions];
  const packed = items.length > 0 && checked.length === lines.length;
  if (!allowed.length) return <p className="adm-muted">No manual status changes are available for this order.</p>;
  const locked = busy || refreshing || stale;
  const cancelling = next === 'cancelled';

  const shipping = next === 'shipped';
  const shipment = shipping && carrier ? { carrier, waybill: waybill.trim() } : undefined;

  const acknowledgement = next === 'delivered' ? 'I confirmed delivery with the courier or recipient.' :
    shipping && !shipment ? 'I understand the customer will receive no tracking number.' : '';

  function check(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (shipping && (carrier || waybill.trim()) && !shipmentInfo(shipment)) {
      setError('Choose a courier and enter a tracking number of 4–40 letters, numbers or hyphens.');
      return;
    }
    if (shipping && !packed) {
      setError('Check every item and gift instruction before shipping.');
      return;
    }
    setError('');
    if (acknowledgement && !verified) return;
    if (!locked && allowed.includes(next)) setReview(true);
  }

  async function save() {
    if ((acknowledgement && !verified) || (shipping && !packed) || locked || !review || !allowed.includes(next)) return;
    setBusy(true);
    const res = await adminFetch<unknown>(csrfToken, 'PATCH', `/api/admin/orders/${orderId}`, { status: next, note: note.trim(), shipment });
    setBusy(false);
    setReview(false);
    if (res.ok) {
      setError('');
      setNext('');
      setNote('');
      setCarrier('');
      setWaybill('');
      startRefresh(() => router.refresh());
    } else {
      setStale(res.status === 409);
      setError(res.message);
    }
  }

  return (
    <form onSubmit={check} className="adm-form">
      {allowed.includes('shipped') && <PackingList number={number} lines={lines} checked={checked} locked={locked}
        toggle={index => {
          setError('');
          setChecked(old => old.includes(index) ? old.filter(i => i !== index) : [...old, index]);
        }} />}
      <label className="adm-field"><span>New status</span>
        <select name="status" value={next} onChange={e => { setError(''); setVerified(false); setNext(e.target.value); }} disabled={locked} required>
          <option value="">Choose a status</option>
          {allowed.map(s => <option key={s} value={s}>{label(s)}</option>)}
        </select>
      </label>
      {cancelling && <p className="adm-alert adm-alert--warn">Stop packing {number}. Cancelling cannot be undone. Review the refund and stock separately.</p>}
      {shipping && (
        <>
          <label className="adm-field"><span>Courier (optional)</span>
            <select name="carrier" value={carrier} disabled={locked} onChange={e => { setVerified(false); setCarrier(e.target.value as typeof carrier); }}>
              <option value="">No tracking details</option>
              {carriers.map(c => <option key={c}>{c}</option>)}
            </select>
          </label>
          <label className="adm-field"><span>Tracking number</span>
            <input name="waybill" autoComplete="off" value={waybill} disabled={locked} maxLength={40}
              onChange={e => setWaybill(e.target.value)} aria-invalid={!!waybill && !waybillPattern.test(waybill.trim())} />
            <small className="adm-hint">Customers can see this number. For unlisted couriers, choose Other to share the number only.</small>
          </label>
        </>
      )}
      {acknowledgement && <label className="adm-alert">
        <input type="checkbox" checked={verified} disabled={locked} onChange={e => setVerified(e.target.checked)} /> {acknowledgement}
      </label>}
      <label className="adm-field"><span>Internal note (optional)</span>
        <input name="note" maxLength={200} disabled={locked} value={note} onChange={e => setNote(e.target.value)} />
      </label>
      {error && <p className="adm-alert adm-alert--error" role="alert">{error}</p>}
      {stale ? <button className="adm-btn adm-btn--ghost" type="button" onClick={() => window.location.reload()}>Reload order</button> :
        <button className="adm-btn adm-btn--primary" type="submit" disabled={locked || !next || (!!acknowledgement && !verified)}>{busy || refreshing ? 'Saving…' : 'Review change'}</button>}
      <ConfirmDialog open={review} title={cancelling ? 'Cancel this order?' : 'Review status change'}
        confirmLabel={cancelling ? 'Cancel ' + number : 'Save status'} danger={cancelling} busy={busy}
        onCancel={() => setReview(false)} onConfirm={save}>
        <p>Change <strong>{number}</strong> from <strong>{label(current)}</strong> to <strong>{label(next)}</strong>?</p>
        {shipping && <p>{shipment ? `Customer tracking · ${shipment.carrier} · ${shipment.waybill}` : 'Shipping without tracking details.'}</p>}
        {note.trim() && <p>{note.trim()}</p>}
        {cancelling && <p className="adm-alert adm-alert--warn">Cancellation is final. You must handle the refund and approve any restock separately.</p>}
      </ConfirmDialog>
    </form>
  );
}

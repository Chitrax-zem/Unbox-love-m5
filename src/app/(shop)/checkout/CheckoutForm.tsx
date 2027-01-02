'use client';
import { GiftCard, wrapping } from '@/app/_components/GiftCard';
import type { Gift } from '@/lib/shop/types';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { formatPaise } from '@/lib/admin/rupees';
import type { CheckoutQuote } from '@/lib/shop/checkout-quote';
import type { CartView } from '@/lib/shop/cart';
import { INDIAN_STATES } from '@/lib/shop/constants';
import { api, pay, problemMap, type PaymentParams } from '../_components/client';

type Out = { order: { id: string; orderNumber: string }; payment: PaymentParams | null };

export function CheckoutForm({ csrf, cart, email, paymentsEnabled }: { csrf: string; cart: CartView; email: string; paymentsEnabled: boolean }) {
  const router = useRouter();
  // One key per checkout attempt: a double click or retry returns the SAME order instead of creating another.
  const key = useRef(crypto.randomUUID().replace(/-/g, ''));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});

  const [asGift, setAsGift] = useState(false);
  const [gift, setGift] = useState<Gift>({
    recipient: '', sender: '', message: '', wrap: 'standard', surprise: false, hidePrices: true,
  });
  const [code, setCode] = useState('');
  const [offer, setOffer] = useState<CheckoutQuote | null>(null);
  const [note, setNote] = useState('');
  const base = {
    items: cart.lines.map(({ productId, quantity, unitPricePaise }) => ({ productId, quantity, unitPricePaise })),
    shippingPaise: cart.shippingPaise, totalPaise: cart.totalPaise,
  };
  const due = offer ?? base;
  async function apply(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    if (offer) { setOffer(null); setNote('Coupon removed.'); setCode(''); return; }
    setBusy(true);
    setNote('Checking your code…');
    const r = await api<CheckoutQuote>('POST', '/api/checkout/coupon', csrf, { code, reviewedQuote: base });
    setBusy(false);
    if (!r.ok) { setNote(r.message); return; }
    setOffer(r.data);
    setCode(r.data.couponCode ?? code);
    setNote('You save ' + formatPaise(base.totalPaise - r.data.totalPaise) + '.');
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const f = new FormData(e.currentTarget);
    const v = (n: string) => String(f.get(n) ?? '');
    setBusy(true); setError(''); setFields({});
    const r = await api<Out>('POST', '/api/checkout', csrf, {
      idempotencyKey: key.current, name: v('name'), phone: v('phone'),
      ...(asGift && { gift }),
      reviewedQuote: due, ...(offer && { couponCode: offer.couponCode }),
      address: { line1: v('line1'), line2: v('line2'), city: v('city'), state: v('state'), pincode: v('pincode') },
    });
    if (!r.ok) { setBusy(false); setFields(problemMap(r.problems)); setError(r.status === 429 ? 'Too many attempts. Please wait a few minutes.' : r.message); return; }
    const { order, payment } = r.data;
    if (!payment) { router.replace(`/orders/${order.id}`); return; } // payment is being set up elsewhere / already settled: the order page shows the state
    const outcome = await pay({ orderId: order.id, orderNumber: order.orderNumber, payment, csrf, prefill: { name: v('name'), contact: v('phone'), email } });
    router.replace(`/orders/${order.id}?result=${outcome}`);
  }

  const err = (n: string) => (fields[n] ? <small>{fields[n]}</small> : null);
  return (
    <div className="sh-card">
      <p className="sh-muted">{cart.lines.length} item{cart.lines.length === 1 ? '' : 's'} · <strong>{formatPaise(due.totalPaise)}</strong> (incl. shipping {due.shippingPaise ? formatPaise(due.shippingPaise) : 'free'}). Stock is held for 30 minutes once you continue.</p>
      {!paymentsEnabled ? <p className="sh-alert sh-alert--warn" role="status">Online payment is not available right now.</p> : null}
      <form className="sh-form" onSubmit={apply}>
        <label>Coupon code (optional)<input value={code} maxLength={24} disabled={busy} readOnly={!!offer} onChange={e => setCode(e.target.value)} /></label>
        <button className="sh-btn" disabled={busy || !code.trim()}>{offer ? 'Remove coupon' : 'Apply coupon'}</button>
        <span role="status">{note}</span>
      </form>
      <form className="sh-form" onSubmit={submit} noValidate>
        <label className="sh-field"><span>Full name</span><input name="name" autoComplete="name" required maxLength={80} />{err('name')}</label>
        <label className="sh-field"><span>Mobile number</span><input name="phone" type="tel" inputMode="tel" autoComplete="tel" required placeholder="98765 43210" />{err('phone')}</label>
        <label className="sh-field"><span>Address line 1</span><input name="line1" autoComplete="address-line1" required maxLength={120} />{err('address.line1')}</label>
        <label className="sh-field"><span>Address line 2 (optional)</span><input name="line2" autoComplete="address-line2" maxLength={120} />{err('address.line2')}</label>
        <div className="sh-row">
          <label className="sh-field"><span>City</span><input name="city" autoComplete="address-level2" required maxLength={60} />{err('address.city')}</label>
          <label className="sh-field"><span>PIN code</span><input name="pincode" inputMode="numeric" autoComplete="postal-code" required maxLength={6} />{err('address.pincode')}</label>
        </div>
        <label className="sh-field"><span>State</span><select name="state" required defaultValue=""><option value="" disabled>Select…</option>{INDIAN_STATES.map((s) => <option key={s}>{s}</option>)}</select>{err('address.state')}</label>
        <fieldset className="sh-personalise" disabled={busy}>
          <legend>Gift options</legend>
          <label><input type="checkbox" checked={asGift} onChange={e => setAsGift(e.target.checked)} /> Send as a gift</label>
          {asGift && <>
            <div className="sh-row">
              <label className="sh-field">To
                <input autoComplete="off" required maxLength={60} value={gift.recipient} onChange={e => setGift({ ...gift, recipient: e.target.value })} />
                {err('gift.recipient')}
              </label>
              <label className="sh-field">From (optional)
                <input autoComplete="off" maxLength={60} value={gift.sender} onChange={e => setGift({ ...gift, sender: e.target.value })} />
                {err('gift.sender')}
              </label>
            </div>
            <label className="sh-field">Personal message (optional)
              <textarea autoComplete="off" rows={3} maxLength={240} value={gift.message} onChange={e => setGift({ ...gift, message: e.target.value })} />
              <span>{gift.message.length} / 240 · Up to 8 lines</span>{err('gift.message')}
            </label>
            <section aria-label="Card preview"><GiftCard gift={gift} /></section>
            <label className="sh-field">Wrapping request
              <select value={gift.wrap} onChange={e => setGift({ ...gift, wrap: e.target.value as Gift['wrap'] })}>
                {Object.entries(wrapping).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
              </select>
              {err('gift.wrap')}
            </label>
            <small>No extra charge. Subject to availability.</small>
            <label><input type="checkbox" checked={gift.surprise} onChange={e => setGift({ ...gift, surprise: e.target.checked, hidePrices: e.target.checked || gift.hidePrices })} /> Keep it a surprise with plain outer packaging</label>
            <small>The courier may contact the recipient.</small>
            <label><input type="checkbox" disabled={gift.surprise} checked={gift.hidePrices} onChange={e => setGift({ ...gift, hidePrices: e.target.checked })} /> Leave prices out of the box</label>
            <small>Required for surprises. Your order summary still shows the total.</small>
          </>}
        </fieldset>
        {error ? <p className="sh-alert sh-alert--error" role="alert">{error}</p> : null}
        <button className="sh-btn sh-btn--block" type="submit" disabled={busy || !paymentsEnabled}>{busy ? 'Please wait…' : `Pay ${formatPaise(due.totalPaise)}`}</button>
      </form>
    </div>
  );
}

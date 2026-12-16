'use client';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { formatPaise } from '@/lib/admin/rupees';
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

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const f = new FormData(e.currentTarget);
    const v = (n: string) => String(f.get(n) ?? '');
    setBusy(true); setError(''); setFields({});
    const r = await api<Out>('POST', '/api/checkout', csrf, {
      idempotencyKey: key.current, name: v('name'), phone: v('phone'),
      reviewedQuote: {
        items: cart.lines.map(l => ({
          productId: l.productId,
          quantity: l.quantity,
          unitPricePaise: l.unitPricePaise,
        })),
        shippingPaise: cart.shippingPaise,
        totalPaise: cart.totalPaise,
      },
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
      <p className="sh-muted">{cart.lines.length} item{cart.lines.length === 1 ? '' : 's'} · <strong>{formatPaise(cart.totalPaise)}</strong> (incl. shipping {cart.shippingPaise ? formatPaise(cart.shippingPaise) : 'free'}). Stock is held for 30 minutes once you continue.</p>
      {!paymentsEnabled ? <p className="sh-alert sh-alert--warn" role="status">Online payment is not available right now.</p> : null}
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
        {error ? <p className="sh-alert sh-alert--error" role="alert">{error}</p> : null}
        <button className="sh-btn sh-btn--block" type="submit" disabled={busy || !paymentsEnabled}>{busy ? 'Please wait…' : `Pay ${formatPaise(cart.totalPaise)}`}</button>
      </form>
    </div>
  );
}

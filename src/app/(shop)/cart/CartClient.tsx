'use client';
import Link from 'next/link';
import { useState } from 'react';
import { formatPaise } from '@/lib/admin/rupees';
import type { CartView } from '@/lib/shop/cart';
import { api } from '../_components/client';

const ISSUE: Record<string, string> = { unavailable: 'No longer available', insufficient_stock: 'Not enough in stock', quantity_limit: 'Above the per-order limit' };

export function CartClient({ csrf, initial }: { csrf: string; initial: CartView }) {
  const [cart, setCart] = useState(initial);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  async function change(method: 'PATCH' | 'DELETE', productId: string, quantity?: number) {
    setBusy(productId); setError('');
    const r = await api<CartView>(method, `/api/cart/items/${productId}`, csrf, method === 'PATCH' ? { quantity } : undefined);
    setBusy('');
    if (r.ok) setCart(r.data); else setError(r.message);
  }

  return (
    <>
      {error ? <p className="sh-alert sh-alert--error" role="alert">{error}</p> : null}
      {!cart.canCheckout ? <p className="sh-alert sh-alert--warn" role="status">Some items need attention before you can check out.</p> : null}
      <div className="sh-card">
        {cart.lines.length === 0 ? <p className="sh-muted">Your cart is empty. <Link href="/shop">Browse the shop</Link></p> : (
          <ul className="sh-lines">
            {cart.lines.map((l) => (
              <li key={l.productId} className="sh-line">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {l.image ? <img src={l.image.url} alt={l.image.alt} /> : <div className="sh-noimg" aria-hidden="true">🎁</div>}
                <div>
                  <strong>{l.name}</strong>
                  <div className="sh-muted sh-small">{l.issue ? <span style={{ color: 'var(--bad)' }}>{ISSUE[l.issue] ?? 'Problem'}{l.issue === 'insufficient_stock' ? ` (${l.stock} left)` : ''}</span> : formatPaise(l.unitPricePaise) + ' each'}</div>
                  <div className="sh-qty">
                    <label>Qty <input type="number" min={1} max={10} defaultValue={l.quantity} disabled={busy === l.productId || l.issue === 'unavailable'} onBlur={(e) => { const q = Number(e.currentTarget.value); if (Number.isInteger(q) && q >= 1 && q !== l.quantity) change('PATCH', l.productId, q); }} /></label>
                    <button className="sh-btn sh-btn--ghost sh-btn--sm" disabled={busy === l.productId} onClick={() => change('DELETE', l.productId)}>Remove</button>
                  </div>
                </div>
                <strong>{l.issue ? '—' : formatPaise(l.lineTotalPaise)}</strong>
              </li>
            ))}
          </ul>
        )}
        <div className="sh-totals">
          <div><span>Subtotal</span><span>{formatPaise(cart.subtotalPaise)}</span></div>
          <div><span>Shipping</span><span>{cart.shippingPaise ? formatPaise(cart.shippingPaise) : 'Free'}</span></div>
          <div className="sh-grand"><span>Total</span><span>{formatPaise(cart.totalPaise)}</span></div>
        </div>
        <p className="sh-muted sh-small">Prices and stock are confirmed again by the server at checkout.</p>
        {cart.canCheckout ? <Link className="sh-btn sh-btn--block" href="/checkout">Proceed to checkout</Link> : <button className="sh-btn sh-btn--block" disabled>Proceed to checkout</button>}
      </div>
    </>
  );
}

import Link from 'next/link';
import { GiftCard, wrapping } from '@/app/_components/GiftCard';
import { formatPaise } from '@/lib/admin/rupees';
import { getMyOrder } from '@/lib/shop/orders';
import { requireUserPage } from '@/server/shop/guard';
import { Badge, Empty, when } from '../../_components/ui';
import { PayNow } from './PayNow';

export const dynamic = 'force-dynamic';

const RESULT: Record<string, { kind: 'ok' | 'warn' | 'error'; text: string }> = {
  paid: { kind: 'ok', text: 'Thank you! Your payment was received and is being confirmed.' },
  dismissed: { kind: 'warn', text: 'Payment was not completed. Your items are held for a short time — you can pay below.' },
  failed: { kind: 'warn', text: 'We could not confirm the payment yet. If money was deducted it will be reflected here shortly; otherwise you can try again below.' },
  refund: { kind: 'error', text: 'Your payment arrived after the hold expired and the items are no longer available. It has been flagged for a refund — please contact us.' },
  unavailable: { kind: 'error', text: 'The payment window could not be opened. Please try again.' },
};

export default async function OrderPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await params;
  const g = await requireUserPage(`/orders/${encodeURIComponent(id)}`);
  if (!g.ok) return <Empty title="Temporarily unavailable"><p className="sh-muted">Please try again shortly.</p></Empty>;
  const sp = await searchParams;
  const result = typeof sp.result === 'string' ? RESULT[sp.result] : undefined; // whitelisted codes only: nothing from the URL is echoed
  let res: Awaited<ReturnType<typeof getMyOrder>>;
  try {
    res = await getMyOrder({ repo: g.deps.repo, now: () => new Date() }, g.user.id, id); // ownership enforced by user id from the session
  } catch {
    return <Empty title="This order could not be loaded"><p className="sh-muted">Please try again.</p></Empty>;
  }
  if (!res.ok) return <Empty title="Order not found"><Link className="sh-btn" href="/orders">My orders</Link></Empty>;
  const o = res.data.order;
  return (
    <>
      <h1>Order {o.orderNumber}</h1>
      {result ? <p className={`sh-alert sh-alert--${result.kind}`} role="status">{result.text}</p> : null}
      <div className="sh-card">
        <p><Badge value={o.status} /> <Badge value={o.paymentStatus} /> <span className="sh-muted sh-small">Placed {when(o.createdAt)}</span></p>
        {o.canResumePayment && o.reservationExpiresAt ? <><p className="sh-alert sh-alert--warn">Your items are held until {when(o.reservationExpiresAt)}. {o.canPay ? "Pay before then to keep them." : "Payment setup is pending. Continue payment to retry safely."}</p><PayNow recovery={!o.canPay} csrf={g.csrfToken} orderId={o.id} orderNumber={o.orderNumber} prefill={{ name: o.customer.name, contact: o.customer.phone, email: g.user.email }} /></> : null}
        <ul className="sh-lines">
          {o.items.map((i) => (
            <li key={i.productId + i.sku} className="sh-line">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {i.image ? <img src={i.image.url} alt={i.image.alt} /> : <div className="sh-noimg" aria-hidden="true">🎁</div>}
              <div><strong>{i.name}</strong><div className="sh-muted sh-small">SKU {i.sku} · {formatPaise(i.unitPricePaise)} × {i.quantity}</div></div>
              <strong>{formatPaise(i.lineTotalPaise)}</strong>
            </li>
          ))}
        </ul>
        <div className="sh-totals">
          <div><span>Subtotal</span><span>{formatPaise(o.subtotalPaise)}</span></div>
          {o.coupon && <div><span>Coupon · {o.coupon.code}</span><span>{o.coupon.shippingOffPaise ? formatPaise(o.coupon.shippingOffPaise) + ' delivery saved' : '−' + formatPaise(o.coupon.productOffPaise)}</span></div>}
          <div><span>Shipping</span><span>{o.shippingPaise ? formatPaise(o.shippingPaise) : 'Free'}</span></div>
          <div className="sh-grand"><span>Total</span><span>{formatPaise(o.totalPaise)}</span></div>
        </div>
      </div>
      <div className="sh-card">
        <h2>Delivery</h2>
        {o.shipment && (
          <div className="sh-alert" style={{ overflowWrap: 'anywhere' }}>
            <strong>Tracking number {o.shipment.waybill}</strong>
            {o.shipment.url && <p>Enter this number on the <a href={o.shipment.url} target="_blank" rel="noopener noreferrer">{o.shipment.carrier} tracking page ↗</a>.</p>}
          </div>
        )}
        <p>{o.customer.name} · {o.customer.phone}<br />{o.address.line1}{o.address.line2 ? `, ${o.address.line2}` : ''}<br />{o.address.city}, {o.address.state} {o.address.pincode}</p>
      </div>
      {o.gift && (
        <section className="sh-card" aria-label="Gift details">
          <h2>Your gift card</h2>
          <GiftCard gift={o.gift} />
          <p>{wrapping[o.gift.wrap]}{o.gift.surprise && ' · Surprise parcel'}{o.gift.hidePrices && ' · Leave prices out of the box'}</p>
        </section>
      )}
      {o.refund.status !== 'not_required' ? (
        <section className="sh-card" aria-label="Refund information">
          <h2>Refund information</h2>
          {o.refund.status === 'pending' ? (
            <p>Refund pending. A refund has not yet been recorded.</p>
          ) : o.refund.status === 'recorded' ? (
            <>
              <p><strong>Refund recorded</strong></p>
              {o.refund.recordedAt ? <p>Recorded on {when(o.refund.recordedAt)}</p> : null}
              <p className="sh-muted">This record does not confirm that funds have reached your bank account.</p>
            </>
          ) : (
            <p>Refund information requires review. Please contact us about this order.</p>
          )}
        </section>
      ) : null}
      <div className="sh-card">
        <h2>Progress</h2>
        <ol className="sh-lines">{o.history.map((h, n) => (
          <li key={n} className="sh-line" aria-current={n === o.history.length - 1 ? 'step' : undefined}
            style={{ gridTemplateColumns: 'auto 1fr', borderLeft: '3px solid var(--pink, #f6c1cc)', paddingLeft: '1rem' }}>
            <Badge value={h.status} /><time className="sh-muted sh-small" dateTime={h.at}>{when(h.at)}</time>
          </li>
        ))}</ol>
      </div>
    </>
  );
}

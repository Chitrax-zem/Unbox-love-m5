import type { EmailMessage, EmailProvider } from '../auth/verification/providers';
import { formatPaise } from '../admin/rupees';
import { shipmentInfo } from './shipment';
import type { OrderRecord, ShopRepo } from './types';

const updates = {
  confirmed: ['Order confirmed', 'We received your payment and confirmed your order.'],
  processing: ['Preparing your order', 'We’re getting your gifts ready to ship.'],
  shipped: ['Order shipped', 'Your parcel is on its way.'],
  delivered: ['Order delivered', 'Your order was marked delivered. If it hasn’t arrived, please contact us.'],
  cancelled: ['Order cancelled', 'Your order was cancelled. Your refund is pending.'],
  refunded: ['Refund recorded', 'We recorded a refund for this order. Your bank may take longer to show it.'],
} as const;

function compose(o: OrderRecord, event: keyof typeof updates): EmailMessage | null {
  if (o.paymentStatus !== 'paid' || !/^UL-[A-Z0-9]{4,12}$/.test(o.orderNumber) ||
      !/^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(o.customer.email)) return null;
  const [title, body] = updates[event];
  const lines = [body, '', 'Order ' + o.orderNumber, 'Order total ' + formatPaise(o.totalPaise)];
  const tracking = event === 'shipped' && shipmentInfo(o.shipment);
  if (event === 'shipped' && !tracking) {
    lines.push('', 'No tracking number was recorded. If your parcel is delayed, contact the store with your order number.');
  }
  if (tracking) {
    lines.push('', 'Tracking number ' + tracking.waybill);
    if (tracking.url) lines.push('Enter this number at ' + tracking.carrier + ' tracking', tracking.url);
    else lines.push('Contact the store with your order number for courier updates.');
    if (tracking.url) lines.push('If tracking stops updating, contact the store with your order number.');
  }
  lines.push('', 'Sign in to Unbox Love and open Order history for the latest updates.', '', 'Unbox Love');
  return { to: o.customer.email, subject: 'Unbox Love · ' + title + ' · ' + o.orderNumber, text: lines.join('\n') };
}

// Only the winner of each conditional database write can queue mail. Never retry an
// ambiguous provider response or turn a committed order change into a failed request.
export function withOrderNotifications(
  repo: ShopRepo, email: EmailProvider | null, defer: (work: () => Promise<void>) => void,
  report: (label: string) => void,
): ShopRepo {
  if (!email) return repo;
  function queue(order: OrderRecord, event: keyof typeof updates) {
    try {
      const message = compose(order, event);
      if (!message) { report('invalid_snapshot'); return; }
      defer(async () => {
        try { await email!.send(message); }
        catch { report('delivery_failed'); }
      });
    } catch { report('scheduling_failed'); }
  }
  return {
    ...repo,
    async confirmPayment(input) {
      const result = await repo.confirmPayment(input);
      if (result.kind === 'confirmed' || result.kind === 'late_revived') queue(result.order, 'confirmed');
      return result;
    },
    async transitionOrder(input) {
      const updated = await repo.transitionOrder(input);
      if (updated && (updated.status === 'processing' || updated.status === 'shipped' ||
          updated.status === 'delivered' || updated.status === 'cancelled')) queue(updated, updated.status);
      return updated;
    },
    async recordOrderRefund(input) {
      const updated = await repo.recordOrderRefund(input);
      if (updated?.refundStatus === 'refunded' && !updated.refundRequired) queue(updated, 'refunded');
      return updated;
    },
  };
}

import assert from 'node:assert/strict';
import { it } from 'node:test';
import { serverOtpEmail } from '../../src/server/auth/otp-email';
import type { EmailMessage } from '../../src/lib/auth/verification/providers';
import { withOrderNotifications } from '../../src/lib/shop/order-notifications';
import { getMyOrder, updateOrderStatus } from '../../src/lib/shop/orders';
import { parseStatusUpdate } from '../../src/lib/shop/schemas';
import { shipmentInfo, transitNote } from '../../src/lib/shop/shipment';
import { shopWorld } from './helpers/shop-fixtures';
import { handleVerifyPayment, handleWebhook } from '../../src/lib/shop/handlers';
import { expireWorld, placeOrder, signedCheckout, webhookRequest } from './helpers/shop-flow';

const shipment = { carrier: 'Delhivery', waybill: '1234567890' } as const;

async function fixture() {
  const w = await shopWorld({ jitter: true });
  const product = w.mem.addProduct({ stock: 6 });
  const order = await placeOrder(w, w.userA.id, product.id);
  const pay = { orderId: order.id, razorpayOrderId: order.razorpayOrderId!, paymentId: 'pay_FixturePay0001', amountPaise: order.totalPaise, now: w.now() };
  const queued: (() => Promise<void>)[] = [];
  const sent: EmailMessage[] = [];
  const reports: string[] = [];
  const repo = withOrderNotifications(w.mem.repo, { name: 'fake', async send(msg) { sent.push(msg); } },
    work => queued.push(work), label => reports.push(label));
  const flush = async () => { for (const work of queued.splice(0)) await work(); };
  return { w, order, pay, ctx: { repo, now: w.now }, repo, queued, sent, flush, reports };
}

it('only paid and committed transitions notify the customer, once per event', async () => {
  const { w, order, pay, ctx, repo, sent, queued, flush } = await fixture();
  await repo.confirmPayment({ ...pay, amountPaise: 0 });
  assert.equal(queued.length, 0);
  await Promise.all([repo.confirmPayment(pay), repo.confirmPayment(pay)]);
  assert.equal(queued.length, 1);
  assert.equal(sent.length, 0);
  await updateOrderStatus(ctx, order.id, { status: 'processing', note: 'internal-only' });
  const ship = () => updateOrderStatus(ctx, order.id, { status: 'shipped', shipment, note: 'internal-only' });
  const changes = await Promise.all([ship(), ship()]);
  assert.equal(changes.filter(r => r.ok).length, 1);
  const other = await getMyOrder(ctx, w.userB.id, order.id);
  assert.ok(!other.ok && other.kind === 'not_found');
  const own = await getMyOrder(ctx, w.userA.id, order.id);
  assert.ok(own.ok);
  assert.deepEqual(own.data.order.shipment, { ...shipment, url: 'https://www.delhivery.com/tracking' });
  assert.ok(!JSON.stringify(own.data.order).includes('internal-only'));
  await updateOrderStatus(ctx, order.id, { status: 'delivered' });
  await flush();
  assert.equal(sent.length, 4);
  assert.ok(sent.every(m => m.to === order.customer.email && !m.text.includes('internal-only') && !m.text.includes(pay.paymentId)));
  assert.match(sent[0].subject, /confirmed/);
  assert.match(sent[2].text, /1234567890/);
  assert.match(sent[2].text, /delhivery.com/);
  assert.match(sent[3].subject, /delivered/);
});

it('cancellation and verified refund recording are distinct notifications', async () => {
  const { w, order, pay, ctx, repo, sent, flush } = await fixture();
  await repo.confirmPayment(pay);
  await updateOrderStatus(ctx, order.id, { status: 'cancelled' });
  const record = () => repo.recordOrderRefund({ orderId: order.id, ownerId: w.owner.id, now: w.now(),
    expectedAmountPaise: order.totalPaise, expectedPaymentId: pay.paymentId, note: 'private', reference: 'private-ref' });
  await record();
  await record();
  await flush();
  assert.equal(sent.length, 3);
  assert.match(sent[1].text, /refund is pending/);
  assert.match(sent[2].subject, /Refund recorded/);
  assert.doesNotMatch(sent[2].text, /private/);
});

it('a mail failure leaves the committed order intact and reports no private details', async () => {
  const { w, pay, reports, queued, flush } = await fixture();
  const repo = withOrderNotifications(w.mem.repo, { name: 'offline', async send() { throw Error('sensitive'); } },
    work => queued.push(work), label => reports.push(label));
  assert.equal((await repo.confirmPayment(pay)).kind, 'confirmed');
  await flush();
  assert.deepEqual(reports, ['delivery_failed']);
  assert.equal((await repo.confirmPayment(pay)).kind, 'already_paid');
  assert.equal(queued.length, 0);
  assert.equal(withOrderNotifications(w.mem.repo, null, () => assert.fail(), () => assert.fail()), w.mem.repo);
});

it('only shipping accepts optional tracking and no user-supplied URLs', () => {
  assert.ok(parseStatusUpdate({ status: 'shipped' }).ok);
  assert.ok(!parseStatusUpdate({ status: 'processing', shipment }).ok);
  for (const invalid of [{ ...shipment, url: 'https://example.test' }, { ...shipment, carrier: 'Unknown' },
    { ...shipment, waybill: 'XY' }, { ...shipment, waybill: 'abc\nother' }]) {
    assert.ok(!parseStatusUpdate({ status: 'shipped', shipment: invalid }).ok);
  }
  assert.equal(shipmentInfo({ ...shipment, carrier: 'Other' })?.url, null);
});

it('reminds the owner only for active shipments at seven full days', () => {
  const at = '2026-12-01T12:00:00Z';
  const order = {status:'shipped', history:[{status:'shipped', at}]};
  const week = Date.parse(at) + 7 * 86400000;
  assert.match(transitNote(order, week - 1), /^6 days since dispatch$/);
  assert.match(transitNote(order, week), /Check with courier/);
  assert.equal(transitNote({...order, status:'delivered'}, week), '');
  assert.equal(transitNote({...order, history:[]}, week), '');
  assert.equal(transitNote(order, Date.parse(at) - 1), '');
});

it('explains untracked dispatch without a courier link', async () => {
  const { repo, pay, ctx, order, flush, sent } = await fixture();
  await repo.confirmPayment(pay);
  await updateOrderStatus(ctx, order.id, {status:'processing'});
  await updateOrderStatus(ctx, order.id, {status:'shipped'});
  await flush();
  assert.match(sent[2].text, /No tracking number was recorded/);
  assert.doesNotMatch(sent[2].text, /https:/);
});

it('keeps one confirmation and one stock deduction when callback and webhook repeat', async () => {
  for (const [pricePaise, total, webhookFirst] of [[59800, 84800, true], [59900, 59900, false]] as const) {
    const w = await shopWorld({ shippingFeePaise: 25000 });
    const product = w.mem.addProduct({ pricePaise, stock: 3 });
    const sent: EmailMessage[] = [];
    const queue: (() => Promise<void>)[] = [];
    w.deps.repo = withOrderNotifications(w.mem.repo,
      { name: 'fixture', async send(msg) { sent.push(msg); } },
      work => queue.push(work), label => assert.fail(label));
    const order = await placeOrder(w, w.userA.id, product.id);
    assert.equal(order.totalPaise, total);
    assert.equal(w.rzp.calls[0].body.amount, total);
    assert.equal(w.mem.stockOf(product.id), 2);
    const body = signedCheckout(order, undefined, w);
    const callback = () => handleVerifyPayment(w.provider, w.request('/api/payments/verify', { body }));
    const hook = () => handleWebhook(w.provider, webhookRequest(w, {
      event: 'payment.captured', rzpOrderId: order.razorpayOrderId, amount: total,
    }).request);
    for (const event of webhookFirst ? [hook, callback, hook] : [callback, hook, callback])
      assert.equal((await event()).status, 200);
    assert.equal(queue.length, 1);
    await queue[0]();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, order.customer.email);
    assert.ok(sent[0].text.includes('₹' + total / 100));
    assert.equal((await w.mem.repo.findOrder(order.id))?.status, 'confirmed');
    assert.equal(w.mem.stockOf(product.id), 2);
    assert.equal(w.mem.orders.size, 1);
  }
});

it('replaying the original payment after cancellation preserves the refund and sends no extra mail', async () => {
  const { w, order, ctx, repo, sent, flush } = await fixture();
  w.deps.repo = repo;
  const body = signedCheckout(order, undefined, w);
  const callback = () => handleVerifyPayment(w.provider, w.request('/api/payments/verify', { body }));
  assert.equal((await callback()).status, 200);
  assert.ok((await updateOrderStatus(ctx, order.id, { status: 'cancelled' })).ok);
  const replay = await callback();
  const hook = await handleWebhook(w.provider, webhookRequest(w, {
    event: 'payment.captured', rzpOrderId: order.razorpayOrderId, amount: order.totalPaise,
  }).request);
  assert.equal(hook.status, 200);
  assert.equal(w.mem.issues.size, 0, 'a paid cancellation is not a late payment');
  assert.equal(replay.status, 200);
  const result = await getMyOrder(ctx, w.userA.id, order.id);
  assert.ok(result.ok);
  assert.equal(result.data.order.status, 'cancelled');
  assert.equal(result.data.order.refund.status, 'pending');
  assert.equal(result.data.order.canResumePayment, false);
  // A distinct capture is still an issue even if the first payment is awaiting a refund.
  const extra = await handleWebhook(w.provider, webhookRequest(w, {
    event: 'payment.captured', paymentId: 'pay_AnotherCapture01',
    rzpOrderId: order.razorpayOrderId, amount: order.totalPaise,
  }, { eventId: 'evt_AnotherCapture01' }).request);
  assert.equal(extra.status, 200);
  assert.deepEqual([...w.mem.issues.values()].map(i => i.kind), ['duplicate_payment']);
  await flush();
  assert.equal(sent.length, 2);
  assert.match(sent[1].subject, /Order cancelled/);
});

it('late capture confirms once only if stock can be recovered, otherwise leaves one refund task', async () => {
  for (const soldOut of [true, false]) {
    const { w, order, ctx, repo, sent, flush } = await fixture();
    const productId = order.items[0].productId;
    w.deps.repo = repo;
    w.advance(31 * 60_000);
    assert.equal((await expireWorld(w)).released, 1);
    if (soldOut) await placeOrder(w, w.userB.id, productId, 6);
    const body = signedCheckout(order, undefined, w);
    const callback = () => handleVerifyPayment(w.provider, w.request('/api/payments/verify', { body }));
    const hook = () => handleWebhook(w.provider, webhookRequest(w, {
      event: 'payment.captured', rzpOrderId: order.razorpayOrderId, amount: order.totalPaise,
    }).request);
    const [reply, event] = await Promise.all([callback(), hook()]);
    assert.equal(reply.status, soldOut ? 409 : 200);
    assert.equal(event.status, 200);
    assert.equal((await hook()).status, 200);
    const result = await getMyOrder(ctx, w.userA.id, order.id);
    assert.ok(result.ok);
    const restored = result.data.order;
    assert.equal(restored.status, soldOut ? 'expired' : 'confirmed');
    assert.equal(restored.paymentStatus, 'paid');
    assert.equal(restored.canResumePayment, false);
    assert.equal(restored.refund.status, soldOut ? 'pending' : 'not_required');
    assert.equal(w.mem.stockOf(productId), soldOut ? 0 : 5);
    assert.deepEqual([...w.mem.issues.values()].map(i => i.kind), soldOut ? ['refund_required'] : []);
    await flush();
    assert.equal(sent.length, soldOut ? 0 : 1);
    if (!soldOut) assert.match(sent[0].subject, /Order confirmed/);
  }
});

it('passes only the intended confirmation to preview SMTP and does not resend after a timeout', async () => {
  for (const timeout of [false, true]) {
    const { w, order, pay, reports, queued, flush } = await fixture();
    const report = (label: string) => reports.push(label);
    const mail: { from: unknown; to: unknown; subject: unknown; text: unknown }[] = [];
    const email = serverOtpEmail({
      BREVO_SMTP_KEY: 'test-only', BREVO_SMTP_LOGIN: 'test-only', BREVO_FROM_EMAIL: 'store@example.test',
    }, true, report, async (_options, message) => {
      const { from, to, subject, text } = message;
      mail.push({ from, to, subject, text });
      if (timeout) throw Object.assign(new Error('private provider detail'), { code: 'ETIMEDOUT' });
    });
    assert.ok(email);
    const repo = withOrderNotifications(w.mem.repo, email, work => queued.push(work), report);
    assert.equal((await repo.confirmPayment(pay)).kind, 'confirmed');
    await flush();
    assert.equal((await repo.confirmPayment(pay)).kind, 'already_paid');
    await flush();
    assert.equal(mail.length, 1);
    assert.deepEqual(mail[0].to, [{ name: '', address: order.customer.email }]);
    assert.deepEqual(mail[0].from, { name: 'Unbox Love', address: 'store@example.test' });
    assert.equal(mail[0].subject, 'Unbox Love · Order confirmed · ' + order.orderNumber);
    assert.ok(String(mail[0].text).includes(order.orderNumber));
    assert.ok(!String(mail[0].text).includes(pay.paymentId));
    assert.deepEqual(reports, timeout ? ['smtp_timeout', 'delivery_failed'] : ['smtp_accepted']);
  }
});

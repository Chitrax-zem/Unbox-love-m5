import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as adminH from '../../src/lib/admin/handlers';
import * as h from '../../src/lib/shop/handlers';
import { ADMIN_TRANSITIONS } from '../../src/lib/shop/constants';
import { adminWorld, productBody } from './helpers/admin-fixtures';
import { checkoutBody, shopWorld, type Who } from './helpers/shop-fixtures';
import { placeOrder, signedCheckout, type World } from './helpers/shop-flow';

const code = (b: unknown) => (b as { error: { code: string } }).error.code;
const patch = (w: World, id: string, body: unknown, who: Who = 'owner') => h.handleAdminUpdateOrder(w.provider, w.request(`/api/admin/orders/${id}`, { who, method: 'PATCH', body }), id);
async function paidOrder(w: World, userId = w.userA.id, qty = 1) {
  const p = w.mem.addProduct({ stock: 9 });
  const o = await placeOrder(w, userId, p.id, qty);
  await w.mem.repo.confirmPayment({ orderId: o.id, razorpayOrderId: o.razorpayOrderId!, amountPaise: o.totalPaise, paymentId: 'pay_FixturePay0001', now: w.now() });
  return { p, o };
}

describe('every shop endpoint: authentication, CSRF and no-store', () => {
  const eps: { name: string; who: 'user' | 'owner'; call: (w: World, o: { who: Who; csrf?: boolean }) => Promise<{ status: number; headers: Record<string, string> }> }[] = [
    { name: 'GET cart', who: 'user', call: (w, o) => h.handleGetCart(w.provider, w.request('/api/cart', o)) },
    { name: 'POST cart item', who: 'user', call: (w, o) => h.handleAddToCart(w.provider, w.request('/api/cart/items', { ...o, body: {} })) },
    { name: 'PATCH cart item', who: 'user', call: (w, o) => h.handleSetCartQuantity(w.provider, w.request('/api/cart/items/x', { ...o, method: 'PATCH', body: {} }), 'a'.repeat(24)) },
    { name: 'DELETE cart item', who: 'user', call: (w, o) => h.handleRemoveFromCart(w.provider, w.request('/api/cart/items/x', { ...o, method: 'DELETE' }), 'a'.repeat(24)) },
    { name: 'POST checkout', who: 'user', call: (w, o) => h.handleCheckout(w.provider, w.request('/api/checkout', { ...o, body: {} })) },
    { name: 'POST verify', who: 'user', call: (w, o) => h.handleVerifyPayment(w.provider, w.request('/api/payments/verify', { ...o, body: {} })) },
    { name: 'POST order payment', who: 'user', call: (w, o) => h.handleOrderPayment(w.provider, w.request('/api/orders/x/payment', { ...o, method: 'POST', body: {} }), 'a'.repeat(24)) },
    { name: 'GET my orders', who: 'user', call: (w, o) => h.handleListMyOrders(w.provider, w.request('/api/orders', o), new URLSearchParams()) },
    { name: 'GET my order', who: 'user', call: (w, o) => h.handleGetMyOrder(w.provider, w.request('/api/orders/x', o), 'a'.repeat(24)) },
    { name: 'GET admin orders', who: 'owner', call: (w, o) => h.handleAdminListOrders(w.provider, w.request('/api/admin/orders', o), new URLSearchParams()) },
    { name: 'GET admin order', who: 'owner', call: (w, o) => h.handleAdminGetOrder(w.provider, w.request('/api/admin/orders/x', o), 'a'.repeat(24)) },
    { name: 'PATCH admin order', who: 'owner', call: (w, o) => h.handleAdminUpdateOrder(w.provider, w.request('/api/admin/orders/x', { ...o, method: 'PATCH', body: {} }), 'a'.repeat(24)) },
    { name: 'POST admin restock approval', who: 'owner', call: (w, o) => h.handleAdminApproveRestock(w.provider, w.request('/api/admin/orders/x/restock', { ...o, method: 'POST', body: {} }), 'a'.repeat(24)) },
    { name: 'POST admin refund record', who: 'owner', call: (w, o) => h.handleAdminRecordRefund(w.provider, w.request('/api/admin/orders/x/refund', { ...o, method: 'POST', body: { reference: 'rfnd_fixture01' } }), 'a'.repeat(24)) },
  ];
  it('anonymous and forged sessions are 401 everywhere; customers are 403 on owner endpoints', async () => {
    const w = await shopWorld();
    for (const e of eps) {
      for (const who of ['anon', 'forged'] as const) { const r = await e.call(w, { who }); assert.equal(r.status, 401, `${e.name} ${who}`); assert.equal(r.headers['Cache-Control'], 'no-store'); }
      if (e.who === 'owner') for (const who of ['a', 'b'] as const) { const r = await e.call(w, { who }); assert.equal(r.status, 403, `${e.name} customer ${who}`); assert.equal(r.headers['Cache-Control'], 'no-store'); }
    }
  });
  it('every state-changing endpoint rejects a missing CSRF token (403), for customers and the owner', async () => {
    const w = await shopWorld();
    for (const e of eps.filter((x) => !x.name.startsWith('GET'))) assert.equal((await e.call(w, { who: e.who === 'owner' ? 'owner' : 'a', csrf: false })).status, 403, e.name);
  });
  it('no response, success or error, is cacheable', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct();
    for (const e of eps) for (const who of ['anon', e.who === 'owner' ? 'owner' : 'a'] as const) assert.equal((await e.call(w, { who })).headers['Cache-Control'], 'no-store', `${e.name} ${who}`);
    void p;
  });
  it('a database outage is a generic 503 (no details), and a broken config is a generic 503', async () => {
    const w = await shopWorld();
    w.mem.repo.getCart = async () => { throw Object.assign(new Error('mongodb://user:pw@host/db'), { name: 'MongoNetworkError' }); };
    const q = console.error; let logged = ''; console.error = (...a: unknown[]) => { logged += JSON.stringify(a); };
    try {
      const r = await h.handleGetCart(w.provider, w.request('/api/cart'));
      assert.equal(r.status, 503); assert.equal(JSON.stringify(r.body).includes('mongodb'), false); assert.equal(logged.includes('pw@host'), false);
      const bad = await h.handleGetCart(async () => { throw new Error('boom secret'); }, w.request('/api/cart'));
      assert.equal(bad.status, 503); assert.equal(JSON.stringify(bad.body).includes('secret'), false);
    } finally { console.error = q; }
  });
});

describe('customer orders: ownership', () => {
  it('a customer lists and opens only their own orders; another customer\'s order is a 404, indistinguishable from a missing one', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct({ stock: 9 });
    const a1 = await placeOrder(w, w.userA.id, p.id, 1), b1 = await placeOrder(w, w.userB.id, p.id, 1);
    const listA = (await h.handleListMyOrders(w.provider, w.request('/api/orders', { who: 'a' }), new URLSearchParams())).body as { items: { id: string }[]; pagination: { total: number } };
    assert.deepEqual(listA.items.map((o) => o.id), [a1.id]); assert.equal(listA.pagination.total, 1);
    assert.equal((await h.handleGetMyOrder(w.provider, w.request('/x', { who: 'a' }), a1.id)).status, 200);
    const cross = await h.handleGetMyOrder(w.provider, w.request('/x', { who: 'a' }), b1.id);
    const missing = await h.handleGetMyOrder(w.provider, w.request('/x', { who: 'a' }), 'f'.repeat(24));
    assert.equal(cross.status, 404); assert.deepEqual(cross.body, missing.body);
    assert.equal((await h.handleGetMyOrder(w.provider, w.request('/x', { who: 'a' }), 'not-an-id')).status, 404);
  });
  it('B cannot resume payment for A\'s order, and a query string cannot widen the list to other users', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct();
    const a1 = await placeOrder(w, w.userA.id, p.id, 1);
    assert.equal((await h.handleOrderPayment(w.provider, w.request('/x', { who: 'b', method: 'POST', body: {} }), a1.id)).status, 404);
    const list = (await h.handleListMyOrders(w.provider, w.request('/x', { who: 'b' }), new URLSearchParams({ userId: w.userA.id, status: 'pending_payment' }))).body as { items: unknown[] };
    assert.equal(list.items.length, 0);
  });
  it('the customer view shows items, totals, payment and order status - and none of the internal or provider fields', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct();
    const o = await placeOrder(w, w.userA.id, p.id, 1);
    const r = await h.handleGetMyOrder(w.provider, w.request('/x', { who: 'a' }), o.id);
    const text = JSON.stringify(r.body);
    for (const leak of ['idempotencyKey', 'userId', 'razorpayOrderId', 'razorpayPaymentId', 'stockState', 'refundRequired', 'alice@example.com', w.userA.id, o.idempotencyKey]) assert.equal(text.includes(leak), false, leak);
    const order = (r.body as { order: { status: string; paymentStatus: string; items: unknown[]; canPay: boolean; reservationExpiresAt: string } }).order;
    assert.deepEqual([order.status, order.paymentStatus, order.items.length, order.canPay], ['pending_payment', 'pending', 1, true]);
    assert.ok(order.reservationExpiresAt);
  });
  it('looks up a complete order number only within the signed-in customer’s orders', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct({ stock: 9 });
    const first = await placeOrder(w, w.userA.id, p.id, 1);
    await placeOrder(w, w.userA.id, p.id, 1);
    const other = await placeOrder(w, w.userB.id, p.id, 1);
    const find = (number: string) => h.handleListMyOrders(w.provider, w.request('/api/orders', { who: 'a' }),
      new URLSearchParams({ orderNumber: number, userId: w.userB.id, limit: '1' }));
    const own = await find(' ' + first.orderNumber.toLowerCase() + ' ');
    assert.equal(own.status, 200);
    const result = own.body as { items: { id: string }[]; pagination: { total: number } };
    assert.deepEqual(result.items.map(o => o.id), [first.id]);
    assert.equal(result.pagination.total, 1);
    const missing = await find('UL-NOSUCH99');
    assert.equal(missing.status, 200);
    assert.deepEqual((missing.body as { items: unknown[] }).items, []);
    assert.deepEqual((await find(other.orderNumber)).body, missing.body);
    assert.deepEqual((await find(first.orderNumber.slice(0, -1))).body, missing.body);
    for (const number of ['', 'UL-', 'UL-TEST.*', 'UL-1234567890123']) assert.equal((await find(number)).status, 400);
    assert.equal((await h.handleListMyOrders(w.provider, w.request('/api/orders', { who: 'a' }),
      new URLSearchParams('orderNumber=UL-ABCD&orderNumber=UL-EFGH'))).status, 400);
  });
  it('paging is validated and capped', async () => {
    const w = await shopWorld();
    for (const q of ['page=0', 'page=abc', 'limit=0', 'limit=51', 'page=1001']) assert.equal((await h.handleListMyOrders(w.provider, w.request('/x'), new URLSearchParams(q))).status, 400, q);
  });
  it('POST /orders/:id/payment re-opens payment for an unpaid order with the SAME Razorpay order; paid orders are refused', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct();
    const o = await placeOrder(w, w.userA.id, p.id, 1);
    const r = await h.handleOrderPayment(w.provider, w.request('/x', { method: 'POST', body: {} }), o.id);
    assert.equal(r.status, 200); assert.equal((r.body as { payment: { razorpayOrderId: string } }).payment.razorpayOrderId, o.razorpayOrderId);
    await h.handleVerifyPayment(w.provider, w.request('/y', { body: signedCheckout(o, undefined, w) }));
    assert.equal(code((await h.handleOrderPayment(w.provider, w.request('/x', { method: 'POST', body: {} }), o.id)).body), 'order_not_payable');
  });
});

describe('owner order management', () => {
  it('lists all customers\' orders with filters, search and the refund flag', async () => {
    const w = await shopWorld();
    const { o: paid } = await paidOrder(w, w.userA.id);
    const p = w.mem.addProduct({ stock: 9 });
    const pending = await placeOrder(w, w.userB.id, p.id, 1);
    const list = async (q: string) => ((await h.handleAdminListOrders(w.provider, w.request('/x', { who: 'owner' }), new URLSearchParams(q))).body as { items: { id: string; customer: { email: string } }[] }).items.map((i) => i.id);
    assert.deepEqual((await list('')).sort(), [paid.id, pending.id].sort());
    assert.deepEqual(await list('status=confirmed'), [paid.id]);
    assert.deepEqual(await list('paymentStatus=pending'), [pending.id]);
    assert.deepEqual(await list(`q=${pending.orderNumber.toLowerCase()}`), [pending.id]);
    assert.deepEqual(await list('refundRequired=true'), []);
    assert.deepEqual(await list('restockStatus=pending_approval'), []);
    assert.equal((await patch(w, paid.id, { status: 'cancelled', note: 'Cancelled before packing' })).status, 200);
    assert.deepEqual(await list('restockStatus=pending_approval&refundRequired=true'), [paid.id]);
    assert.deepEqual(await list('restockStatus=pending_approval&status=confirmed'), []);
    assert.deepEqual(await list('restockStatus=restocked'), []);
    assert.equal((await h.handleAdminListOrders(w.provider, w.request('/x', { who: 'owner' }), new URLSearchParams('restockStatus=other'))).status, 400);
    assert.equal((await h.handleAdminListOrders(w.provider, w.request('/x', { who: 'owner' }), new URLSearchParams('status=hacked'))).status, 400);
  });
  it('walks confirmed -> processing -> shipped -> delivered, recording every change with a timestamp and the actor', async () => {
    const w = await shopWorld();
    const { o } = await paidOrder(w);
    for (const [to, note] of [['processing', 'Packing'], ['shipped', 'Courier XYZ 123'], ['delivered', '']] as const) {
      w.advance(60_000);
      const r = await patch(w, o.id, { status: to, note });
      assert.equal(r.status, 200, to);
      assert.equal((r.body as { order: { status: string } }).order.status, to);
    }
    const s = (await w.mem.repo.findOrder(o.id))!;
    assert.deepEqual(s.history.map((x) => [x.status, x.by]), [['pending_payment', 'customer'], ['confirmed', 'payment'], ['processing', 'owner'], ['shipped', 'owner'], ['delivered', 'owner']]);
    assert.ok(s.history.every((x, i, a) => i === 0 || x.at.getTime() >= a[i - 1].at.getTime()));
    assert.equal(s.history[3].note, 'Courier XYZ 123');
  });
  it('rejects every transition that is not in the table (including system-managed statuses)', async () => {
    const w = await shopWorld();
    const all = Object.keys(ADMIN_TRANSITIONS) as (keyof typeof ADMIN_TRANSITIONS)[];
    for (const from of all) {
      for (const to of all) {
        const w2 = await shopWorld();
        const p = w2.mem.addProduct({ stock: 9 });
        const o = await placeOrder(w2, w2.userA.id, p.id, 1);
        w2.mem.orders.get(o.id)!.status = from;
        if (['confirmed', 'processing', 'shipped', 'delivered', 'cancelled'].includes(from)) { w2.mem.orders.get(o.id)!.paymentStatus = 'paid'; w2.mem.orders.get(o.id)!.stockState = 'committed'; }
        const ok = (ADMIN_TRANSITIONS[from] as readonly string[]).includes(to);
        const r = await patch(w2, o.id, { status: to });
        assert.equal(r.status, ok ? 200 : 409, `${from} -> ${to}`);
        if (!ok) { assert.equal(code(r.body), 'invalid_transition'); assert.equal(w2.mem.orders.get(o.id)!.status, from); }
      }
    }
    void w;
  });
  it('refuses cancellation unless the order is paid', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct();
    const o = await placeOrder(w, w.userA.id, p.id, 1);
    w.mem.orders.get(o.id)!.status = 'confirmed'; // corrupt/inconsistent fixture: confirmed but still unpaid
    const r = await patch(w, o.id, { status: 'cancelled' });
    assert.equal(r.status, 409);
    assert.equal(code(r.body), 'paid_order_required');
    assert.equal((await w.mem.repo.findOrder(o.id))!.status, 'confirmed');
  });

  it('the owner can never mark an order paid/expired/pending_payment, and unknown statuses or extra fields are 400', async () => {
    const w = await shopWorld();
    const { o } = await paidOrder(w);
    for (const body of [{ status: 'paid' }, { status: 'expired' }, { status: 'pending_payment' }, { status: 'confirmed', paymentStatus: 'paid' }, { status: 'processing', stockState: 'released' }, {}, { status: 'processing', note: 'x'.repeat(201) }]) {
      const r = await patch(w, o.id, body);
      assert.ok(r.status === 400 || r.status === 409, JSON.stringify(body));
    }
    assert.equal((await w.mem.repo.findOrder(o.id))!.status, 'confirmed');
  });
  it('two simultaneous conflicting changes: exactly one wins, the other is a 409 order_changed', async () => {
    for (let i = 0; i < 40; i += 1) {
      const w = await shopWorld({ jitter: true });
      const { o } = await paidOrder(w);
      const [a, b] = await Promise.all([patch(w, o.id, { status: 'processing' }), patch(w, o.id, { status: 'cancelled' })]);
      assert.deepEqual([a.status, b.status].sort(), [200, 409]);
      assert.equal(((await w.mem.repo.findOrder(o.id))!.history.length), 3);
    }
  });
  it('cancelling a PAID order creates separate pending restock and refund actions without moving stock', async () => {
    const w = await shopWorld();
    const { p, o } = await paidOrder(w, w.userA.id, 2);
    assert.equal(w.mem.stockOf(p.id), 7);
    assert.equal((await patch(w, o.id, { status: 'cancelled', note: 'customer asked' })).status, 200);
    assert.equal(w.mem.stockOf(p.id), 7);
    const cancelled = (await w.mem.repo.findOrder(o.id))!;
    assert.deepEqual([cancelled.paymentStatus, cancelled.restockStatus, cancelled.refundStatus, cancelled.refundRequired], ['paid', 'pending_approval', 'pending', true]);
  });
  it('a customer cannot change any order status, even their own (403, nothing changes)', async () => {
    const w = await shopWorld();
    const { o } = await paidOrder(w);
    assert.equal((await patch(w, o.id, { status: 'cancelled' }, 'a')).status, 403);
    assert.equal((await w.mem.repo.findOrder(o.id))!.status, 'confirmed');
  });
  it('the owner view includes the contact email, provider ids, stock state and refund flag; unknown ids are 404', async () => {
    const w = await shopWorld();
    const { o } = await paidOrder(w);
    const r = (await h.handleAdminGetOrder(w.provider, w.request('/x', { who: 'owner' }), o.id)).body as { order: Record<string, unknown> };
    for (const k of ['razorpayOrderId', 'razorpayPaymentId', 'stockState', 'refundRequired', 'restockStatus', 'refundStatus', 'restockApprovedAt', 'refundRecordedAt', 'allowedTransitions', 'customer']) assert.ok(k in r.order, k);
    assert.equal((await h.handleAdminGetOrder(w.provider, w.request('/x', { who: 'owner' }), 'e'.repeat(24))).status, 404);
  });
});

describe('paid cancellation resolution workflow', () => {
  it('restock approval restores inventory exactly once and records owner audit metadata', async () => {
    const w = await shopWorld();
    const { p, o } = await paidOrder(w, w.userA.id, 2);
    await patch(w, o.id, { status: 'cancelled', note: 'cancelled by request' });
    assert.equal(w.mem.stockOf(p.id), 7);
    const request = () => h.handleAdminApproveRestock(w.provider, w.request(`/api/admin/orders/${o.id}/restock`, { who: 'owner', method: 'POST', body: { note: 'sealed package returned' } }), o.id);
    const first = await request();
    assert.equal(first.status, 200);
    assert.equal(w.mem.stockOf(p.id), 9);
    const saved = (await w.mem.repo.findOrder(o.id))!;
    assert.deepEqual([saved.restockStatus, saved.stockState, saved.restockApprovedBy, saved.restockNote], ['restocked', 'released', w.owner.id, 'sealed package returned']);
    assert.ok(saved.restockApprovedAt);
    for (const status of ['pending_approval', 'restocked']) {
      const r = await h.handleAdminListOrders(w.provider, w.request('/x', { who: 'owner' }), new URLSearchParams({ restockStatus: status }));
      assert.deepEqual((r.body as { items: { id: string }[] }).items.map(i => i.id), status === 'restocked' ? [o.id] : []);
    }
    assert.equal((await request()).status, 409);
    assert.equal(w.mem.stockOf(p.id), 9);
  });

  it('restock failure with a missing product leaves order state and every remaining product stock unchanged', async () => {
    const w = await shopWorld();
    const { p, o } = await paidOrder(w);
    await patch(w, o.id, { status: 'cancelled' });
    w.mem.products.delete(p.id);
    await assert.rejects(() => w.mem.repo.approveOrderRestock({ orderId: o.id, ownerId: w.owner.id, note: '', now: w.now() }));
    const saved = (await w.mem.repo.findOrder(o.id))!;
    assert.deepEqual([saved.stockState, saved.restockStatus], ['committed', 'pending_approval']);
  });

  it('refund recording is independent from restocking and requires a Razorpay refund reference', async () => {
    const w = await shopWorld();
    const { p, o } = await paidOrder(w);
    await patch(w, o.id, { status: 'cancelled' });
    const missingRef = await h.handleAdminRecordRefund(w.provider, w.request(`/api/admin/orders/${o.id}/refund`, { who: 'owner', method: 'POST', body: {} }), o.id);
    assert.equal(missingRef.status, 400);
    const record = (reference: string) => h.handleAdminRecordRefund(w.provider,
      w.request(`/api/admin/orders/${o.id}/refund`, { who: 'owner', method: 'POST',
        body: { reference, note: 'Refund confirmed in Razorpay' } }), o.id);
    const ref = 'rfnd_Fixture123';
    const invalid = await record('rfnd_fixture_123');
    assert.equal(invalid.status, 409);
    assert.equal(code(invalid.body), 'invalid_reference');
    const unavailable = await record(ref);
    assert.equal(unavailable.status, 409);
    assert.equal(code(unavailable.body), 'refund_verification_unavailable');
    const evidence = { entity: 'refund', id: ref, payment_id: 'pay_FixturePay0001',
      amount: o.totalPaise, currency: 'INR', status: 'processed' };
    w.deps.refundEvidenceReader = async () => ({ ...evidence, amount: o.totalPaise - 1 });
    const mismatch = await record(ref);
    assert.equal(mismatch.status, 409);
    assert.equal(code(mismatch.body), 'refund_mismatch');
    const pending = (await w.mem.repo.findOrder(o.id))!;
    assert.deepEqual([pending.refundStatus, pending.refundRequired, pending.refundReference], ['pending', true, null]);
    let requested = '';
    w.deps.refundEvidenceReader = async id => { requested = id; return evidence; };
    const r = await record(ref);
    assert.equal(requested, ref);
    assert.equal(r.status, 200);
    const saved = (await w.mem.repo.findOrder(o.id))!;
    assert.deepEqual([saved.refundStatus, saved.refundRequired, saved.refundReference, saved.refundRecordedBy, saved.refundNote], ['refunded', false, ref, w.owner.id, 'Refund confirmed in Razorpay']);
    assert.equal(saved.restockStatus, 'pending_approval');
    assert.equal(w.mem.stockOf(p.id), 8);
    const duplicate = await record('rfnd_duplicate');
    assert.equal(duplicate.status, 409);
    assert.equal(code(duplicate.body), 'refund_not_pending');
    assert.equal((await w.mem.repo.findOrder(o.id))!.refundReference, ref);
  });

  it('customers cannot approve restock or record refunds', async () => {
    const w = await shopWorld();
    const { o } = await paidOrder(w);
    await patch(w, o.id, { status: 'cancelled' });
    const restock = await h.handleAdminApproveRestock(w.provider, w.request('/x', { who: 'a', method: 'POST', body: {} }), o.id);
    const refund = await h.handleAdminRecordRefund(w.provider, w.request('/x', { who: 'a', method: 'POST', body: { reference: 'rfnd_nope' } }), o.id);
    assert.deepEqual([restock.status, refund.status], [403, 403]);
    assert.equal((await w.mem.repo.findOrder(o.id))!.restockStatus, 'pending_approval');
  });

  it('concurrent restock approvals cannot double the stock increment', async () => {
    const w = await shopWorld({ jitter: true });
    const { p, o } = await paidOrder(w, w.userA.id, 2);
    await patch(w, o.id, { status: 'cancelled' });
    const approve = () => h.handleAdminApproveRestock(w.provider, w.request('/x', { who: 'owner', method: 'POST', body: {} }), o.id);
    const rs = await Promise.all([approve(), approve()]);
    assert.deepEqual(rs.map((x) => x.status).sort(), [200, 409]);
    assert.equal(w.mem.stockOf(p.id), 9);
  });
});

describe('checkout: abandoned payment-start claims', () => {
  it('a claim held by a crashed request is taken over after 60 s, but not before', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct();
    const o = await placeOrder(w, w.userA.id, p.id, 1);
    w.mem.orders.get(o.id)!.razorpayOrderId = null; // simulate: order created, Razorpay call never completed
    const again = () => h.handleCheckout(w.provider, w.request('/api/checkout', { body: checkoutBody({ idempotencyKey: o.idempotencyKey }) }));
    const early = await again();
    assert.equal((early.body as { payment: unknown }).payment, null);
    w.advance(61_000);
    const late = await again();
    assert.ok((late.body as { payment: { razorpayOrderId: string } }).payment.razorpayOrderId.startsWith('order_'));
  });
});

describe('product deletion when order history exists (M4 seam, now backed by order snapshots)', () => {
  it('a product that any order item references cannot be deleted - only archived - and the order keeps its snapshot', async () => {
    const admin = await adminWorld();
    const shop = await shopWorld();
    // the owner dashboard's guard asks the SAME question the Mongo repo asks: "does any order item reference this product id?"
    admin.mem.repo.productReferencedByOrders = async (pid) => [...shop.mem.orders.values()].some((o) => o.items.some((i) => i.productId === pid));
    const made = await adminH.handleCreateProduct(admin.provider, admin.request('/api/admin/products', { body: productBody({ name: 'History Hamper', sku: 'HIST-1', pricePaise: 88000 }) }));
    assert.equal(made.status, 201);
    const pid = (made.body as { product: { id: string } }).product.id;

    const free = await adminH.handleDeleteProduct(admin.provider, admin.request(`/api/admin/products/${pid}`, { method: 'DELETE' }), pid);
    assert.equal(free.status, 200, 'with no orders a draft product can still be deleted');

    const made2 = await adminH.handleCreateProduct(admin.provider, admin.request('/api/admin/products', { body: productBody({ name: 'Ordered Hamper', sku: 'HIST-2', pricePaise: 88000 }) }));
    const pid2 = (made2.body as { product: { id: string } }).product.id;
    shop.mem.addProduct({ id: pid2, name: 'Ordered Hamper', sku: 'HIST-2', pricePaise: 88000, stock: 5 });
    const order = await placeOrder(shop, shop.userA.id, pid2, 1);

    const blocked = await adminH.handleDeleteProduct(admin.provider, admin.request(`/api/admin/products/${pid2}`, { method: 'DELETE' }), pid2);
    assert.equal(blocked.status, 409); assert.equal(code(blocked.body), 'product_in_orders');
    const still = await adminH.handleGetProduct(admin.provider, admin.request(`/api/admin/products/${pid2}`), pid2);
    assert.equal(still.status, 200);
    const archived = await adminH.handleUpdateProduct(admin.provider, admin.request(`/api/admin/products/${pid2}`, { method: 'PATCH', body: { status: 'archived' } }), pid2);
    assert.equal(archived.status, 200);
    assert.equal((await adminH.handleDeleteProduct(admin.provider, admin.request(`/api/admin/products/${pid2}`, { method: 'DELETE' }), pid2)).status, 409, 'archived products with order history are still protected');
    const stored = (await shop.mem.repo.findOrder(order.id))!;
    assert.deepEqual([stored.items[0].name, stored.items[0].sku, stored.items[0].unitPricePaise], ['Ordered Hamper', 'HIST-2', 88000]);
  });
});

it('retains refund evidence and restores stock exactly once whichever approval finishes first', async () => {
  for (const sequence of ['restock-first', 'refund-first', 'together']) {
    const w = await shopWorld({ jitter: true });
    const { p, o } = await paidOrder(w, w.userA.id, 2);
    assert.equal((await patch(w, o.id, { status: 'cancelled' })).status, 200);
    assert.equal(w.mem.stockOf(p.id), 7);
    const ref = 'rfnd_Fixture123';
    w.deps.refundEvidenceReader = async () => ({ entity: 'refund', id: ref,
      payment_id: 'pay_FixturePay0001', amount: o.totalPaise, currency: 'INR', status: 'processed' });
    const restock = () => h.handleAdminApproveRestock(w.provider,
      w.request('/x', { who: 'owner', method: 'POST', body: { note: 'Two returned' } }), o.id);
    const refund = () => h.handleAdminRecordRefund(w.provider,
      w.request('/x', { who: 'owner', method: 'POST', body: { reference: ref } }), o.id);
    const replies = sequence === 'together' ? await Promise.all([restock(), refund()])
      : sequence === 'refund-first' ? [await refund(), await restock()] : [await restock(), await refund()];
    assert.deepEqual(replies.map(r => r.status), [200, 200], sequence);
    assert.equal((await restock()).status, 409);
    assert.equal((await refund()).status, 409);
    const saved = (await w.mem.repo.findOrder(o.id))!;
    assert.deepEqual([saved.restockStatus, saved.restockNote, saved.refundStatus, saved.refundReference],
      ['restocked', 'Two returned', 'refunded', ref]);
    assert.equal(w.mem.stockOf(p.id), 9);
  }
});

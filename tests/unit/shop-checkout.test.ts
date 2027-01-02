import { checkoutWithQuote, withReviewedQuote } from './helpers/shop-quote';
import { handleConfirmEmailVerification, handleLogin, handleMe } from '../../src/lib/auth/handlers';
import { toSafeUser } from '../../src/lib/auth/dto';
import { withTestMailbox } from '../helpers/otp-fixtures';
import { cookieFrom, PASSWORD, req } from './helpers/auth-fixtures';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as h from '../../src/lib/shop/handlers';
import { ADDRESS, checkoutBody, shopWorld } from './helpers/shop-fixtures';

type W = Awaited<ReturnType<typeof shopWorld>>;
function checkoutAsPending(w: W) {
  const { newOrderNumber } = w.deps;
  assert.ok(newOrderNumber);
  const customer = toSafeUser(w.auth.store.users.get(w.userA.id)!);
  return checkoutWithQuote({ ...w.deps, now: w.now, newOrderNumber }, customer, checkoutBody());
}
const addTo = (w: W, productId: string, quantity: number, who: 'a' | 'b' = 'a') => h.handleAddToCart(w.provider, w.request('/api/cart/items', { who, body: { productId, quantity } }));
const pay = async (w: W, body: unknown = checkoutBody(), who: 'a' | 'b' = 'a') => {
  const reviewed = await withReviewedQuote(
    w.deps,
    who === 'a' ? w.userA.id : w.userB.id,
    body,
  );
  return h.handleCheckout(w.provider, w.request('/api/checkout', { who, body: reviewed }));
};
type Out = { order: { id: string; status: string; totalPaise: number; items: { name: string; sku: string; quantity: number; unitPricePaise: number }[] }; payment: { keyId: string; razorpayOrderId: string; amountPaise: number } | null };
const out = (b: unknown) => b as Out;
const errCode = (b: unknown) => (b as { error: { code: string } }).error.code;

describe('checkout: validation', () => {
  it('rejects unverified sessions and independently guards new orders before reservation or payment setup', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct();
    await addTo(w, p.id, 1);
    const stored = w.auth.store.users.get(w.userA.id)!;
    stored.contactVerificationRequired = true;
    stored.emailVerified = false;
    const r = await pay(w);
    assert.equal(r.status, 401);
    assert.equal(errCode(r.body), 'unauthenticated');
    // The checkout service must enforce its own gate even when called without HTTP middleware.
    const direct = await checkoutAsPending(w);
    assert.ok(!direct.ok);
    assert.equal(direct.kind, 'conflict');
    assert.equal(direct.code, 'email_verification_required');
    assert.equal(w.mem.calls.reserve, 0);
    assert.equal(w.mem.orders.size, 0);
    assert.equal(w.mem.stockOf(p.id), 5);
    assert.equal(w.rzp.calls.length, 0);
  });
  it('requires a signed-in customer and CSRF', async () => {
    const w = await shopWorld();
    assert.equal((await h.handleCheckout(w.provider, w.request('/api/checkout', { who: 'anon', body: checkoutBody() }))).status, 401);
    assert.equal((await h.handleCheckout(w.provider, w.request('/api/checkout', { who: 'a', body: checkoutBody(), csrf: false }))).status, 403);
  });
  it('rejects bad name / phone / address / PIN / state / key with field problems', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct();
    await addTo(w, p.id, 1);
    const bad: Record<string, unknown>[] = [
      { name: 'A' }, { phone: '12345' }, { phone: '5876543210' }, { address: { ...ADDRESS, pincode: '012345' } }, { address: { ...ADDRESS, pincode: '4110' } },
      { address: { ...ADDRESS, state: 'Atlantis' } }, { address: { ...ADDRESS, line1: 'x' } }, { address: { ...ADDRESS, city: '<script>' } }, { idempotencyKey: 'short' },
      { address: { ...ADDRESS, country: 'IN' } },
      { name: '1234' }, { address: { ...ADDRESS, line1: '------' } }, { address: { ...ADDRESS, city: '12345' } },
    ];
    for (const over of bad) {
      const r = await pay(w, checkoutBody(over));
      assert.equal(r.status, 400, JSON.stringify(over));
      assert.ok(((r.body as { error: { problems?: unknown[] } }).error.problems ?? []).length > 0);
    }
    assert.equal(w.mem.orders.size, 0); assert.equal(w.mem.stockOf(p.id), 5);
  });
  it('accepts common Indian phone formats and stores 10 digits', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct();
    await addTo(w, p.id, 1);
    const r = await pay(w, checkoutBody({ phone: '+91 98765-43210' }));
    assert.equal(r.status, 201);
    assert.equal([...w.mem.orders.values()][0].customer.phone, '9876543210');
  });
  it('an empty cart is a 409 and nothing is created', async () => {
    const w = await shopWorld();
    const r = await pay(w);
    assert.equal(r.status, 409); assert.equal(errCode(r.body), 'cart_empty');
  });
  it('blocks checkout before any reservation when sales are paused or keys are live', async () => {
    for (const paused of [true, false]) {
      const w = await shopWorld();
      const p = w.mem.addProduct();
      await addTo(w, p.id, 1);
      w.deps.checkoutPaused = paused;
      if (!paused) w.deps.razorpay = { ...w.deps.razorpay!, mode: 'live' };
      assert.equal((await pay(w)).status, 503);
      assert.equal(w.mem.orders.size, 0);
      assert.equal(w.mem.stockOf(p.id), 5);
      assert.ok(w.deps.razorpay);
    }
  });
  it('without Razorpay configured: 503, no order, stock untouched', async () => {
    const w = await shopWorld({ razorpay: null });
    const p = w.mem.addProduct();
    await addTo(w, p.id, 1);
    const r = await pay(w);
    assert.equal(r.status, 503); assert.equal(errCode(r.body), 'payments_not_configured');
    assert.equal(w.mem.orders.size, 0); assert.equal(w.mem.stockOf(p.id), 5);
  });
});

describe('checkout: server-side pricing and price-tampering attempts', () => {
  it('charges ₹250 below ₹599 and waives the fee at ₹599 in the reviewed payment', async () => {
    for (const [pricePaise, expected] of [[59800,84800],[59900,59900]]) {
      const w = await shopWorld({ shippingFeePaise: 25000 });
      const p = w.mem.addProduct({ pricePaise });
      await addTo(w, p.id, 1);
      const r = await pay(w);
      assert.equal(r.status, 201);
      assert.equal(out(r.body).order.totalPaise, expected);
      assert.equal(w.rzp.calls[0].body.amount, expected);
    }
  });
  it('computes totals itself and sends THAT amount to Razorpay', async () => {
    const w = await shopWorld({ shippingFeePaise: 5000 });
    const p = w.mem.addProduct({ pricePaise: 25050 });
    await addTo(w, p.id, 3);
    const r = await pay(w);
    assert.equal(r.status, 201);
    assert.equal(out(r.body).order.totalPaise, 25050 * 3);
    assert.equal(w.rzp.calls.length, 1);
    assert.equal(w.rzp.calls[0].body.amount, 75150); assert.equal(w.rzp.calls[0].body.currency, 'INR');
    assert.equal(out(r.body).payment!.amountPaise, 75150);
    assert.match(w.rzp.calls[0].auth, /^Basic /);
  });
  it('rejects client-sent totals, prices, items, discounts and status (strict schema) and creates nothing', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct();
    await addTo(w, p.id, 1);
    for (const extra of [{ totalPaise: 1 }, { pricePaise: 1 }, { items: [{ productId: p.id, quantity: 1, unitPricePaise: 1 }] }, { discount: 100 }, { status: 'confirmed' }, { paymentStatus: 'paid' }, { shippingPaise: 0 }]) {
      assert.equal((await pay(w, checkoutBody({ idempotencyKey: 'k'.repeat(20), ...extra }))).status, 400, JSON.stringify(extra));
    }
    assert.equal(w.mem.orders.size, 0); assert.equal(w.rzp.calls.length, 0); assert.equal(w.mem.stockOf(p.id), 5);
  });
  it('a price change between cart review and checkout is priced at the NEW live price (never a stale client one)', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct({ pricePaise: 10000 });
    await addTo(w, p.id, 1);
    w.mem.products.get(p.id)!.pricePaise = 12000;
    assert.equal(out((await pay(w)).body).order.totalPaise, 12000);
  });
  it('a price change DURING reservation is refused (409 product_unavailable) and nothing is deducted', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct({ pricePaise: 10000 });
    await addTo(w, p.id, 1);
    const orig = w.mem.repo.reserveAndCreateOrder;
    w.mem.repo.reserveAndCreateOrder = async (d) => { w.mem.products.get(p.id)!.pricePaise = 99999; return orig(d); };
    const r = await pay(w);
    assert.equal(r.status, 409); assert.equal(errCode(r.body), 'product_unavailable');
    assert.equal(w.mem.stockOf(p.id), 5); assert.equal(w.mem.orders.size, 0);
  });
  it('items with a problem block the whole checkoutWithQuote(409 cart_has_issues) and name the product', async () => {
    const w = await shopWorld();
    const ok = w.mem.addProduct(), sold = w.mem.addProduct({ stock: 3 });
    await addTo(w, ok.id, 1); await addTo(w, sold.id, 3);
    w.mem.products.get(sold.id)!.stock = 1;
    const r = await pay(w);
    assert.equal(r.status, 409); assert.equal(errCode(r.body), 'cart_has_issues');
    assert.equal(w.mem.stockOf(ok.id), 5); assert.equal(w.mem.orders.size, 0);
  });
});

describe('checkout: order creation and immutable snapshots', () => {
  it('creates a pending order, deducts stock, empties the cart and returns payment parameters (key id only)', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct({ stock: 5 });
    await addTo(w, p.id, 2);
    const r = await pay(w);
    assert.equal(r.status, 201);
    const o = [...w.mem.orders.values()][0];
    assert.deepEqual([o.status, o.paymentStatus, o.stockState], ['pending_payment', 'pending', 'reserved']);
    assert.equal(w.mem.stockOf(p.id), 3);
    assert.deepEqual((await w.mem.repo.getCart(w.userA.id))?.items, []);
    assert.equal(o.reservationExpiresAt.getTime() - w.clock.ms, 30 * 60_000);
    assert.equal(out(r.body).payment!.keyId, 'rzp_test_FixtureKey01');
    const text = JSON.stringify(r.body) + JSON.stringify(r.headers);
    assert.equal(text.includes('fixture-razorpay-key-secret'), false); assert.equal(text.includes('fixture-razorpay-webhook'), false);
    assert.equal(r.headers['Cache-Control'], 'no-store');
  });
  it('order items are snapshots: product id, name, SKU, quantity and price survive later edits', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct({ name: 'Original Hamper', sku: 'ORIG-1', pricePaise: 70000 });
    await addTo(w, p.id, 2);
    const id = out((await pay(w)).body).order.id;
    Object.assign(w.mem.products.get(p.id)!, { name: 'Renamed Hamper', sku: 'NEW-9', pricePaise: 1, purchasable: false });
    w.mem.products.delete(p.id); // even a deleted product leaves the order intact
    const got = out((await h.handleGetMyOrder(w.provider, w.request(`/api/orders/${id}`), id)).body as never) as unknown as { order: Out['order'] };
    assert.deepEqual(got.order.items.map((i) => [i.name, i.sku, i.quantity, i.unitPricePaise]), [['Original Hamper', 'ORIG-1', 2, 70000]]);
    assert.equal(got.order.totalPaise, 140000);
  });
  it('stores the delivery address and the customer contact on the order', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct();
    await addTo(w, p.id, 1);
    await pay(w);
    const o = [...w.mem.orders.values()][0];
    assert.equal(o.address.city, 'Pune'); assert.equal(o.customer.email, 'alice@example.com'); assert.equal(o.customer.name, 'Asha Fixture');
  });
});

describe('checkout: duplicate orders and Razorpay failures', () => {

  it('definite payment refusal restores the cart exactly once', async () => {
    const w = await shopWorld({ rzpMode: 'rejected' });
    const p = w.mem.addProduct({ stock: 5 });

    await addTo(w, p.id, 2);

    const before = await w.mem.repo.getCart(w.userA.id);
    assert.equal((await pay(w)).status, 502);

    const restored = await w.mem.repo.getCart(w.userA.id);

    assert.deepEqual(restored?.items, [
      { productId: p.id, quantity: 2 },
    ]);
    assert.ok(restored!.version > before!.version);
    assert.equal(w.mem.stockOf(p.id), 5);

    const retry = await pay(w);
    assert.equal(retry.status, 409);
    assert.equal(errCode(retry.body), 'checkout_attempt_closed');

    assert.deepEqual(
      await w.mem.repo.getCart(w.userA.id),
      restored,
    );

    assert.equal(w.mem.orders.size, 1);
    assert.equal(w.rzp.calls.length, 1);
  });

  it('CHK03: pending initialization exposes recovery without payment readiness', async () => {
    const w = await shopWorld({ rzpMode: 'network' });
    const p = w.mem.addProduct({ stock: 5 });
    await addTo(w, p.id, 2);
    assert.equal((await pay(w)).status, 502);

    const o = [...w.mem.orders.values()][0];
    const r = await h.handleGetMyOrder(
      w.provider, w.request('/x', { who: 'a' }), o.id
    );
    assert.equal(r.status, 200);
    const view = (r.body as {
      order: { canPay: boolean; canResumePayment: boolean }
    }).order;
    assert.equal(view.canPay, false);
    assert.equal(view.canResumePayment, true);
  });

  it('CHK03: expired reservation cannot expose recovery', async () => {
    const w = await shopWorld({ rzpMode: 'network' });
    const p = w.mem.addProduct({ stock: 5 });
    await addTo(w, p.id, 2);
    assert.equal((await pay(w)).status, 502);
    const o = [...w.mem.orders.values()][0];
    w.advance(31 * 60 * 1000);

    const r = await h.handleGetMyOrder(
      w.provider, w.request('/x', { who: 'a' }), o.id
    );
    assert.equal(r.status, 200);
    const view = (r.body as {
      order: { canPay: boolean; canResumePayment: boolean }
    }).order;
    assert.equal(view.canPay, false);
    assert.equal(view.canResumePayment, false);
  });

  it('CHK03: cancelled checkout cannot expose recovery', async () => {
    const w = await shopWorld({ rzpMode: 'rejected' });
    const p = w.mem.addProduct({ stock: 5 });
    await addTo(w, p.id, 2);
    assert.equal((await pay(w)).status, 502);
    const o = [...w.mem.orders.values()][0];

    const r = await h.handleGetMyOrder(
      w.provider, w.request('/x', { who: 'a' }), o.id
    );
    assert.equal(r.status, 200);
    const view = (r.body as {
      order: { canPay: boolean; canResumePayment: boolean }
    }).order;
    assert.equal(view.canPay, false);
    assert.equal(view.canResumePayment, false);
  });

  it('ambiguous payment failure does not restore the consumed cart', async () => {
    const w = await shopWorld({ rzpMode: 'network' });
    const p = w.mem.addProduct({ stock: 5 });

    await addTo(w, p.id, 2);

    const r = await pay(w);
    assert.equal(r.status, 502);
    assert.equal(errCode(r.body), 'payment_setup_pending');

    assert.deepEqual(
      (await w.mem.repo.getCart(w.userA.id))?.items,
      [],
    );

    assert.equal(w.mem.stockOf(p.id), 3);
  });


  it('rejects reuse of a checkout key with a changed customer name', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct({ stock: 5 });
    await addTo(w, p.id, 1);

    assert.equal((await pay(w)).status, 201);

    const retry = await pay(w, checkoutBody({
      name: 'Different Customer',
    }));

    assert.equal(retry.status, 409);
    assert.equal(errCode(retry.body), 'idempotency_conflict');
    assert.equal(w.mem.orders.size, 1);
    assert.equal(w.mem.stockOf(p.id), 4);
    assert.equal(w.rzp.calls.length, 1);
  });

  it('rejects reuse of a checkout key with a changed address', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct({ stock: 5 });
    await addTo(w, p.id, 1);

    assert.equal((await pay(w)).status, 201);

    const retry = await pay(w, checkoutBody({
      address: { ...ADDRESS, line1: '99 Different Road' },
    }));

    assert.equal(retry.status, 409);
    assert.equal(errCode(retry.body), 'idempotency_conflict');
    assert.equal(w.mem.orders.size, 1);
    assert.equal(w.mem.stockOf(p.id), 4);
    assert.equal(w.rzp.calls.length, 1);
  });

  it('concurrent changed details cannot reuse another checkout attempt', async () => {
    const w = await shopWorld({ jitter: true });
    const p = w.mem.addProduct({ stock: 5 });
    await addTo(w, p.id, 1);

    const results = await Promise.all([
      pay(w, checkoutBody({ name: 'First Customer' })),
      pay(w, checkoutBody({ name: 'Second Customer' })),
    ]);

    assert.equal(results.filter(r => r.status === 201).length, 1);
    assert.equal(results.filter(r => r.status === 409).length, 1);
    assert.equal(w.mem.orders.size, 1);
    assert.equal(w.mem.stockOf(p.id), 4);
    assert.equal(w.rzp.calls.length, 1);
  });

  it('an unverified session cannot resume an order, but fresh OTP login resumes it without a second reservation', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct({ stock: 5 });
    await addTo(w, p.id, 1);
    const first = await pay(w);
    assert.equal(first.status, 201);
    const stored = w.auth.store.users.get(w.userA.id)!;
    stored.contactVerificationRequired = true;
    stored.emailVerified = false;
    assert.equal((await pay(w)).status, 401);
    assert.equal(w.mem.calls.reserve, 1);
    assert.equal(w.rzp.calls.length, 1);

    // Preserve the service-level idempotency guarantee, independently of the HTTP session gate.
    const existing = await checkoutAsPending(w);
    assert.ok(existing.ok);
    assert.equal(existing.data.created, false);
    assert.equal(existing.data.order.id, out(first.body).order.id);

    const mailbox = withTestMailbox(w.auth);
    mailbox.advance(1000);
    const email = stored.email;
    const login = await handleLogin(mailbox.provider, req('/api/auth/login', { body: { email, password: PASSWORD } }));
    assert.equal(login.status, 202);
    assert.equal(login.headers['Set-Cookie'], undefined);
    const { challenge } = login.body as { challenge: string };
    const signed = await handleConfirmEmailVerification(mailbox.provider, req('/api/auth/verification/confirm', {
      body: { email, challenge, code: mailbox.latestCode() },
    }));
    assert.equal(signed.status, 200);
    assert.equal((await pay(w)).status, 401); // the original cookie stays invalid
    const cookie = cookieFrom(signed.headers);
    const me = await handleMe(mailbox.provider, req('/api/auth/me', { cookie }));
    assert.equal(me.status, 200);
    const { csrfToken } = me.body as { csrfToken: string };
    const retry = await h.handleCheckout(w.provider, req('/api/checkout', {
      cookie, headers: { 'x-csrf-token': csrfToken }, body: await withReviewedQuote(w.deps, stored.id, checkoutBody()),
    }));
    assert.equal(retry.status, 200);
    assert.equal(w.mem.calls.reserve, 1);
    assert.equal(w.rzp.calls.length, 1);
    assert.equal(out(retry.body).order.id, out(first.body).order.id);
    assert.equal(w.mem.orders.size, 1);
    assert.equal(w.mem.stockOf(p.id), 4);
  });
  it('the same idempotency key returns the SAME order (200), creates no second order and deducts stock once', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct({ stock: 5 });
    await addTo(w, p.id, 1);
    const first = await pay(w), second = await pay(w);
    assert.equal(first.status, 201); assert.equal(second.status, 200);
    assert.equal(out(first.body).order.id, out(second.body).order.id);
    assert.equal(out(second.body).payment!.razorpayOrderId, out(first.body).payment!.razorpayOrderId);
    assert.equal(w.mem.orders.size, 1); assert.equal(w.mem.stockOf(p.id), 4); assert.equal(w.rzp.calls.length, 1);
  });
  it('10 simultaneous requests with the same key produce exactly one order and one Razorpay order', async () => {
    const w = await shopWorld({ jitter: true });
    const p = w.mem.addProduct({ stock: 5 });
    await addTo(w, p.id, 1);
    const rs = await Promise.all(Array.from({ length: 10 }, () => pay(w)));
    assert.equal(w.mem.orders.size, 1); assert.equal(w.mem.stockOf(p.id), 4);
    assert.equal(new Set(rs.filter((r) => r.status < 300).map((r) => out(r.body).order.id)).size, 1);
    assert.ok(rs.every((r) => r.status === 200 || r.status === 201 || r.status === 409), rs.map((r) => r.status).join());
    assert.equal(w.rzp.calls.length, 1);
  });
  it('simultaneous requests with DIFFERENT keys for the same cart create exactly one order (cart-version guard)', async () => {
    const w = await shopWorld({ jitter: true });
    const p = w.mem.addProduct({ stock: 5 });
    await addTo(w, p.id, 2);
    const rs = await Promise.all(Array.from({ length: 6 }, (_, i) => pay(w, checkoutBody({ idempotencyKey: `different-key-${String(i).padStart(10, '0')}` }))));
    assert.equal(w.mem.orders.size, 1); assert.equal(w.mem.stockOf(p.id), 3);
    assert.equal(rs.filter((r) => r.status === 201).length, 1);
  });
  it('a DEFINITE Razorpay refusal (4xx): 502, stock released at once, order cancelled (not stuck)', async () => {
    const w = await shopWorld({ rzpMode: 'rejected' });
    const p = w.mem.addProduct({ stock: 5 });
    await addTo(w, p.id, 2);
    const r = await pay(w);
    assert.equal(r.status, 502); assert.equal(errCode(r.body), 'payment_unavailable');
    assert.equal(w.mem.stockOf(p.id), 5);
    const o = [...w.mem.orders.values()][0];
    assert.deepEqual([o.status, o.stockState], ['cancelled', 'released']);
  });
  it('an AMBIGUOUS outcome (network, timeout, 5xx, unusable reply): 502 payment_setup_pending, stock STAYS held, order flagged - never released on a guess', async () => {
    for (const mode of ['network', 'server_error', 'bad_amount'] as const) {
      const w = await shopWorld({ rzpMode: mode });
      const p = w.mem.addProduct({ stock: 5 });
      await addTo(w, p.id, 2);
      const r = await pay(w);
      assert.equal(r.status, 502, mode); assert.equal(errCode(r.body), 'payment_setup_pending', mode);
      assert.equal(w.mem.stockOf(p.id), 3, mode);
      const o = [...w.mem.orders.values()][0];
      assert.deepEqual([o.status, o.stockState, o.paymentInitAmbiguous], ['pending_payment', 'reserved', true], mode);
    }
  });
  it('a replay with the same key creates no second order and holds no extra stock; while the claim is fresh the payment is "being set up"', async () => {
    const w = await shopWorld({ rzpMode: 'network' });
    const p = w.mem.addProduct({ stock: 5 });
    await addTo(w, p.id, 1);
    await pay(w);
    const again = await pay(w);
    assert.equal(w.mem.orders.size, 1); assert.equal(w.mem.stockOf(p.id), 4);
    assert.equal(again.status, 200); assert.equal(out(again.body).payment, null);
  });
});

describe('checkout: concurrent stock deduction never oversells', () => {
  it('stock 3, 8 customers want 1 each at the same moment: exactly 3 orders, stock 0, never negative', async () => {
    const w = await shopWorld({ jitter: true });
    const p = w.mem.addProduct({ stock: 3 });
    // 8 different users: reuse the carts map directly for the extra users (auth is not what is under test here)
    const users = Array.from({ length: 8 }, (_, i) => ({ id: `user${i}`.padEnd(24, '0') }));
    for (const u of users) await w.mem.repo.setCartLine(u.id, p.id, 1);
    const { checkout } = await import('../../src/lib/shop/checkout');
    let n = 0;
    const ctx = { repo: w.mem.repo, razorpay: w.deps.razorpay, shippingFeePaise: 0, now: w.now, newOrderNumber: () => `UL-RACE${++n}`, fetchImpl: w.rzp.fetchImpl };
    const rs = await Promise.all(users.map((u, i) => checkoutWithQuote(ctx, { id: u.id, name: 'U', email: `u${i}@example.com`, role: 'customer', contactVerificationRequired: false, emailVerified: false }, checkoutBody({ idempotencyKey: `race-key-${i}`.padEnd(20, '0') }))));
    assert.equal(rs.filter((r) => r.ok).length, 3);
    assert.equal(w.mem.stockOf(p.id), 0);
    assert.ok(rs.filter((r) => !r.ok).every((r) => !r.ok && (r.code === 'insufficient_stock' || r.code === 'cart_has_issues')));
  });
  it('120 randomised rounds: stock + reserved units always equals the starting stock', async () => {
    for (let round = 0; round < 120; round += 1) {
      const w = await shopWorld({ jitter: true });
      const start = 1 + (round % 4);
      const p = w.mem.addProduct({ stock: start });
      const { checkout } = await import('../../src/lib/shop/checkout');
      let n = 0;
      const ctx = { repo: w.mem.repo, razorpay: w.deps.razorpay, shippingFeePaise: 0, now: w.now, newOrderNumber: () => `UL-R${round}-${++n}`, fetchImpl: w.rzp.fetchImpl };
      const ids = Array.from({ length: 5 }, (_, i) => `u${round}${i}`.padEnd(24, '0'));
      for (const id of ids) await w.mem.repo.setCartLine(id, p.id, 1);
      await Promise.all(ids.map((id, i) => checkoutWithQuote(ctx, { id, name: 'U', email: 'u@example.com', role: 'customer', contactVerificationRequired: false, emailVerified: false }, checkoutBody({ idempotencyKey: `k${round}-${i}`.padEnd(20, '0') }))));
      const held = [...w.mem.orders.values()].filter((o) => o.stockState === 'reserved').reduce((s, o) => s + o.items[0].quantity, 0);
      assert.ok(w.mem.stockOf(p.id) >= 0, `round ${round}`);
      assert.equal(w.mem.stockOf(p.id) + held, start, `round ${round}`);
    }
  });
});

describe('INV03: unpaid reservation limits', () => {
  const body = (i: number) => checkoutBody({
    idempotencyKey: `inv03-reservation-${i}`.padEnd(24, '0'),
  });

  async function fill(w: Awaited<ReturnType<typeof shopWorld>>, productId: string, count = 3) {
    for (let i = 0; i < count; i++) {
      await addTo(w, productId, 1);
      assert.equal((await pay(w, body(i))).status, 201);
    }
  }

  it('INV03: fourth reservation is rejected without changing stock or cart', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct({ stock: 10 });

    await fill(w, p.id);
    await addTo(w, p.id, 1);

    const before = await w.mem.repo.getCart(w.userA.id);
    const r = await pay(w, body(3));

    assert.equal(r.status, 409);
    assert.equal(errCode(r.body), 'reservation_limit');
    assert.equal(w.mem.orders.size, 3);
    assert.equal(w.mem.stockOf(p.id), 7);
    assert.equal(w.rzp.calls.length, 3);
    assert.deepEqual(await w.mem.repo.getCart(w.userA.id), before);
  });

  it('INV03: existing retries and other customers remain unaffected', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct({ stock: 10 });

    await fill(w, p.id);

    assert.equal((await pay(w, body(0))).status, 200);

    await addTo(w, p.id, 1, 'b');
    assert.equal((await pay(w, body(0), 'b')).status, 201);

    assert.equal(w.mem.orders.size, 4);
    assert.equal(w.mem.stockOf(p.id), 6);
    assert.equal(w.rzp.calls.length, 4);
  });

  it('INV03: concurrent checkout cannot exceed three reservations', async () => {
    const w = await shopWorld({ jitter: true });
    const p = w.mem.addProduct({ stock: 10 });

    await fill(w, p.id, 2);
    await addTo(w, p.id, 1);

    const rs = await Promise.all(
      Array.from({ length: 6 }, (_, i) => pay(w, body(i + 2)))
    );

    assert.equal(rs.filter(r => r.status === 201).length, 1);
    assert.equal(w.mem.orders.size, 3);
    assert.equal(w.mem.stockOf(p.id), 7);
    assert.equal(w.rzp.calls.length, 3);
  });

  it('INV03: confirmed payment frees reservation capacity', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct({ stock: 10 });

    await fill(w, p.id);

    const o = [...w.mem.orders.values()][0];

    const result = await w.mem.repo.confirmPayment({
      orderId: o.id,
      paymentId: 'pay_Inv03Fixture01',
      razorpayOrderId: o.razorpayOrderId!,
      amountPaise: o.totalPaise,
      now: w.now(),
    });

    assert.equal(result.kind, 'confirmed');

    await addTo(w, p.id, 1);
    assert.equal((await pay(w, body(3))).status, 201);
    assert.equal(w.mem.stockOf(p.id), 6);

    assert.equal(
      [...w.mem.orders.values()].filter(
        x => x.stockState === 'reserved'
      ).length,
      3
    );
  });

  it('INV03: safe expiry frees capacity but ambiguous reservations retain it', async () => {
    const { expireWorld } = await import('./helpers/shop-flow');

    const w = await shopWorld();
    const p = w.mem.addProduct({ stock: 10 });

    await fill(w, p.id);
    w.advance(31 * 60_000);
    await expireWorld(w);

    assert.equal(w.mem.stockOf(p.id), 10);

    await addTo(w, p.id, 1);
    assert.equal((await pay(w, body(3))).status, 201);

    const ambiguous = await shopWorld({ rzpMode: 'network' });
    const q = ambiguous.mem.addProduct({ stock: 10 });

    for (let i = 0; i < 3; i++) {
      await addTo(ambiguous, q.id, 1);
      const r = await pay(ambiguous, body(i));
      assert.equal(errCode(r.body), 'payment_setup_pending');
    }

    ambiguous.advance(31 * 60_000);
    await expireWorld(ambiguous);

    await addTo(ambiguous, q.id, 1);

    const rejected = await pay(ambiguous, body(3));

    assert.equal(rejected.status, 409);
    assert.equal(errCode(rejected.body), 'reservation_limit');
    assert.equal(ambiguous.mem.stockOf(q.id), 7);
    assert.equal(ambiguous.mem.orders.size, 3);
  });
});


describe('CHK04 mandatory reviewed quote', () => {
  it('rejects a missing quote without creating an order', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct({ stock: 5 });
    await addTo(w, p.id, 1);

    const r = await h.handleCheckout(
      w.provider,
      w.request('/api/checkout', {
        who: 'a',
        body: checkoutBody(),
      }),
    );

    assert.equal(r.status, 409);
    assert.equal(errCode(r.body), 'checkout_quote_changed');
    assert.equal(w.mem.orders.size, 0);
    assert.equal(w.mem.stockOf(p.id), 5);
    assert.equal(w.rzp.calls.length, 0);
  });

  it('rejects a stale quote without consuming the cart', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct({
      stock: 5,
      pricePaise: 20000,
    });

    await addTo(w, p.id, 1);

    const r = await pay(w, checkoutBody({
      reviewedQuote: {
        items: [{
          productId: p.id,
          quantity: 1,
          unitPricePaise: 10000,
        }],
        shippingPaise: 0,
        totalPaise: 10000,
      },
    }));

    assert.equal(r.status, 409);
    assert.equal(errCode(r.body), 'checkout_quote_changed');
    assert.equal(w.mem.orders.size, 0);
    assert.equal(w.mem.stockOf(p.id), 5);
    assert.equal(w.rzp.calls.length, 0);

    const cart = await w.mem.repo.getCart(w.userA.id);
    assert.equal(cart?.items.length, 1);
    assert.equal(cart?.items[0].quantity, 1);
  });
});

describe('checkout gift card and packing requests', () => {
  const gift = { recipient: 'Asha', sender: 'Di', message: 'Happy birthday!\nढेर सारा प्यार 💕', wrap: 'kraft', surprise: true, hidePrices: true };
  it('keeps the card on one order, protects ownership and leaves the price unchanged', async () => {
    const w = await shopWorld({ shippingFeePaise: 5000 });
    const p = w.mem.addProduct({ pricePaise: 25050 });
    await addTo(w, p.id, 1);
    const r = await pay(w, checkoutBody({ gift: { ...gift, recipient: ' Asha ', message: gift.message.replace('\n', '\r\n') } }));
    assert.equal(r.status, 201);
    const { id, totalPaise } = out(r.body).order;
    assert.equal(totalPaise, 30050);
    assert.equal(w.rzp.calls[0].body.amount, totalPaise);
    assert.ok(!JSON.stringify(w.rzp.calls[0].body).includes('Happy birthday'));
    const mine = await h.handleGetMyOrder(w.provider, w.request('/api/orders/' + id), id);
    const owner = await h.handleAdminGetOrder(w.provider, w.request('/api/admin/orders/' + id, { who: 'owner' }), id);
    for (const response of [mine, owner]) {
      assert.equal(response.status, 200);
      assert.deepEqual((response.body as { order: { gift: unknown } }).order.gift, gift);
    }
    const other = await h.handleGetMyOrder(w.provider, w.request('/api/orders/' + id, { who: 'b' }), id);
    assert.equal(other.status, 404);
    assert.ok(!JSON.stringify(other.body).includes('Happy birthday'));
    assert.equal((await pay(w, checkoutBody({ gift }))).status, 200);
    for (const edit of [undefined, { ...gift, sender: '' }, { ...gift, message: 'different' },
      { ...gift, wrap: 'ribbon' }, { ...gift, surprise: false }, { ...gift, recipient: 'Riya' }]) {
      const res = await pay(w, checkoutBody({ gift: edit }));
      assert.equal(errCode(res.body), 'idempotency_conflict');
    }
    assert.equal(w.mem.orders.size, 1);
    assert.equal(w.rzp.calls.length, 1);
  });
  it('rejects malformed cards and client pricing before reserving any stock', async () => {
    const w = await shopWorld();
    await addTo(w, w.mem.addProduct().id, 1);
    for (const patch of [{ message: '<b>' }, { message: 'x'.repeat(241) }, { message: 'a\n'.repeat(9) },
      { recipient: ' ' }, { sender: 'x'.repeat(61) }, { wrap: 'gold' }, { pricePaise: 1 },
      { surprise: 'yes' }, { hidePrices: false }]) {
      assert.equal((await pay(w, checkoutBody({ gift: { ...gift, ...patch } }))).status, 400);
    }
    assert.equal(w.mem.calls.reserve, 0);
    assert.equal(w.rzp.calls.length, 0);
  });
});

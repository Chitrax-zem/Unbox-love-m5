import assert from 'node:assert/strict';
import { it } from 'node:test';
import { calculateOffer, couponCommand, expires, type Campaign } from '../../src/lib/shop/coupons';
import { handleAddToCart, handleCheckout, handleManageCoupon, handleQuoteCoupon } from '../../src/lib/shop/handlers';
import { checkoutBody, shopWorld } from './helpers/shop-fixtures';
import { reviewedQuoteFor } from './helpers/shop-quote';
import type { CheckoutQuote } from '../../src/lib/shop/checkout-quote';

const offer: Campaign = { code: 'GIFT10', active: true, kind: 'percent', value: 10, through: '2099-01-01', minimumPaise: 0, firstOnly: false, limit: 2 };
const t = { subtotalPaise: 12999, shippingPaise: 5000, totalPaise: 17999 };
const now = new Date('2026-12-26T18:29:59.999Z');

it('rounds down in paise, caps discounts at merchandise and never charges negative or sub-rupee totals', () => {
  const a = calculateOffer(offer, t, now, 1);
  assert.ok(a.ok);
  assert.equal(a.totals.totalPaise, 16700);
  const fixed = { ...offer, kind: 'fixed' as const, value: 20000 };
  const b = calculateOffer(fixed, t, now, 0);
  assert.ok(b.ok);
  assert.equal(b.totals.totalPaise, 5000);
  const free = { ...offer, kind: 'delivery' as const, value: 0 };
  const c = calculateOffer(free, t, now, 0);
  assert.ok(c.ok);
  assert.equal(c.totals.totalPaise, 12999);
  assert.equal(c.coupon.shippingOffPaise, 5000);
  assert.equal(calculateOffer(free, c.totals, now, 0).ok, false);
  assert.equal(calculateOffer(fixed, c.totals, now, 0).ok, false);
});

it('enforces the inclusive India expiry day, minimum before delivery, first order, pause and use limit', () => {
  const last = { ...offer, through: '2026-12-26' };
  assert.equal(expires(last.through), now.getTime() + 1);
  assert.ok(calculateOffer(last, t, now, 0).ok);
  assert.ok(!calculateOffer(last, t, new Date(now.getTime()+1), 0).ok);
  for (const changes of [{ minimumPaise: 13000 }, { firstOnly: true }, { active: false }, { limit: 1 }]) {
    assert.ok(!calculateOffer({ ...offer, ...changes }, t, now, 1).ok);
  }
});

it('validates owner terms, rejects duplicate fields and malformed dates', () => {
  const { active, ...terms } = offer;
  for (const change of [{ active }, { through: '2027-02-29' }, { value: 101 }, { value: 1.5 }, { limit: 0 }, { code: '<x>' }, { kind: 'delivery' }]) {
    assert.ok(!couponCommand.safeParse({ action: 'create', ...terms, ...change }).success);
  }
});

it('guards management and quoting, binds reviewed amounts to payment and preserves retry pricing', async () => {
  const w = await shopWorld({ shippingFeePaise: 5000 });
  const p = w.mem.addProduct({ pricePaise: 12999 });
  let active = true;
  w.deps.repo.coupons = {
    manage: async input => { if (input.action === 'toggle') active = input.active; return true; },
    quote: async (_, code, totals, date) => calculateOffer(code === offer.code ? { ...offer, active } : null, totals, date, 0),
  };
  const admin = (who: 'a' | 'owner', csrf = true, enabled = false) => handleManageCoupon(w.provider,
    w.request('/api/admin/coupons', { who, csrf, body: { action: 'toggle', code: offer.code, active: enabled } }));
  assert.equal((await admin('a')).status, 403);
  assert.equal((await admin('owner', false)).status, 403);
  await handleAddToCart(w.provider, w.request('/api/cart/items', { body: { productId: p.id, quantity: 1 } }));
  const raw = await reviewedQuoteFor(w.deps, w.userA.id);
  const quote = (reviewedQuote: CheckoutQuote, csrf = true) => handleQuoteCoupon(w.provider, w.request('/api/checkout/coupon', {
    csrf, body: { code: ' gift10 ', reviewedQuote },
  }));
  assert.equal((await quote(raw, false)).status, 403);
  assert.equal((await quote({ ...raw, totalPaise: 1 })).status, 409);
  const result = await quote(raw);
  assert.equal(result.status, 200);
  const reviewed = result.body as CheckoutQuote;
  assert.equal(reviewed.couponCode, 'GIFT10');
  const pay = (reviewedQuote: CheckoutQuote, couponCode = offer.code) => handleCheckout(w.provider,
    w.request('/api/checkout', { body: checkoutBody({ reviewedQuote, couponCode }) }));
  assert.equal((await pay({ ...reviewed, productOffPaise: 1300, totalPaise: 16699 })).status, 409);
  assert.equal((await admin('owner')).status, 200);
  assert.equal((await pay(reviewed)).status, 409);
  await admin('owner', true, true);
  const r = await pay(reviewed);
  assert.equal(r.status, 201);
  const output = r.body as { payment: { amountPaise: number }; order: { coupon: { code: string } } };
  assert.equal(output.payment.amountPaise, 16700);
  assert.equal(output.order.coupon.code, 'GIFT10');
  await admin('owner');
  assert.equal((await pay(reviewed)).status, 200);
  assert.equal((await pay(reviewed, 'OTHER')).status, 409);
});

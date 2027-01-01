import { totalsOf, type PricedLine } from '../../src/lib/shop/pricing';
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { shippingResponse, storeReadiness } from '../../src/lib/shop/readiness';
import { checkoutPaused, resolveRazorpay } from '../../src/lib/shop/env';

const sample = {
  RAZORPAY_KEY_ID: 'rzp_test_OnlyFixture',
  RAZORPAY_KEY_SECRET: 'fixture-only-123456789',
  RAZORPAY_WEBHOOK_SECRET: 'fixture-hook-123456789',
  CRON_SECRET: 'fixture-only-123456789-abcdefghijk',
};

it('only publishes public shipping rules and never sends settings or secrets', async () => {
  for (const [raw, expected] of [[undefined, 25000], [' ', 25000], ['0', 0], ['5050', 5050],
    ['499.99', null], ['-1', null], ['1000001', null]] as const) {
    const r = shippingResponse({ ...sample, SHIPPING_FEE_PAISE: raw });
    assert.equal(r.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(await r.json(), { feePaise: expected, freeFromPaise: 59900 });
  }
});

it('distinguishes standard shipping from free shipping and reports settings without credentials', () => {
  assert.match(storeReadiness({}).shipping, /₹250.*₹599/);
  assert.match(storeReadiness({ SHIPPING_FEE_PAISE: '0' }).shipping, /Free shipping/);
  assert.match(storeReadiness({ SHIPPING_FEE_PAISE: '-1' }).shipping, /Invalid/);
  const report = storeReadiness({ ...sample, SHIPPING_FEE_PAISE: '5050', NETLIFY: 'true' });
  assert.match(report.shipping, /₹50.50/);
  assert.match(report.database, /Preview/);
  assert.match(report.expiry, /configured/);
  assert.match(report.payments, /Test settings present/);
  for (const value of Object.values(sample)) assert.equal(JSON.stringify(report).includes(value), false);
});

it('rejects live credentials on every preview database even with the override enabled', () => {
  for (const target of [{ NETLIFY: '' }, { SITE_ID: 'example' }, { SITE_NAME: 'fixture' },
    { CONTEXT: 'deploy-preview' }, { CONTEXT: 'branch-deploy' }, { VERCEL_ENV: 'preview' }]) {
    const live = { ...sample, ...target, RAZORPAY_KEY_ID: 'rzp_live_FixtureOnly', RAZORPAY_ALLOW_LIVE_MODE: 'true' };
    assert.equal(resolveRazorpay(live).config, null);
    assert.match(storeReadiness(live).payments, /Live key detected/);
    assert.equal(resolveRazorpay({ ...sample, ...target }).config?.mode, 'test');
  }
});


it('waives shipping from ₹599 including the boundary and excludes unavailable items', () => {
  const line = (n:number, issue:PricedLine['issue']=null) => ({lineTotalPaise:n,issue} as PricedLine);
  for (const [subtotal, fee] of [[59899,25000],[59900,0],[59901,0]]) {
    assert.deepEqual(totalsOf([line(subtotal),line(5000,'unavailable')],25000),
      {subtotalPaise:subtotal,shippingPaise:fee,totalPaise:subtotal+fee});
  }
  assert.equal(totalsOf([line(29950),line(29950)],25000).shippingPaise,0);
  assert.equal(totalsOf([],25000).totalPaise,0);
});

it('reports the actual order mail opt-in without claiming delivery', () => {
  for (const value of [undefined, 'false', '1', 'TRUE'])
    assert.match(storeReadiness({ ORDER_EMAILS_ENABLED: value }).orderEmails, /^Disabled/);
  assert.match(storeReadiness({ ORDER_EMAILS_ENABLED: 'true' }).orderEmails, /^Enabled.*test inbox/);
});

it('isolates missing and malformed payment fields without echoing their contents', () => {
  const settings = { ...sample, RAZORPAY_KEY_SECRET: 'short-private', RAZORPAY_WEBHOOK_SECRET: ' ' };
  const result = storeReadiness(settings);
  assert.match(result.payments, /test key secret \(invalid\), webhook secret \(missing\)/);
  assert.doesNotMatch(result.payments, /key ID/);
  assert.doesNotMatch(JSON.stringify(result), /short-private|OnlyFixture|fixture-only/);
  assert.match(storeReadiness({}).payments, /test key ID \(missing\)/);
});

it('keeps expiry credentials separate from evidence of a scheduled run', () => {
  assert.match(storeReadiness({}).expiry, /missing/);
  assert.match(storeReadiness({ CRON_SECRET: 'short' }).expiry, /Invalid/);
  assert.match(storeReadiness({ ...sample, NETLIFY: 'true' }).expiry, /do not run automatically/);
  assert.match(storeReadiness(sample).expiry, /Verify scheduled runs separately/);
});

it('labels production configuration without claiming that a live checkout works', () => {
  const target = {
    ...sample, SITE_ID: '04542e10-2a8e-4a3c-8279-413d53e1d66d', SITE_NAME: 'unbox-love-production',
    NODE_ENV: 'production', CONTEXT: 'production', UNBOX_PRODUCTION_DB: 'true',
    MONGODB_DB_NAME: 'unbox_love', MONGODB_URI: 'mongodb+srv://cluster0.cs55qvs.mongodb.net/',
  };
  const report = storeReadiness(target);
  assert.equal(report.environment, 'Production');
  assert.match(report.payments, /Test settings present/);
  const live = { ...target, RAZORPAY_KEY_ID: 'rzp_live_OnlyFixture' };
  assert.match(storeReadiness(live).payments, /Server configuration blocks/);
  const allowed = storeReadiness({ ...live, RAZORPAY_ALLOW_LIVE_MODE: 'true' });
  assert.match(allowed.payments, /Checkout is blocked/);
  assert.doesNotMatch(JSON.stringify(allowed), /OnlyFixture|mongodb\+srv|fixture-only/);
});

it('does not label a misconfigured production target as a safe preview', () => {
  const bad = storeReadiness({ UNBOX_PRODUCTION_DB: 'true', CONTEXT: 'deploy-preview' });
  assert.equal(bad.environment, 'Configuration blocked');
  assert.match(bad.database, /requires the designated/);
  assert.equal(storeReadiness({ CONTEXT: 'deploy-preview' }).environment, 'Preview only');
});

it('blocks production sandbox purchases and treats malformed pause settings as paused', () => {
  assert.equal(checkoutPaused({ NETLIFY: 'true', CONTEXT: 'deploy-preview' }), false);
  for (const flag of ['true', '', 'False', '0']) assert.equal(checkoutPaused({ UNBOX_CHECKOUT_PAUSED: flag }), true);
  assert.equal(checkoutPaused({ SITE_NAME: 'unbox-love-production', UNBOX_CHECKOUT_PAUSED: 'false' }), true);
  assert.match(storeReadiness({ ...sample, UNBOX_PRODUCTION_DB: 'true' }).payments, /Checkout is blocked/);
});

import assert from 'node:assert/strict';
import { it } from 'node:test';
import { shippingResponse, storeReadiness } from '../../src/lib/shop/readiness';
import { resolveRazorpay } from '../../src/lib/shop/env';

const sample = {
  RAZORPAY_KEY_ID: 'rzp_test_OnlyFixture',
  RAZORPAY_KEY_SECRET: 'fixture-only-123456789',
  RAZORPAY_WEBHOOK_SECRET: 'fixture-hook-123456789',
  CRON_SECRET: 'fixture-only-123456789-abcdefghijk',
};

it('only publishes explicit valid fees and never sends settings or secrets', async () => {
  for (const [raw, expected] of [[undefined, null], [' ', null], ['0', 0], ['5050', 5050],
    ['499.99', null], ['-1', null], ['1000001', null]] as const) {
    const r = shippingResponse({ ...sample, SHIPPING_FEE_PAISE: raw });
    assert.equal(r.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(await r.json(), { feePaise: expected });
  }
});

it('distinguishes default zero from free shipping and reports settings without credentials', () => {
  assert.match(storeReadiness({}).shipping, /No fee set/);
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

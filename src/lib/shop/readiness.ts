import { FREE_SHIPPING_MIN_PAISE } from './constants';
import { formatPaise } from '../admin/rupees';
import { usesPreviewDatabase } from '../db-target';
import { parseCronSecret, parseShippingFee, resolveRazorpay } from './env';

type Settings = Record<string, string | undefined>;

export function shippingResponse(source: Settings) {
  const fee = parseShippingFee(source);
  return Response.json({ feePaise: fee.ok ? fee.paise : null, freeFromPaise: FREE_SHIPPING_MIN_PAISE }, {
    headers: { 'Cache-Control': 'no-store' },
  });
}

// Return fixed labels and the public price. Do not serialize environment or provider objects.
export function storeReadiness(source: Settings) {
  const fee = parseShippingFee(source);
  const payment = resolveRazorpay(source);
  const preview = usesPreviewDatabase(source);
  const shipping = !fee.ok ? 'Invalid fee. Correct the setting before checkout.'
    : fee.paise === 0 ? 'Free shipping explicitly configured.' : formatPaise(fee.paise) + ' per order. Free from ' + formatPaise(FREE_SHIPPING_MIN_PAISE) + ' before discounts.';
  const labels = {
    RAZORPAY_KEY_ID: 'test key ID',
    RAZORPAY_KEY_SECRET: 'test key secret',
    RAZORPAY_WEBHOOK_SECRET: 'webhook secret',
  };
  const invalid = new Set(payment.problems.map(problem => problem.name));
  const fixes = Object.entries(labels).filter(([key]) => invalid.has(key)).map(([key, label]) =>
    label + (source[key]?.trim() ? ' (invalid)' : ' (missing)'));
  const payments = payment.config?.mode === 'test' ? 'Test settings present. Verify a sandbox payment and webhook.'
    : source.RAZORPAY_KEY_ID?.trim().startsWith('rzp_live_') ? 'Live key detected. This storefront requires test keys.'
    : 'Test payments unavailable. Check ' + (fixes.join(', ') || 'test settings') + '.';
  const cron = parseCronSecret(source);
  const expiry = !cron.ok
    ? (source.CRON_SECRET?.trim() ? 'Invalid expiry secret. Use at least 32 characters.' : 'Expiry secret missing.')
    : preview
      ? 'Secret configured. Netlify schedules do not run automatically on Deploy Previews. Verify a separate trigger.'
      : 'Secret configured. Verify scheduled runs separately.';
  return {
    shipping, payments, expiry,
    orderEmails: source.ORDER_EMAILS_ENABLED === 'true' ? 'Enabled. Verify delivery in a test inbox.' : 'Disabled. Paid orders will not trigger email updates.',
    database: preview ? 'Preview database selected. Keep test records separate.' : 'Check database target before launch.',
  };
}

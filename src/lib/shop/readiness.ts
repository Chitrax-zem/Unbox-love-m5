import { formatPaise } from '../admin/rupees';
import { usesPreviewDatabase } from '../db-target';
import { parseCronSecret, parseShippingFee, resolveRazorpay } from './env';

type Settings = Record<string, string | undefined>;

// Only the standard fee is public. A missing setting is not a free shipping promise.
export function shippingResponse(source: Settings) {
  const fee = parseShippingFee(source);
  const explicit = !!source.SHIPPING_FEE_PAISE?.trim();
  return Response.json({ feePaise: fee.ok && explicit ? fee.paise : null }, {
    headers: { 'Cache-Control': 'no-store' },
  });
}

// Return fixed labels and the public price. Do not serialize environment or provider objects.
export function storeReadiness(source: Settings) {
  const fee = parseShippingFee(source);
  const payment = resolveRazorpay(source);
  const preview = usesPreviewDatabase(source);
  const shipping = !fee.ok ? 'Invalid fee. Correct the setting before checkout.'
    : !source.SHIPPING_FEE_PAISE?.trim() ? 'No fee set. Checkout defaults to ₹0. Confirm before launch.'
    : fee.paise === 0 ? 'Free shipping explicitly configured.' : formatPaise(fee.paise) + ' per order before discounts.';
  const payments = payment.config?.mode === 'test' ? 'Test settings present. Verify a sandbox payment and webhook.'
    : source.RAZORPAY_KEY_ID?.trim().startsWith('rzp_live_') ? 'Live key detected. This storefront requires test keys.'
    : 'Test payments unavailable. Check the key pair and webhook secret.';
  return {
    shipping, payments,
    database: preview ? 'Preview database selected. Keep test records separate.' : 'Check database target before launch.',
    expiry: parseCronSecret(source).ok ? 'Secret configured. Verify scheduled runs separately.'
      : 'Expiry endpoint secret missing or invalid. Check stock release.',
  };
}

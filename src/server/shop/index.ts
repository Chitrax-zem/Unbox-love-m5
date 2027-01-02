import 'server-only';
import { after } from 'next/server';
import { usesPreviewDatabase } from '@/lib/db-target';
import { withOrderNotifications } from '@/lib/shop/order-notifications';
import { serverOtpEmail } from '../auth/otp-email';
import { getEnv } from '../env';
import { checkoutPaused, parseCronSecret, parseShippingFee, resolveRazorpay } from '@/lib/shop/env';
import type { ShopDeps } from '@/lib/shop/types';
import { getAuthDeps } from '../auth';
import { connectDB } from '../db';
import { Cart } from '../models/cart';
import { Order } from '../models/order';
import { PaymentEvent } from '../models/payment-event';
import { PaymentIssue } from '../models/payment-issue';
import { findMissingShopIndexes } from './indexes';
import { mongoShopRepo } from './mongo-repo';

let indexCheck: Promise<void> | null = null;

async function verifyIndexesOnce(): Promise<void> {
  if (process.env.NODE_ENV !== 'production') await Promise.all([Cart.init(), Order.init(), PaymentEvent.init(), PaymentIssue.init()]); // dev: wait for autoIndex
  const missing = await findMissingShopIndexes();
  if (missing.length) {
    console.error('[shop] required database indexes are missing:', missing.join(', '), '- run: npm run db:indexes');
    throw new Error('shop indexes missing');
  }
}

async function ensureShopIndexes(): Promise<void> {
  // Share the connection promise with auth. A failed check must be retried.
  indexCheck ??= connectDB().then(verifyIndexesOnce).catch(error => {
    indexCheck = null;
    throw error;
  });
  await indexCheck;
}

/**
 * Dependencies for cart / checkout / orders / payments / expiry: the EXISTING auth dependencies, the shop repository and the
 * optional Razorpay / cron settings. Throws (=> a generic 503) when auth or the database is unusable, the indexes are missing, or
 * SHIPPING_FEE_PAISE is invalid. Missing Razorpay / CRON_SECRET settings are NOT an error here: those endpoints answer "not configured".
 */
export async function getShopDeps(): Promise<ShopDeps> {
  // Both checks must finish before any handler receives the repository.
  const [auth] = await Promise.all([getAuthDeps(), ensureShopIndexes()]);
  const ship = parseShippingFee(process.env);
  if (!ship.ok) { console.error('[shop] configuration problem:', ship.problems.map((p) => `${p.name} ${p.reason}`).join('; ')); throw new Error('shipping fee invalid'); }
  const rzp = resolveRazorpay(process.env);
  if (!rzp.config) console.warn('[shop] payments not configured:', rzp.problems.map((p) => `${p.name} ${p.reason}`).join('; ')); // names + fixed reasons only, never values
  const cron = parseCronSecret(process.env);
  let repo = mongoShopRepo;
  // Separate opt-in per deploy context. Use the same transport rules as verification,
  // but separate diagnostics and no new credentials. Never log a customer's details.
  if (process.env.ORDER_EMAILS_ENABLED === 'true') {
    const report = (label: string) => console.info('[order-email]', label);
    const email = serverOtpEmail(process.env, usesPreviewDatabase(getEnv()), report);
    if (!email) report('unconfigured');
    repo = withOrderNotifications(mongoShopRepo, email, work => after(work), report);
  }
  return { auth, repo, checkoutPaused: checkoutPaused(process.env), razorpay: rzp.config, cronSecret: cron.ok ? cron.secret : null, shippingFeePaise: ship.paise };
}

/** For the expiry CLI script: needs only the database and the shop repo (no auth, no Razorpay). */
export async function getExpiryRepo() {
  await connectDB();
  return mongoShopRepo;
}

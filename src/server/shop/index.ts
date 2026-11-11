import 'server-only';
import { parseCronSecret, parseShippingFee, resolveRazorpay } from '@/lib/shop/env';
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

/**
 * Dependencies for cart / checkout / orders / payments / expiry: the EXISTING auth dependencies, the shop repository and the
 * optional Razorpay / cron settings. Throws (=> a generic 503) when auth or the database is unusable, the indexes are missing, or
 * SHIPPING_FEE_PAISE is invalid. Missing Razorpay / CRON_SECRET settings are NOT an error here: those endpoints answer "not configured".
 */
export async function getShopDeps(): Promise<ShopDeps> {
  const auth = await getAuthDeps();
  await connectDB();
  indexCheck ??= verifyIndexesOnce().catch((e) => { indexCheck = null; throw e; });
  await indexCheck;
  const ship = parseShippingFee(process.env);
  if (!ship.ok) { console.error('[shop] configuration problem:', ship.problems.map((p) => `${p.name} ${p.reason}`).join('; ')); throw new Error('shipping fee invalid'); }
  const rzp = resolveRazorpay(process.env);
  if (!rzp.config) console.error('[shop] payments not configured:', rzp.problems.map((p) => `${p.name} ${p.reason}`).join('; ')); // names + fixed reasons only, never values
  const cron = parseCronSecret(process.env);
  return { auth, repo: mongoShopRepo, razorpay: rzp.config, cronSecret: cron.ok ? cron.secret : null, shippingFeePaise: ship.paise };
}

/** For the expiry CLI script: needs only the database and the shop repo (no auth, no Razorpay). */
export async function getExpiryRepo() {
  await connectDB();
  return mongoShopRepo;
}

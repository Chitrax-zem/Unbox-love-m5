/**
 * npm run db:indexes — creates the catalogue, auth and shop indexes (unique slug/SKU, unique order idempotency key and number matter!).
 * Needed in production because the app runs with autoIndex off. It only CREATES indexes; it never
 * drops anything and never touches documents. Prints no connection details.
 */
import { loadEnvConfig } from '@next/env';
import mongoose from 'mongoose';
import { parseEnv } from '../src/lib/env-schema';
import { Cart } from '../src/server/models/cart';
import { Category } from '../src/server/models/category';
import { Order } from '../src/server/models/order';
import { PaymentEvent } from '../src/server/models/payment-event';
import { PaymentIssue } from '../src/server/models/payment-issue';
import { Product } from '../src/server/models/product';
import { RateLimitCounter } from '../src/server/models/rate-limit';
import { Session } from '../src/server/models/session';
import { User } from '../src/server/models/user';

loadEnvConfig(process.cwd());
const env = parseEnv(process.env);
if (!env.ok) {
  for (const p of env.problems) console.error(`PROBLEM: ${p.name} ${p.reason}`);
  process.exit(1);
}

const cfg = env.env; // narrowed above; copied so the function below sees the validated type

async function main() {
  try {
    await mongoose.connect(cfg.MONGODB_URI, { dbName: cfg.MONGODB_DB_NAME, serverSelectionTimeoutMS: 8000 });
    await Promise.all([
      Category.createIndexes(), Product.createIndexes(),
      User.createIndexes(), Session.createIndexes(), RateLimitCounter.createIndexes(),
      Cart.createIndexes(), Order.createIndexes(), PaymentEvent.createIndexes(), PaymentIssue.createIndexes(),
    ]);
    console.log('Indexes ensured for: categories, products, users, sessions, rate limits, carts, orders, payment events, payment issues (database ' + cfg.MONGODB_DB_NAME + ')');
  } catch (err) {
    const e = err as { name?: string; code?: string | number };
    console.error('Index creation failed:', e?.name ?? 'Error', e?.code ?? '');
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

main();

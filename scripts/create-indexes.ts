/**
 * Creates application indexes on the isolated Preview database.
 * Run explicitly with: npm run db:indexes -- --preview
 * Never falls back to Production credentials.
 */
import { loadEnvConfig } from '@next/env';
import mongoose from 'mongoose';
import { parseEnv } from '../src/lib/env-schema';
import { resolveMongoTarget } from '../src/lib/db-target';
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

if (!process.argv.includes('--preview')) {
  console.error('Refusing to run. Explicit --preview argument is required.');
  process.exit(1);
}

const env = parseEnv({
  ...process.env,
  VERCEL_ENV: 'preview',
});

if (!env.ok) {
  for (const p of env.problems) {
    console.error(`PROBLEM: ${p.name} ${p.reason}`);
  }
  process.exit(1);
}

const target = resolveMongoTarget(env.env);

async function main() {
  try {
    await mongoose.connect(target.uri, {
      dbName: target.dbName,
      serverSelectionTimeoutMS: 8000,
      autoIndex: false,
    });

    await Promise.all([
      Category.createIndexes(),
      Product.createIndexes(),
      User.createIndexes(),
      Session.createIndexes(),
      RateLimitCounter.createIndexes(),
      Cart.createIndexes(),
      Order.createIndexes(),
      PaymentEvent.createIndexes(),
      PaymentIssue.createIndexes(),
    ]);

    console.log(`Preview indexes ensured for database: ${target.dbName}`);
  } catch (err) {
    const e = err as { name?: string; code?: string | number };
    console.error('Index creation failed:', e?.name ?? 'Error', e?.code ?? '');
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

main();

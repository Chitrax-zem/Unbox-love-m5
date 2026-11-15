/**
 * npm run worker:expire â€” releases the stock held by unpaid orders whose 30-minute reservation has passed.
 *
 * This is the production-grade way to run the expiry job WITHOUT an HTTP endpoint: it connects to MongoDB
 * directly and calls the same idempotent core as /api/cron/expire-reservations. It is safe to run any number of
 * times, concurrently, and alongside the HTTP endpoint (each order is released at most once; paid orders are never touched).
 *
 *   npm run worker:expire                 one pass, then exit (use from Task Scheduler / cron / a scheduled container job)
 *   npm run worker:expire -- --watch 60   keep running, one pass every 60 s (use under PM2 / systemd / a long-running container)
 *
 * Prints counts only (never connection details or secrets). Exit code 1 if any order failed to release.
 */
import { loadEnvConfig } from '@next/env';
import mongoose from 'mongoose';
import { parseEnv } from '../src/lib/env-schema';
import { resolveMongoTarget } from '../src/lib/db-target';
import { parseRazorpayEnv } from '../src/lib/shop/env';
import { runExpiry } from '../src/lib/shop/expiry';
import { expiryReconciler } from '../src/lib/shop/reconcile';
import { mongoShopRepo } from '../src/server/shop/mongo-repo';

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
  for (const p of env.problems) console.error(`PROBLEM: ${p.name} ${p.reason}`);
  process.exit(1);
}
const target = resolveMongoTarget(env.env);
// With Razorpay configured, orders whose payment-order creation timed out are reconciled with Razorpay before their stock is released.
// Without it such orders are simply kept (deferred) - never released on a guess.
const rzp = parseRazorpayEnv(process.env);

const argv = process.argv.slice(2);
const watchIdx = argv.indexOf('--watch');
const watchSec = watchIdx >= 0 ? Number(argv[watchIdx + 1] ?? '60') : 0;
if (watchIdx >= 0 && !(Number.isInteger(watchSec) && watchSec >= 10 && watchSec <= 3600)) {
  console.error('--watch needs a whole number of seconds between 10 and 3600');
  process.exit(1);
}

let stopping = false;
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => { stopping = true; });

async function pass(): Promise<boolean> {
  const started = new Date();
  try {
    const r = await runExpiry(mongoShopRepo, started, { reconcile: rzp.ok ? expiryReconciler({ repo: mongoShopRepo, razorpay: rzp.config, now: () => new Date() }) : undefined });
    console.log(`${started.toISOString()} expiry pass: scanned=${r.scanned} released=${r.released} alreadyHandled=${r.alreadyHandled} notDue=${r.notDue} errors=${r.errors} deferred=${r.deferred} truncated=${r.truncated}`);
    return r.errors === 0;
  } catch (err) {
    const e = err as { name?: string; code?: string | number };
    console.error(`${started.toISOString()} expiry pass failed:`, e?.name ?? 'Error', e?.code ?? ''); // never the message
    return false;
  }
}

async function main() {
  let ok = true;
  try {
    await mongoose.connect(target.uri, { dbName: target.dbName, serverSelectionTimeoutMS: 8000, autoIndex: false });
    do {
      ok = (await pass()) && ok;
      if (!watchSec) break;
      for (let waited = 0; waited < watchSec && !stopping; waited += 1) await new Promise((r) => setTimeout(r, 1000));
    } while (!stopping);
  } catch (err) {
    const e = err as { name?: string; code?: string | number };
    console.error('Could not run the expiry worker:', e?.name ?? 'Error', e?.code ?? '');
    ok = false;
  } finally {
    await mongoose.disconnect();
  }
  process.exitCode = ok ? 0 : 1;
}

main();


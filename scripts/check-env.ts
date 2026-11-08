/**
 * npm run check:env — tells you whether the environment is valid, WITHOUT printing any value.
 * Loads .env / .env.local the same way Next.js does, then runs the app's own validation.
 * Safe to paste the output anywhere: it contains only variable names and fixed reasons.
 */
import { loadEnvConfig } from '@next/env';
import { parseCloudinaryEnv } from '../src/lib/admin/cloudinary';
import { parseEnv } from '../src/lib/env-schema';
import { parseCronSecret, parseRazorpayEnv, parseShippingFee } from '../src/lib/shop/env';

const loaded = loadEnvConfig(process.cwd());
console.log('env files loaded:', loaded.loadedEnvFiles.length ? loaded.loadedEnvFiles.map((f) => f.path).join(', ') : '(none — create .env.local from .env.example)');

const r = parseEnv(process.env);
if (r.ok) {
  console.log('OK: environment is valid (MONGODB_URI shape, MONGODB_DB_NAME).');
} else {
  for (const p of r.problems) console.log(`PROBLEM: ${p.name} ${p.reason}`);
  process.exitCode = 1;
}

// Cloudinary is OPTIONAL for the app to run (uploads then answer "not configured"), so this is a notice, not a failure.
const c = parseCloudinaryEnv(process.env);
if (c.ok) console.log('OK: Cloudinary image uploads are configured (cloud name, API key, API secret).');
else for (const p of c.problems) console.log(`NOTICE: ${p.name} ${p.reason} — image uploads stay disabled until it is set`);

// Milestone 5. Razorpay and CRON_SECRET are optional for the app to start (checkout / the expiry endpoint then answer "not configured"),
// so these are notices. An invalid SHIPPING_FEE_PAISE is a real problem: the shop refuses to start with a wrong fee.
const z = parseRazorpayEnv(process.env);
if (z.ok) console.log(`OK: Razorpay is configured in ${z.config.mode.toUpperCase()} mode (key id, key secret, webhook secret).${z.config.mode === 'live' ? ' NOTICE: live keys - real money moves.' : ''}`);
else for (const p of z.problems) console.log(`NOTICE: ${p.name} ${p.reason} - online payment stays disabled until it is set`);
const cron = parseCronSecret(process.env);
if (cron.ok) console.log('OK: CRON_SECRET is set (the expiry endpoint is protected). Make sure a scheduler calls it, or run npm run worker:expire.');
else for (const p of cron.problems) console.log(`NOTICE: ${p.name} ${p.reason} - the expiry HTTP endpoint stays disabled (npm run worker:expire does not need it)`);
const ship = parseShippingFee(process.env);
if (ship.ok) console.log(`OK: SHIPPING_FEE_PAISE = ${ship.paise}`);
else { for (const p of ship.problems) console.log(`PROBLEM: ${p.name} ${p.reason}`); process.exitCode = 1; }

/**
 * Guards `.env.example` against drift and against real secrets being committed to it.
 * Run from the project root:  npm run test:unit
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { authEnvSchema, parseAuthEnv } from '../../src/lib/auth/env';
import { cloudinaryEnvSchema, parseCloudinaryEnv } from '../../src/lib/admin/cloudinary';
import { envSchema, parseEnv } from '../../src/lib/env-schema';
import { parseCronSecret, parseRazorpayEnv, parseShippingFee, razorpayEnvSchema } from '../../src/lib/shop/env';

const text = readFileSync(join(process.cwd(), '.env.example'), 'utf8');

/** KEY=value lines that are NOT commented out (i.e. variables the app reads today). */
function activeVars(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line.trim());
    if (m) out[m[1]] = m[2];
  }
  return out;
}

describe('.env.example', () => {
  it('lists the application settings and excludes platform and preview-only fields', () => {
    const managed = new Set(['NODE_ENV', 'PREVIEW_MONGODB_URI', 'VERCEL_ENV', 'NETLIFY', 'NETLIFY_DEV', 'CONTEXT', 'SITE_ID', 'SITE_NAME']);
    // A local copy of the template must never opt into the production database.
    managed.add('UNBOX_PRODUCTION_DB');
    assert.equal(Object.hasOwn(activeVars(), 'UNBOX_PRODUCTION_DB'), false);
    const schemaKeys = [...Object.keys(envSchema.shape), ...Object.keys(authEnvSchema.shape), ...Object.keys(cloudinaryEnvSchema.shape), ...Object.keys(razorpayEnvSchema.shape), 'CRON_SECRET', 'SHIPPING_FEE_PAISE'].filter((k) => !managed.has(k)).sort();
    assert.deepEqual(Object.keys(activeVars()).sort(), schemaKeys);
  });

  it('contains only placeholders — no real connection string or credentials', () => {
    const uri = activeVars().MONGODB_URI;
    assert.match(uri, /<[^>]+>/, 'MONGODB_URI must still contain <placeholders>');
    // user:password@ that is NOT a <placeholder>
    assert.equal(/mongodb(\+srv)?:\/\/[^<\s:@]+:[^<\s@]+@/.test(text), false, 'credentials found in .env.example');
  });

  it('uses the plain KEY=value form: no quotes, no spaces, a real URI scheme', () => {
    // Messages state the rule only — they never include the value.
    for (const [name, value] of Object.entries(activeVars())) {
      assert.equal(/["'\s]/.test(value), false, `${name} in .env.example must not contain quotes or spaces`);
    }
    const uri = activeVars().MONGODB_URI;
    assert.equal(/["'\s]/.test(uri), false, 'MONGODB_URI in .env.example must not contain quotes or spaces');
    assert.match(uri, /^mongodb(\+srv)?:\/\//, 'MONGODB_URI in .env.example must start with mongodb:// or mongodb+srv://');
  });

  it('is rejected as-is, and ONLY because MONGODB_URI still contains placeholders', () => {
    const r = parseEnv({ ...activeVars() });
    assert.equal(r.ok, false, 'the untouched example must not be accepted');
    if (!r.ok) {
      assert.deepEqual(r.problems, [
        { name: 'MONGODB_URI', reason: 'still contains a <placeholder> — replace it with the real value' },
      ]);
    }
  });

  it('auth settings: the untouched example is rejected ONLY because AUTH_SECRET is still a placeholder', () => {
    const r = parseAuthEnv({ ...activeVars() });
    assert.equal(r.ok, false);
    if (!r.ok) assert.deepEqual(r.problems, [{ name: 'AUTH_SECRET', reason: 'still contains a <placeholder> — replace it with a generated secret' }]);
  });

  it('is accepted once every <placeholder> is replaced with a valid synthetic value', () => {
    const synthetic: Record<string, string> = {
      'db-user': 'fakeuser',
      'db-password': 'fakepass',
      'cluster-host': 'cluster.example.net',
      'generate-a-48-byte-random-secret': 'fixture-secret-0123456789-abcdefghijklmnopqrstuvwxyz',
      'cloud-name': 'demo-cloud',
      'api-key': '123456789012345',
      'api-secret': 'fixture-api-secret-abcdefghij',
      'rzp_test_key-id': 'rzp_test_FixtureKey01',
      'key-secret': 'fixture-razorpay-key-secret-0123',
      'webhook-secret': 'fixture-razorpay-webhook-secret-01',
      'generate-a-long-random-cron-secret-32-chars-min': 'fixture-cron-secret-0123456789-abcdefghij',
    };
    const filled = Object.fromEntries(
      Object.entries(activeVars()).map(([k, v]) => [k, v.replace(/<([^>]+)>/g, (_m, name: string) => synthetic[name] ?? 'x')]),
    );
    assert.equal(/[<>]/.test(filled.MONGODB_URI), false, 'a placeholder was left unreplaced');
    const r = parseEnv(filled);
    assert.equal(r.ok, true, r.ok ? '' : 'rejected: ' + r.problems.map((p) => `${p.name} ${p.reason}`).join('; '));
    const a = parseAuthEnv(filled);
    assert.equal(a.ok, true, a.ok ? '' : 'rejected: ' + a.problems.map((p) => `${p.name} ${p.reason}`).join('; '));
    const c = parseCloudinaryEnv(filled);
    assert.equal(c.ok, true, c.ok ? '' : 'rejected: ' + c.problems.map((p) => `${p.name} ${p.reason}`).join('; '));
    const z = parseRazorpayEnv(filled);
    assert.equal(z.ok, true, z.ok ? '' : 'rejected: ' + z.problems.map((p) => `${p.name} ${p.reason}`).join('; '));
    assert.equal(parseCronSecret(filled).ok, true);
    assert.deepEqual(parseShippingFee(filled), { ok: true, paise: 0 });
  });

  it('never defines a secret-looking NEXT_PUBLIC_ variable (those are sent to the browser)', () => {
    assert.equal(/NEXT_PUBLIC_\w*(SECRET|TOKEN|PASSWORD|PRIVATE|KEY)/i.test(text), false);
  });

  it('has no variable that is documented as "planned" but unread: everything left in the file is either active or optional tooling', () => {
    // CLOUDINARY_* left the commented-out list in Milestone 4 and RAZORPAY_* / CRON_SECRET / SHIPPING_FEE_PAISE in Milestone 5, when the code started reading them.
    for (const name of ['OWNER_SETUP_SECRET', 'TRUST_PROXY_HEADERS', 'TEST_MONGODB_URI']) assert.equal(name in activeVars(), false, name + ' must stay commented out');
  });
});

describe('.env.example — authentication variables', () => {
  it('requires AUTH_SECRET and APP_ORIGIN, and keeps optional/one-off secrets commented out', () => {
    const active = activeVars();
    assert.ok('AUTH_SECRET' in active && 'APP_ORIGIN' in active);
    for (const name of ['OWNER_SETUP_SECRET', 'TRUST_PROXY_HEADERS']) {
      assert.ok(text.includes(name), name + ' should be documented');
      assert.equal(name in active, false, name + ' must stay commented out (set it only when needed)');
    }
  });
  it('ships a placeholder, never a usable secret, and no localhost surprise in APP_ORIGIN', () => {
    assert.match(activeVars().AUTH_SECRET, /^<[^>]+>$/);
    assert.equal(activeVars().APP_ORIGIN, 'http://localhost:3000');
  });
});

describe('.env.example — Cloudinary (Milestone 4)', () => {
  it('lists all three variables as placeholders only, and the untouched example is rejected ONLY because of them', () => {
    const active = activeVars();
    for (const name of ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET']) assert.match(active[name], /^<[^>]+>$/, name);
    const r = parseCloudinaryEnv({ ...active });
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.deepEqual(r.problems.map((p) => p.name), ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET']);
      assert.ok(r.problems.every((p) => /placeholder/.test(p.reason)));
    }
  });
  it('no Cloudinary variable is ever exposed through NEXT_PUBLIC_', () => {
    assert.equal(/NEXT_PUBLIC_\w*CLOUDINARY/i.test(text), false);
  });
});

describe('.env.example — payments, expiry job and shipping (Milestone 5)', () => {
  it('Razorpay and the cron secret are placeholders only, and the untouched example is rejected ONLY because of them', () => {
    const active = activeVars();
    for (const name of ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET', 'CRON_SECRET']) assert.match(active[name], /^<[^>]+>$/, name);
    const r = parseRazorpayEnv({ ...active });
    assert.equal(r.ok, false);
    if (!r.ok) assert.deepEqual(r.problems.map((p) => p.name), ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET']);
    const c = parseCronSecret({ ...active });
    assert.equal(c.ok, false);
  });
  it('ships test-mode wording and a free-shipping default', () => {
    assert.match(activeVars().RAZORPAY_KEY_ID, /rzp_test_/);
    assert.equal(activeVars().SHIPPING_FEE_PAISE, '0');
  });
  it('no Razorpay or cron variable is ever exposed through NEXT_PUBLIC_', () => {
    assert.equal(/NEXT_PUBLIC_\w*(RAZORPAY|CRON)/i.test(text), false);
  });
});




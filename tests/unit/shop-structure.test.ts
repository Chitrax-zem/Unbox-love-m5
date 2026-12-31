/**
 * Structural guarantees about the shop code (scans source files; computed inside each test, never at describe time,
 * because a throw there is silently reported as a pass by node:test).
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';

const root = process.cwd();
const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
const norm = (f: string) => relative(root, f).replace(/\\/g, '/');
const read = (f: string) => readFileSync(f, 'utf8');
const api = (...p: string[]) => join(root, 'src', 'app', 'api', ...p);
const routes = (dirs: string[]) => dirs.flatMap((d) => walk(api(d))).filter((f) => /route\.ts$/.test(f));

const SHOP_ROUTE_DIRS = ['cart', 'checkout', 'orders', 'payments', 'cron'];

describe('every shop API route is a thin wrapper around a guarded handler', () => {
  it('finds exactly the expected routes', () => {
    const found = [...routes(SHOP_ROUTE_DIRS), ...routes(['admin']).filter((f) => /[\\/]admin[\\/](orders|payment-issues)[\\/]/.test(f))].map(norm).sort();
    assert.deepEqual(found, [
      'src/app/api/admin/orders/[id]/refund/route.ts', 'src/app/api/admin/orders/[id]/restock/route.ts',
      'src/app/api/admin/orders/[id]/route.ts', 'src/app/api/admin/orders/route.ts',
      'src/app/api/admin/payment-issues/[id]/route.ts', 'src/app/api/admin/payment-issues/route.ts',
      'src/app/api/cart/items/[productId]/route.ts', 'src/app/api/cart/items/route.ts', 'src/app/api/cart/route.ts',
      'src/app/api/checkout/coupon/route.ts', 'src/app/api/checkout/route.ts',
      'src/app/api/cron/expire-reservations/route.ts',
      'src/app/api/orders/[id]/payment/route.ts', 'src/app/api/orders/[id]/route.ts', 'src/app/api/orders/route.ts',
      'src/app/api/payments/verify/route.ts', 'src/app/api/payments/webhook/route.ts',
    ]);
  });
  it('each route only delegates (no model / repo / cookie / header access) and every exported method calls a handler', () => {
    const files = [...routes(SHOP_ROUTE_DIRS), ...routes(['admin']).filter((f) => /[\\/]admin[\\/]orders[\\/]/.test(f))];
    assert.ok(files.length > 0);
    for (const f of files) {
      const s = read(f);
      assert.match(s, /from '@\/lib\/shop\/handlers'/, norm(f));
      assert.match(s, /getShopDeps/, norm(f));
      assert.equal(/@\/server\/models|mongo-repo|mongoose|cookies\(|headers\(\)/.test(s), false, norm(f) + ' must not bypass the handlers');
      const exported = [...s.matchAll(/export async function (GET|POST|PATCH|PUT|DELETE)\(/g)].map((m) => m[1]);
      if (norm(f) === 'src/app/api/checkout/coupon/route.ts') {
        assert.deepEqual(exported, ['POST']);
        assert.match(s, /await h\.handleQuoteCoupon\(getShopDeps, request\)/);
        assert.match(read(join(root, 'src/lib/shop/handlers.ts')), /const handleQuoteCoupon = .*=> asUser\(/);
      }
      const calls = [...s.matchAll(/await h\.(handle\w+)\(getShopDeps/g)].length;
      assert.equal(calls, exported.length, `${norm(f)}: every exported method must call a handler`);
      assert.match(s, /force-dynamic/, norm(f));
    }
  });
  it('the owner-only order routes use the owner handlers; customer routes use the user handlers', () => {
    for (const f of routes(['admin']).filter((x) => /[\\/]admin[\\/](orders|payment-issues)[\\/]/.test(x))) assert.match(read(f), /handleAdmin/, norm(f));
    for (const f of routes(['cart', 'checkout', 'orders', 'payments']).filter((x) => !/webhook/.test(x))) assert.equal(/handleAdmin/.test(read(f)), false, norm(f));
  });
  it('every handler goes through exactly one guard (user / owner / webhook signature / cron bearer)', () => {
    const s = read(join(root, 'src', 'lib', 'shop', 'handlers.ts'));
    const exported = [...s.matchAll(/^export (?:const|async function) (handle\w+)/gm)].map((m) => m[1]);
    assert.ok(exported.length >= 14, exported.join());
    for (const name of exported) {
      const start = s.indexOf(`export const ${name}`) >= 0 ? s.indexOf(`export const ${name}`) : s.indexOf(`export async function ${name}`);
      const body = s.slice(start, s.indexOf('\nexport ', start + 10) > 0 ? s.indexOf('\nexport ', start + 10) : s.length);
      const guarded = /\bas(User|Owner)\(/.test(body) || (name === 'handleWebhook' && /verifyWebhookSignature|processWebhook/.test(body)) || (name === 'handleExpireReservations' && /bearerMatches/.test(body));
      assert.ok(guarded, `${name} has no guard`);
    }
  });
});

describe('every customer / owner order PAGE verifies the session on the server before reading data', () => {
  it('customer pages call requireUserPage() first', () => {
    const pages = walk(join(root, 'src', 'app', '(shop)')).filter((f) => /(cart|checkout|orders)[\\/](\[id\][\\/])?page\.tsx$/.test(f));
    assert.deepEqual(pages.map(norm).sort(), ['src/app/(shop)/cart/page.tsx', 'src/app/(shop)/checkout/page.tsx', 'src/app/(shop)/orders/[id]/page.tsx', 'src/app/(shop)/orders/page.tsx']);
    for (const f of pages) {
      const s = read(f);
      const guard = s.indexOf('await requireUserPage(');
      assert.ok(guard > 0, norm(f));
      for (const data of ['viewCart(', 'listMyOrders(', 'getMyOrder(', 'deps.repo', 'getShopDeps']) { const i = s.indexOf(data); assert.ok(i === -1 || i > guard, `${norm(f)}: ${data} before the guard`); }
      assert.match(s, /force-dynamic/, norm(f));
    }
  });
  it('owner order pages call requireOwnerPage() first and deny instead of rendering', () => {
    for (const f of [join(root, 'src/app/admin/(panel)/orders/page.tsx'), join(root, 'src/app/admin/(panel)/orders/[id]/page.tsx')]) {
      const s = read(f);
      const guard = s.indexOf('await requireOwnerPage()');
      assert.ok(guard > 0, norm(f));
      assert.ok(s.indexOf('getShopDeps()') > guard, norm(f));
      assert.match(s, /<Denied/, norm(f));
    }
  });
  it('the order list always uses the session user id, never one from the URL', () => {
    for (const rel of ['src/app/(shop)/orders/page.tsx', 'src/app/(shop)/orders/[id]/page.tsx']) assert.match(read(join(root, rel)), /g\.user\.id/, rel);
  });
});

describe('no secret reaches client code or responses', () => {
  const secretNames = ['RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET', 'CRON_SECRET', 'keySecret', 'webhookSecret', 'process.env'];
  it('client components and browser helpers never mention a secret or read the environment', () => {
    const files = [...walk(join(root, 'src', 'app', '(shop)')), join(root, 'src/app/admin/_components/OrderStatusForm.tsx')].filter((f) => /\.tsx?$/.test(f) && (/^\s*['"]use client['"]/.test(read(f)) || /client\.ts$/.test(f)));
    assert.ok(files.length >= 6);
    for (const f of files) for (const n of secretNames) assert.equal(read(f).includes(n), false, `${norm(f)} mentions ${n}`);
  });
  it('the Razorpay key secret is only used in the Razorpay module and the env parser', () => {
    const users = walk(join(root, 'src')).filter((f) => /\.tsx?$/.test(f) && /keySecret|RAZORPAY_KEY_SECRET/.test(read(f))).map(norm).sort();
    assert.deepEqual(users, ['src/lib/shop/env.ts', 'src/lib/shop/razorpay.ts']);
  });
  it('no NEXT_PUBLIC_ variable is read for Razorpay, cron or shipping', () => {
    for (const f of walk(join(root, 'src')).filter((x) => /\.tsx?$/.test(x))) assert.equal(/NEXT_PUBLIC_\w*(RAZORPAY|CRON|SHIPPING)/i.test(read(f)), false, norm(f));
  });
  it('the cart and order models store no price-derived client input: cart items are ids and quantities only', () => {
    const s = read(join(root, 'src/server/models/cart.ts'));
    assert.equal(/price/i.test(s.replace(/\/\*[\s\S]*?\*\//g, '')), false);
  });
});

describe('caching: customer, payment and cron responses are never publicly cached', () => {
  it('next.config.ts marks every shop page and API as private + no-store + noindex', async () => {
    const mod = (await import(pathToFileURL(join(root, 'next.config.ts')).href)) as { default: { headers?: () => Promise<{ source: string; headers: { key: string; value: string }[] }[]> } };
    const rules = await mod.default.headers!();
    for (const source of ['/cart', '/checkout', '/orders', '/orders/:path*', '/login', '/api/cart/:path*', '/api/checkout', '/api/orders/:path*', '/api/payments/:path*', '/api/cron/:path*', '/admin', '/admin/:path*', '/api/admin/:path*']) {
      const rule = rules.find((x) => x.source === source);
      assert.ok(rule, 'missing header rule for ' + source);
      const cc = rule!.headers.find((x) => x.key === 'Cache-Control')?.value ?? '';
      assert.match(cc, /private/); assert.match(cc, /no-store/);
      assert.match(rule!.headers.find((x) => x.key === 'X-Robots-Tag')?.value ?? '', /noindex/);
    }
  });
});

describe('deletion protection is real, not a placeholder', () => {
  it('the Mongo admin repo looks orders up by items.productId', () => {
    const s = read(join(root, 'src/server/admin/mongo-repo.ts'));
    assert.match(s, /Order\.exists\(\{ 'items\.productId'/);
    assert.equal(/productReferencedByOrders\(\)\s*\{\s*return false/.test(s), false);
  });
});

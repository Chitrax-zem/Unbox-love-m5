/**
 * TEST-ONLY HTTP server for the storefront browser tests (tests/frontend/e2e.py).
 *
 * It serves the real, built storefront files (public/preview, same origin as the API) and routes /api/* to the REAL
 * framework-free handlers in src/lib/** (auth, catalogue, cart, checkout, orders, payments). Only the storage is
 * swapped for the in-memory repositories used by the unit tests, and Razorpay is the unit tests' fake (no network).
 *
 * What this proves: the browser code and the real handlers agree on every request/response contract, the HTTP-only
 * session cookie + CSRF + Origin checks work from a real browser. What it does NOT prove: MongoDB persistence,
 * Next.js route wiring, or Razorpay itself. Those need the real stack (see docs/FRONTEND.md, manual tests).
 */
import { submitGift, type GiftEnquiry } from '../../src/lib/shop/enquiries';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { withTestMailbox } from '../helpers/otp-fixtures';
import { handleConfirmEmailVerification, handleResendEmailVerification, handleLogin, handleLogout, handleMe, handleRegister } from '../../src/lib/auth/handlers';
import { handleGetProduct, handleListCategories, handleListProducts } from '../../src/lib/catalogue/handlers';
import {
  handleAddToCart, handleCheckout, handleGetCart, handleGetMyOrder, handleListMyOrders, handleOrderPayment, handleRemoveFromCart, handleSetCartQuantity, handleVerifyPayment,
} from '../../src/lib/shop/handlers';
import { handleWebhook } from '../../src/lib/shop/handlers';
import { memoryRepo, product } from '../helpers/catalogue-fixtures';
import { RZP, shopWorld } from '../unit/helpers/shop-fixtures';
import { signedCheckout, webhookRequest } from '../unit/helpers/shop-flow';

const PORT = Number(process.env.PORT ?? 4173);
const ROOT = process.env.STATIC_ROOT ?? join(process.cwd(), 'public');
const ORIGIN = `http://localhost:${PORT}`;
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg' };

async function main() {
  const gifts = new Map<string, GiftEnquiry>();
  const world = await shopWorld({ shippingFeePaise: 5000 });
  // Stand-in for a Vercel unique deployment host: APP_ORIGIN is `localhost`, and 127.0.0.1 is the "deployment's own host" (exact match, like deploymentOrigins()).
  world.auth.deps.config.appOrigin = ORIGIN;
  world.auth.deps.config.allowedOrigins = [ORIGIN, `http://127.0.0.1:${PORT}`];
  const seeds = [
    world.mem.addProduct({ name: 'Test Pearl Keychain', slug: 'test-pearl-keychain', pricePaise: 29900, stock: 8 }),
    world.mem.addProduct({ name: 'Test Blossom Hamper', slug: 'test-blossom-hamper', pricePaise: 149900, stock: 2 }),
    world.mem.addProduct({ name: 'Test Sold Out Charm', slug: 'test-sold-out-charm', pricePaise: 9900, stock: 0 }),
  ];
  const catalogue = memoryRepo(seeds.map((p) => product({ id: p.id, slug: p.slug, name: p.name, sku: p.sku, pricePaise: p.pricePaise, stock: p.stock })));
  const shop = world.provider;
  // Advance the fixture clock with the browser so the real resend cooldown can elapse.
  const started = Date.now();
  world.auth.deps.now = () => new Date(world.auth.clock.ms + Date.now() - started);
  const inbox = withTestMailbox(world.auth);
  const auth = inbox.provider;
  const cat = async () => catalogue;

  async function api(req: IncomingMessage, path: string, search: URLSearchParams, body: string | undefined): Promise<{ status: number; body: unknown; headers: Record<string, string> }> {
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
    const request = new Request(ORIGIN + path, { method: req.method, headers, body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body });
    const m = req.method ?? 'GET';
    let x: RegExpMatchArray | null;
    if (path === '/api/enquiries' && m === 'POST') {
      const result = await submitGift(request, auth, {
        async save(row) { if (!gifts.has(row.reference)) gifts.set(row.reference, row); },
      });
      return { status: result.status, body: await result.json(), headers: Object.fromEntries(result.headers) };
    }
    if (path === '/api/auth/register' && m === 'POST') return handleRegister(auth, request);
    if (path === '/api/auth/verification/resend' && m === 'POST') return handleResendEmailVerification(auth, request);
    if (path === '/api/auth/verification/confirm' && m === 'POST') return handleConfirmEmailVerification(auth, request);
    if (path === '/api/auth/login' && m === 'POST') return handleLogin(auth, request);
    if (path === '/api/auth/logout' && m === 'POST') return handleLogout(auth, request);
    if (path === '/api/auth/me' && m === 'GET') return handleMe(auth, request);
    if (path === '/api/categories' && m === 'GET') return handleListCategories(cat);
    if (path === '/api/products' && m === 'GET') return handleListProducts(cat, search);
    if ((x = path.match(/^\/api\/products\/([^/]+)$/)) && m === 'GET') return handleGetProduct(cat, decodeURIComponent(x[1]));
    if (path === '/api/cart' && m === 'GET') return handleGetCart(shop, request);
    if (path === '/api/cart/items' && m === 'POST') return handleAddToCart(shop, request);
    if ((x = path.match(/^\/api\/cart\/items\/([^/]+)$/))) {
      if (m === 'PATCH') return handleSetCartQuantity(shop, request, decodeURIComponent(x[1]));
      if (m === 'DELETE') return handleRemoveFromCart(shop, request, decodeURIComponent(x[1]));
    }
    if (path === '/api/checkout' && m === 'POST') return handleCheckout(shop, request);
    if (path === '/api/orders' && m === 'GET') return handleListMyOrders(shop, request, search);
    if ((x = path.match(/^\/api\/orders\/([^/]+)$/)) && m === 'GET') return handleGetMyOrder(shop, request, decodeURIComponent(x[1]));
    if ((x = path.match(/^\/api\/orders\/([^/]+)\/payment$/)) && m === 'POST') return handleOrderPayment(shop, request, decodeURIComponent(x[1]));
    if (path === '/api/payments/verify' && m === 'POST') return handleVerifyPayment(shop, request);
    return { status: 404, body: { error: { code: 'not_found', message: 'Not found.' } }, headers: {} };
  }

  const handler = async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const url = new URL(req.url ?? '/', ORIGIN);
      if (url.pathname.startsWith('/api/')) {
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(c as Buffer);
        const r = await api(req, url.pathname, url.searchParams, chunks.length ? Buffer.concat(chunks).toString('utf8') : undefined);
        res.writeHead(r.status, { 'content-type': 'application/json', ...r.headers });
        res.end(JSON.stringify(r.body));
        return;
      }
      // Loopback fixture only. The browser test runner reads its fake inbox out of band.
      if (url.pathname === '/__test/inbox' && req.method === 'POST' && req.headers['x-test-mailbox'] === 'local') {
        const message = inbox.messages.at(-1);
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(JSON.stringify(message ? { to: message.to, code: inbox.latestCode() } : {}));
        return;
      }
      if (url.pathname.startsWith('/__test/') && url.pathname !== '/__test/seeds') {
        // TEST-ONLY controls. They stand in for the Razorpay dashboard/network, which cannot run in a sandbox.
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(c as Buffer);
        const b = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
        const out = async (): Promise<unknown> => {
          const order = b.orderId ? await world.mem.repo.findOrder(b.orderId) : null;
          if (url.pathname === '/__test/razorpay-pay') { // what Razorpay Checkout hands the browser after a successful test payment
            const s = signedCheckout(order!, b.paymentId ?? 'pay_E2E' + Math.random().toString(36).slice(2, 10), world as never);
            return { razorpay_order_id: s.razorpayOrderId, razorpay_payment_id: s.razorpayPaymentId, razorpay_signature: s.razorpaySignature };
          }
          if (url.pathname === '/__test/webhook') { // a correctly signed Razorpay webhook delivery
            const w = webhookRequest(world as never, { event: b.event ?? 'payment.captured', paymentId: b.paymentId ?? 'pay_E2EHook0001', rzpOrderId: order!.razorpayOrderId, amount: order!.totalPaise }, { eventId: b.eventId, secret: b.forge ? 'not-the-webhook-secret' : undefined });
            const r = await handleWebhook(shop, w.request);
            return { status: r.status, body: r.body };
          }
          if (url.pathname === '/__test/stock') return { stock: world.mem.stockOf(b.productId) };
          if (url.pathname === '/__test/key') { world.deps.razorpay = b.live ? { ...RZP, keyId: 'rzp_live_FixtureOnly0001' } : RZP; return { ok: true }; }
          return { error: 'unknown' };
        };
        let payload: unknown;
        try { payload = await out(); } catch (err) { payload = { error: String(err) }; }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(payload));
        return;
      }
      if (url.pathname === '/__test/seeds') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(seeds.map((p) => ({ id: p.id, slug: p.slug })))); return; }
      const rel = normalize(url.pathname).replace(/^(\.\.[/\\])+/, '');
      const file = join(ROOT, rel.endsWith('/') ? rel + 'index.html' : rel);
      if (!file.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
      const data = await readFile(file);
      res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(data);
    } catch {
      if (!res.headersSent) { res.writeHead(404); res.end('not found'); } else res.end();
    }
  };

  const ipv6Server = createServer(handler);
  const ipv4Server = createServer(handler);

  let ready = 0;
  let expected = 2; // both loopback listeners, unless this machine has no IPv6
  let announced = false;
  const announce = () => {
    if (!announced && ready === expected) { announced = true; console.log('READY ' + ORIGIN); }
  };
  const onReady = () => { ready += 1; announce(); };
  // Containers / CI runners without IPv6 cannot bind ::1; the IPv4 listener alone is then enough.
  ipv6Server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EAFNOSUPPORT' || err.code === 'EADDRNOTAVAIL') { expected = 1; announce(); return; }
    console.error(err); process.exit(1);
  });

  ipv6Server.listen(PORT, '::1', onReady);
  ipv4Server.listen(PORT, '127.0.0.1', onReady);
}
main().catch((e) => { console.error(e); process.exit(1); });

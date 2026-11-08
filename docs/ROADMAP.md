# Roadmap — preview to full-stack store

Rule for every milestone: the preview keeps working (`npm run test:preview` stays 141/141), no real secrets in source, Razorpay stays in **test mode** until verified, and nothing is called "tested" unless it was actually run. One milestone at a time; each ends with a report and waits for a go-ahead.

Legend: ✅ done · 🟡 written, not fully verified · ⬜ not started

| # | Milestone | Status |
|---|---|---|
| M1 | Next.js migration + database connection | ✅ verified by the owner (Windows) — `MILESTONE-1.md` |
| M2 | Category/Product models + public catalogue API | 🟡 written; pure logic tested (80 unit tests), Mongo/Next parts need your `npm run typecheck`/`build` — `MILESTONE-2.md` |
| M3 | Secure owner provisioning + customer auth | 🟡 written; pure logic tested offline (183 unit tests), Mongoose/Next parts, build, audit and DB integration tests need to be run by you — `MILESTONE-3.md`, `AUTH.md` |
| M4 | Admin CRUD, Cloudinary uploads, inventory | 🟡 written; pure logic tested offline (383 unit tests, strict tsc on `src/lib`+`tests/unit`); routes, UI, Mongoose code, build, audit and all Mongo integration tests NOT run — `MILESTONE-4.md`, `ADMIN.md` |
| M5 | Persistent cart, checkout, shipping, orders | ⬜ |
| M6 | Razorpay, signature verification, webhooks, concurrency-safe stock | ⬜ |
| M7 | Order history/tracking, enquiries, notifications | ⬜ |
| M8 | Security review, integration tests, docs, deployment | ⬜ |

## M2 — catalogue
- Mongoose `Category` and `Product` (price in integer paise, `stock`, `status`, unique `slug`/`sku`, `images[{url,alt}]`), Zod schemas, `src/server/services/products.ts`.
- `GET /api/products` (search, category, price, sort, pagination with caps) and `GET /api/products/[slug]`; drafts never returned publicly.
- Seed script from `preview/js/data/catalogue.js` (resolve the `server-only` caveat first).
- Storefront shop/product pages move to React reading from the API; same markup, classes and animations.
- Accept: unit tests for validation and query building; with a reachable DB, API tests for filters and draft hiding.

## M3 — auth and roles
- (As built: custom opaque-session auth with scrypt, Mongo-backed rate limiting — see `AUTH.md`.) Originally planned: Auth.js (credentials, bcrypt/argon2 hashing, rate-limited), `role` set only server-side; public sign-up always yields `customer`.
- Exactly one owner: provisioned by a one-time CLI script reading `OWNER_EMAIL` and a prompted password; a unique partial index plus a service check make a second owner impossible. No API can promote a user.
- `proxy.ts` plus per-route server checks for every `/admin` page and API.
- Accept: tests that anonymous/customer requests get 401/403 on every admin route; attempted self-promotion fails.

## M4 — admin, uploads, inventory
- Admin product/category CRUD, audit log, Cloudinary signed uploads (type/size limits), `images.remotePatterns`.
- Inventory adjustments as atomic `$inc` with a non-negative guard and a movement log.

## M5 — cart, checkout, orders
- Server-persisted cart (productId, variant, qty only); server recomputes prices, stock and shipping in paise.
- Address validation (PIN), `Order` with immutable price snapshot and status state machine; idempotency key on order creation.

## M6 — payments
- Razorpay order creation (test keys), checkout, **server-side HMAC signature verification**, webhook with raw-body signature check and idempotent event handling.
- Stock reserved atomically at order creation, released on expiry/failed payment; an order is marked paid only from a verified payment, never from a redirect or client field.
- Accept: concurrency test (N buyers, stock 1 → exactly one wins); replayed webhook is a no-op.

## M7 — after-sales
- Order history, tracking, customisation enquiries, complaint/legally-required-remedy workflow (no routine change-of-mind returns or refunds, subject to consumer law), email/WhatsApp notifications.

## M8 — hardening
- Security headers/CSP, rate limits, dependency audit, Playwright e2e against the real app, deployment guide, backup/monitoring notes.

## External inputs still needed from the owner
Official logo, real photos/prices/stock, contact details, legal review of policy pages, shipping rules, and accounts: MongoDB Atlas, Cloudinary, Razorpay (test mode).

# Migrating the preview to Next.js + MongoDB + Razorpay

Status: **Milestone 1 only** (Next.js scaffold + DB connection). The rest is planned in `docs/ROADMAP.md`. This file records how the preview's modules map onto the application, so the visual work is reused rather than redone.

## Module map

| Preview | Becomes | Notes |
|---|---|---|
| `css/styles.css` `:root` tokens | `tailwind.config.ts` theme | Colours: cream `#FFF8F1`, blush `#FCE7EA`, pink `#F6C1CC`, rose `#D4607E` (decorative), **rose-ink `#B03A5E` (small text)**, maroon `#8C2F4B`, ink `#4A2330`. Keep the contrast pairs in `tests/contrast.py`. |
| `js/config.js` | `src/config/site.ts` | Secrets never go here; they stay in server env vars. |
| `js/data/catalogue.js` | `Category` / `Product` Mongoose models + a seed script | Already uses paise, `status`, `stock`, `slug`, `sku`, `variants`, `images[{url,alt}]`. Drop `art` and `isSample` when real photos exist. |
| `UL.api.listProducts / getProduct` | `GET /api/products`, server components | Search/sort/filter logic moves into a Mongo query. |
| `UL.api.createEnquiry` | `POST /api/enquiries` + `CustomizationEnquiry` model | Add rate limiting and a real image upload (Cloudinary). |
| `js/cart.js` | `src/store/cart.ts` (Zustand) for display + `src/services/` pricing on the server | Client cart only stores `productId`, `variant`, `qty`. The server must recompute every price, check stock and reserve inventory atomically. |
| `js/forms.js` handlers | Zod schemas in `src/schemas/` + React Hook Form + server actions | Client checks are conveniences; the server re-validates everything. |
| `UL.auth` (mock) | Auth.js with hashed passwords | Role is assigned on the server; one owner account provisioned by a one-time seed. |
| Admin preview pages | `/admin/*` routes behind server-side owner-only authorisation | Add audit logging. Orders page needs real data. |
| Checkout preview payload | Order creation API + Razorpay order + signature verification + idempotent webhook | The preview payload already omits prices on purpose. |
| `views-*.js` | React components / App Router pages | Markup and class names carry over. |
| `tests/check.py` flows | Playwright e2e tests against the real app | The same scenarios (stock cap, tampered price, validation, role checks) become real security tests. |

## Before anything is built for real

1. Owner supplies: official logo, real product photos / names / descriptions / prices / stock, WhatsApp number, business email and phone.
2. Owner and a legal adviser review the shipping, cancellation/return/refund, privacy and terms pages (including a grievance contact).
3. Decide shipping charges, serviceable PIN codes and delivery times.
4. Razorpay test-mode account, MongoDB Atlas cluster, Cloudinary account.

## Framework notes (checked against official docs, 2026-10-28)

- **Next.js 16** (Active LTS; needs Node ≥ 20.9, TypeScript ≥ 5.1). Request APIs (`cookies()`, `headers()`, `params`, `searchParams`) are async. `middleware.ts` is renamed **`proxy.ts`** (Node runtime). `next lint` is removed. `revalidateTag` takes a second argument. Parallel-route slots need `default.js`.
- **Images:** use `images.remotePatterns` (not the deprecated `images.domains`) for Cloudinary, in M4.
- **Mongoose 9** (needs Node ≥ 20.19): `FilterQuery` is now `QueryFilter`; no `next()` in `pre` middleware; `Document.id` is typed `string`; update pipelines need `updatePipeline: true`. Write models this way from the start.
- **Zod:** pinned `^4.6.6` (3.x has an unpatched high advisory, GHSA-mrhx-c7xc-m3w5). Imports use `zod/v4`, which zod documents as supported permanently.
- **`server-only` caveat:** `src/server/db.ts` and `env.ts` import `server-only`, which throws under plain Node. M2's seed script and M3's owner-provisioning script cannot import them directly. Decision for M2: move the connection core into a module without `server-only` that both the app wrapper and scripts import.

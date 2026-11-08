# Milestone 4 — owner-only admin dashboard

**Status: 🟡 written; pure logic tested offline. Not verified in a real project build. Not production-ready.**

## Architecture
Pure core (`src/lib/admin/*`: schemas, service, handlers, Cloudinary signing, upload parsing, cleanup) → Mongo repo (`src/server/admin/*`) → thin route files (`src/app/api/admin/**`) → UI (`src/app/admin/**`, plain CSS). Handlers return `{status, body, headers}`; one wrapper `owner()` does session → owner role → CSRF (writes) → body → service. Existing authentication is unchanged.

## Features
Overview stats; product create/edit/archive/delete; categories; inventory; Cloudinary signed uploads (no SDK); search/filter/pagination; loading/empty/error/success states; responsive layout (table → cards on phones).

## API endpoints (all owner-only)
| Method | Path |
|---|---|
| GET | `/api/admin/dashboard` |
| GET, POST | `/api/admin/products` |
| GET, PATCH, DELETE | `/api/admin/products/[id]` |
| GET, POST | `/api/admin/categories` |
| PATCH, DELETE | `/api/admin/categories/[id]` |
| PATCH | `/api/admin/inventory/[id]` |
| POST | `/api/admin/uploads` |
Details and error codes: `ADMIN.md`.

## Security controls
Per-request DB-backed owner check on every page and API; CSRF; no-store/noindex headers; streaming 4 MB upload cap with magic-byte validation; Cloudinary secret server-only; image-URL provenance check; shared-asset-safe, honestly-reported cleanup; category delete lock + 409; unique slug/SKU indexes verified at runtime; no mass assignment; fixed error messages.

## Tests executed (sandbox, offline)
- `bash tests/unit-offline.sh`: **383 unit tests, 383 passed, 0 failed**; strict `tsc` over `src/lib` + `tests/unit` only: clean.
- `./tests/run.sh` (preview suite): **141/141 checks passed**.
- 18 hand-made mutations of the admin core were each caught by the unit tests.
- Syntax-only parse (not type-check) of all `.ts/.tsx` files incl. routes, UI and the Mongo repo.

## Tests NOT executed
- Real `npm test`, `npm run typecheck`, `npm run build`, `npm audit` (the sandbox cannot run npm). **Next.js routes, React UI and Mongoose code are not confirmed type-safe.**
- All MongoDB integration tests, including the new `tests/integration/admin.mongo.test.ts` and the two existing ones I edited earlier.
- Live Cloudinary upload/destroy; any browser check of the admin UI; real owner login.
- The category-lock behaviour against real MongoDB concurrency.

## Existing test changed
`tests/unit/env-example.test.ts`: `CLOUDINARY_API_SECRET` is no longer in the "unused later-milestone" list because code now reads it; added stricter Cloudinary placeholder checks. Razorpay checks unchanged.

## Known limitations
- Order-history protection for product deletion is a placeholder until M5.
- Public catalogue is CDN-cached (`s-maxage=30`, `stale-while-revalidate=60`): an archived product may remain visible up to ~90 s.
- Orphaned uploads from abandoned forms; cleanup race described in `ADMIN.md`.
- Customers hitting admin pages get a "denied" page rather than an HTTP 403 status (APIs return real 403).
- 4 MB upload cap; Cloudinary signatures use SHA-1 (Cloudinary's default).
- Lock TTL 30 s; no audit log or stock-movement log yet.
- Run `npm run db:indexes` again (new `images.publicId` index); admin requests return 503 if unique slug/SKU indexes are missing.
- M3 limitations still apply.

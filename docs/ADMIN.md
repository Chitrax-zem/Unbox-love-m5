# Admin dashboard guide (Milestone 4)

> Status: written, **not fully verified**. See `MILESTONE-4.md` for exactly what was and was not run. Not production-ready.

## 1. Login and owner access
- Sign in at `/admin/login` with the **owner** account created by `npm run owner:provision` (see `AUTH.md`). There is exactly one owner; no admin page or API can create or promote one.
- Anonymous visitors are redirected to `/admin/login`. A signed-in customer sees an "access denied" page (pages) or a real `403` (APIs).
- **Every** admin page and **every** admin API independently re-checks the database-backed session and the `owner` role. Nothing relies on client-side role checks, hidden links or the layout.
- All writes (POST/PATCH/DELETE) also require the CSRF header `x-csrf-token`, which the server renders into the page.

## 2. Dashboard sections
| Page | Purpose |
|---|---|
| `/admin` | Overview: Total, Published, Drafts, Archived, Low stock (1–3), Out of stock, Categories. Archived products are excluded from stock counts. |
| `/admin/products` | Search (name/SKU), filter by status (draft/published/archived/active), category, stock (in/low/out); pagination (default 20, max 50). |
| `/admin/products/new`, `/admin/products/[id]` | Create/edit form with image upload. |
| `/admin/categories` | Create, rename, hide/show, delete categories. |
| `/admin/inventory` | Quick stock editing. |

## 3. Products
- Prices are entered in rupees and stored as integer paise (string arithmetic, no floats).
- Statuses: `draft`, `published`, `archived`. A published product needs at least one image.
- Edit (PATCH) merges your changes with the stored record, then re-validates the **whole** product with the same schema used for creation. Unknown fields are ignored (no mass assignment).
- **Archive** keeps all data and removes the product from public catalogue APIs.
- **Delete** is permanent and allowed only for non-published products (published → `409 archive_first`). A hook (`productReferencedByOrders`) exists so Milestone 5 can block deletion of ordered products; **it always returns false in M4, so that protection is NOT active yet.** M5 must snapshot product id, name, SKU, price (and first image) into order items and make that check real.
- Slug and SKU must be unique (`409 slug_taken` / `sku_taken`), enforced by unique DB indexes.

## 4. Categories
- A product must reference an existing, visible category.
- Deleting a category with products returns `409 category_in_use`. Deletion uses a short lock (`deleteLockedAt`, 30 s TTL) plus a re-check on product create/move, so a product cannot be attached while the category is being deleted (`409 category_unavailable` / `category_busy`). No transactions are used; this was tested with an in-memory model and an opt-in Mongo test (not yet run).

## 5. Inventory
- Stock is a non-negative integer, set via `PATCH /api/admin/inventory/[id]` using an atomic update. Low stock = 1–3. This is a manual adjustment only: no reservation, no movement log (M6).

## 6. Cloudinary
Set in `.env.local` (never commit): `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`. The secret is server-only and never sent to the browser; no `NEXT_PUBLIC_` variable is used. If unset, uploads return `503 uploads_not_configured` and drafts without images still work.

Upload rules (`POST /api/admin/uploads`, multipart field `file`):
- Max 4 MB, enforced while streaming the body (Content-Length is not trusted) → `413`.
- Exactly one file. JPEG, PNG or WebP only, identified by actual file signature; the client-supplied type/name is ignored. SVG/GIF refused.
- The server signs and uploads to the fixed Cloudinary host into folder `unbox-love/products` with a timeout.
- Saved image URLs must be `https://res.cloudinary.com/<your cloud>/image/upload/…` with a matching publicId under that folder.

## 7. Cleanup behaviour
After a product is edited (images removed) or deleted, the server tries to remove orphaned Cloudinary assets **after** the database write. PATCH/DELETE responses include `imageCleanup: {requested, removed, retainedShared, pending}`.
- Asset still referenced by another product → kept (`retainedShared`).
- Cloudinary not configured, lookup failed, or destroy not confirmed → kept and reported `pending`; the id is logged (ids only, never secrets). The UI shows a "cleanup pending" notice. Nothing is reported deleted unless Cloudinary confirmed it.
- Uploaded-but-never-saved images (abandoned form) stay in Cloudinary; there is no sweeper yet.
- Residual race: an asset attached to another product between the reference check and the destroy call could still be removed.

## 8. Security summary
Owner session check on every page and API; CSRF on writes; fixed generic error strings; `Cache-Control: no-store` on all admin API responses; `private, no-store` and `X-Robots-Tag: noindex` on `/admin/*` via `next.config.ts`; 64 KB JSON body cap; strict Zod validation; escaped regex search; no secrets in client code (structural test).

## 9. Errors
`401` not signed in · `403` not owner / CSRF · `400 invalid_input|invalid_query|invalid_identifier` · `404 not_found` · `409 slug_taken|sku_taken|category_in_use|category_unavailable|category_busy|archive_first|product_in_orders` · `413` upload too large · `502 upload_failed` · `503` DB or uploads unavailable · `500` unexpected.

# Public catalogue API (Milestone 2)

Read-only, unauthenticated. Only **published** products in **visible** categories are ever returned. Drafts, archived products and products in hidden categories behave exactly like products that do not exist.

All money is **integer paise** (₹299 = `29900`). Responses are JSON. Success responses are cacheable for 30 s at a CDN (`s-maxage=30`); errors are `no-store`.

## `GET /api/products`

| Parameter | Rule | Default |
|---|---|---|
| `page` | whole number 1–1000 | 1 |
| `limit` | whole number 1–48 | 12 |
| `sort` | `featured` · `newest` · `price-asc` · `price-desc` · `name` (sold-out items always last) | `featured` |
| `category` | category slug (a hidden/unknown category gives an empty list) | – |
| `occasion` | `birthday` · `diwali` · `navratri` · `friendship` · `anniversary` | – |
| `q` | up to 80 characters, up to 5 words; every word must appear in name, description or occasion (case-insensitive, matched literally) | – |
| `minPrice`, `maxPrice` | whole paise, `minPrice ≤ maxPrice` | – |
| `inStock` | only `true` | – |

Unknown parameters are ignored; a known parameter given twice, or an invalid value, is a `400`. A page past the end is an empty `200`.

```json
{
  "items": [{
    "id": "665f...", "slug": "pearl-strawberry-keychain-pair", "name": "…", "description": "…",
    "category": { "slug": "keychains-charms", "name": "Keychains & Charms" },
    "occasions": ["friendship"], "pricePaise": 29900, "comparePricePaise": null,
    "availability": "in_stock", "stockLeft": null,
    "featured": true, "isNew": true, "customizable": true,
    "variants": [{ "label": "Colour", "options": ["Strawberry red"] }],
    "details": { "materials": "", "dimensions": "", "contents": "", "care": "" },
    "images": [{ "url": "https://…", "alt": "…" }]
  }],
  "pagination": { "page": 1, "limit": 12, "total": 1, "totalPages": 1 }
}
```
`availability` is `in_stock`, `low_stock` (3 or fewer; `stockLeft` then shows the number) or `sold_out`. SKU, status, category id, exact stock above 3, timestamps and Cloudinary ids are **never** returned.

## `GET /api/products/:idOrSlug`
Accepts the 24-hex product id or the slug (the same slug as the storefront's `#/product/:slug`). Returns `{ "product": { … } }`.

## `GET /api/categories`
Visible categories, ordered: `{ "items": [{ "slug", "name", "description", "order" }] }`.

## Errors
`{ "error": { "code", "message", "problems?": [{ "field", "reason" }] } }` — reasons are fixed text and never echo what you sent.

| Status | `code` | When |
|---|---|---|
| 400 | `invalid_query` | a query parameter is invalid (see `problems`) |
| 400 | `invalid_identifier` | `:idOrSlug` is neither a 24-hex id nor a lowercase slug |
| 404 | `not_found` | missing, draft, archived, or in a hidden category (identical body) |
| 503 | `unavailable` | database/config problem; no details are exposed, the server log has the error name only |

## Data rules (enforced by `productInputSchema`, used by admin CRUD in Milestone 4)
Price and compare price: integer paise (1–100 000 000), compare price must exceed price. Stock: integer 0–9999. SKU: 3–30 letters/numbers/dashes, stored upper-case, unique. Slug: lowercase letters/numbers/dashes, unique, must not look like a 24-hex id. Published products need at least one `https` image with alt text. Unknown fields are rejected. The "new" flag is stored as `isNewArrival` (`isNew` is a reserved Mongoose property) and exposed as `isNew`.

## Owner order resolution (F3)

These endpoints require an authenticated owner session and the existing CSRF header. Responses are `no-store`.

- `POST /api/admin/orders/:id/restock` with `{ "note": "optional note" }` approves restoration of a cancelled paid order's stock. It is transactional and idempotent; repeated approvals cannot return stock twice.
- `POST /api/admin/orders/:id/refund` with `{ "reference": "Razorpay refund id", "note": "optional note" }` records a refund that the owner has already completed manually in the Razorpay dashboard. This endpoint does not initiate a refund.

Both actions are independent and record the owner id, timestamp and note. A refund reference is required before a refund can be marked completed.

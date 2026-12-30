# Cart, checkout, payments and orders (Milestone 5)

> Status: written, **not fully verified**. The pure logic is unit-tested offline; the MongoDB layer, the Next.js routes/pages, the build and real Razorpay have **not** been run. See `MILESTONE-5.md` for exactly what ran. Not production-ready.

## 1. Customer flow
`/shop` (real products) → add to cart → `/cart` → `/checkout` (name, mobile, address) → Razorpay → `/orders/:id`.
`/login` signs in or registers through the **existing** auth API. Every customer page checks the database-backed session on the server before reading data; the user id always comes from the session, never from the URL.

## 2. Money rules
- Prices live only in the database. A cart stores product ids + quantities. Every read re-prices from live products; checkout recomputes everything again.
- All amounts are integer **paise**. Shipping is a flat fee from `SHIPPING_FEE_PAISE` (default `0`) added once per order.
- Any client field that looks like money (`price`, `totalPaise`, `discount`, `status`, …) is rejected (strict schemas), not ignored.
- Limits: max 10 of one product per order, max 20 different products per cart.

## 3. Order snapshots
Each order item stores `productId, name, sku, image, quantity, unitPricePaise, lineTotalPaise` at purchase time, plus address, contact, totals and a status history. Later edits, archiving or deletion of a product never change an order.

## 4. States
`status`: `pending_payment → confirmed → processing → shipped → delivered`, plus `cancelled` and `expired`.
`paymentStatus`: `pending | paid | failed`. `stockState`: `reserved | committed | released`.

Owner transitions (`PATCH /api/admin/orders/:id`): `confirmed→processing|cancelled`, `processing→shipped|cancelled`, `shipped→delivered`. Everything else is `409 invalid_transition`. `pending_payment` and `expired` are system-managed and can never be set by the owner. Every status change is appended to the history with a timestamp, the actor and an optional note, and is applied conditionally on the status that was validated (two simultaneous changes: one wins, the other gets `409 order_changed`).

Cancelling a paid order does not move stock or money automatically. It creates separate pending owner actions for restocking and refund completion; see section 13 (F3).

## 5. Stock reservation, expiry and races (the important part)
1. Checkout, inside **one MongoDB transaction**: same idempotency key → return the existing order; verify the cart version; verify each product is published, in a visible category and still at the priced amount; deduct stock with the guard `stock >= quantity` (so stock can never go below zero, even with many simultaneous buyers); consume the cart; create the order (`pending_payment`, `reserved`, expires in **30 minutes**). Any failure rolls back every deduction.
2. The same `idempotencyKey` always returns the same order (a unique index `userId + idempotencyKey` backs this); two checkouts of one cart with different keys: the second loses on the cart-version check.
3. Only one request may create the Razorpay order for an order (an atomic claim); the others answer "payment is being set up". **A definite Razorpay refusal (4xx) releases the reservation at once; an AMBIGUOUS outcome (timeout, network error, 5xx, unreadable reply) never does** - see section 6a.
4. **Release** (expiry or failed payment start) is one transaction: flip the order to `expired`/`cancelled` + `released` **only while** it is unpaid and `reserved`, and return the units to stock. Running it twice or concurrently returns each unit once. **A paid order is never released.**
5. **Payment** is one conditional update on the same state (`pending_payment` + `reserved`), so exactly one of {payment, expiry} wins:
   - payment first → order `confirmed`, stock stays deducted; the later expiry run does nothing.
   - a valid payment arriving after the deadline but **before** the worker ran still confirms (the stock was still held).
   - expiry first, stock still available → the payment **re-reserves** the stock and confirms the order (`late_revived`).
   - expiry first, stock gone → the payment is recorded, the order stays `expired`, is flagged **`refundRequired`**, stock is untouched. The owner sees a red banner and a "refund needed" filter; refund it manually in the Razorpay dashboard. The customer gets `409 paid_after_expiry`.
6. Boundary: an order is due when `now >= reservationExpiresAt`.

Expiry uses the application server clock; small skew between instances only shifts the boundary by that amount and never breaks the invariants above.

## 6. Payments
- **Create:** the server creates the Razorpay order with **our** total (verified in Razorpay's reply). The browser only gets the public key id, the Razorpay order id and the amount.
- **Verify (browser callback):** `POST /api/payments/verify` checks `HMAC_SHA256(order_id|payment_id, key_secret)` in constant time **and** that the order id is the one we created for that order, and then **fetches the payment from Razorpay** (`GET /v1/payments/:id`) and requires: payment id, Razorpay order id, amount in paise (equal to our total), currency `INR`, and status `captured`. Only then is the order marked paid. A signature or a "success" message from the browser alone never marks anything paid. If Razorpay cannot be asked: `502 payment_unconfirmed` (nothing changes; the webhook or a retry completes it). Not captured yet: `409 payment_pending`. Any mismatch: `409 payment_mismatch` and a stored issue. Another customer's order → `404`.
- **Webhook:** `POST /api/payments/webhook` has no session; it is authenticated by `HMAC_SHA256(raw body, webhook_secret)` over the exact bytes received. Events `payment.captured`, `order.paid` go through the **same** verification as the browser callback (the payment is fetched from Razorpay; the API, not the webhook body, is authoritative); `payment.failed` records the failure (stock stays reserved, the customer can retry); anything else is acknowledged and ignored. A mismatch confirms nothing and is stored as an issue.
- **Event leases:** each event id is a row with a processing **lease** (120 s). Of several simultaneous deliveries exactly one claims it; the others get `409 event_in_progress` (Razorpay redelivers). A worker that died leaves an expired lease that the next delivery takes over. On a failure the lease is released at once (`500`, Razorpay retries). The event is marked **processed only after** the business operation (or the stored issue) succeeded, and only by the holder of the current claim token. Every business step is itself idempotent.
- Turn **automatic capture ON** in Razorpay; authorised-only payments are not handled.

## 6a. Razorpay order creation: ambiguous outcomes and reconciliation
The receipt of every Razorpay order we create is our order number (unique, stable), so the order can always be found again.
- **Definite refusal** (HTTP 4xx other than 408/429): Razorpay did nothing → reservation released at once (`502 payment_unavailable`).
- **Ambiguous** (timeout, connection error, 5xx/408/429, or a 2xx we cannot parse): Razorpay may have created the order. The stock is **not** released; the order is flagged `paymentInitAmbiguous`; the customer gets `502 payment_setup_pending` ("your items are held, try again in a minute").
- **Retry** (same key, or `POST /api/orders/:id/payment`, after the 60 s claim goes stale): before creating anything, the server looks up Razorpay orders with this receipt. Exactly one with our amount → it is **adopted** (no second order). None → one is created. Several / wrong amount → a `payment_order_conflict` issue is stored and nothing is created or released. If Razorpay cannot be asked, nothing is created or released.
- **Which Razorpay answers mean "unknown":** only a genuine HTTP **404** (`not_found`) for the Razorpay order is treated as "this order does not exist" and recorded as an `unknown_order` issue. **401/403** (our keys or permissions are wrong), other 4xx, 5xx, timeouts and unreadable replies are *not* evidence about the order: the webhook answers `500`, the event stays unprocessed with its lease released, and Razorpay delivers it again after the configuration/outage is fixed (nothing is acknowledged, nothing is falsely recorded). A 401/403 while verifying a known order likewise confirms nothing and records no mismatch (`502 payment_unconfirmed` / webhook `500`); when creating a Razorpay order a 401/403/404 is a definite refusal (nothing was created), so the reservation is released.
- **Webhook for a Razorpay order we never stored** (the response was lost and the customer paid anyway): the order is found through the receipt of the Razorpay order and confirmed. If it matches none of ours, an `unknown_order` issue is stored (with ids and amount).
- **Expiry:** an ambiguous order is not released by the worker until Razorpay has been asked about its receipt (`deferred` in the report while Razorpay is unreachable; stock stays held and the next run retries). After that it is released normally; a payment that still arrives later is revived or flagged for refund.

## 6b. Payment issues for the owner
Anything that may involve money or stranded stock is stored in `paymentissues` (one row per problem, `occurrences` counts repeats; never deleted by the app; **if a resolved problem happens again the same row is reopened** - status back to `open`, resolution note and time cleared, count increased - so it reappears on the owner's list): `payment_mismatch` (amount / currency / payment id / Razorpay order id), `unknown_order`, `refund_required`, `duplicate_payment`, `payment_order_conflict`, `stock_restore_failed`. Rows hold ids and amounts only. The owner sees open issues at the top of **/admin/orders**, investigates in the Razorpay dashboard and marks each one resolved with a note (`GET /api/admin/payment-issues`, `PATCH /api/admin/payment-issues/:id`; owner + CSRF). Resolving does not change the order and does not refund anything. Webhook and checkout both write the same `payment_mismatch` row (amount / currency / payment id / Razorpay order id differences, with the expected and actual amounts, ids and the source `webhook` or `checkout`); the mismatching payment is never marked paid, and the order stays payable until a correct captured payment is verified.

## 7. Production scheduling of the expiry job
Abandoned unpaid orders must release stock even if nobody visits the site, so something has to **call the worker on a schedule**. The job is idempotent and safe to run from several places at once; run it **every 5 minutes** (the worst-case hold is then ~35 minutes). Use at least one of:

**A. GitHub Actions (included: `.github/workflows/expire-reservations.yml`).** Add repository *secret* `CRON_SECRET` (same value as the site's) and *variable* `APP_ORIGIN` (e.g. `https://your-domain`). Caveats: GitHub may delay scheduled runs by minutes and disables schedules after 60 days without repository activity.

**B. The CLI worker (no HTTP):** `npm run worker:expire` does one pass and exits (exit code 1 if any order failed). Schedule it with:
- Windows Task Scheduler: action `npm.cmd`, arguments `run worker:expire`, start in the project folder, repeat every 5 minutes; **or**
- cron / systemd timer on a server; **or**
- keep it running: `npm run worker:expire -- --watch 60` under PM2/systemd/a container (pass every 60 s, 10–3600 allowed).
It needs `MONGODB_URI` / `MONGODB_DB_NAME` in the environment (same as the app) and nothing else.

**C. Any external scheduler** (Cloud Scheduler, EventBridge, Azure, cron-job.org…): `POST` (or `GET`) `https://your-domain/api/cron/expire-reservations` with header `Authorization: Bearer <CRON_SECRET>`. Vercel Cron can call it with GET; per Vercel's documentation it sends `Authorization: Bearer $CRON_SECRET` when a `CRON_SECRET` env var exists - verify against the current docs, and note that Hobby plans only allow daily schedules, which is too slow.

**Endpoint behaviour:** `CRON_SECRET` missing → `503` (never open by default); wrong/missing bearer → `401` (constant-time comparison); otherwise `200 {"report":{"scanned","released","alreadyHandled","notDue","errors","truncated"}}` - counts only. `truncated:true` means more work remained (or errors occurred); the next run continues.

**Recommended:** run two independent triggers (e.g. A + B), and alert if no call succeeded for ~15 minutes (a dead-man's-switch service such as healthchecks.io, pinged only when the response is `200` and `errors` is `0`). The checkout also frees lapsed holds opportunistically before it reserves, so a late scheduler never blocks a buyer, but it is not a substitute for the worker.

## 8. API reference
All responses are `Cache-Control: no-store`; errors are `{ "error": { "code", "message", "problems?" } }` with fixed messages.

| Method | Path | Who | Notes |
|---|---|---|---|
| GET | `/api/cart` | customer | re-priced cart; `canCheckout` |
| POST | `/api/cart/items` | customer + CSRF | `{productId, quantity}` (adds) |
| PATCH / DELETE | `/api/cart/items/:productId` | customer + CSRF | `{quantity}` / remove |
| POST | `/api/checkout` | customer + CSRF, rate limited | `{idempotencyKey, name, phone, address}` → `201` new / `200` replay; `{order, payment}` |
| GET | `/api/orders`, `/api/orders/:id` | customer (own only) | foreign or unknown id: `404` |
| POST | `/api/orders/:id/payment` | customer + CSRF | re-open payment for an unpaid, unexpired order |
| POST | `/api/payments/verify` | customer + CSRF, rate limited | `{orderId, razorpayOrderId, razorpayPaymentId, razorpaySignature}` |
| POST | `/api/payments/webhook` | Razorpay signature | raw body |
| GET | `/api/admin/orders`, `/api/admin/orders/:id` | owner | filters `status`, `paymentStatus`, `refundRequired`, `q` |
| PATCH | `/api/admin/orders/:id` | owner + CSRF | `{status, note?, shipment?}` |
| GET | `/api/admin/payment-issues` | owner | `status=open` (default) or `resolved` |
| PATCH | `/api/admin/payment-issues/:id` | owner + CSRF | `{note}` marks resolved |
| GET / POST | `/api/cron/expire-reservations` | `CRON_SECRET` bearer | expiry run |

Error codes: `401`, `403`, `404`, `400 invalid_input|invalid_signature|invalid_query`, `409 cart_empty|cart_has_issues|insufficient_stock|product_unavailable|cart_changed|quantity_limit|cart_full|order_not_payable|paid_after_expiry|payment_mismatch|payment_pending|event_in_progress|invalid_transition|order_changed`, `429`, `502 payment_unavailable|payment_setup_pending|payment_unconfirmed`, `503 payments_not_configured|unavailable|cron_not_configured`.

### Courier tracking

In the owner dashboard, open an order marked **Processing** and select **Shipped**. Enter the courier and tracking number together or leave both empty. Check the number at the review step. The shipment is saved with the status change. There is no separate edit after shipment.

An example request body for the owner status endpoint follows.

```json
{"status":"shipped","shipment":{"carrier":"Delhivery","waybill":"1234567890"}}
```

Supported values are Delhivery, Blue Dart, DTDC, India Post and Other. Use 4–40 letters, digits or hyphens starting with a letter or digit. Only the order owner and the signed-in customer who placed the order can view these details. Customers can copy the number into the courier’s tracking page. Other shares only the number. The timeline shows recorded store events. Carrier scans are available on the courier’s site.

### Optional order emails

Delivery is off by default. To enable it for a trusted deployment, set the server variable `ORDER_EMAILS_ENABLED` to `true` in that deploy context and rebuild it. This uses the email transport configured for verification. Leave this setting unset on shared previews unless sending to real recipients is intended. Never put credentials in the storefront.

The web app schedules an email after a successful payment confirmation (including a late payment that recovers stock), processing, shipping, delivery, paid cancellation or refund recording. The recipient is the checkout account email. The shipping message includes the waybill if available. A pending or failed payment does not trigger a confirmation.

Delivery is best effort after the HTTP response. Duplicate callbacks and conflicting status updates do not schedule a second notification. A provider error does not roll back an order. Check server logs for `[order-email]` diagnostics. There is no durable mail queue, automatic resend or delivery receipt. The standalone expiry CLI does not send mail.

## 9. Environment variables (names only)
`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `CRON_SECRET`, `SHIPPING_FEE_PAISE` (plus the existing `AUTH_SECRET`, `APP_ORIGIN`, `MONGODB_*`). None is exposed to the browser. Run `npm run check:env`.

## 10. Database
Run `npm run db:indexes` (creates `carts`, `orders`, `paymentevents`, `paymentissues` and all their indexes; `orders.items.productId` powers the deletion guard). The app refuses shop requests with `503` if any required index is missing **or defined wrongly** (name, key fields and directions, uniqueness, the Razorpay partial filter, the 90-day `payment_event_ttl`, `order_expiry_scan`, `order_user_recent`; see `src/lib/shop/index-spec.ts`). If `db:indexes` reports a conflict for an index that exists with different options, drop that one index in Atlas and run it again. **Transactions need a replica set: MongoDB Atlas (any tier) qualifies; a plain standalone `mongod` does not** (reservation/release would fail safely, changing nothing).

## 11. Product deletion
`productReferencedByOrders` is now real: a product that appears in **any** order item (any status) returns `409 product_in_orders` on delete - archive it instead. Published products still need archiving first.

## 11a. Reconciliation runbook
- `refund_required` / `duplicate_payment`: refund in Razorpay, then resolve the issue.
- `payment_mismatch`: compare the stored expected/actual amounts and ids with the Razorpay payment; refund or fix, then resolve. The order stays unpaid until a correct captured payment is verified.
- `unknown_order`: find the payment id in Razorpay; if it belongs to an order of yours, it will not be matched automatically (its receipt does not match) - handle by hand.
- `payment_order_conflict`: several Razorpay orders share one receipt; keep the right one, cancel nothing automatically.
- `stock_restore_failed`: re-create the missing product or correct stock; the next expiry run releases the order.
- Expiry report `deferred > 0` for a long time means Razorpay could not be asked (or its keys are missing in the scheduler's environment).

## 12. Known limitations
No automatic refunds (refunds are handled manually in Razorpay and then recorded by the owner; resolving a payment issue does not clear the order's `refundRequired` flag), no shipping rates beyond the flat fee, no coupons, no customer-side cancel, no guest cart, no per-variant stock. A payment whose amount, currency, payment id or Razorpay order id does not match the order is never confirmed automatically; it is persisted as a `payment_mismatch` issue (see 6b) for the owner to investigate, and is not merely logged. The minimal `/shop` page is a functional listing, not the redesigned storefront (the preview storefront still has its own mock cart). No CSP yet (M8): Razorpay's script is loaded from `checkout.razorpay.com`.


## 13. Paid-order cancellation resolution (F3)

When an owner cancels a paid order, the order status changes to `cancelled`, but inventory and money are not changed by that status update. The order is marked with `restockStatus=pending_approval` and `refundStatus=pending`.

- **Restock approval is separate.** The owner approves it explicitly. The order and all product stock increments are committed in one MongoDB transaction. A conditional order-state claim prevents duplicate or concurrent approvals from restoring stock twice. If any order product is missing, the transaction rolls back completely.
- **Refund completion is separate.** The owner completes the refund manually in the Razorpay dashboard, then records the Razorpay refund reference in the admin order page. The application does not call Razorpay's refund API. The order is marked refunded only after that owner action succeeds.
- Each restock/refund action records its owner id, timestamp and note in dedicated order metadata; refund completion also records the supplied Razorpay refund reference.
- A payment received after an expired reservation that cannot be fulfilled remains a refund task (`refundStatus=pending`) but does not create a restock task, because its stock was already released.
- **The two tasks never overwrite each other, in either order.** Approving a restock after a refund was recorded leaves `refundStatus`, `refundReference`, `refundRecordedBy`, `refundRecordedAt` and `refundNote` exactly as they were; recording a refund after a restock leaves the restock record unchanged. A completed refund can never be reopened or replaced (`409 refund_not_pending`).
- **Older paid cancellations** (cancelled before F3, so without the `restockStatus` / `refundStatus` fields) are shown as restock `pending_approval` and refund `pending`. Approving their restock stores the pending refund explicitly (only when no refund status exists yet), so the refund task does not disappear when the stock is released.
- **If an order's product no longer exists**, the restock approval is rolled back completely (no unit is credited, the order is unchanged) and the owner gets `409 restock_product_missing`. Restore or recreate the product and approve again.

The owner-only POST endpoints are `/api/admin/orders/:id/restock` and `/api/admin/orders/:id/refund`. Both require the existing session, owner-role and CSRF protections.

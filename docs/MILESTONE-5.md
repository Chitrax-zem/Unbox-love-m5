# Milestone 5 — cart, checkout, payments, orders, expiry worker

**Status: 🟡 written; pure logic tested offline. The MongoDB layer, Next.js routes/pages, build, audit, integration tests and real Razorpay were NOT run. Not production-ready.**

Design, API, state machine, race handling, scheduling and limitations: see `ORDERS.md`. Merge steps: `../MERGE-MILESTONE-5.md`.

## Implemented
Persistent cart; authenticated checkout with server-side pricing and address validation; immutable order snapshots; atomic transactional stock reservation; idempotent checkout (unique key) and single-checkout-per-cart guard; Razorpay order creation (server), signature verification (checkout + webhook), idempotent webhook with failed/pending/late handling; customer orders (own only); owner order list/detail/status transitions with history; real product-deletion guard; **production expiry worker** (HTTP endpoint with bearer secret + CLI `npm run worker:expire` + GitHub Actions workflow); `SHIPPING_FEE_PAISE`; no-store/noindex headers for all shop pages and APIs.

## Files
New: `src/lib/shop/*` (13), `src/server/shop/*` (4), `src/server/models/{cart,order,payment-event}.ts`, 12 route files, `src/app/(shop)/**`, `src/app/admin/(panel)/orders/**`, `src/app/admin/_components/OrderStatusForm.tsx`, `scripts/expire-reservations.ts`, `.github/workflows/expire-reservations.yml`, `tests/unit/{shop-*.test.ts,helpers/shop-*.ts}`, `tests/integration/shop.mongo.test.ts`, docs.
Modified: `.env.example`, `next.config.ts`, `package.json` (one script, no dependency changes), `scripts/{check-env,create-indexes}.ts`, `src/server/admin/mongo-repo.ts` (real order guard), `src/app/admin/_components/Sidebar.tsx`, `README.md`, `docs/{ROADMAP,ADMIN}.md`; tests: `env-example.test.ts`, `admin-structure.test.ts`, `admin.mongo.test.ts` (see below).

### Existing tests touched (extended, not weakened)
- `env-example.test.ts`: Razorpay/CRON/SHIPPING variables are now read by code, so they join the "exactly the variables the schema reads" check and leave the "stay commented out" list; new placeholder and `NEXT_PUBLIC_` checks added.
- `admin-structure.test.ts`: the expected page list gains the two order pages; the `/api/admin/orders/**` routes (which use the shop handlers) are excluded from the M4 route scan and covered by the equivalent, stricter `shop-structure.test.ts`.
- `admin.mongo.test.ts`: one test title/message updated - the M4 placeholder assertion (`productReferencedByOrders` is `false` when no order references the product) remains true and is still asserted.

## Tests
See the final report for the exact commands and results. Offline suites (sandbox): `shop-cart`, `shop-checkout`, `shop-payments`, `shop-expiry` (simultaneous workers, duplicate runs, boundary payment, 500-round payment-vs-expiry race), `shop-orders` (authz, ownership, transitions, deletion guard), `shop-lib`, `shop-structure`. Opt-in: `tests/integration/shop.mongo.test.ts` (real MongoDB; written, **not run**).

---

# Production-safety patch (applied on top of the M5 delivery)

Seven targeted fixes; details in `ORDERS.md` sections 5-6b.
1. **Payment verification:** the server fetches the payment from Razorpay and requires payment id, Razorpay order id, amount in paise, `INR` and `captured`; the browser signature alone never marks an order paid. The webhook uses the same function (`src/lib/shop/reconcile.ts`).
2. **Order-creation recovery:** definite 4xx refusals release stock; timeouts/network/5xx/unreadable replies do not. The order is flagged, and the retry first looks Razorpay up by receipt (our order number) and adopts an existing order instead of creating another. The expiry worker reconciles such orders before releasing them (`deferred` while Razorpay is unreachable).
3. **Webhook leases:** atomic claim with a 120 s lease and token; `409 event_in_progress` for concurrent deliveries; abandoned leases are taken over; failures release the lease; "processed" is set only after the business operation.
4. **Stock restoration:** every product update is checked; a missing product aborts the whole transaction (`StockRestoreError`), leaves the order reserved and stores a `stock_restore_failed` issue.
5. **Index verification:** `findMissingShopIndexes()` validates name, key fields and directions, uniqueness, the Razorpay partial filter and the 90-day TTL (`src/lib/shop/index-spec.ts`).
6. **Payment issues:** mismatches, unknown payments, refunds needed, duplicate payments, receipt conflicts and failed restores are stored (`paymentissues`) and shown at the top of `/admin/orders`; the owner resolves them with a note.
7. **Tests:** `tests/unit/shop-safety.test.ts` (54 tests) plus real-MongoDB cases appended to `tests/integration/shop.mongo.test.ts` (NOT run).

**New collection / indexes:** `paymentissues` (run `npm run db:indexes`). **New order field:** `paymentInitAmbiguous` (defaults false; no migration needed). **New payment-event fields:** `leaseUntil`, `claimToken`, `attempts`, `processedAt` (old rows without them are treated as unleased). **No new environment variables, no dependency changes, `package.json` untouched by the patch.**

**Existing tests adapted to the new contract (assertions kept equal or strengthened):** `shop-checkout` (a network/5xx/unreadable Razorpay reply now holds stock instead of releasing it; a 4xx still releases), `shop-payments` (concurrent webhook duplicates may now get 409; an unknown Razorpay order is outcome `unknown_order` and stored), `shop-expiry` (report gained `deferred: 0`), `shop-orders`/`shop-expiry` (payments registered at the fake Razorpay), `shop-structure` and `admin-structure` (two new owner routes), helpers (`shop-fixtures`, `shop-flow`: fake Razorpay now serves GET payments/orders and can lose responses).

**Remaining limitations of the patch:** none of the Mongo code (transactions, leases, issue upserts, index checks) has run against a real database; the Razorpay receipt filter on `GET /orders` and the payment entity fields are used as documented by Razorpay but were only exercised against a fake; a Razorpay order that was created but whose customer never receives its id can only be recovered through reconciliation; resolving an issue does not clear `refundRequired`, restock or refund anything; an expired ambiguous order is released after Razorpay answers "none/one/many" for its receipt (a payment that still arrives is revived or flagged); the stock of an order whose product row was deleted stays held until the product exists again (an issue is shown); a recurring problem reopens its resolved issue (count increases, resolution cleared).

**Follow-up corrections:** (1) `recordPaymentIssue` reopens a resolved issue when the same problem recurs, still counting occurrences. (2) `RazorpayError` now separates `not_found` (HTTP 404), `auth` (401/403) and `rejected` (other 4xx); only 404 may make a webhook record an `unknown_order` issue - authentication/configuration failures make the webhook answer 500 and leave the event unprocessed. (3) `docs/ORDERS.md` now states that mismatches are persisted, not only logged.

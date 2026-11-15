# F3 refund/restock independence fix

## Change
`approveOrderRestock()` now updates only stock/restock fields. It no longer sets `refundRequired: true` or resets `refundStatus` to `pending`. This prevents a previously recorded refund from being reopened when restock is approved later.

## Regression coverage
The integration test `refund completion is an explicit owner record and remains independent from stock approval` now verifies the sequence: record refund first, approve restock second, and assert the refund remains `refunded` with its reference intact while stock is restored exactly once. The existing legacy paid-cancellation test continues to verify that a pending legacy refund remains actionable after restock.

## Validation status
Source-level patch applied. Automated tests and build were not run in this environment: dependency installation (`npm ci`) did not complete within the available execution window. Run `npm ci`, `npm run typecheck`, `npm run test:unit`, and `npm run test:integration` locally with `TEST_MONGODB_URI` pointed only at an isolated throwaway test database. Do not use production credentials or a production database.

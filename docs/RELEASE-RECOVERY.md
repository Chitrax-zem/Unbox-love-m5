# Unbox Love release and recovery checks

Keep the release on hold until the owner approves the target, the evidence below is current, and the checks pass. A green preview build only covers the preview.

## Before a release

**Netlify migration guard.** The current `src/lib/db-target.ts` selects the preview database when Netlify site metadata is present, even in a production build context. Keep the testing site isolated. A future Netlify launch needs a separately reviewed target configuration and isolation tests before any customer traffic. Never add production credentials to the preview project.

| Check | Evidence to record privately |
| --- | --- |
| Target | Store domain, hosting project, branch, candidate commit, previous working production deploy ID and commit. Verify these again immediately before the change. PR #10 and the default site of the preview project are separate from the customer launch target. |
| Configuration | Run `npm run check:env` in the intended environment. Review optional notices even on exit 0. Check that preview and production use different database targets and credentials. Record pass or fail only. |
| Recovery | Most recent successful backup time, retention, approved maximum data loss and downtime, isolated restore result and elapsed time. A local source copy does not demonstrate database recovery. |
| Customer journeys | Test sign-in, OTP delivery to a controlled mailbox, account retry, cart, shipping and order status in staging. Verify the support address and email sender separately. |
| Operations | Check scheduler run history for reservation expiry, including last success and next run. Never invoke the expiry endpoint as a health check. Inspect missed jobs and unresolved payment issues before opening checkout. |
| Payments | Require provider eligibility, separate owner approval and evidence from a hosted test checkout, webhook and order reconciliation before enabling live payments. |

Keep credentials, customer details and raw logs out of release notes. Use the check time, operator, outcome and restricted evidence reference.

## Isolated database recovery drill

1. Confirm the source and snapshot timestamp. Use an approved, empty recovery destination with no production routes or workers attached. Stop if the destination is shared or ambiguous.
2. Disable external email, payments, webhooks and background jobs for the drill. Restore only into the isolated destination. Never point a running storefront at the restored database.
3. Compare collection counts, unique and expiry indexes, order totals and reservation quantities against the snapshot-time baseline. Check for missing product references. Account for records that expired since the snapshot. Use aggregate results only.
4. Check that owner access remains restricted. Exercise account and cart recovery with synthetic fixtures in isolation. Record elapsed time and the gap between backup and incident times. Mark a missing baseline or untested workflow as unverified.
5. Keep the restored copy restricted. Schedule cleanup under the owner's approved retention procedure. A drill never authorizes replacing the live database.

## If a release fails

1. Stop the rollout for session exposure, wrong charges, duplicate orders, inconsistent inventory or persistent checkout failures. Record the affected window and deploy ID. Pause affected writes through an approved control if available. Avoid replaying checkout or payment requests.
2. Compare the previous version's database, configuration and webhook requirements with the current state. If incompatible, hold writes and prepare a compatible fix. A code rollback leaves database writes and provider transactions intact.
3. With owner approval, restore the verified previous release on the same target. For a preview regression use a reviewed revert on the development branch. Never reset shared history or promote a preview as a rollback.
4. Check the active deploy ID, homepage, catalogue and signed-out account. Use a controlled account to verify session and cart recovery. Reconcile affected orders, captured payments, refunds and reservations before reopening writes. Escalate discrepancies for review.
5. If data repair is required, preserve the current state first. Recover in isolation and review changes since the backup, including later payments and orders. Obtain separate approval for any live repair. Record the recovery time and remaining issues.

## Investigate a slow Add to Box

Use a controlled preview account and one gift. Record the deploy commit, test time, device, connection type and durations only. Avoid exporting raw requests, cookies or customer details.

1. In browser developer tools, record a Performance trace while adding one gift. The last completed add has two user timing measures. `cart-queue` covers waiting for earlier cart operations. `cart-add` includes that wait, the request and applying its result. It ends before the success animation. Read both before another add replaces them.
2. In Network, inspect the successful POST to `/api/cart/items`. The Server-Timing header reports milliseconds for `setup` (dependency preparation), `session` (session and request checks) and `cart` (body parsing, pricing and saving). Older clients or proxies may omit timings. Missing values are unknown.
3. Compare the first request with later requests using the same deploy. A large setup value warrants checking connection and index initialization. A large queue value warrants checking earlier cart requests. A large cart value warrants checking database timings and concurrent writes. Never bypass session, stock or index checks to improve timings.
4. Compare these with the same time window in Netlify for that exact preview URL, POST method and status 200. Hosting time can include startup before the handler begins. The browser also includes network and scheduling delays. These measurements overlap. Do not add the server and browser numbers together or infer a cold start solely from a slow request.

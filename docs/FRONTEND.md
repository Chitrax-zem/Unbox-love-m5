# Storefront ↔ backend integration (M5 frontend)

The storefront in `preview/` (served at `/preview/index.html`, same origin as `/api/*`) now talks to the real M5 backend.
`preview/` is the source; `npm run sync:preview` copies it to the git-ignored `public/preview/`.

## What is real
| Area | Backend used |
|---|---|
| Register / login / logout / session | `POST /api/auth/register`, `login`, `logout`, `GET /api/auth/me` (HTTP-only cookie; CSRF token held in memory only) |
| Catalogue | `GET /api/products`, `/api/products/:idOrSlug`, `/api/categories` (real MongoDB ids) |
| Cart | `GET /api/cart`, `POST /api/cart/items`, `PATCH`/`DELETE /api/cart/items/:productId` (server prices, stock, shipping) |
| Checkout | `POST /api/checkout` (`idempotencyKey`, `name`, `phone`, `address{line1,line2,city,state,pincode}`) |
| Payment | `POST /api/orders/:id/payment` then Razorpay Checkout, then `POST /api/payments/verify`. **Test keys only**: the storefront refuses any key not starting `rzp_test_` |
| Orders | `GET /api/orders`, `GET /api/orders/:id` (own orders only) |

## Deliberate behaviour / known gaps
* **Mobile number is not collected at registration**: `/api/auth/register` is strict (`name, email, password`) and the auth architecture was not changed. The number is collected and validated at checkout and stored on the order.
* **Password rule is the backend's** (10–128 characters, not common). The old "8 characters" text was wrong.
* **No guest cart**: logged-out visitors are sent to log in when adding. The cart lives only on the server.
* **Product options (variants) are shown but not recorded**: the cart/order contract is `productId + quantity`.
* **Gift note and policy acknowledgement are not sent**: no backend field exists. The checkbox is a client-side gate only.
* **Track order** searches the signed-in customer's own orders by number (no public lookup endpoint exists).
* **Customise/enquiry**: no enquiry API exists. The form validates, then shows a copyable message and says plainly that nothing was sent.
* **Forgot password**: no backend flow exists; the page says so.
* **Favourites** stay in this browser (localStorage). They are the only thing stored there.
* The sample admin screens were removed; the real admin is `/admin`. The footer links to it.
* Placing an order **reserves stock** and creates a Razorpay (test) order, as the existing backend does.
* The yellow notice bar now says "Test mode". Remove it in `preview/index.html` when going live.

## Automated tests
`bash tests/frontend/run.sh` (also step 5 of `tests/run.sh`) starts `tests/frontend/server.ts`, which serves the storefront and routes `/api/*` to the REAL handlers in `src/lib/**` over in-memory repositories, then drives Chromium (`e2e.py`, `layout.py`).
Razorpay Checkout is replaced by a stand-in only in these tests. This proves browser↔handler contracts, cookies, CSRF/Origin, cart/order isolation. It does **not** prove MongoDB, Next.js route wiring, the CDN script, or Razorpay itself.

## Manual tests required (staging, Razorpay TEST keys)
1. Register a new account; confirm it appears in MongoDB `users` with role `customer` and a hashed password.
2. Log in, refresh: still signed in. Log out: `/api/auth/me` returns 401 and the cookie is cleared. Cookie is `__Host-ul_session`, HttpOnly, Secure.
3. Add, change quantity, remove; refresh and log in on a second device: same cart. Check `carts` in MongoDB. Product ids are 24-hex.
4. Try quantity above stock / above 10 / a sold-out item: refused with a message.
5. Checkout with a valid address: order appears in `orders` as `pending_payment`; stock reserved; Razorpay (test) dashboard shows the order.
6. Pay with a Razorpay **test card/UPI**: order becomes `confirmed`/`paid`; check the Razorpay test dashboard payment.
7. Close the Razorpay popup: order stays payable; "Pay now" works again; let one expire (30 min, or run the expiry worker) and confirm stock is released.
8. Failed test payment (Razorpay failure test card): order not marked paid.
9. Webhook: in the Razorpay TEST dashboard set the webhook URL and secret, trigger/resend `payment.captured`; confirm order state, and that resending the same event changes nothing.
10. Log in as a second customer: cannot open the first customer's order URL (not found) and tracking their number finds nothing.
11. Confirm a live key (`rzp_live_`) is refused by the storefront and never configured on staging.
12. Browser console: no CSP/mixed-content errors loading `checkout.razorpay.com` (the repo sets no CSP yet; add `script-src`/`frame-src` for it when CSP arrives in M8).

## Removed / retired
`preview/js/views-admin.js` (sample admin), `preview/js/data/catalogue.js` (the sample catalogue; categories/occasion labels/artwork mapping now live in `preview/js/taxonomy.js`, which has no products, prices or ids), `tests/check.py` and `tests/http_check.py` (asserted removed mock behaviour; layout/a11y/policy/responsive checks were ported to `tests/frontend/layout.py`, real flows are in `e2e.py`).

## Vercel deployment URLs, sign-in and payments (fix)
**Why login/register returned 403 on a unique deployment URL.** Every state-changing auth request must pass a same-origin check, and `Origin` was compared for equality with the single `APP_ORIGIN` (the canonical URL). A page served from a unique deployment host sends `Origin: https://<unique-host>`, which is not `APP_ORIGIN`, so login and register answered `403 csrf_failed` ("The request could not be verified."). The `GET /api/auth/me` 401 for a signed-out visitor is normal.

**Fix.** The accepted origins are now `APP_ORIGIN` plus, only when `VERCEL=1`, the deployment's own host from the variables Vercel injects (`VERCEL_URL`, `VERCEL_BRANCH_URL`), each matched exactly and only if it is a `*.vercel.app` hostname. No wildcard, no suffix match, never taken from the request, `Sec-Fetch-Site`/CSRF-token checks unchanged. Sessions stay per host (`__Host-` cookie), so sign in separately on each host.

**Why checkout returned 503 `payments_not_configured`.** The guard needs ALL THREE of `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` valid (key id like `rzp_test_xxxxxx`, secrets at least 16 characters, no `<placeholder>`). The Vercel variables listed in the report had no `RAZORPAY_KEY_ID`; with it absent the settings are treated as not configured. Previously the reason was swallowed; the server now logs the variable NAMES and fixed reasons (never values) as `[shop] payments not configured: ...`. A `rzp_live_` key is now refused unless `RAZORPAY_ALLOW_LIVE_MODE=true` is set on purpose.

# Authentication and email verification

Both the Next.js shop at `/login` and the storefront at `/preview/index.html#/login` use the same server-side accounts, verification endpoints and session cookies. The storefront registration page is `/preview/index.html#/register`.

## When a customer can sign in

| Action | Result |
| --- | --- |
| Register a new address | Create an unverified customer, queue a six-digit email code and show the code form. No session is issued. |
| Register an existing address | Show the same pending response. Leave the account, password and any active code unchanged. To continue, sign in with the existing password. |
| Sign in with the correct password for an unverified customer | Show the same code form. During the 30-second cooldown, use the current email. After the cooldown, issue a replacement. |
| Submit the current code with the corresponding challenge | Verify the address, consume the code and issue a session. |
| Sign in as an already verified customer or the provisioned owner | Use the password alone. No email is required. |
| Submit an unknown address or an incorrect password at login | Return the same generic credentials error. |

The code verifies a customer's address once. Password reset and recurring multi-factor authentication are separate features.

## HTTP contract

Use same-origin requests. Send JSON for registration, login, resend and confirmation. Their schemas reject unknown fields. The maximum auth request body is 4 KiB. Responses use `Cache-Control: no-store`.

| Endpoint | Request | Success |
| --- | --- | --- |
| `POST /api/auth/register` | `{ name, email, password }` | `202` pending |
| `POST /api/auth/login` | `{ email, password, next? }` | `202` pending or `200` with `{ user, redirectTo }` and a session cookie |
| `POST /api/auth/verification/resend` | `{ email, challenge }` | `202` pending with a replacement challenge |
| `POST /api/auth/verification/confirm` | `{ email, challenge, code, next? }` | `200` with `{ verified: true, user, redirectTo }` and a session cookie |
| `GET /api/auth/me` | Session cookie | `200` with `{ user, csrfToken }` or `401` without a valid session |
| `POST /api/auth/logout` | Same origin and, for a valid session, `X-CSRF-Token` | `200` after revoking the presented session and clearing the cookie |
| `GET /api/account/session-check` | Session cookie | `200` for any signed-in user |
| `GET /api/admin/session-check` | Session cookie | `200` for an owner, `403` for a customer, `401` for an anonymous request |

**A 202 response never signs the customer in.** The response contains `{ otpRequired: true, challenge, resendAfterSec: 30 }`. It carries no user profile or session cookie. A pending response also does not establish that an address exists or that delivery succeeded. Duplicate registration and invalid resends can return an opaque challenge that cannot authorize verification.

1. Keep the normalized email and the 96-character hexadecimal challenge in the active form's memory. Never put the challenge or code in a URL, browser storage, logs or analytics.
2. Send the six digits as a string to preserve leading zeros. Use the latest returned challenge after each resend. A refresh loses the form state. Sign in again with the password to resume.
3. Only continue to a safe local destination after successful login or confirmation and a session check. If the code was consumed but the browser did not retain the cookie, sign in again with the password.

The public profile contains `id`, `name`, `email`, `role`, `emailVerified` and `contactVerificationRequired`. The server reads the role from the database on every authenticated request. Registration can only create a customer. The owner role is immutable and a partial unique index permits at most one owner.

### Errors

The response shape is `{ error: { code, message, problems? } }`. The UI must never infer account existence from a pending result. Invalid, expired, exhausted and previously used codes share a generic failure.

| Status | Meaning |
| --- | --- |
| `400` | Invalid input or invalid verification attempt |
| `401` | Incorrect credentials or missing session |
| `403` | Origin, CSRF or permission check failed |
| `413` or `415` | Request too large or unsupported content type |
| `429` | Rate limit reached. Respect the `Retry-After` header in seconds. |
| `503` | Configuration, dependency or capacity problem |
| `500` | Unexpected request failure |

## Code lifecycle and storage

- `src/lib/auth/verification/otp.ts` generates six digits with Node's `crypto.randomInt`. The email text is “Your Unbox Love verification code is 123456. It expires in 10 minutes.” The number shown here is illustrative.
- The embedded `User.emailOtp` record contains only `issueId`, `codeHash`, `sentAt`, `expiresAt` and `failedAttempts`. The HMAC-SHA256 digest binds the code to the server secret, user ID, normalized address and issuance. The verifier compares digests with `timingSafeEqual`.
- `src/lib/auth/verification/challenge.ts` binds the pending challenge to the account, address, password hash and current issuance. It allows resend for up to 20 minutes from issuance. Verification expires at exactly 10 minutes. After the challenge expires, sign in again.
- Each issuance allows five wrong guesses. Malformed codes submitted with a valid current challenge also count. After five mistakes, even a correct code fails. A replacement is available after the cooldown, subject to the shared rate limits.
- `src/server/auth/otp-operations.ts` guards MongoDB updates by customer identity and current issuance. A replacement invalidates the previous code and challenge. An atomic consume checks expiry and remaining attempts, sets `emailVerified`, `emailVerifiedAt` and `otpSessionsFrom`, and clears the pending record. Only the winning request can proceed to session creation.
- The production adapter schedules delivery with Next.js `after()`. A provider error triggers an attempt to invalidate that issuance without unlocking the cooldown or invalidating a newer code. The customer can request another code after the cooldown. Never log delivery payloads, exception details containing credentials, passwords, OTPs, cookies or keys.

### Existing accounts and links

Existing customers with `emailVerified: true` keep password-only login. A missing or false flag requires verification even for older customers without the checkout flag. Sessions belonging to unverified customers cannot authenticate. Once verified, sessions created before `otpSessionsFrom` remain invalid. The provisioned owner stays on its separate password-only path.

The retired `/verify-email` page clears the old fragment and provides sign-in links. It never submits the token. The confirmation API rejects the legacy token payload. OTP issuance and consumption clear legacy verification fields on the affected user. No bulk account rewrite or deletion is needed.

## Request limits

The MongoDB limiter uses fixed windows shared by server instances. The IP check runs before body parsing and the address check runs after validation. Keys are hashed and email addresses are trimmed and lowercased. A counter-store error returns `503`.

| Action | Per IP | Per email | Window |
| --- | ---: | ---: | --- |
| Register | 10 | 6 | 1 hour |
| Log in | 20 | 8 | 15 minutes |
| Resend | 20 | 5 | 1 hour |
| Confirm | 30 | 15 | 15 minutes |

The 30-second resend cooldown and five-guess limit apply separately. A shared network can exhaust the IP budget. Fixed windows allow a burst across a boundary. See `src/lib/auth/constants.ts` for the rules.

## Passwords, cookies and request protection

- Passwords use NFKC normalization, Node scrypt with N = 2^17, r = 8 and p = 1, a 16-byte salt and constant-time comparison. Existing hashes can be upgraded during login. New customer passwords are 10–128 characters and owner passwords are 14–128. The default hasher permits two concurrent operations and six queued requests per instance.
- MongoDB stores the SHA-256 hash of each opaque 256-bit session token. Successful password login or code confirmation issues a fresh token and revokes the presented token. Sessions expire after 30 days or 7 days of inactivity. The server checks expiry and revocation on every request. TTL cleanup is separate.
- The cookie uses `HttpOnly`, `SameSite=Lax`, `Path=/` and a 30-day maximum age. Production uses `__Host-ul_session` with `Secure` and no `Domain`. Development uses `ul_session`.
- Auth writes check the request origin. If present, `Sec-Fetch-Site` must be `same-origin`. The server checks `Origin` against the configured origins and falls back to `Referer` only when `Origin` is absent. Authenticated writes also require the session-bound `X-CSRF-Token` from `GET /api/auth/me`. Pending OTP requests carry their challenge before a session exists.

## Server configuration

Keep secrets in the host's secret store or a private, ignored local environment file. Never expose them through `NEXT_PUBLIC_*`. The OTP implementation uses the existing auth secret and requires no additional OTP key.

| Variable | Use |
| --- | --- |
| `AUTH_SECRET` | Required random secret of at least 32 characters. Used for CSRF, code digests and pending challenges. Rotation invalidates existing challenges, codes and CSRF tokens. Session hashes remain valid. |
| `APP_ORIGIN` | Exact HTTPS site origin in production, without a path. Development defaults to `http://localhost:3000`. On Vercel, valid platform-provided deployment and branch origins are also accepted. |
| `RESEND_API_KEY` | Server-only delivery credential. The provider is configured only when both mail variables are nonempty. |
| `RESEND_FROM_EMAIL` | Sole source of the sender address. Use a sender on a verified domain for customer delivery. The current test sender is limited to the account owner's inbox. |
| `TRUST_PROXY_HEADERS` | Enable only behind a trusted proxy that overwrites forwarding headers. Vercel enables proxy trust automatically. |
| `OWNER_SETUP_SECRET` | Private provisioning shell only, at least 32 characters. Keep it out of environment files and the deployed application. |

If the mail provider is missing, new registration, unverified login and resend return `503`. Verified customers and the owner can still sign in. A valid outstanding code can still be confirmed while the provider is unavailable. A successful database health check does not test email delivery.

### Netlify migration checks

- Give the isolated site its own auth secret and set `APP_ORIGIN` to its exact HTTPS origin. Keep the production database credentials off the test site. Netlify uses `PREVIEW_MONGODB_URI` and the fixed `unbox_love_preview` database during this phase.
- Next.js embeds only public Netlify addresses from `DEPLOY_URL` and `DEPLOY_PRIME_URL`. The server checks those exact addresses against the runtime site name. Custom domains must be explicitly configured through `APP_ORIGIN`. Never add a wildcard. Rebuild after a site rename.
- Leave `TRUST_PROXY_HEADERS` unset on Netlify. With the production runtime and Netlify site metadata, auth reads only `X-NF-Client-Connection-IP`. Missing or malformed values share the existing `unknown` rate limit. Verify distinct client buckets on the isolated deployment before launch.
- Test registration, resend, confirmation, returning customer login and an owner category edit on the intended origin. Cookies are host-only. Sign in separately on each host. Check actual deferred email delivery separately from the in-memory tests.

### Local and production setup

1. Configure the intended MongoDB environment and server variables privately. Use an isolated development database for local testing.
2. For a new database, run `npm run db:indexes` against the intended target before accepting traffic. Production checks required indexes and refuses authentication when they are missing.
3. Run `npm run dev` for local HTTP testing. The production configuration requires a non-local HTTPS origin.
4. For initial owner setup only, run `npm run owner:provision` in a private shell with a securely generated setup secret. Follow the hidden prompts and clear the shell variable afterward. The script refuses a second owner or an existing customer address. Never reprovision an existing owner during an OTP rollout.

## Validation

Run these checks from the repository root with project dependencies installed. The two frontend test files use the actual auth handlers with an in-memory mailbox. They run separately from the unit test runner.

```powershell
npm.cmd run check:preview
node --import tsx --test tests/frontend/otp-next.test.cjs tests/frontend/otp-storefront.test.cjs
npm.cmd run test:unit
npm.cmd run typecheck
npm.cmd run build
```

The build runs the preview synchronization script first. Edit the storefront source under `preview/` and keep generated copies under `public/preview/` synchronized. The optional `npm run test:integration` suite requires a dedicated test MongoDB URI. Never target production with test fixtures.

### Browser checks before release

Use an isolated test environment and an inbox authorized for the configured sender. Do not delete or reset an existing verified account to test registration.

1. In a signed-out browser, register a fresh test customer. Check that the code screen appears, resend is disabled for 30 seconds and `/api/auth/me` returns `401`.
2. Confirm receipt, request a replacement after the cooldown and verify that the first code fails. The newest code should sign in once and restore the intended destination.
3. Sign out and log in again. A verified customer should need only the password.
4. Leave a separate test registration unfinished, then sign in with its correct password. Confirm the code prompt appears without a session. Exercise both storefronts.
5. Open the retired verification page and check that it directs the customer to sign in without sending a link token. Confirm checkout has no legacy verification banner.

Record only pass/fail outcomes and sanitized errors. A passing local build does not establish deployed delivery or database behavior.

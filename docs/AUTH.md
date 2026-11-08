# Authentication and authorization (Milestone 3)

Customers register and sign in with email + password; there is exactly one **owner** account, created only by a private script. Everything is enforced on the server; hiding buttons is never authorization.

> The storefront preview's login/register screens still use the mock `UL.auth` (localStorage). They are **not** wired to these APIs yet — that is a separate, deliberately untouched frontend change.

## Endpoints

| Method + path | Purpose | Notes |
|---|---|---|
| `POST /api/auth/register` | create a **customer**, sign in | body `{ name, email, password }`, strict; 201 / 400 / 409 / 429 |
| `POST /api/auth/login` | sign in | body `{ email, password, next? }`; 200 / 400 / 401 (generic) / 429; returns a sanitised `redirectTo` |
| `POST /api/auth/logout` | revoke session, clear cookie | needs same origin **and** `X-CSRF-Token` when a session exists |
| `GET /api/auth/me` | `{ user: {id,name,email,role}, csrfToken }` | 401 if no valid session |
| `GET /api/account/session-check` | authorization probe | 401 anonymous · 200 any signed-in user |
| `GET /api/admin/session-check` | authorization probe | 401 anonymous · **403 customer** · 200 owner |

The two `session-check` routes expose nothing but "allowed"; Milestone 4's real admin routes call `requireOwner` (and `requireCsrf` for writes) from `src/lib/auth/authz.ts` the same way.

Errors: `{ "error": { "code", "message", "problems?" } }`, fixed text only. All responses are `Cache-Control: no-store`. Status codes: 400 invalid input, 401 unauthenticated, 403 forbidden/CSRF, 409 email taken, 413/415 bad body, 429 rate limited (+`Retry-After`), 503 unavailable/busy (+`Retry-After` when busy), 500 unexpected. No MongoDB error, stack trace, secret, hash or submitted value is ever returned or logged (logs carry the error *name* and code only).

## Design

**Passwords.** `crypto.scrypt` from Node (no dependency): N=2^17, r=8, p=1 (OWASP minimum), 16-byte random salt per hash, NFKC-normalised, parameters stored in the hash (`$scrypt$ln=17,r=8,p=1$salt$key`) so migrating to Argon2id later is "add a verifier, rehash on login" (`needsRehash` already upgrades weaker stored hashes on login). Comparison is `timingSafeEqual`. Length 10–128 characters (owner: 14+), a built-in common-password blocklist, not your own name/email. Hashing is bounded per instance: at most 2 concurrent (~256 MiB) + 6 queued; beyond that requests get `503 busy` instead of exhausting memory. A tampered stored hash cannot force more than 256 MiB (`ln ≤ 18`).
*Why not `argon2`:* Node 22 has no built-in Argon2 and a native package cannot be installed/verified in every build environment; scrypt is OWASP's recommended alternative. Say so if you want `argon2` instead.

**Sessions.** Opaque 256-bit random tokens (`crypto.randomBytes`). MongoDB stores only `SHA-256(token)`; the token exists only in the cookie. Absolute lifetime 30 days, idle timeout 7 days (`lastSeenAt` refreshed at most every 5 minutes), both **enforced in code on every request**; the TTL index on `purgeAt` is only cleanup. A new token is issued on every login and registration, and the presented old one is revoked (fixation defence). Logout revokes server-side. `revokeAllSessionsForUser` exists for the first privilege-sensitive change (password change/reset — not built yet) and must be called there.

**Cookie.** `HttpOnly`, `SameSite=Lax`, `Path=/`, `Max-Age` 30 d. Production: name `__Host-ul_session` + `Secure` (the `__Host-` prefix requires Secure, `Path=/`, no `Domain`; production also requires an https `APP_ORIGIN`). Development: `ul_session`, no `Secure` (plain http://localhost). Logout clears with the same name and attributes. Never in a URL, `localStorage` or `sessionStorage`.

**CSRF (two layers).** (1) Every state-changing auth request must be same-origin: `Sec-Fetch-Site` (if sent) must be `same-origin`; `Origin` must equal `APP_ORIGIN` exactly (`null`, subdomains, other ports/schemes rejected); `Referer` only if `Origin` is absent; neither ⇒ rejected; JSON-only bodies. (2) Authenticated writes additionally need `X-CSRF-Token` = `HMAC-SHA256(AUTH_SECRET, "csrf:" + sessionTokenHash)`, bound to the current session, compared in constant time; obtain it from `GET /api/auth/me`. `SameSite` is defence in depth, not the defence.

**Roles.** `customer` | `owner`. Registration is strict-validated (unknown fields such as `role`, `isAdmin`, `permissions`, `emailVerified`, `_id`, session data ⇒ 400) and the service creates customers through `createCustomer`, which has no role parameter. The role is read from the **database account on every request**, never from the client. `role` is `immutable` in Mongoose, and a **partial unique index on `role: 'owner'`** guarantees at most one owner at the database level.

**Owner provisioning** (`npm run owner:provision`) — private CLI, never HTTP; see below.

**Rate limiting** (`src/server/auth/mongo-rate-limiter.ts`). Shared across all serverless instances using MongoDB (already a dependency): one atomic `findOneAndUpdate($inc, upsert)` per (hashed key, fixed window). Keys are SHA-256 hashes (no raw IP/email stored); emails are normalised first; IPv6 is bucketed by /64. Rules: login 20 per IP and 8 per account per 15 min; registration 10 per IP per hour; every attempt counts. **Fails closed:** if the counter store errors, the request is refused (503). Memory limiting exists only for tests. Proxy headers are honoured only on Vercel (automatic) or with `TRUST_PROXY_HEADERS=true`; otherwise all clients share one `unknown` bucket (safe but coarse).

## Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `AUTH_SECRET` | **yes**, no default anywhere | ≥ 32 chars; HMAC key for CSRF tokens. Generate: `openssl rand -base64 48` or `node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"`. |
| `APP_ORIGIN` | production (dev defaults to `http://localhost:3000`) | exact site origin, https in production, no path. Per-environment on Vercel (preview URLs differ!). |
| `TRUST_PROXY_HEADERS` | optional | `true` only behind a proxy that overwrites `X-Forwarded-For`/`X-Real-IP`. |
| `OWNER_SETUP_SECRET` | only for the provisioning run | ≥ 32 chars; **set in your shell, never in `.env*` and never on the deployed app**. The web app never reads it. |

If auth is misconfigured the auth endpoints answer a generic 503 and log the variable **names** with fixed reasons (never values). `npm run check:env` only validates the database variables; auth variables are checked at the first auth request.

## Setup (local)

```powershell
# 1. add to .env.local (never commit it)
#    AUTH_SECRET=<48 random bytes, see above>
#    APP_ORIGIN=http://localhost:3000
npm install                 # no new dependencies in Milestone 3
npm run db:indexes          # creates users/sessions/rate-limit indexes (required once per database)
npm run dev
```

### Provision the owner (once)
PowerShell:
```powershell
$env:OWNER_SETUP_SECRET = [Convert]::ToBase64String((1..48 | ForEach-Object { Get-Random -Maximum 256 }) -as [byte[]])
# keep that value for the prompt below (it is only in this shell), then:
npm run owner:provision
Remove-Item Env:OWNER_SETUP_SECRET
```
Bash: `export OWNER_SETUP_SECRET="$(openssl rand -base64 48)"; npm run owner:provision; unset OWNER_SETUP_SECRET`
(`Get-Random` is not cryptographic; for production generate the secret with `openssl` or Node's `crypto.randomBytes`.)
The script asks (hidden input) for the setup secret, then name, email, password (14+ chars) twice. It refuses when an owner already exists, when the email is already registered (it **never promotes** an account), when the setup secret is missing/short/placeholder or found in an `.env` file, and when the required indexes are missing (it creates them first). It prints no secret and no hash.

### Production
1. Set `AUTH_SECRET`, `APP_ORIGIN=https://your-domain`, `MONGODB_*` in the host's secret store (not `NEXT_PUBLIC_*`). Do **not** set `OWNER_SETUP_SECRET` there.
2. Run `npm run db:indexes` against the production database (autoIndex is off in production; the app **checks** the unique email / one-owner / session indexes and refuses auth requests if they are missing).
3. Provision the owner from your own machine with the production `MONGODB_URI` set in the shell for that one command, then unset both.
4. Rotating `AUTH_SECRET` invalidates outstanding CSRF tokens (clients re-fetch `/api/auth/me`) but not sessions.
5. **Lost owner password:** provisioning refuses once an owner exists. Recovery is a deliberate manual database operation (remove the owner document, re-run provisioning); a proper reset flow needs email delivery (not in this milestone).

## Testing
`npm test` (unit + typecheck) runs everything that needs no database. `npm run test:integration` runs the MongoDB-backed tests **only if** `TEST_MONGODB_URI` is set; they use a throwaway `unbox_love_test_<random>` database and drop it. Manual smoke test with curl (needs `Origin`):
```bash
curl -i -X POST localhost:3000/api/auth/register -H "Content-Type: application/json" -H "Origin: http://localhost:3000" \
  -d '{"name":"Test User","email":"test@example.com","password":"a-long-unusual-passphrase-1"}' -c jar.txt
curl -i localhost:3000/api/auth/me -b jar.txt          # 200, includes csrfToken
curl -i localhost:3000/api/admin/session-check -b jar.txt   # 403 for a customer
```

## Security review (Milestone 3)
Done by reading the implementation against these questions; fixes were applied and tested (see mutation list in `MILESTONE-3.md`).

| Area | Result |
|---|---|
| scrypt | **Fixed:** unbounded concurrent hashing (memory exhaustion) → bounded pool + 503; stored-cost bound tightened 20→18. Verified: OWASP cost, per-hash random salt, `timingSafeEqual`, 128-char cap, NFKC. |
| Sessions | Absolute and idle expiry both enforced per request; revocation checked per request; rotation on login/register. **Residual:** no password-change flow yet to exercise `revokeAllSessionsForUser`; no per-user session cap or "sign out everywhere" UI. |
| CSRF | HMAC bound to the session hash; missing/`null`/foreign/same-site Origin rejected before body parsing. **Residual:** token is readable by same-origin script, so XSS defeats it (like any CSRF token); `APP_ORIGIN` must match each deployment's URL exactly. |
| Owner | One-owner rule is a **database** guarantee (partial unique index; script verifies it exists first). **Fixed:** script now refuses a setup secret loaded from an `.env` file. Web code never references `OWNER_SETUP_SECRET` (structural test). **Residual:** the real index behaviour under concurrency is covered only by the opt-in integration test. |
| Rate limiting | Atomic per-window upsert; correctness does not rely on TTL cleanup; keys hashed and normalised; **fixed:** IPv6 now bucketed by /64. Fails closed. **Residual:** fixed windows allow 2× bursts at a boundary; an attacker can lock a victim's account for up to 15 min with 8 bad attempts (account lockout DoS); shared NATs share an IP bucket; one extra DB write per attempt. |
| Cookies | Verified dev/prod attribute sets and `__Host-` prerequisites; production requires https `APP_ORIGIN`. **Note:** `next start` on http://localhost has `NODE_ENV=production`, so auth answers 503 there by design — test with `npm run dev` or behind https. |
| Mass assignment | Strict schemas reject unknown fields (also `__proto__`/`constructor` payloads); customers created through a role-less repo method; role immutable in the model. |

## Known limitations
- No email verification, password reset, MFA, or "remember me" options; registration reveals whether an email is taken (409, rate limited) — unavoidable without an email flow.
- Frontend preview not wired to the API yet.
- Mongoose/Next-dependent files and all database behaviour must be verified on your machine (see `MILESTONE-3.md`).

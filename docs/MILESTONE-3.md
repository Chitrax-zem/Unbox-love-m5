# Milestone 3 — secure auth + owner authorization

Status: 🟡 **written and tested offline; not yet verified on a full install.** See "Not run" before relying on it. Not production-ready — see limitations.

## What was run here (sandbox; npm and the network are blocked)
| Check | Result |
|---|---|
| Framework-free unit tests (`tests/unit-offline.sh`, zod 3.25.76) | **183 passed, 0 failed** |
| Strict `tsc` over `src/lib` + `tests/unit` | clean |
| Syntax parse of every other `.ts` file (models, Mongo repo, routes, scripts, integration test) | parses (this is **not** type-checking) |
| Preview suite (Playwright, 3 viewports) | 141/141 |
| Preview sync, colour contrast, HTTP check | pass |
| Mutation checks (~35: e.g. removed CSRF check, shared salt, no `Secure`, no `__Host-`, unbounded hashing, relaxed cost bound, window never resets, un-normalised email/IPv6) | all caught; 2 initial survivors fixed with new tests |

## NOT run (you must run these)
`npm run typecheck` (Mongoose 9 / Next 16 types for the server layer), the real `npm test`, `npm run build`, `npm audit` (no dependency changes were made, but unverified), unit tests on zod 4.6.7, `npm run db:indexes`, `npm run owner:provision`, and **both** MongoDB integration suites (`TEST_MONGODB_URI` not set). The Mongo repository, atomic rate limiter, partial unique index and concurrency behaviour are therefore verified only by reading and by the in-memory model.

## Commands for you
```powershell
npm install
npm run typecheck
npm test
npm run build
npm audit
npm run db:indexes
# optional, against a THROWAWAY database only (set in your shell, never committed):
$env:TEST_MONGODB_URI = "<throwaway local/Atlas test cluster URI>"; npm run test:integration; Remove-Item Env:TEST_MONGODB_URI
```
If `typecheck` reports errors in the Mongoose/Next files, send me the messages (no secrets involved) and I will fix only those.

## Dependencies / env
New dependencies: **none** (scrypt, HMAC, SHA-256 are Node built-ins; scripts import `@next/env`, already installed with Next). New env vars: `AUTH_SECRET`, `APP_ORIGIN` (required), `TRUST_PROXY_HEADERS` (optional), `OWNER_SETUP_SECRET` (shell-only, provisioning), `TEST_MONGODB_URI` (tests only). Details in `AUTH.md`.

## Changed / new files
- **Core (pure):** `src/lib/auth/` — `constants, schemas, common-passwords, password, tokens, cookies, origin, redirect, rate-limit, env, types, dto, service, authz, handlers, provision`.
- **Server:** `src/server/models/{user,session,rate-limit}.ts`, `src/server/auth/{mongo-repo,mongo-rate-limiter,indexes,index}.ts`.
- **Routes:** `src/app/api/auth/{register,login,logout,me}/route.ts`, `src/app/api/account/session-check/route.ts`, `src/app/api/admin/session-check/route.ts`.
- **Scripts:** `scripts/provision-owner.ts` (new), `scripts/run-unit-tests.mjs` (new), `scripts/create-indexes.ts` (extended).
- **Config:** `package.json` (`test:unit`, `owner:provision`), `.env.example`.
- **Tests:** `tests/unit/{auth-core,auth-flows,auth-authz,auth-abuse}.test.ts`, `tests/unit/helpers/auth-fixtures.ts`, `tests/unit/env-example.test.ts` (updated), `tests/integration/auth.mongo.test.ts` (new, opt-in), `tests/unit-offline.sh`.
- **Docs:** `docs/AUTH.md`, `docs/MILESTONE-3.md`, `docs/ROADMAP.md`, `README.md`, `docs/test-results.txt`.
- Frontend preview: **untouched**.

## Merging into your Windows project
Do not overwrite `.env.local`, `package-lock.json`, `node_modules`. Copy the new/changed files above; in `package.json` add the `test:unit` and `owner:provision` scripts; add `AUTH_SECRET` and `APP_ORIGIN` to `.env.local` yourself.

## Review findings (summary; detail in `AUTH.md`)
Fixed during review: unbounded concurrent scrypt (now 2 running + 6 queued, else 503); stored-hash cost bound 20→18; IPv6 rate-limit evasion (now /64); percent-encoded CR/LF/backslash accepted by redirect sanitiser; owner script accepting a setup secret from an `.env` file. Confirmed sound: salts, constant-time compares, session expiry/rotation/revocation, session-bound CSRF with strict Origin, one-owner DB index, strict registration schema, cookie attributes.

## Security limitations
Registration 409 reveals registered emails; account lockout can be abused; fixed-window 2× boundary burst; shared-NAT IP buckets; hashing cap is per instance; no email verification/reset/MFA; lost owner password needs manual DB recovery; custom session code (not Auth.js) and scrypt (not Argon2id) are deliberate and documented; preview login forms still mock; the two `session-check` probe routes are temporary until M4.

Milestone 4 has **not** been started.

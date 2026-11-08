# Milestone 1 — Next.js migration and database connection

Scope: project scaffold, environment validation, MongoDB connection code, health endpoint, and a bridge that keeps the original preview working. **No models, auth, payments or uploads** (M2+).

## What was done
- Found an existing M1 scaffold in the project and **inspected it before changing anything** (nothing overwritten). Kept its structure.
- Preview untouched in `preview/`; `scripts/sync-preview.mjs` copies it to `public/preview/` with a hash-verified manifest (`--check` detects stale copies). `/` redirects to `/preview/index.html`.
- `src/lib/env-schema.ts`: Zod validation of `MONGODB_URI` / `MONGODB_DB_NAME`; errors name the variable but **never echo values**; production rejects localhost/loopback/IPv6/0.0.0.0 URIs.
- `src/server/db.ts`: cached Mongoose connection (`bufferCommands:false`, 5 s server selection, pool 10, `autoIndex` off in production); `src/app/api/health/route.ts`: 200 only if the DB answers, else 503, coarse body, `no-store`.
- `.env.example` with placeholders only; `.env*` git-ignored.

## Changes I made to the scaffold
| Change | Why |
|---|---|
| Localhost guard missed `[::1]`, `127.0.0.2`, `0.0.0.0` | Real defect, found by test; fixed, with a counter-test that `127.example.com` is still allowed |
| A "does not echo secret" test never reached the check it claimed | Test bug; fixed |
| `next ^15` / `mongoose ^8` → `next ^16` / `mongoose ^9`, Node ≥ 20.19 | Current supported lines per official docs (2026-10-28) |
| Schema moved to `zod/v4` API | Forward-compatible with Zod 4 |
| Added `tests/unit/env-example.test.ts` | Fails if `.env.example` drifts from the schema or gains real-looking secrets (mutation-tested) |
| `tests/http_check.py` now also checks `public/preview/` at `/preview/index.html` | Verifies the exact layout Next serves |
| Added `tests/unit-offline.sh` | Runs unit tests + strict tsc without `npm install` |

## Verified (actually run, 2026-10-28)
- `./tests/run.sh`: JS syntax ok; sync 14 files + check ok; 27/27 contrast pairs; **20/20 unit tests**; **strict `tsc` clean** (TypeScript 6.0.3, `src/lib` + `tests/unit` only); static HTTP check passes for both layouts; **141/141 preview browser checks**.

## Owner-reported results (Windows, Node 22.18.0, npm 10.9.3, 2026-10-29)
Reported by the owner; I did not run these myself.
- `npm install` ok (53 packages) · `npm run typecheck` passed · `npm test` passed (20 tests, 0 failures) · `npm run build` passed (Next.js 16.4.3) · `npm run dev` starts.
- `GET /api/health` → **503** with log `[db] configuration problem with: MONGODB_URI`. This is the designed behaviour when `MONGODB_URI` is missing, a placeholder, or malformed. It does not show whether Atlas is reachable.
- `npm audit`: 1 high advisory on zod 3.25.76. Next warned about a parent `package-lock.json` in the home folder.

## Follow-up fixes (this pass)
| Issue | Cause | Change |
|---|---|---|
| Zod advisory | GHSA-mrhx-c7xc-m3w5 ("memory exhaustion validating oversized constrained collections") affects zod `<4.6.6`; the 3.x line has no patch. | `package.json`: `zod ^3.25.0` → `^4.6.6`. `import 'zod/v4'` kept: zod docs say it works forever, and `error.code` values used (`invalid_type`, `custom`, `invalid_format`) are Zod 4 codes. |
| Turbopack root warning | No lockfile at a clear root, so Next inferred one from a parent folder. | `next.config.ts`: `turbopack: { root: process.cwd() }`. Optional: delete the stray `C:\Users\Lenovo\package-lock.json` if it is not yours. |
| 503 unexplained | Health log printed only the variable name. | `db.ts` now logs name + fixed reason (e.g. `MONGODB_URI is required`), never a value. New `npm run check:env` prints the same without starting the server. |

## Not yet verified
| Item | Status |
|---|---|
| Zod 4.6.6 with the unit tests and `tsc` | I could only run them on zod 3.25.76 (the `zod/v4` API). Please run `npm install` then `npm test` once. |
| `npm run check:env` | New; written without `@next/env` available here. Syntax-checked only. |
| Turbopack warning gone | Needs one `npm run dev` / `npm run build` on your machine. |
| Live Atlas connection, `/api/health` → 200 | Needs a valid `MONGODB_URI` in `.env.local`. |

## Getting /api/health to 200
1. Copy `.env.example` to `.env.local` in the project root (Windows: make sure it is not saved as `.env.local.txt`; run `dir /a` to see real names).
2. Replace every `<placeholder>` in `MONGODB_URI`; URL-encode special characters in the password. Never paste it in chat.
3. `npm run check:env` → expect `OK`. If it prints a PROBLEM line, that line (no values) is safe to share.
4. Restart `npm run dev` (env files are read at start-up), then open `/api/health`.
5. If 503 persists with `check:env` OK, the server log line `[db] ping failed: <ErrorName> <code>` plus Atlas Network Access (your current IP allowed) and user/password are the next things to check.

## MongoDB Atlas setup
1. Create a free (M0) cluster; create a **database user** with a strong password scoped to this database (not an admin user).
2. Network Access: allow your current IP for development (avoid `0.0.0.0/0` in production; Vercel-style hosts need a deliberate decision, covered in M8).
3. Copy the `mongodb+srv://` string into `.env.local` as `MONGODB_URI` (URL-encode special characters in the password). Never commit it or paste it into chat.

## Open decisions for M2
- `server-only` blocks CLI scripts; plan is to move the connection core to a non-`server-only` module (see `MIGRATION.md`).
- Whether to wait for a working `npm install` before M2 (recommended, so new code is type-checked against real packages).

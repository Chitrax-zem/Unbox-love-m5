# Milestone 2 — product/category models and public catalogue API

Scope: models, validation, read-only public API, tests. **No** auth, admin CRUD, uploads, cart, checkout or payments. **No seed data:** nothing from the preview's sample catalogue is inserted, so `/api/products` returns an empty list until real products are added in Milestone 4. The preview storefront is unchanged and still uses its own mock data.

## Design
- **Pure core** (`src/lib/catalogue/`, no framework imports → fully unit-testable): `constants`, `schemas` (Zod write gate), `query` (query-string validation), `filter` (MongoDB match/sort builder), `dto` (explicit public shapes), `service` (rules, over a `CatalogueRepo` interface), `handlers` (status codes, error bodies, cache headers).
- **Mongo layer** (`src/server/`): `models/category.ts`, `models/product.ts`, `catalogue/mongo-repo.ts` (implements `CatalogueRepo`), `catalogue/index.ts` (connects, returns the repo).
- **Routes** (thin wrappers): `src/app/api/products/route.ts`, `src/app/api/products/[idOrSlug]/route.ts`, `src/app/api/categories/route.ts`.
- **Visibility is structural:** the repo contract has no way to request non-published products; `buildMatch` hard-codes `status: 'published'`; the service re-checks status of every record it emits; a product in a hidden category is also non-public.
- Search text only ever becomes an escaped substring regex; no client object reaches a query.
- Sold-out items sink to the end of every list (as in the preview), done with an aggregation `$addFields` so stock changes never need a denormalised flag.

## Files
New: `src/lib/catalogue/{constants,schemas,query,filter,dto,service,handlers}.ts`, `src/server/models/{category,product}.ts`, `src/server/catalogue/{mongo-repo,index}.ts`, the three route files, `scripts/create-indexes.ts`, `tests/unit/catalogue-{schemas,query,filter,service,handlers}.test.ts`, `tests/unit/helpers/catalogue-fixtures.ts`, `tests/integration/catalogue.mongo.test.ts`, `docs/API.md`, this file.
Changed: `package.json` (scripts `test:integration`, `db:indexes`), `.env.example` (commented `TEST_MONGODB_URI`), `docs/ROADMAP.md`, `README.md`.
Not changed: everything under `preview/`.

## Verified (actually run in the build workspace)
- 80 unit tests in total (21 from Milestone 1 + 59 new) pass (Zod 3.25.76 `zod/v4` API) and strict `tsc` is clean for `src/lib` + `tests/unit` (TypeScript 6.0.3).
- Mutation checks: removing the `status` filter, the service's status guards, the SKU allow-list, regex escaping, the integer-price rule or the page cap each makes a test fail.
- Every new TS file parses; the preview suite (141 checks), sync check and contrast checks still pass.

## NOT verified here — please run on your machine
| Item | Why |
|---|---|
| `npm run typecheck` over the Mongoose models, `mongo-repo.ts`, routes, `tests/integration` | mongoose / next cannot be installed here. These are the most likely place for a type error against Mongoose 9 / Next 16 (e.g. `lean()` result types, `aggregate` pipeline typing). |
| `npm run build` | needs Next |
| Real `GET /api/products`, `/api/products/:idOrSlug`, `/api/categories` | needs Next + your database |
| `npm run test:integration` | needs MongoDB; skipped without `TEST_MONGODB_URI` |
| Unit tests on **Zod 4.6.7** | run `npm test` (they were run here on 3.25.76) |
| `npm run db:indexes` | needs MongoDB |

## Run on your machine
```bash
npm install
npm test                      # unit tests + typecheck (expect 80 tests, 0 failures)
npm run build
npm run dev                   # then: curl "localhost:3000/api/products"  -> { "items": [], "pagination": {...} }
npm run db:indexes            # once per database: creates the unique slug/SKU indexes
# optional, needs a user that can create databases; uses a throwaway DB and drops it:
#   set TEST_MONGODB_URI in .env.local or your shell, then:
npm run test:integration
```
Expect the empty list above: there are deliberately no products yet.

## Limitations
- No way to create products yet (admin CRUD is Milestone 4); until then only the integration test writes data, to a throwaway database.
- Search is a case-insensitive substring match on name/description/occasion; it does not search category names and is not indexed (fine for a small catalogue; revisit in Milestone 8 with a text index or Atlas Search).
- The occasion list is a constant in `constants.ts` (mirrors the preview), not a collection.
- Production runs with `autoIndex` off: run `npm run db:indexes` after deploying so unique slug/SKU are enforced by the database, not only by validation.
- Public caching is 30 s; a stock change can show stale availability for that long. Checkout (Milestone 5/6) re-checks stock on the server and does not rely on this API.

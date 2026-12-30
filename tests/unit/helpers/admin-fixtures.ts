/**
 * Test-only fixtures for the owner dashboard: an honest in-memory AdminRepo (same uniqueness and
 * filter semantics as the MongoDB indexes/builders), an owner + customer with REAL sessions created
 * through the auth handlers, a request builder, and a fake Cloudinary `fetch`. All data is fake.
 */
import { handleLogin } from '../../../src/lib/auth/handlers';
import { csrfTokenFor, hashSessionToken } from '../../../src/lib/auth/tokens';
import { CATEGORY_LOCK_TTL_MS } from '../../../src/lib/admin/constants';
import { LOW_STOCK_THRESHOLD } from '../../../src/lib/catalogue/constants';
import type { ProductInput, CategoryInput } from '../../../src/lib/catalogue/schemas';
import type { CloudinaryConfig } from '../../../src/lib/admin/cloudinary';
import type { AdminDeps } from '../../../src/lib/admin/handlers';
import type { AdminRepo, StoredCategory, StoredProduct } from '../../../src/lib/admin/types';
import { cookieFrom, fastHasher, makeDeps, ORIGIN, PASSWORD, SECRET, tokenFrom } from './auth-fixtures';

export const CAT_A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
export const CAT_B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
export const CLOUD: CloudinaryConfig = { cloudName: 'demo-cloud', apiKey: '123456789012345', apiSecret: 'fixture-api-secret-abcdefghij' };

export const ownedImage = (n: number | string, alt = 'fixture') => ({
  url: `https://res.cloudinary.com/${CLOUD.cloudName}/image/upload/v1700000000/unbox-love/products/img${n}.jpg`,
  alt,
  publicId: `unbox-love/products/img${n}`,
});

let seq = 0;
const newId = () => (++seq).toString(16).padStart(24, '0');

type Hooks = {
  /** Runs inside createProduct just BEFORE the (atomic) insert: lets a test slip a category deletion in between the service's check and the insert. */
  beforeInsert?: () => Promise<void>;
  /** Runs inside countProductsInCategory just AFTER the count was taken. */
  afterCount?: () => Promise<void>;
  countThrows?: boolean;
};

export function memoryAdminRepo(opts: { jitter?: boolean } = {}) {
  const hooks: Hooks = {};
  const locks = new Map<string, Date>(); // category id -> lock time
  const orderRefs = new Set<string>();   // product ids "referenced by orders" (Milestone 5 seam)
  const wait = async () => { if (opts.jitter) await new Promise((r) => setTimeout(r, Math.floor(Math.random() * 3))); };
  const lockLive = (id: string, now: Date) => { const t = locks.get(id); return !!t && now.getTime() - t.getTime() < CATEGORY_LOCK_TTL_MS; };
  const products = new Map<string, StoredProduct>();
  const categories = new Map<string, StoredCategory>();
  const calls = { total: 0, inserts: 0 };
  const now = () => new Date();
  const mk = (id: string, slug: string, name: string, order: number, visible = true): StoredCategory => ({ id, slug, name, description: '', order, visible, createdAt: now(), updatedAt: now() });
  categories.set(CAT_A, mk(CAT_A, 'fixture-cat-a', 'Fixture Category A', 1));
  categories.set(CAT_B, mk(CAT_B, 'fixture-cat-b', 'Fixture Category B', 2));

  const slugTaken = (slug: string, exceptId?: string) => [...products.values()].some((p) => p.slug === slug && p.id !== exceptId);
  const skuTaken = (sku: string, exceptId?: string) => [...products.values()].some((p) => p.sku === sku && p.id !== exceptId);
  const catSlugTaken = (slug: string, exceptId?: string) => [...categories.values()].some((c) => c.slug === slug && c.id !== exceptId);
  const asProduct = (id: string, i: ProductInput, createdAt: Date): StoredProduct => ({
    id, slug: i.slug, name: i.name, sku: i.sku, description: i.description, categoryId: i.categoryId, occasions: [...i.occasions],
    pricePaise: i.pricePaise, comparePricePaise: i.comparePricePaise, stock: i.stock, status: i.status, featured: i.featured,
    isNewArrival: i.isNewArrival, customizable: i.customizable, variants: i.variants.map((v) => ({ label: v.label, options: [...v.options] })),
    details: { ...i.details }, images: i.images.map((x) => ({ ...x })), createdAt, updatedAt: now(),
  });
  const matches = (p: StoredProduct, c: { tokens: string[]; categoryId?: string; status?: string; stock?: string }) =>
    (!c.categoryId || p.categoryId === c.categoryId) && (!c.status || (c.status === 'active' ? p.status !== 'archived' : p.status === c.status)) &&
    (!c.stock || (c.stock === 'restock' ? p.stock <= LOW_STOCK_THRESHOLD : c.stock === 'out' ? p.stock <= 0 : c.stock === 'low' ? p.stock >= 1 && p.stock <= LOW_STOCK_THRESHOLD : p.stock > LOW_STOCK_THRESHOLD)) &&
    c.tokens.every((t) => (p.name + '\n' + p.sku).toLowerCase().includes(t.toLowerCase()));

  const repo: AdminRepo = {
    async dashboardCounts() {
      calls.total += 1;
      const all = [...products.values()];
      const live = all.filter((p) => p.status !== 'archived');
      return {
        totalProducts: all.length, published: all.filter((p) => p.status === 'published').length, draft: all.filter((p) => p.status === 'draft').length,
        archived: all.filter((p) => p.status === 'archived').length,
        lowStock: live.filter((p) => p.stock >= 1 && p.stock <= LOW_STOCK_THRESHOLD).length, outOfStock: live.filter((p) => p.stock <= 0).length,
        totalCategories: categories.size,
      };
    },
    async listProducts(c) {
      calls.total += 1;
      const list = [...products.values()].filter((p) => matches(p, c)).sort((a, b) =>
        c.stock === 'restock' ? a.stock - b.stock || a.id.localeCompare(b.id) : b.updatedAt.getTime() - a.updatedAt.getTime() || b.id.localeCompare(a.id));
      return { items: list.slice(c.skip, c.skip + c.limit), total: list.length };
    },
    async findProduct(id) { calls.total += 1; return products.get(id) ?? null; },
    async createProduct(input) {
      calls.total += 1;
      await wait();
      await hooks.beforeInsert?.();
      calls.inserts += 1;
      if (slugTaken(input.slug)) return { ok: false, reason: 'slug_taken' };
      if (skuTaken(input.sku)) return { ok: false, reason: 'sku_taken' };
      const p = asProduct(newId(), input, now());
      products.set(p.id, p);
      return { ok: true, product: p };
    },
    async updateProduct(id, input) {
      calls.total += 1;
      const cur = products.get(id);
      if (!cur) return { ok: false, reason: 'not_found' };
      if (slugTaken(input.slug, id)) return { ok: false, reason: 'slug_taken' };
      if (skuTaken(input.sku, id)) return { ok: false, reason: 'sku_taken' };
      const p = asProduct(id, input, cur.createdAt);
      products.set(id, p);
      return { ok: true, product: p };
    },
    async deleteProductIfNotPublished(id) {
      calls.total += 1;
      const p = products.get(id);
      if (!p || p.status === 'published') return false;
      products.delete(id);
      return true;
    },
    async setStock(id, stock, expectedStock) {
      calls.total += 1;
      const p = products.get(id);
      if (!p || (expectedStock !== undefined && p.stock !== expectedStock)) return null;
      const next = { ...p, stock, updatedAt: now() };
      products.set(id, next);
      return next;
    },
    async listCategories(c) {
      calls.total += 1;
      const list = [...categories.values()].filter((x) => c.tokens.every((t) => (x.name + '\n' + x.slug).toLowerCase().includes(t.toLowerCase()))).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
      return { items: list.slice(c.skip, c.skip + c.limit), total: list.length };
    },
    async allCategories() { calls.total += 1; return [...categories.values()]; },
    async findCategory(id) { calls.total += 1; return categories.get(id) ?? null; },
    async createCategory(i: CategoryInput) {
      calls.total += 1;
      if (catSlugTaken(i.slug)) return { ok: false, reason: 'slug_taken' };
      const c: StoredCategory = { id: newId(), slug: i.slug, name: i.name, description: i.description, order: i.order, visible: i.visible, image: i.image, createdAt: now(), updatedAt: now() };
      categories.set(c.id, c);
      return { ok: true, category: c };
    },
    async updateCategory(id, i) {
      calls.total += 1;
      const cur = categories.get(id);
      if (!cur) return { ok: false, reason: 'not_found' };
      if (catSlugTaken(i.slug, id)) return { ok: false, reason: 'slug_taken' };
      const c: StoredCategory = { ...cur, slug: i.slug, name: i.name, description: i.description, order: i.order, visible: i.visible, image: i.image, updatedAt: now() };
      categories.set(id, c);
      return { ok: true, category: c };
    },
    async beginCategoryDeletion(id, now) {
      calls.total += 1;
      await wait();
      if (!categories.has(id)) return 'not_found';
      if (lockLive(id, now)) return 'busy';
      locks.set(id, now);
      return 'locked';
    },
    async releaseCategoryDeletion(id) { calls.total += 1; locks.delete(id); },
    async deleteLockedCategory(id) {
      calls.total += 1;
      await wait();
      if (!locks.has(id)) return false;
      locks.delete(id);
      return categories.delete(id);
    },
    async categoryAcceptsProducts(id, now) {
      calls.total += 1;
      await wait();
      return categories.has(id) && !lockLive(id, now);
    },
    async removeCreatedProduct(id) { calls.total += 1; products.delete(id); },
    async setProductCategory(id, categoryId) {
      calls.total += 1;
      const p = products.get(id);
      if (p) products.set(id, { ...p, categoryId });
    },
    async countProductsReferencingImage(publicId) {
      calls.total += 1;
      if (hooks.countThrows) throw new Error('db down');
      return [...products.values()].filter((p) => p.images.some((i) => i.publicId === publicId)).length +
        [...categories.values()].filter((c) => c.image?.publicId === publicId).length;
    },
    async productReferencedByOrders(id) { calls.total += 1; return orderRefs.has(id); },
    async productCountsByCategory() {
      calls.total += 1;
      const out: Record<string, number> = {};
      for (const p of products.values()) out[p.categoryId] = (out[p.categoryId] ?? 0) + 1;
      return out;
    },
    async countProductsInCategory(id) {
      calls.total += 1;
      await wait();
      const n = [...products.values()].filter((p) => p.categoryId === id).length;
      await hooks.afterCount?.();
      return n;
    },
  };
  return { repo, products, categories, calls, hooks, locks, orderRefs };
}

/** Fake Cloudinary endpoint: records every request and answers like the real API (or fails on demand). */
export function fakeCloudinary(mode: { fail?: 'reject' | 'throw' | 'wrong_cloud' | 'garbage' | 'destroy_error' | 'destroy_not_found' } = {}) {
  const requests: { url: string; form: FormData }[] = [];
  let n = 0;
  const fetchImpl = async (url: string, init?: RequestInit): Promise<Response> => {
    requests.push({ url, form: init?.body as FormData });
    if (mode.fail === 'throw') throw new Error('network down: secret-host.internal');
    if (mode.fail === 'reject') return new Response('{"error":{"message":"Invalid Signature secret-detail"}}', { status: 401 });
    if (mode.fail === 'garbage') return new Response('<html>oops</html>', { status: 200 });
    if (url.endsWith('/image/destroy')) return Response.json({ result: mode.fail === 'destroy_error' ? 'error' : mode.fail === 'destroy_not_found' ? 'not found' : 'ok' });
    n += 1;
    const cloud = mode.fail === 'wrong_cloud' ? 'attacker-cloud' : CLOUD.cloudName;
    return Response.json({ secure_url: `https://res.cloudinary.com/${cloud}/image/upload/v1700000000/unbox-love/products/up${n}.png`, public_id: `unbox-love/products/up${n}` });
  };
  return { fetchImpl, requests };
}

export type Who = 'owner' | 'customer' | 'anon' | 'forged';

export async function adminWorld(opts: { cloudinary?: CloudinaryConfig | null; cloudFail?: Parameters<typeof fakeCloudinary>[0]; jitter?: boolean; now?: () => Date } = {}) {
  const a = makeDeps();
  const mem = memoryAdminRepo({ jitter: opts.jitter });
  const cloud = fakeCloudinary(opts.cloudFail);
  const deps: AdminDeps = { auth: a.deps, repo: mem.repo, cloudinary: opts.cloudinary === undefined ? CLOUD : opts.cloudinary, fetchImpl: cloud.fetchImpl, ...(opts.now ? { now: opts.now } : {}) };
  const provider = async () => deps;

  const makeUser = async (role: 'owner' | 'customer', email: string) => {
    const passwordHash = await fastHasher.hash(PASSWORD);
    const r = role === 'owner'
      ? await a.deps.repo.createOwner({ name: 'Fixture ' + role, email, passwordHash })
      : await a.deps.repo.createCustomer({ name: 'Fixture ' + role, email, passwordHash });
    if (!r.ok) throw new Error('fixture user not created');
    // These fixtures model callers with a valid, already authenticated customer session.
    if (role === 'customer') a.store.users.get(r.user.id)!.emailVerified = true;
    const login = await handleLogin(a.provider, new Request(ORIGIN + '/api/auth/login', { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD }) }));
    if (login.status !== 200) throw new Error('fixture login failed');
    const cookie = cookieFrom(login.headers);
    return { cookie, csrf: csrfTokenFor(hashSessionToken(tokenFrom(login.headers)), SECRET), id: r.user.id };
  };
  const owner = await makeUser('owner', 'owner@example.com');
  const customer = await makeUser('customer', 'customer@example.com');

  type Opts = { who?: Who; method?: string; body?: unknown; rawBody?: string; csrf?: boolean | string; origin?: string | null; headers?: Record<string, string>; contentType?: string | null };
  const request = (path: string, o: Opts = {}): Request => {
    const who = o.who ?? 'owner';
    const headers: Record<string, string> = { ...(o.headers ?? {}) };
    const extra = o.headers?.cookie; // extra junk cookies a client might add (e.g. role=owner)
    const withExtra = (base: string) => [base, extra].filter(Boolean).join('; ');
    if (who === 'owner') headers.cookie = withExtra(owner.cookie);
    if (who === 'customer') headers.cookie = withExtra(customer.cookie);
    if (who === 'forged') headers.cookie = withExtra('__Host-ul_session=' + 'A'.repeat(43));
    const method = o.method ?? (o.body !== undefined || o.rawBody !== undefined ? 'POST' : 'GET');
    if (o.origin !== null) headers.origin = o.origin ?? ORIGIN;
    const csrf = o.csrf ?? true;
    if (csrf === true) { if (who === 'owner') headers['x-csrf-token'] = owner.csrf; if (who === 'customer') headers['x-csrf-token'] = customer.csrf; }
    else if (typeof csrf === 'string') headers['x-csrf-token'] = csrf;
    const hasBody = o.body !== undefined || o.rawBody !== undefined;
    if (hasBody && o.contentType !== null) headers['content-type'] = o.contentType ?? 'application/json';
    return new Request(ORIGIN + path, { method, headers, body: hasBody ? (o.rawBody ?? JSON.stringify(o.body)) : undefined });
  };
  return { provider, deps, owner, customer, mem, cloud, request, auth: a };
}

/** A valid product body (draft, no image) that individual tests tweak. */
let n = 0;
export function productBody(over: Record<string, unknown> = {}) {
  n += 1;
  const k = String(n).padStart(3, '0');
  return {
    name: `Fixture Product ${k}`, slug: `fixture-product-${k}`, sku: `FIX-${k}`, description: 'Fixture description for tests only.',
    categoryId: CAT_A, pricePaise: 49900, stock: 8, status: 'draft', ...over,
  };
}

/**
 * Exposes the in-memory admin data through the REAL public catalogue service contract, with the same hard-coded
 * rules as the MongoDB repo (published only, visible categories only), so tests can prove what the storefront API
 * shows after the owner archives, hides or restores things. The MongoDB version of this check is in
 * tests/integration/admin.mongo.test.ts.
 */
export function publicCatalogueOf(mem: ReturnType<typeof memoryAdminRepo>): import('../../../src/lib/catalogue/service').CatalogueRepo {
  const visible = () => new Set([...mem.categories.values()].filter((c) => c.visible).map((c) => c.id));
  const rec = (p: StoredProduct) => { const { createdAt: _c, updatedAt: _u, ...r } = p; return r; };
  return {
    async listVisibleCategories() { return [...mem.categories.values()].filter((c) => c.visible).map((c) => ({ id: c.id, slug: c.slug, name: c.name, description: c.description, order: c.order, image: c.image })); },
    async listPublishedProducts(c) {
      const items = [...mem.products.values()].filter((p) => p.status === 'published' && c.categoryIds.includes(p.categoryId) && visible().has(p.categoryId)).map(rec);
      return { items: items.slice(c.skip, c.skip + c.limit), total: items.length };
    },
    async findPublishedProduct(key) {
      const p = [...mem.products.values()].find((x) => x.status === 'published' && ('id' in key ? x.id === key.id : x.slug === key.slug));
      return p ? rec(p) : null;
    },
  };
}

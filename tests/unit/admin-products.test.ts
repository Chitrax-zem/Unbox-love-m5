import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { catalogueWarnings, listProducts, listProductsWithCategories } from '../../src/lib/admin/service';
import * as h from '../../src/lib/admin/handlers';
import { adminWorld, CAT_A, CAT_B, ownedImage, productBody } from './helpers/admin-fixtures';

type Body = { error?: { code: string; problems?: { field: string; reason: string }[] }; product?: Record<string, unknown>; items?: Record<string, unknown>[]; pagination?: Record<string, number> };
const body = (r: h.ApiResult) => r.body as Body;
const fields = (r: h.ApiResult) => (body(r).error?.problems ?? []).map((p) => p.field);

async function create(w: Awaited<ReturnType<typeof adminWorld>>, over: Record<string, unknown> = {}) {
  const r = await h.handleCreateProduct(w.provider, w.request('/api/admin/products', { body: productBody(over) }));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return body(r).product as { id: string; [k: string]: unknown };
}
const patch = (w: Awaited<ReturnType<typeof adminWorld>>, id: string, data: unknown) =>
  h.handleUpdateProduct(w.provider, w.request('/api/admin/products/' + id, { method: 'PATCH', body: data }), id);

it('reuses one category read per catalogue page and keeps filter options out of the API', async () => {
  const w = await adminWorld();
  await create(w, { sku: 'GIFT-92', stock: 1 });
  const repo = w.deps.repo;
  let reads = 0;
  const all = repo.allCategories.bind(repo);
  repo.allCategories = () => { reads++; return all(); };
  const query = new URLSearchParams('stock=low&q=gift-92');
  const page = await listProductsWithCategories(repo, query);
  assert.equal(reads, 1);
  assert.ok(page.ok);
  assert.equal(page.data.items.length, 1);
  assert.equal(page.data.items[0].categoryName, page.data.categories.find(c => c.id === CAT_A)?.name);
  const api = await listProducts(repo, query);
  assert.ok(api.ok);
  assert.deepEqual(Object.keys(api.data).sort(), ['items', 'pagination']);
});

describe('create product', () => {
  it('creates a valid draft and returns only the owner DTO (no internal fields)', async () => {
    const w = await adminWorld();
    const r = await h.handleCreateProduct(w.provider, w.request('/api/admin/products', { body: productBody({ sku: ' fix-777 ', comparePricePaise: 59900 }) }));
    assert.equal(r.status, 201);
    const p = body(r).product!;
    assert.equal(p.sku, 'FIX-777'); // normalised by the shared schema
    assert.equal(p.pricePaise, 49900);
    assert.equal(p.comparePricePaise, 59900);
    assert.equal(p.status, 'draft');
    assert.equal(p.categoryName, 'Fixture Category A');
    assert.equal(p.stockStatus, 'in_stock');
    assert.deepEqual(Object.keys(p).filter((k) => /^_|__v|hash|secret/i.test(k)), []);
  });

  it('a draft may be saved without images; a published product needs an owned image', async () => {
    const w = await adminWorld();
    await create(w, { status: 'draft', images: [] });
    const bad = await h.handleCreateProduct(w.provider, w.request('/api/admin/products', { body: productBody({ status: 'published' }) }));
    assert.equal(bad.status, 400);
    assert.deepEqual(fields(bad), ['images']);
    const ok = await h.handleCreateProduct(w.provider, w.request('/api/admin/products', { body: productBody({ status: 'published', images: [ownedImage(1)] }) }));
    assert.equal(ok.status, 201);
  });

  it('rejects invalid prices: decimal, negative, zero, string, non-finite, absurdly large', async () => {
    const w = await adminWorld();
    for (const bad of [499.5, -1, 0, '499', null, 1e12]) {
      const r = await h.handleCreateProduct(w.provider, w.request('/api/admin/products', { body: productBody({ pricePaise: bad }) }));
      assert.equal(r.status, 400, String(bad));
      assert.ok(fields(r).includes('pricePaise'), String(bad));
    }
    const inf = await h.handleCreateProduct(w.provider, w.request('/api/admin/products', { rawBody: JSON.stringify(productBody()).replace('"pricePaise":49900', '"pricePaise":1e999') }));
    assert.equal(inf.status, 400);
    assert.equal(w.mem.products.size, 0);
  });

  it('rejects invalid compare-at prices and enforces compare > selling price', async () => {
    const w = await adminWorld();
    for (const c of [49900, 100, 599.5, -5, 0]) {
      const r = await h.handleCreateProduct(w.provider, w.request('/api/admin/products', { body: productBody({ comparePricePaise: c }) }));
      assert.equal(r.status, 400, String(c));
      assert.ok(fields(r).includes('comparePricePaise'), String(c));
    }
    assert.equal((await h.handleCreateProduct(w.provider, w.request('/api/admin/products', { body: productBody({ comparePricePaise: null }) }))).status, 201);
  });

  it('rejects invalid stock: negative, decimal, string, above the cap', async () => {
    const w = await adminWorld();
    for (const bad of [-1, 2.5, '5', 10000, null]) {
      const r = await h.handleCreateProduct(w.provider, w.request('/api/admin/products', { body: productBody({ stock: bad }) }));
      assert.equal(r.status, 400, String(bad));
      assert.ok(fields(r).includes('stock'), String(bad));
    }
    assert.equal((await h.handleCreateProduct(w.provider, w.request('/api/admin/products', { body: productBody({ stock: 0 }) }))).status, 201);
  });

  it('rejects duplicate SKU and duplicate slug with 409 and points at the field', async () => {
    const w = await adminWorld();
    await create(w, { sku: 'DUP-1', slug: 'dup-one' });
    const sku = await h.handleCreateProduct(w.provider, w.request('/api/admin/products', { body: productBody({ sku: 'dup-1' }) })); // case-insensitive
    assert.equal(sku.status, 409);
    assert.equal(body(sku).error?.code, 'sku_taken');
    assert.deepEqual(fields(sku), ['sku']);
    const slug = await h.handleCreateProduct(w.provider, w.request('/api/admin/products', { body: productBody({ slug: 'dup-one' }) }));
    assert.equal(slug.status, 409);
    assert.deepEqual(fields(slug), ['slug']);
    assert.equal(w.mem.products.size, 1);
  });

  it('rejects an unknown category and every non-schema field (no mass assignment)', async () => {
    const w = await adminWorld();
    const cat = await h.handleCreateProduct(w.provider, w.request('/api/admin/products', { body: productBody({ categoryId: 'f'.repeat(24) }) }));
    assert.equal(cat.status, 400);
    assert.deepEqual(fields(cat), ['categoryId']);
    for (const extra of [{ _id: 'a'.repeat(24) }, { id: 'a'.repeat(24) }, { role: 'owner' }, { isAdmin: true }, { createdAt: '2020-01-01' }, { __v: 3 }, { views: 9 }]) {
      const r = await h.handleCreateProduct(w.provider, w.request('/api/admin/products', { body: productBody(extra) }));
      assert.equal(r.status, 400, JSON.stringify(extra));
      assert.ok(body(r).error?.problems?.some((p) => p.reason === 'is not an allowed field'), JSON.stringify(extra));
    }
    assert.equal(w.mem.products.size, 0);
  });

  it('rejects external / non-uploaded image URLs, accepts only our Cloudinary cloud + folder', async () => {
    const w = await adminWorld();
    const attempts = [
      { url: 'https://evil.example/x.jpg', alt: 'x' },
      { url: 'https://evil.example/x.jpg', alt: 'x', publicId: 'unbox-love/products/img1' },
      { url: 'https://res.cloudinary.com/other-cloud/image/upload/v1/unbox-love/products/a.jpg', alt: 'x', publicId: 'unbox-love/products/a' },
      { url: 'https://res.cloudinary.com/demo-cloud/image/upload/v1/other-folder/a.jpg', alt: 'x', publicId: 'other-folder/a' },
      { url: 'https://res.cloudinary.com/demo-cloud/image/upload/v1/unbox-love/products/a.jpg?x=https://evil', alt: 'x', publicId: 'unbox-love/products/a' },
      { url: 'https://res.cloudinary.com/demo-cloud/image/upload/v1/unbox-love/products/a.jpg', alt: 'x' }, // no public id
      { url: 'http://res.cloudinary.com/demo-cloud/image/upload/v1/unbox-love/products/a.jpg', alt: 'x', publicId: 'unbox-love/products/a' },
    ];
    for (const img of attempts) {
      const r = await h.handleCreateProduct(w.provider, w.request('/api/admin/products', { body: productBody({ images: [img] }) }));
      assert.equal(r.status, 400, JSON.stringify(img));
    }
    const ok = await h.handleCreateProduct(w.provider, w.request('/api/admin/products', { body: productBody({ images: [ownedImage(1, 'Pink hamper')] }) }));
    assert.equal(ok.status, 201);
    assert.equal((body(ok).product!.images as { alt: string }[])[0].alt, 'Pink hamper');
  });

  it('with Cloudinary unconfigured, images are refused with a clear reason but drafts without images still work', async () => {
    const w = await adminWorld({ cloudinary: null });
    const r = await h.handleCreateProduct(w.provider, w.request('/api/admin/products', { body: productBody({ images: [ownedImage(1)] }) }));
    assert.equal(r.status, 400);
    assert.match(JSON.stringify(r.body), /not configured/);
    assert.equal((await h.handleCreateProduct(w.provider, w.request('/api/admin/products', { body: productBody() }))).status, 201);
  });

  it('rejects malformed JSON, wrong content type and oversized bodies', async () => {
    const w = await adminWorld();
    assert.equal((await h.handleCreateProduct(w.provider, w.request('/api/admin/products', { rawBody: '{nope' }))).status, 400);
    assert.equal((await h.handleCreateProduct(w.provider, w.request('/api/admin/products', { rawBody: '{}', contentType: 'text/plain' }))).status, 415);
    assert.equal((await h.handleCreateProduct(w.provider, w.request('/api/admin/products', { body: productBody({ description: 'x'.repeat(70_000) }) }))).status, 413);
    assert.equal((await h.handleCreateProduct(w.provider, w.request('/api/admin/products', { rawBody: '[]' }))).status, 400);
  });
});

describe('update product (PATCH)', () => {
  it('changes only the supplied fields and keeps the rest', async () => {
    const w = await adminWorld();
    const p = await create(w, { comparePricePaise: 59900, stock: 4 });
    const r = await patch(w, p.id, { name: 'Renamed Fixture', pricePaise: 45000 });
    assert.equal(r.status, 200);
    const u = body(r).product!;
    assert.equal(u.name, 'Renamed Fixture');
    assert.equal(u.pricePaise, 45000);
    assert.equal(u.comparePricePaise, 59900);
    assert.equal(u.stock, 4);
    assert.equal(u.sku, p.sku);
  });

  it('applies the compare-price rule to the MERGED result', async () => {
    const w = await adminWorld();
    const p = await create(w, { comparePricePaise: 59900 });
    assert.equal((await patch(w, p.id, { pricePaise: 59900 })).status, 400);
    assert.equal((await patch(w, p.id, { pricePaise: 70000 })).status, 400);
    assert.equal((await patch(w, p.id, { comparePricePaise: 100 })).status, 400);
    assert.equal((await patch(w, p.id, { comparePricePaise: null })).status, 200);
    assert.equal((await patch(w, p.id, { pricePaise: 70000, comparePricePaise: 80000 })).status, 200);
  });

  it('rejects invalid values and unknown/protected fields, and an empty or non-object patch', async () => {
    const w = await adminWorld();
    const p = await create(w);
    for (const bad of [{ pricePaise: 10.5 }, { pricePaise: -2 }, { stock: -1 }, { stock: 1.5 }, { slug: 'Bad Slug' }]) assert.equal((await patch(w, p.id, bad)).status, 400, JSON.stringify(bad));
    for (const bad of [{ _id: 'a'.repeat(24) }, { id: 'x' }, { role: 'owner' }, { createdAt: 'x' }, { updatedAt: 'x' }, { ['__proto__']: { admin: true } }]) {
      const r = await patch(w, p.id, JSON.parse(JSON.stringify(bad)));
      assert.equal(r.status, 400, JSON.stringify(bad));
    }
    assert.equal((await patch(w, p.id, {})).status, 400);
    assert.equal((await patch(w, p.id, [])).status, 400);
    assert.equal((await patch(w, p.id, 'x')).status, 400);
    assert.equal(w.mem.products.get(p.id)!.name, p.name); // nothing changed
  });

  it('publishing requires an image; unpublishing is allowed; status changes round-trip', async () => {
    const w = await adminWorld();
    const p = await create(w);
    const no = await patch(w, p.id, { status: 'published' });
    assert.equal(no.status, 400);
    assert.deepEqual(fields(no), ['images']);
    const yes = await patch(w, p.id, { images: [ownedImage(1)], status: 'published' });
    assert.equal(yes.status, 200);
    assert.equal(body(yes).product!.status, 'published');
    assert.equal(body(await patch(w, p.id, { status: 'draft' })).product!.status, 'draft');
    assert.equal(body(await patch(w, p.id, { status: 'archived' })).product!.status, 'archived');
    assert.equal((await patch(w, p.id, { status: 'bogus' })).status, 400);
  });

  it('duplicate slug/sku on update -> 409, but keeping its own slug/sku is fine', async () => {
    const w = await adminWorld();
    const a = await create(w, { slug: 'a-one', sku: 'AAA-1' });
    const b = await create(w, { slug: 'b-one', sku: 'BBB-1' });
    assert.equal((await patch(w, b.id, { slug: 'a-one' })).status, 409);
    assert.equal((await patch(w, b.id, { sku: 'aaa-1' })).status, 409);
    assert.equal((await patch(w, a.id, { slug: 'a-one', sku: 'AAA-1', name: 'Same Keys' })).status, 200);
  });

  it('moving to another category works; to a missing one fails', async () => {
    const w = await adminWorld();
    const p = await create(w);
    assert.equal(body(await patch(w, p.id, { categoryId: CAT_B })).product!.categoryName, 'Fixture Category B');
    assert.equal((await patch(w, p.id, { categoryId: 'e'.repeat(24) })).status, 400);
  });

  it('keeps older (non-Cloudinary) images on the product but refuses to ADD new external ones', async () => {
    const w = await adminWorld();
    const p = await create(w);
    // simulate a legacy image stored before upload validation existed
    const stored = w.mem.products.get(p.id)!;
    w.mem.products.set(p.id, { ...stored, images: [{ url: 'https://legacy.example/old.jpg', alt: 'legacy' }] });
    assert.equal((await patch(w, p.id, { name: 'Edited Legacy Product' })).status, 200);
    const add = await patch(w, p.id, { images: [{ url: 'https://legacy.example/old.jpg', alt: 'legacy' }, { url: 'https://evil.example/new.jpg', alt: 'x' }] });
    assert.equal(add.status, 400);
    assert.deepEqual(fields(add), ['images.1.url']);
  });

  it('404 for a missing product and 400 for a malformed id', async () => {
    const w = await adminWorld();
    assert.equal((await patch(w, 'd'.repeat(24), { name: 'Nothing Here' })).status, 404);
    assert.equal((await patch(w, 'not-an-id', { name: 'Nothing Here' })).status, 400);
    assert.equal((await patch(w, '{"$ne":null}', { name: 'Nothing Here' })).status, 400);
  });

  it('removing an uploaded image deletes it from Cloudinary (best effort) and a Cloudinary failure never fails the update', async () => {
    const w = await adminWorld();
    const p = await create(w, { images: [ownedImage(1), ownedImage(2)] });
    const r = await patch(w, p.id, { images: [ownedImage(2)] });
    assert.equal(r.status, 200);
    const destroys = w.cloud.requests.filter((x) => x.url.endsWith('/image/destroy'));
    assert.equal(destroys.length, 1);
    assert.equal(destroys[0].form.get('public_id'), 'unbox-love/products/img1');
    assert.equal(destroys[0].form.get('api_secret'), null);

    const w2 = await adminWorld({ cloudFail: { fail: 'throw' } });
    const p2 = await create(w2, { images: [ownedImage(1)] });
    assert.equal((await patch(w2, p2.id, { images: [], status: 'draft' })).status, 200);
  });
});

describe('delete product', () => {
  it('deletes a draft; it is gone afterwards', async () => {
    const w = await adminWorld();
    const p = await create(w);
    const r = await h.handleDeleteProduct(w.provider, w.request('/api/admin/products/' + p.id, { method: 'DELETE' }), p.id);
    assert.equal(r.status, 200);
    assert.equal(w.mem.products.size, 0);
    assert.equal((await h.handleGetProduct(w.provider, w.request('/api/admin/products/' + p.id), p.id)).status, 404);
    assert.equal((await h.handleDeleteProduct(w.provider, w.request('/api/admin/products/' + p.id, { method: 'DELETE' }), p.id)).status, 404);
  });

  it('refuses to delete a PUBLISHED product (archive first), then allows deleting it once archived', async () => {
    const w = await adminWorld();
    const p = await create(w, { status: 'published', images: [ownedImage(1)] });
    const del = () => h.handleDeleteProduct(w.provider, w.request('/api/admin/products/' + p.id, { method: 'DELETE' }), p.id);
    const r = await del();
    assert.equal(r.status, 409);
    assert.equal(body(r).error?.code, 'archive_first');
    assert.equal(w.mem.products.size, 1);
    assert.equal((await patch(w, p.id, { status: 'archived' })).status, 200);
    assert.equal((await del()).status, 200);
    assert.equal(w.mem.products.size, 0);
    assert.equal(w.cloud.requests.filter((x) => x.url.endsWith('/image/destroy')).length, 1, 'its uploaded image is cleaned up');
  });

  it('does not report success when the delete did not happen (race: product became published)', async () => {
    const w = await adminWorld();
    const p = await create(w);
    w.deps.repo.deleteProductIfNotPublished = async () => false;
    const r = await h.handleDeleteProduct(w.provider, w.request('/api/admin/products/' + p.id, { method: 'DELETE' }), p.id);
    assert.equal(r.status, 409);
    assert.equal((r.body as { deleted?: boolean }).deleted, undefined);
  });
});

describe('list / search / filter / paginate', () => {
  async function seed() {
    const w = await adminWorld();
    await create(w, { name: 'Rose Gold Hamper', sku: 'ROSE-1', stock: 10, status: 'published', images: [ownedImage(1)] });
    await create(w, { name: 'Pearl Necklace', sku: 'PEARL-1', stock: 2, status: 'draft', categoryId: CAT_B });
    await create(w, { name: 'Candle Box', sku: 'CNDL-1', stock: 0, status: 'archived' });
    await create(w, { name: 'Teddy 100% Soft', sku: 'TEDDY-1', stock: 7, status: 'draft' });
    return w;
  }
  const list = (w: Awaited<ReturnType<typeof adminWorld>>, qs = '') => h.handleListProducts(w.provider, w.request('/api/admin/products' + qs));
  const names = (r: h.ApiResult) => (body(r).items ?? []).map((i) => String(i.name)).sort();

  it('returns every status (the owner sees drafts and archived) with pagination metadata', async () => {
    const w = await seed();
    const r = await list(w);
    assert.equal(r.status, 200);
    assert.equal(body(r).items!.length, 4);
    assert.deepEqual(body(r).pagination, { page: 1, limit: 20, total: 4, totalPages: 1 });
  });
  it('searches by name or SKU (case-insensitive) and treats regex characters literally', async () => {
    const w = await seed();
    assert.deepEqual(names(await list(w, '?q=rose')), ['Rose Gold Hamper']);
    assert.deepEqual(names(await list(w, '?q=pearl-1')), ['Pearl Necklace']);
    assert.deepEqual(names(await list(w, '?q=.*')), []);
    assert.deepEqual(names(await list(w, '?q=' + encodeURIComponent('100%'))), ['Teddy 100% Soft']);
  });
  it('filters by category, status and stock availability', async () => {
    const w = await seed();
    assert.deepEqual(names(await list(w, '?category=' + CAT_B)), ['Pearl Necklace']);
    assert.deepEqual(names(await list(w, '?status=draft')), ['Pearl Necklace', 'Teddy 100% Soft']);
    assert.deepEqual(names(await list(w, '?stock=out')), ['Candle Box']);
    assert.deepEqual(names(await list(w, '?stock=restock')), ['Candle Box', 'Pearl Necklace']);
    assert.deepEqual(names(await list(w, '?status=active&stock=restock')), ['Pearl Necklace']);
    assert.deepEqual(names(await list(w, '?stock=restock&limit=1&page=2')), ['Pearl Necklace']);
    assert.deepEqual(names(await list(w, '?stock=low')), ['Pearl Necklace']);
    assert.deepEqual(names(await list(w, '?stock=in')), ['Rose Gold Hamper', 'Teddy 100% Soft']);
    assert.deepEqual(names(await list(w, '?status=draft&stock=in')), ['Teddy 100% Soft']);
    assert.deepEqual(names(await list(w, '?status=active&stock=out')), [], 'active = not archived (the archived out-of-stock item is excluded)');
    assert.deepEqual(names(await list(w, '?status=active')), ['Pearl Necklace', 'Rose Gold Hamper', 'Teddy 100% Soft']);
  });
  it('paginates and caps the page size; rejects bad parameters', async () => {
    const w = await seed();
    const p1 = await list(w, '?limit=3');
    assert.equal(body(p1).items!.length, 3);
    assert.equal(body(p1).pagination!.totalPages, 2);
    assert.equal(body(await list(w, '?limit=3&page=2')).items!.length, 1);
    assert.equal(body(await list(w, '?page=9')).items!.length, 0);
    for (const qs of ['?limit=1000', '?limit=0', '?page=0', '?page=abc', '?status=bogus', '?stock=bogus', '?category=nope', '?q=' + 'x'.repeat(81)]) {
      assert.equal((await list(w, qs)).status, 400, qs);
    }
  });
  it('get one product by id', async () => {
    const w = await seed();
    const id = [...w.mem.products.keys()][0];
    const r = await h.handleGetProduct(w.provider, w.request('/api/admin/products/' + id), id);
    assert.equal(r.status, 200);
    assert.equal(body(r).product!.id, id);
    assert.equal((await h.handleGetProduct(w.provider, w.request('/api/admin/products/zzz'), 'zzz')).status, 400);
  });
});

describe('dashboard', () => {
  it('reports real counts and nothing invented (no revenue / sales fields)', async () => {
    const w = await adminWorld();
    await create(w, { status: 'published', stock: 10, images: [ownedImage(1)] });
    await create(w, { status: 'draft', stock: 2 });
    await create(w, { status: 'draft', stock: 0 });
    await create(w, { status: 'archived', stock: 0 }); // archived items do not count as out-of-stock
    const r = await h.handleDashboard(w.provider, w.request('/api/admin/dashboard'));
    assert.equal(r.status, 200);
    assert.deepEqual((r.body as { counts: unknown }).counts, { totalProducts: 4, published: 1, draft: 2, archived: 1, lowStock: 1, outOfStock: 1, totalCategories: 2 });
    assert.equal(/revenue|sales|orders/i.test(JSON.stringify(r.body)), false);
  });
});

it('flags hidden, missing and option-only listings on the owner page without changing the products API', async () => {
  const w = await adminWorld();
  const visible = await create(w, { status: 'published', images: [ownedImage(1)] });
  const hidden = await create(w, { status: 'published', categoryId: CAT_B, images: [ownedImage(2)],
    variants: [{ label: 'Colour', options: ['Pink', 'Mint'] }] });
  await create(w, { status: 'draft', categoryId: CAT_B });
  w.mem.categories.get(CAT_B)!.visible = false;
  const result = await listProductsWithCategories(w.deps.repo, new URLSearchParams());
  assert.ok(result.ok);
  const { items, categories } = result.data;
  const warnings = catalogueWarnings(items, categories);
  assert.deepEqual(warnings.map(p => p.id), [hidden.id]);
  assert.match(warnings[0].reasons.join(' '), /hidden.*options/);
  const gift = items.find(p => p.id === visible.id)!;
  assert.deepEqual(catalogueWarnings([{ ...gift, images: [] }], [])[0].reasons,
    ['Choose an existing category.', 'Add a cover photo.']);
  assert.deepEqual(catalogueWarnings([gift], categories), []);
  const hiddenPhoto = { ...gift.images[0], url: 'https://res.cloudinary.com/demo/image/upload/v1793977373/unbox-love/products/zufah2xzem7h8amo6cob.jpg' };
  assert.deepEqual(catalogueWarnings([{ ...gift, images: [hiddenPhoto] }], categories)[0].reasons,
    ['Add a cover photo.', 'Replace the image hidden from shoppers.']);
  assert.deepEqual(catalogueWarnings([{ ...gift, images: [hiddenPhoto, ...gift.images] }], categories)[0].reasons,
    ['Replace the image hidden from shoppers.']);
});

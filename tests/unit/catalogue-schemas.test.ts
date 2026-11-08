import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseCategoryInput, parseProductInput } from '../../src/lib/catalogue/schemas';

const valid = () => ({
  name: 'Fixture Product',
  slug: 'fixture-product',
  sku: 'fix-001',
  description: 'A fixture description for tests only.',
  categoryId: 'aaaaaaaaaaaaaaaaaaaaaaaa',
  pricePaise: 29900,
  stock: 5,
  status: 'published',
  images: [{ url: 'https://example.com/a.jpg', alt: 'fixture' }],
});

function problems(data: unknown) {
  const r = parseProductInput(data);
  assert.equal(r.ok, false, 'expected rejection');
  return r.ok ? [] : r.problems;
}
const fields = (data: unknown) => problems(data).map((p) => p.field);

describe('productInputSchema — valid products', () => {
  it('accepts a complete product, upper-cases the SKU and applies defaults', () => {
    const r = parseProductInput(valid());
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.equal(r.value.sku, 'FIX-001');
      assert.equal(r.value.comparePricePaise, null);
      assert.deepEqual(r.value.occasions, []);
      assert.equal(r.value.featured, false);
    }
  });

  it('accepts a draft without images and a valid compare price', () => {
    assert.equal(parseProductInput({ ...valid(), status: 'draft', images: [] }).ok, true);
    assert.equal(parseProductInput({ ...valid(), comparePricePaise: 39900 }).ok, true);
  });
});

describe('productInputSchema — money is integer paise', () => {
  it('rejects decimals, strings, zero, negatives, NaN/Infinity and absurd amounts', () => {
    for (const bad of [299.5, 19.99, '29900', 0, -100, Number.NaN, Infinity, 100_000_001]) {
      assert.ok(fields({ ...valid(), pricePaise: bad }).includes('pricePaise'), String(bad));
    }
  });
  it('rejects a compare price that is not above the selling price', () => {
    assert.ok(fields({ ...valid(), comparePricePaise: 29900 }).includes('comparePricePaise'));
    assert.ok(fields({ ...valid(), comparePricePaise: 100 }).includes('comparePricePaise'));
    assert.ok(fields({ ...valid(), comparePricePaise: 399.5 }).includes('comparePricePaise'));
  });
});

describe('productInputSchema — invalid products', () => {
  it('rejects bad stock', () => {
    for (const bad of [-1, 1.5, 10000, '5', null]) assert.ok(fields({ ...valid(), stock: bad }).includes('stock'), String(bad));
  });
  it('rejects bad slugs, including ones that look like database ids', () => {
    for (const bad of ['Has Caps', 'a', 'double--dash', '-lead', 'trail-', 'with/slash', 'cccccccccccccccccccccccc']) {
      assert.ok(fields({ ...valid(), slug: bad }).includes('slug'), bad);
    }
  });
  it('rejects bad SKUs, names, descriptions, category ids, status and occasions', () => {
    const cases: [string, unknown][] = [
      ['sku', 'x'], ['sku', 'has space'], ['name', 'ab'], ['description', 'short'], ['categoryId', 'not-an-id'],
      ['status', 'live'], ['occasions', ['birthday', 'birthday']], ['occasions', ['not-real']],
    ];
    // an invalid list item is reported at `occasions.0`, so accept the field itself or a child path
    for (const [field, value] of cases) assert.ok(fields({ ...valid(), [field]: value }).some((f) => f === field || f.startsWith(field + '.')), field);
  });
  it('requires an image to publish but not to save a draft', () => {
    assert.ok(fields({ ...valid(), images: [] }).includes('images'));
  });
  it('rejects non-https and script image URLs and missing alt text', () => {
    for (const url of ['http://example.com/a.jpg', 'javascript:alert(1)', 'data:image/png;base64,AAAA', '//example.com/a.jpg', 'not a url']) {
      assert.ok(fields({ ...valid(), images: [{ url, alt: 'x' }] }).includes('images.0.url'), url);
    }
    assert.ok(fields({ ...valid(), images: [{ url: 'https://example.com/a.jpg', alt: '' }] }).includes('images.0.alt'));
  });
  it('rejects unknown fields (no mass assignment of _id, role, createdAt...)', () => {
    for (const extra of ['_id', 'role', 'createdAt', 'isAdmin']) {
      assert.ok(problems({ ...valid(), [extra]: 'x' }).some((p) => p.reason === 'is not an allowed field'), extra);
    }
  });
  it('rejects non-objects', () => {
    for (const bad of [null, undefined, 'string', 42, []]) assert.equal(parseProductInput(bad).ok, false);
  });
  it('never echoes submitted values in problems', () => {
    const marker = 'HOSTILE-MARKER-<script>';
    const out = JSON.stringify(problems({ ...valid(), slug: marker, name: marker, sku: marker, categoryId: marker, status: marker, pricePaise: marker, extra: marker, occasions: [marker], images: [{ url: marker, alt: marker }] }));
    assert.equal(out.includes('HOSTILE-MARKER'), false, out);
  });
});

describe('categoryInputSchema', () => {
  it('accepts a valid category and applies defaults', () => {
    const r = parseCategoryInput({ name: 'Fixture Category', slug: 'fixture-category' });
    assert.equal(r.ok, true);
    if (r.ok) assert.deepEqual([r.value.visible, r.value.order, r.value.description], [true, 0, '']);
  });
  it('rejects bad names, slugs and order, and unknown fields', () => {
    for (const bad of [{ name: 'x', slug: 'ok-slug' }, { name: 'Fine', slug: 'Bad Slug' }, { name: 'Fine', slug: 'ok-slug', order: 1.5 }, { name: 'Fine', slug: 'ok-slug', role: 'admin' }]) {
      assert.equal(parseCategoryInput(bad).ok, false, JSON.stringify(bad));
    }
  });
});

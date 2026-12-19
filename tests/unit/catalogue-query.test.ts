import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseCatalogueQuery } from '../../src/lib/catalogue/query';

const q = (s: string) => parseCatalogueQuery(new URLSearchParams(s));
function bad(s: string) {
  const r = q(s);
  assert.equal(r.ok, false, `expected rejection of "${s}"`);
  return r.ok ? [] : r.problems;
}

describe('parseCatalogueQuery — valid', () => {
  it('applies defaults', () => {
    const r = q('');
    assert.equal(r.ok, true);
    if (r.ok) assert.deepEqual(r.query, { page: 1, limit: 12, sort: 'featured', category: undefined, occasion: undefined, tokens: [], minPaise: undefined, maxPaise: undefined, inStock: false });
  });
  it('parses every parameter', () => {
    const r = q('page=2&limit=24&sort=price-asc&category=gift-hampers&occasion=diwali&q=Pearl%20%20Charm&minPrice=10000&maxPrice=50000&inStock=true');
    assert.equal(r.ok, true);
    if (r.ok) assert.deepEqual(r.query, { page: 2, limit: 24, sort: 'price-asc', category: 'gift-hampers', occasion: 'diwali', tokens: ['pearl', 'charm'], minPaise: 10000, maxPaise: 50000, inStock: true });
  });
  it('treats empty values as absent and ignores unknown parameters', () => {
    assert.equal(q('page=&q=%20&category=&utm_source=x&_=123').ok, true);
  });
  it('accepts the boundaries', () => {
    assert.equal(q('page=1000&limit=48&minPrice=0&maxPrice=100000000').ok, true);
  });
});

describe('parseCatalogueQuery — pagination', () => {
  it('rejects bad page values', () => {
    for (const v of ['0', '-1', '1.5', 'abc', '1001', '1e3', '0x10', '99999999999']) assert.ok(bad('page=' + v).some((p) => p.field === 'page'), v);
  });
  it('rejects bad limit values', () => {
    for (const v of ['0', '49', '-5', '2.5', 'many']) assert.ok(bad('limit=' + v).some((p) => p.field === 'limit'), v);
  });
  it('rejects a repeated parameter', () => {
    assert.ok(bad('page=1&page=2').some((p) => p.field === 'page' && /once/.test(p.reason)));
  });
});

describe('parseCatalogueQuery — filters', () => {
  it('rejects unknown sort/occasion, bad category slug, inStock other than true', () => {
    assert.ok(bad('sort=random').some((p) => p.field === 'sort'));
    assert.ok(bad('occasion=unknown-occasion').some((p) => p.field === 'occasion'));
    assert.ok(bad('category=Not%20A%20Slug').some((p) => p.field === 'category'));
    assert.ok(bad('category=$ne').some((p) => p.field === 'category'));
    assert.ok(bad('inStock=false').some((p) => p.field === 'inStock'));
    assert.ok(bad('inStock=1').some((p) => p.field === 'inStock'));
  });
  it('rejects bad prices and min above max', () => {
    for (const v of ['-1', '1.5', 'free', '100000001']) assert.ok(bad('minPrice=' + v).some((p) => p.field === 'minPrice'), v);
    assert.ok(bad('minPrice=500&maxPrice=100').some((p) => p.field === 'minPrice'));
    assert.equal(q('minPrice=500&maxPrice=500').ok, true);
  });
  it('limits search length and word count', () => {
    assert.ok(bad('q=' + 'a'.repeat(81)).some((p) => p.field === 'q'));
    assert.ok(bad('q=a+b+c+d+e+f').some((p) => p.field === 'q'));
    assert.equal(q('q=a+b+c+d+e').ok, true);
  });
  it('does not let operator-style keys through (they are unknown parameters and ignored)', () => {
    const r = q('category[$ne]=x&$where=1&q[$regex]=.*');
    assert.equal(r.ok, true);
    if (r.ok) assert.deepEqual([r.query.category, r.query.tokens], [undefined, []]);
  });
  it('never echoes submitted values', () => {
    const out = JSON.stringify(bad('page=HOSTILE-MARKER&limit=HOSTILE-MARKER&sort=HOSTILE-MARKER&category=HOSTILE-MARKER&occasion=HOSTILE-MARKER&minPrice=HOSTILE-MARKER&inStock=HOSTILE-MARKER'));
    assert.equal(out.includes('HOSTILE-MARKER'), false, out);
  });
});

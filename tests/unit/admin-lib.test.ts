import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LOW_STOCK_THRESHOLD } from '../../src/lib/catalogue/constants';
import { buildAdminCategoryMatch, buildAdminProductMatch } from '../../src/lib/admin/filter';
import { formatPaise, paiseToRupeeString, rupeesToPaise } from '../../src/lib/admin/rupees';
import { mergePatch, parseAdminProductQuery, parseStockUpdate } from '../../src/lib/admin/schemas';
import { stockStatusOf } from '../../src/lib/admin/dto';

const oid = (s: string) => ({ oid: s });

describe('admin Mongo match builder', () => {
  it('escapes user text and never lets it become an operator', () => {
    const m = buildAdminProductMatch({ tokens: ['.*', '$ne', '(a+)+$', 'x\\y'], stock: undefined }, oid) as { $and: { $or: { name: { $regex: string; $options: string } }[] }[] };
    assert.equal(m.$and.length, 4);
    const rx = m.$and.map((c) => c.$or[0].name.$regex);
    assert.deepEqual(rx, ['\\.\\*', '\\$ne', '\\(a\\+\\)\\+\\$', 'x\\\\y']);
    assert.ok(m.$and.every((c) => c.$or[0].name.$options === 'i'));
    assert.equal(JSON.stringify(m).includes('"$where"'), false);
  });
  it('builds category/status/stock conditions from typed values only', () => {
    assert.deepEqual(buildAdminProductMatch({ tokens: [], categoryId: 'a'.repeat(24), status: 'draft', stock: 'out' }, oid), { categoryId: { oid: 'a'.repeat(24) }, status: 'draft', stock: { $lte: 0 } });
    assert.deepEqual(buildAdminProductMatch({ tokens: [], status: 'active' }, oid), { status: { $ne: 'archived' } });
    assert.deepEqual(buildAdminProductMatch({ tokens: [], stock: 'low' }, oid), { stock: { $gte: 1, $lte: LOW_STOCK_THRESHOLD } });
    assert.deepEqual(buildAdminProductMatch({ tokens: [], stock: 'restock', status: 'active' }, oid),
      { status: { $ne: 'archived' }, stock: { $lte: LOW_STOCK_THRESHOLD } });
    assert.deepEqual(buildAdminProductMatch({ tokens: [], stock: 'in' }, oid), { stock: { $gt: LOW_STOCK_THRESHOLD } });
    assert.deepEqual(buildAdminProductMatch({ tokens: [] }, oid), {});
  });
  it('category search is escaped too', () => {
    assert.deepEqual(buildAdminCategoryMatch([]), {});
    assert.match(JSON.stringify(buildAdminCategoryMatch(['a.b'])), /a\\\\\.b/);
  });
});

describe('admin query + patch parsing', () => {
  it('parses defaults and valid values; ignores unknown params', () => {
    const r = parseAdminProductQuery(new URLSearchParams('q=rose  gold&status=draft&stock=low&page=2&limit=10&evil=1'));
    assert.equal(r.ok, true);
    if (r.ok) assert.deepEqual(r.query, { tokens: ['rose', 'gold'], q: 'rose  gold', page: 2, limit: 10, status: 'draft', stock: 'low' });
    const d = parseAdminProductQuery(new URLSearchParams(''));
    assert.equal(d.ok && d.query.limit, 20);
  });
  it('limits search words and rejects out-of-range numbers', () => {
    const r = parseAdminProductQuery(new URLSearchParams('q=a b c d e f g h'));
    assert.equal(r.ok && r.query.tokens.length, 5);
    for (const qs of ['page=-1', 'page=1001', 'limit=51', 'limit=1.5', 'limit=1e2', 'page=%20']) assert.equal(parseAdminProductQuery(new URLSearchParams(qs)).ok, false, qs);
    assert.equal(parseAdminProductQuery(new URLSearchParams('page=')).ok, true, 'an empty value means "use the default"');
  });
  it('mergePatch validates shape and allowed keys only', () => {
    assert.equal(mergePatch({ a: 1 }, { a: 2 }, ['a']).ok, true);
    assert.equal(mergePatch({ a: 1 }, { b: 2 }, ['a']).ok, false);
    assert.equal(mergePatch({ a: 1 }, {}, ['a']).ok, false);
    assert.equal(mergePatch({ a: 1 }, null, ['a']).ok, false);
    assert.equal(mergePatch({ a: 1 }, [1], ['a']).ok, false);
    const m = mergePatch({ a: 1, b: 2 }, { a: 9 }, ['a', 'b']);
    assert.deepEqual(m.ok && m.merged, { a: 9, b: 2 });
  });
  it('stock update schema is strict and integer-only', () => {
    const valid = { expectedStock: 7, stock: 5 };
    assert.deepEqual(parseStockUpdate(valid), { ok: true, ...valid });
    for (const value of [-1, 0.5, '1', NaN, Infinity, null]) {
      assert.equal(parseStockUpdate({ ...valid, stock: value }).ok, false);
      assert.equal(parseStockUpdate({ ...valid, expectedStock: value }).ok, false);
    }
    for (const bad of [{ stock: 5 }, { expectedStock: 7 }, { ...valid, x: 1 }, {}, null]) {
      assert.equal(parseStockUpdate(bad).ok, false, JSON.stringify(bad));
    }
  });
  it('stock status thresholds', () => {
    assert.deepEqual([0, -1, 1, LOW_STOCK_THRESHOLD, LOW_STOCK_THRESHOLD + 1].map(stockStatusOf), ['out_of_stock', 'out_of_stock', 'low_stock', 'low_stock', 'in_stock']);
  });
});

describe('rupees <-> paise (no floating point)', () => {
  it('converts valid amounts exactly', () => {
    const cases: [string, number][] = [['499', 49900], ['499.5', 49950], ['499.50', 49950], ['0.1', 10], ['0.01', 1], ['1,299', 129900], [' 1299.99 ', 129999], ['1000000', 100000000], ['0.29', 29], ['19.99', 1999]];
    for (const [s, p] of cases) assert.deepEqual(rupeesToPaise(s), { ok: true, paise: p }, s);
  });
  it('rejects anything that is not a plain non-negative amount with at most 2 decimals', () => {
    for (const s of ['', ' ', '-5', '+5', '1e3', '1.234', '1.', '.5', 'abc', '5 0', '1,2,3.4.5', '9999999999', 'Infinity', 'NaN', '0x10']) assert.equal(rupeesToPaise(s).ok, false, s);
  });
  it('formats paise back without rounding errors', () => {
    assert.equal(paiseToRupeeString(129950), '1299.50');
    assert.equal(paiseToRupeeString(5), '0.05');
    assert.equal(paiseToRupeeString(1.5), '');
    assert.equal(paiseToRupeeString(-1), '');
    assert.equal(formatPaise(129900), '₹1,299');
    assert.equal(formatPaise(12345600), '₹1,23,456');
    assert.equal(formatPaise(129950), '₹1,299.50');
    assert.equal(formatPaise(99), '₹0.99');
    assert.equal(formatPaise(NaN), '—');
  });
  it('round-trips every paise value in a sample range exactly', () => {
    for (let p = 0; p < 250_000; p += 7) {
      const s = paiseToRupeeString(p);
      assert.deepEqual(rupeesToPaise(s), p === 0 ? { ok: true, paise: 0 } : { ok: true, paise: p }, s);
    }
  });
});

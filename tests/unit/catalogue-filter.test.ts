import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SORTS } from '../../src/lib/catalogue/constants';
import { buildListPipeline, buildMatch, buildSort, escapeRegex, type ProductCriteria } from '../../src/lib/catalogue/filter';

const base: ProductCriteria = { categoryIds: ['id1', 'id2'], tokens: [], inStock: false, sort: 'featured', skip: 0, limit: 12 };

describe('buildMatch — visibility is not negotiable', () => {
  it('always filters on status "published" and on explicit category ids', () => {
    const variants: Partial<ProductCriteria>[] = [
      {}, { occasion: 'diwali' }, { tokens: ['a', 'b'] }, { minPaise: 1 }, { maxPaise: 9 }, { inStock: true },
      { occasion: 'birthday', tokens: ['x'], minPaise: 1, maxPaise: 2, inStock: true },
    ];
    for (const v of variants) {
      const m = buildMatch({ ...base, ...v });
      assert.equal(m.status, 'published', JSON.stringify(v));
      assert.deepEqual(m.categoryId, { $in: ['id1', 'id2'] });
    }
  });
  it('contains no way to ask for another status: ProductCriteria has no status field', () => {
    const m = buildMatch({ ...base, status: 'draft' } as unknown as ProductCriteria);
    assert.equal(m.status, 'published');
  });
  it('applies price, stock and occasion filters', () => {
    const m = buildMatch({ ...base, occasion: 'diwali', minPaise: 100, maxPaise: 500, inStock: true });
    assert.deepEqual(m.pricePaise, { $gte: 100, $lte: 500 });
    assert.deepEqual(m.stock, { $gt: 0 });
    assert.equal(m.occasions, 'diwali');
    assert.deepEqual(buildMatch({ ...base, maxPaise: 500 }).pricePaise, { $lte: 500 });
  });
  it('converts category ids with the supplied function', () => {
    const m = buildMatch(base, (id) => ({ oid: id }));
    assert.deepEqual(m.categoryId, { $in: [{ oid: 'id1' }, { oid: 'id2' }] });
  });
});

describe('search text is only ever an escaped substring pattern', () => {
  it('escapes regex metacharacters', () => {
    for (const hostile of ['.*', '(a+)+$', '[a-z]', 'a|b', '\\', '$ne', '^', 'x{1,99999}']) {
      const rx = new RegExp(escapeRegex(hostile), 'i');
      assert.ok(rx.test(hostile), 'matches itself literally: ' + hostile);
      assert.equal(rx.test('zzzz'), false, 'does not behave as a pattern: ' + hostile);
    }
  });
  it('builds an $and of per-word $or matches over name, description and occasions', () => {
    const m = buildMatch({ ...base, tokens: ['pearl', 'a.b'] });
    assert.equal((m.$and as unknown[]).length, 2);
    assert.deepEqual((m.$and as Record<string, unknown>[])[1], {
      $or: [{ name: { $regex: 'a\\.b', $options: 'i' } }, { description: { $regex: 'a\\.b', $options: 'i' } }, { occasions: { $regex: 'a\\.b', $options: 'i' } }],
    });
  });
});

describe('sorting and pipeline', () => {
  it('puts sold-out items last for every sort, with a deterministic tie-break', () => {
    for (const s of SORTS) {
      const keys = Object.keys(buildSort(s));
      assert.equal(keys[0], '_soldOut', s);
      assert.equal(keys[keys.length - 1], '_id', s);
    }
  });
  it('builds match -> addFields -> sort -> skip -> limit', () => {
    const p = buildListPipeline({ ...base, skip: 24, limit: 12, sort: 'price-asc' });
    assert.deepEqual(p.map((s) => Object.keys(s)[0]), ['$match', '$addFields', '$sort', '$skip', '$limit']);
    assert.deepEqual([p[3], p[4]], [{ $skip: 24 }, { $limit: 12 }]);
    assert.deepEqual(p[2], { $sort: { _soldOut: 1, pricePaise: 1, _id: 1 } });
  });
});

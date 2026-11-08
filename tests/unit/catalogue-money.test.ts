import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isWholeNumberOrUnset } from '../../src/lib/catalogue/money';
import { parseProductInput } from '../../src/lib/catalogue/schemas';

describe('optional whole-number money check (Mongoose runs custom validators on null)', () => {
  it('accepts "not set" and whole numbers', () => {
    for (const v of [null, undefined, 1, 2500, 10000]) assert.equal(isWholeNumberOrUnset(v), true, String(v));
  });
  it('still rejects decimals, non-finite values and non-numbers', () => {
    for (const v of [1.5, 0.1, NaN, Infinity, -Infinity, '100', '', true, {}, []]) assert.equal(isWholeNumberOrUnset(v), false, String(v));
  });
});

describe('comparePricePaise through the Zod write gate (unchanged behaviour, pinned)', () => {
  const base = { name: 'Fixture Product', slug: 'fixture-product', sku: 'FIX-001', description: 'Fixture description for tests.', categoryId: '507f1f77bcf86cd799439011', pricePaise: 10000, stock: 1, status: 'draft' };
  it('defaults to null when omitted and accepts explicit null', () => {
    for (const extra of [{}, { comparePricePaise: null }]) {
      const r = parseProductInput({ ...base, ...extra });
      assert.equal(r.ok, true, JSON.stringify(r));
      if (r.ok) assert.equal(r.value.comparePricePaise, null);
    }
  });
  it('requires compare price > selling price and whole, positive paise', () => {
    for (const bad of [10000, 9999, 12000.5, -5, 0, NaN, Infinity]) assert.equal(parseProductInput({ ...base, comparePricePaise: bad }).ok, false, String(bad));
    assert.equal(parseProductInput({ ...base, comparePricePaise: 12000 }).ok, true);
  });
});

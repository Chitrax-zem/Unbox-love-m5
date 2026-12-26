const { it } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const UL = { isPurchasable: p => p.status === 'published' && p.stock > 0 };
for (const file of ['ui', 'finder']) {
  vm.runInNewContext(readFileSync(join(__dirname, '../../preview/js/' + file + '.js'), 'utf8'),
    { window: { UL }, URLSearchParams });
}
const product = (name, overrides = {}) => ({
  name, stock: 1, status: 'published', pricePaise: 39900, occasions: [], ...overrides,
});
const ranked = (items, query) => UL.finder.rank(items, UL.finder.choices(query));

it('treats price and availability as hard limits down to a single paisa', () => {
  const eligible = product('Budget pick', { pricePaise: 39899 });
  const items = [product('Hamper'), product('Draft', { pricePaise: 1, status: 'draft' }),
    product('Sold', { stock: 0, pricePaise: 1 }), eligible, product('No price', { pricePaise: null })];
  const result = ranked(items, { max: '398.99', likes: 'hampers' });
  assert.equal(result.length, 1);
  assert.equal(result[0].product, eligible);
  assert.equal(result[0].score, 0);
  for (const max of ['0', '-1', '300.009', 'abc', '1e5']) assert.equal(ranked(items, { max }).length, 0);
});

it('uses occasion tags, recipient wording and multiple styles without counting one gift twice', () => {
  const items = [
    product('Tulip Bouquet'), product('Handmade hamper', { occasions: ['birthday'] }),
    product('Rose Bouquet', { occasions: ['birthday'], description: 'For your bestie' }),
    product('Friendship keepsake', { occasions: ['birthday'] }),
  ];
  const result = ranked(items, { when: 'birthday', who: 'friend', likes: 'flowers,hampers,handmade,hampers' });
  assert.deepEqual(Array.from(result, x => x.score), [7, 6, 4, 3]);
  assert.equal(result[0].product, items[2]);
  assert.deepEqual(Array.from(result[0].reasons), ['Flowers', 'Birthday', 'For a friend']);
  assert.deepEqual(Array.from(ranked(items, {}), x => x.product), items);
});

it('avoids loose flower, ring and recipient matches and recognises catalogue spelling', () => {
  const items = [product('Crochet Flower Candle Holder'), product('Key ring'), product('Friendlier'),
    product('Studs', { categorySlug: 'jwellery' })];
  const scores = ranked(items, { who: 'friend', likes: 'flowers,jewellery' });
  assert.equal(scores[0].product, items[3]);
  assert.deepEqual(Array.from(scores, x => x.score), [4, 0, 0, 0]);
});

it('uses only known choices and escapes invalid amounts on bookmarked links', () => {
  const { html } = UL.finder.view({ query: { show: 'ideas', who: '<script>', likes: '__proto__', max: '"><svg onload=alert(1)>' } });
  assert.ok(html.includes('id="gift-finder"'));
  assert.doesNotMatch(html, /<svg onload|<script>|__proto__/);
});

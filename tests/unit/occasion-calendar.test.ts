import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { OCCASIONS, OCCASION_LABEL } from '../../src/lib/catalogue/constants';
import { parseProductInput } from '../../src/lib/catalogue/schemas';
import { parseCatalogueQuery } from '../../src/lib/catalogue/query';
import { listPublishedProducts } from '../../src/lib/catalogue/service';
import { CAT_A, memoryRepo, product } from '../helpers/catalogue-fixtures';

type Card = { slug: string; name: string };
function loadCalendar() {
  const UL = { db: { occasions: [] as Card[] } } as {
    db: { occasions: Card[] };
    taxonomy?: { occasions: Card[] };
    occasionCalendar?: { cards(now: Date): Card[]; href(card: Card): string };
  };
  for (const file of ['taxonomy', 'occasion-calendar']) {
    runInNewContext(readFileSync('preview/js/' + file + '.js', 'utf8'), { window: { UL } });
  }
  UL.db = UL.taxonomy!;
  return UL.occasionCalendar!;
}

test('every campaign uses a selectable, saveable and filterable occasion', () => {
  const calendar = loadCalendar();
  const seen = new Set<string>();
  for (let day = Date.UTC(2026, 11, 1); day < Date.UTC(2028, 0, 1); day += 86400000) {
    const cards = calendar.cards(new Date(day));
    assert.equal(new Set(cards.map(c => c.slug)).size, cards.length);
    for (const card of cards) {
      assert.equal(calendar.href(card), '#/shop?occ=' + card.slug);
      seen.add(card.slug);
    }
  }
  assert.deepEqual(seen, new Set(OCCASIONS));
  for (const slug of OCCASIONS) {
    assert.ok(OCCASION_LABEL[slug]);
    assert.ok(parseCatalogueQuery(new URLSearchParams({ occasion: slug })).ok);
  }
  const input = { name: 'Pink Hamper', sku: 'UL-TEST-059', slug: 'pink-hamper',
    description: 'Pastel pink gift box', pricePaise: 49900, stock: 10, categoryId: CAT_A };
  assert.ok(parseProductInput({ ...input, occasions: [...seen] }).ok);
  assert.equal(parseProductInput({ ...input, occasions: ['unknown'] }).ok, false);
});

test('Christmas matches the tag independently of product wording', async () => {
  const repo = memoryRepo([
    product({ name: 'Pink Hamper', occasions: ['birthday', 'christmas'] }),
    product({ name: 'Christmas Card', occasions: [] }),
  ]);
  const result = await listPublishedProducts(repo, new URLSearchParams('occasion=christmas'));
  assert.ok(result.ok);
  assert.deepEqual(result.data.items.map(item => item.name), ['Pink Hamper']);
});

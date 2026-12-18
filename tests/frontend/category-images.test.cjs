const { it } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

function storefront() {
  const UL = { taxonomy: { occasions: [] }, esc: text => String(text).replaceAll('"', '&quot;') };
  for (const script of ['store', 'art']) {
    vm.runInNewContext(readFileSync(join(__dirname, '../../preview/js', script + '.js'), 'utf8'), { window: { UL } });
  }
  return UL;
}
const cover = { url: 'https://res.cloudinary.com/demo/image/upload/cover.webp', alt: 'Red "gift" box' };
const product = { status: 'published', categorySlug: 'gifts', images: [{ url: 'https://example.org/item.jpg' }] };

it('prefers a category cover even without products, and escapes its alt text', () => {
  const u = storefront();
  u.db.categories = [{ slug: 'gifts', visible: true, image: cover }];
  const html = u.artFor({ images: u.categoryImages('gifts') });
  assert.ok(html.includes(cover.url));
  assert.ok(html.includes('Red &quot;gift&quot; box'));
  u.db.products = [product];
  assert.equal(u.categoryImages('gifts')[0], cover);
});

it('falls back to a published photo in the same category and then an illustration', () => {
  const u = storefront();
  u.db.categories = [{ slug: 'gifts', visible: true }];
  u.db.products = [{ ...product, status: 'draft' }, { ...product, categorySlug: 'other' }, product];
  assert.equal(u.categoryImages('gifts')[0], product.images[0]);
  u.db.products.pop();
  assert.match(u.artFor({ images: u.categoryImages('gifts'), art: { kind: 'hamper' } }), /<svg/);
});

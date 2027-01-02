import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { GET } from '../../src/app/route';
import robots from '../../src/app/robots';
import { searchOrigin, storefrontResponse } from '../../src/lib/storefront-search';
import { collectionHTML, giftSitemap, publishedGift, renderGift } from '../../src/lib/catalogue/sharing';
import { memoryRepo, product } from '../helpers/catalogue-fixtures';

const origin = 'https://unboxlove.in';
const preview = 'https://deploy-preview-14--unbox-love-preview.netlify.app';
const shell = readFileSync('preview/index.html', 'utf8');
const keys = ['UL_PRODUCTION_STOREFRONT', 'UL_SEARCH_ORIGIN', 'APP_ORIGIN'];
const original = keys.map(k => process.env[k]);
test.afterEach(() => keys.forEach((k, i) => {
  const value = original[i];
  if (value === undefined) delete process.env[k];
  else process.env[k] = value;
}));

function configure(site: string, production = true) {
  process.env.UL_PRODUCTION_STOREFRONT = String(production);
  process.env.APP_ORIGIN = site;
  process.env.UL_SEARCH_ORIGIN = site;
}

test('preview stays excluded even with the final domain set', async () => {
  configure(origin, false);
  const res = await GET(new Request(preview));
  assert.equal(res.status, 307);
  assert.equal(res.headers.get('X-Robots-Tag'), 'noindex, nofollow');
  assert.equal(robots().sitemap, undefined);
});

test('production defaults to noindex and rejects other domains and mismatches', async () => {
  configure(origin);
  delete process.env.UL_SEARCH_ORIGIN;
  assert.match(await (await GET(new Request(origin))).text(), /noindex, nofollow/);
  assert.equal(robots().sitemap, undefined);
  for (const url of [preview, origin + '.example', origin + '/admin', 'http://unboxlove.in']) {
    configure(url);
    assert.equal(searchOrigin(), undefined);
  }
  configure(origin);
  process.env.APP_ORIGIN = preview;
  assert.equal(searchOrigin(), undefined);
});

test('only the chosen hostname can index the homepage', async () => {
  for (const url of [origin, 'https://unbox-love-production.netlify.app']) {
    configure(url);
    assert.equal(robots().sitemap, url + '/sitemap.xml');
    const res = await GET(new Request(url));
    assert.equal(res.headers.get('X-Robots-Tag'), 'index, follow');
    const html = await res.text();
    assert.ok(html.includes('rel="canonical" href="' + url + '/"'));
    assert.ok(html.includes('"@type":"WebSite"'));
    assert.doesNotMatch(html, /noindex/);
    const alias = await GET(new Request(preview));
    assert.equal(alias.headers.get('X-Robots-Tag'), 'noindex, nofollow');
    assert.match(await alias.text(), /noindex/);
  }
});

test('published gifts and collections keep their own canonical links and exclude drafts', async () => {
  configure(origin);
  const repo = memoryRepo([product({ slug: 'rose-box' }), product({ status: 'draft' })]);
  const gift = await publishedGift(repo, 'rose-box');
  assert.ok(gift);
  const pages = await giftSitemap(repo, origin, true);
  assert.equal(pages.length, 2);
  for (const { url } of pages) {
    const html: string | null = url.includes('/gifts/') ? renderGift(shell, gift, origin)
      : await collectionHTML(repo, origin, gift.category.slug, 1);
    assert.ok(html);
    const res = storefrontResponse(html, new Request(url), 'catalogue');
    assert.equal(res.headers.get('X-Robots-Tag'), 'index, follow');
    const page = await res.text();
    assert.doesNotMatch(page, /noindex/);
    assert.ok(page.includes('rel="canonical" href="' + url + '"'));
    assert.equal(storefrontResponse(html, new Request(preview), 'catalogue').headers.get('X-Robots-Tag'), 'noindex, nofollow');
  }
});

test('private routes retain noindex when public search is enabled', async () => {
  configure(origin);
  const config = (await import('../../next.config')).default;
  const rules = await config.headers!();
  for (const path of ['/admin', '/admin/:path*', '/checkout', '/cart', '/orders/:path*', '/login', '/api/payments/:path*']) {
    assert.ok(rules.find(rule => rule.source === path)?.headers.some(header =>
      header.key === 'X-Robots-Tag' && header.value.includes('noindex')), path);
  }
});

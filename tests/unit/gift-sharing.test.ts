import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { collectionHTML, giftOrigin, giftSitemap, publishedGift, renderGift } from '../../src/lib/catalogue/sharing';
import { toPublicCategory } from '../../src/lib/catalogue/dto';
import { categories, CAT_HIDDEN, memoryRepo, product } from '../helpers/catalogue-fixtures';

const shell = readFileSync('preview/index.html', 'utf8');
const origin = 'https://store.example';
const photo = 'https://res.cloudinary.com/demo/image/upload/v1/rose.jpg';

test('shared gift is readable without JS and loads the original store with absolute asset paths', async () => {
  const item = product({ slug: 'rose-box', name: 'Rose & Pearl', pricePaise: 39905,
    images: [{ url: photo, alt: 'Pink "rose"', publicId: 'PRIVATE' }] });
  const gift = await publishedGift(memoryRepo([item]), item.slug);
  assert.ok(gift);
  const html = renderGift(shell, gift, origin);
  for (const text of ['data-gift="rose-box"', '<h1>Rose &amp; Pearl</h1>', '₹399.05', 'In stock',
    'rel="canonical" href="https://store.example/gifts/rose-box"', 'property="og:image" content="' + photo + '"',
    'Pink &quot;rose&quot;', 'noindex, nofollow', 'href="/preview/mark.svg"', 'href="/preview/css/styles.css"',
    'src="/preview/js/app.js"']) assert.ok(html.includes(text), text);
  assert.equal(html.match(/<title>/g)?.length, 1);
  assert.equal(html.match(/name="description"/g)?.length, 1);
  assert.doesNotMatch(html, /PRIVATE|FIX-|src="js\/|Loading Unbox Love/);
  const schema = JSON.parse(html.match(/application\/ld\+json">(.+?)<\/script>/)![1]);
  assert.equal(schema['@type'], 'Product');
  assert.deepEqual(schema.offers, { '@type': 'Offer', url: origin + '/gifts/rose-box',
    priceCurrency: 'INR', price: '399.05', availability: 'https://schema.org/InStock' });
});

test('sold out, no photo and special characters in product copy', async () => {
  const item = product({ stock: 0, images: [], name: 'Gift $& "♥"', description: '</script><p>Just text</p>' });
  const gift = await publishedGift(memoryRepo([item]), item.slug);
  assert.ok(gift);
  const html = renderGift(shell, gift, origin);
  assert.doesNotMatch(html, /<\/script><p>Just text|property="og:image"/);
  assert.match(html, /Gift \$&amp; &quot;♥&quot;/);
  const schema = JSON.parse(html.match(/application\/ld\+json">(.+?)<\/script>/)![1]);
  assert.equal(schema.description, item.description);
  assert.equal(schema.offers.availability, 'https://schema.org/OutOfStock');
});

test('only public slugs resolve and the launch sitemap covers all pages of visible gifts', async () => {
  const gifts = Array.from({ length: 51 }, () => product());
  const hidden = [product({ status: 'draft' }), product({ status: 'archived' }), product({ categoryId: CAT_HIDDEN })];
  const repo = memoryRepo([...gifts, ...hidden]);
  for (const slug of [...hidden.map(item => item.slug), gifts[0].id, 'unknown', '../', 'a'.repeat(101)]) {
    assert.equal(await publishedGift(repo, slug), null);
  }
  const urls = await giftSitemap(repo, origin);
  assert.deepEqual(urls.map(entry => entry.url).sort(), gifts.map(item => origin + '/gifts/' + item.slug).sort());
});

test('canonical URLs stay on configured origins across deployments', () => {
  const preview = 'https://preview.example';
  assert.equal(giftOrigin(preview + '/gifts/rose-box', [preview], origin), preview);
  assert.equal(giftOrigin('https://other.example', [preview], origin), preview);
  assert.equal(giftOrigin('https://other.example', [], origin), origin);
  assert.throws(() => giftOrigin('https://other.example', []));
});

test('social cards and structured images use public photos and readable fallback text', async () => {
  const other = photo.replace('rose.jpg','pearl.jpg');
  const item = product({name:'Rose & Pearl', images:[
    {url:'https://other.example/file.jpg',alt:'untrusted'},
    {url:photo,alt:'   '},{url:other,alt:'Side view'},
  ]});
  const gift = await publishedGift(memoryRepo([item]), item.slug);
  assert.ok(gift);
  const html = renderGift(shell,gift,origin);
  assert.match(html,/name="twitter:title" content="Rose &amp; Pearl — Unbox Love"/);
  assert.ok(html.includes('name="twitter:image" content="'+photo+'"'));
  assert.match(html,/name="twitter:image:alt" content="Rose &amp; Pearl"/);
  assert.doesNotMatch(html,/other\.example|untrusted/);
  const schema = JSON.parse(html.match(/application\/ld\+json">(.+?)<\/script>/)![1]);
  assert.deepEqual(schema.image,[photo,other]);
});

test('shared pages keep working assets, registered store links and preview indexing restrictions',async()=>{
  const item = product();
  const gift = await publishedGift(memoryRepo([item]), item.slug);
  assert.ok(gift);
  const html = renderGift(shell,gift,origin);
  assert.match(html,/name="robots" content="noindex, nofollow"/);
  const router = readFileSync('preview/js/app.js','utf8');
  const assets = [...html.matchAll(/(?:src|href)="(\/preview\/[^"#]+)"/g)];
  assert.ok(assets.length>10);
  for (const [,path] of assets) assert.ok(readFileSync(path.slice(1)).length,path);
  for (const [,path] of html.matchAll(/href="(?:\/preview\/index.html)?#(\/[^"?]*)/g)) {
    assert.ok(router.includes("['"+path+"',"),path);
  }
});

test('collections paginate visible gifts with stable links and stay out of search on preview',async()=>{
  const repo = memoryRepo([...Array.from({length:13},()=>product()),
    product({name:'Hidden listing',status:'draft'}),product({name:'Archived listing',status:'archived'}),
    product({categoryId:CAT_HIDDEN})]);
  const slug='fixture-cat-a';
  const first=await collectionHTML(repo,origin,slug,1);
  const last=await collectionHTML(repo,origin,slug,2);
  assert.ok(first && last);
  assert.equal(first.match(/<article/g)?.length,12);
  assert.equal(last.match(/<article/g)?.length,1);
  assert.ok(first.includes('rel="next" href="/collections/fixture-cat-a?page=2"'));
  assert.ok(last.includes('rel="prev" href="/collections/fixture-cat-a"'));
  assert.ok(last.includes('rel="canonical" href="'+origin+'/collections/fixture-cat-a?page=2"'));
  assert.ok(first.includes('noindex, nofollow'));
  assert.doesNotMatch(first+last,/Hidden listing|Archived listing|FIX-|fixture-hidden/);
  for(const page of [0,1.5,3,1001]) assert.equal(await collectionHTML(repo,origin,slug,page),null);
  for(const cat of ['fixture-hidden','fixture-cat-b','../']) assert.equal(await collectionHTML(repo,origin,cat,1),null);
  const urls=await giftSitemap(repo,origin,true);
  assert.equal(urls.length,14);
  assert.deepEqual(urls.filter(x=>x.url.includes('/collections/')),[{url:origin+'/collections/'+slug}]);
});

test('gift breadcrumbs link to a readable collection with safe structured and social data',async()=>{
  const item=product({name:'Rose & Pearl </script>',stock:0,images:[{url:photo,alt:'Pink roses',publicId:'PRIVATE'}]});
  const repo=memoryRepo([item]);
  const gift=await publishedGift(repo,item.slug);
  assert.ok(gift);
  const html=renderGift(shell,gift,origin);
  const crumbs=JSON.parse([...html.matchAll(/application\/ld\+json">(.+?)<\/script>/g)][1][1]);
  assert.equal(crumbs['@type'],'BreadcrumbList');
  assert.equal(crumbs.itemListElement[0].item,origin+'/collections/fixture-cat-a');
  const page=await collectionHTML(repo,origin,gift.category.slug,1);
  assert.ok(page);
  assert.equal(page.match(/<\/script>/g)?.length,1);
  assert.ok(page.includes('property="og:image" content="'+photo+'"'));
  assert.ok(page.includes('alt="Pink roses"'));
  assert.ok(page.includes('Sold out'));
  assert.doesNotMatch(page,/PRIVATE|FIX-/);
  const list=JSON.parse(page.match(/application\/ld\+json">(.+?)<\/script>/)![1]);
  assert.equal(list.mainEntity.itemListElement[0].url,origin+'/gifts/'+item.slug);
});

test('the unrelated test portrait stays out of public data, share cards and structured images', async () => {
  const path = '/v1793977373/unbox-love/products/zufah2xzem7h8amo6cob.jpg';
  const portrait = { url: 'https://res.cloudinary.com/demo/image/upload' + path + '?v=1', alt: 'Wrong photo' };
  const replacement = { url: portrait.url.replace('v1793977373', 'v1793977374'), alt: 'Handmade candle holder' };
  const category = { ...categories[0], image: { ...portrait, publicId: 'private' } };
  assert.equal(toPublicCategory(category).image, undefined);
  assert.deepEqual(toPublicCategory({ ...category, image: { ...replacement, publicId: 'private' } }).image, replacement);
  const item = product({ name: 'Crochet Flower Candle Holder', pricePaise: 49900, images: [portrait] });
  const repo = memoryRepo([item]);
  const gift = await publishedGift(repo, item.slug);
  assert.ok(gift);
  assert.deepEqual(gift.images, []);
  const html = renderGift(shell, gift, origin);
  assert.match(html, /₹499/);
  assert.doesNotMatch(html, /v1793977373|Wrong photo|og:image|twitter:image/);
  const page = await collectionHTML(repo, origin, gift.category.slug, 1);
  assert.ok(page);
  assert.doesNotMatch(page, /v1793977373|Wrong photo|og:image|twitter:image/);
  const updated = memoryRepo([{ ...item, images: [portrait, replacement] }]);
  const fresh = await publishedGift(updated, item.slug);
  assert.ok(fresh);
  assert.deepEqual(fresh.images, [replacement]);
  for (const doc of [renderGift(shell, fresh, origin), await collectionHTML(updated, origin, gift.category.slug, 1)]) {
    assert.ok(doc);
    assert.doesNotMatch(doc, /v1793977373|Wrong photo/);
    assert.ok(doc.includes('property="og:image" content="' + replacement.url + '"'));
    assert.ok(doc.includes('name="twitter:image:alt" content="Handmade candle holder"'));
  }
});

test('collection card describes the selected gift when the first product has no photo', async () => {
  const repo = memoryRepo([product({ name: 'A gift', images: [] }),
    product({ name: 'Rose & Pearl', slug: 'rose-pearl', images: [{ url: photo, alt: ' ' }] })]);
  const page = await collectionHTML(repo, origin, 'fixture-cat-a', 1);
  assert.ok(page);
  assert.match(page, /property="og:locale" content="en_IN"/);
  assert.match(page, /property="og:image:alt" content="Rose &amp; Pearl"/);
  assert.match(page, /name="twitter:image:alt" content="Rose &amp; Pearl"/);
  assert.ok(page.includes('name="twitter:image" content="' + photo + '"'));
  for (const field of ['title', 'description']) {
    const value = page.match(new RegExp('property="og:' + field + '" content="([^"]+)"'))?.[1];
    assert.ok(value && page.includes('name="twitter:' + field + '" content="' + value + '"'));
  }
});

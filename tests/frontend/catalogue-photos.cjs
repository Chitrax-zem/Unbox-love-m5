/** Offline regression check for a misassigned test image and future replacements. */
const assert = require('node:assert/strict');
global.window = {};
for (const name of ['config', 'taxonomy', 'store', 'art', 'ui']) require('../../preview/js/' + name + '.js');
const { UL } = window;
const portrait = { url: 'https://res.cloudinary.com/demo/image/upload/v1793977373/unbox-love/products/zufah2xzem7h8amo6cob.jpg' };
const replacement = { url: portrait.url.replace('v1793977373', 'v1793977374'), alt: 'Candle holder' };
const category = { name: 'Handmade gifts', slug: 'handmade-gifts', image: portrait, visible: true };
const product = { name: 'Crochet Flower Candle Holder', category, availability: 'in_stock', images: [portrait] };
UL.db.categories = [category];
UL.db.products = [UL.mapProduct(product)];
assert.deepEqual(UL.db.products[0].images, []);
assert.deepEqual(UL.categoryImages(category.slug), []);
assert.match(UL.artFor(UL.db.products[0]), /^<svg/);
assert.match(UL.artFor(product), /^<svg/);
assert.equal(UL.isStorePhoto({ url: portrait.url + '?v=1' }), false);
product.images.push(replacement);
UL.db.products = [UL.mapProduct(product)];
assert.deepEqual(UL.db.products[0].images, [replacement]);
assert.deepEqual(UL.categoryImages(category.slug), [replacement]);
assert.ok(UL.artFor(product).includes(replacement.url));
assert.ok(!UL.artFor(product).includes(portrait.url));
console.log('PASS catalogue, cover, snapshot and replacement photos');

async function checkCollections() {
  const pink = {...product, slug:'pastel-pink-surprise-hamper', id:'p', name:'Pastel Pink Surprise Hamper',category:{slug:'cloudinary-test',name:'Test'}};
  const candle = {...product,id:'c',slug:'crochet-flower-candle-holder',images:[portrait]};
  const items = [pink,candle];
  const cats = [category,pink.category,{name:'Hampers',slug:'gift-hampers'},{name:'Jewellery',slug:'jwellery'}];
  UL.net = {get:async url=>{
    if(url==='/api/categories')return {ok:true,data:{items:cats}};
    const params=new URL(url,'https://example.org').searchParams;
    const found=items.filter(p=>(!params.has('category')||params.get('category')===p.category.slug)&&!params.has('maxPrice'));
    return {ok:true,data:{items:found,pagination:{total:found.length,totalPages:1}}};
  }};
  UL.catalogue.initialRead=UL.catalogue.load();
  const first=await UL.api.shopPage({cat:'gift-hampers'});
  assert.deepEqual(first.items.map(p=>p._id),['p']);
  assert.equal(UL.catBySlug('gift-hampers').visible,true);
  assert.equal(UL.catBySlug('jwellery').visible,false);
  const art=UL.db.products.find(p=>p._id==='c').art;
  assert.deepEqual(art,{kind:'candle',single:true});
  assert.equal((await UL.api.shopPage({cat:'gift-hampers',budget:'300'})).items.length,0);
  items.push({...pink,id:'j',category:cats[3],slug:'ring'},{...pink,id:'h',category:cats[2],slug:'new-hamper'});
  await UL.catalogue.load();
  assert.equal(UL.catBySlug('jwellery').visible,true);
  assert.deepEqual((await UL.api.shopPage({cat:'gift-hampers'})).items.map(p=>p._id),['h']);
  console.log('PASS legacy hamper, budget filtering, candle artwork and collection visibility');
}
checkCollections().catch(e=>{console.error(e);process.exitCode=1;});

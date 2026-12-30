const { it } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const UL = { esc: s => String(s).replaceAll('"', '&quot;') };
vm.runInNewContext(readFileSync(join(__dirname, '../../preview/js/art.js'), 'utf8'), { window: { UL } });
const prefix = 'https://res.cloudinary.com/demo/image/upload/';
const file = 'v12345/unbox-love-preview/products/red-gift_1.jpg';
const original = prefix + file;
const photo = (url, slot) => UL.artFor({ images: [{url, alt: 'Red "gift"'}] }, null, slot);

it('supplies square, downscale-only candidates while retaining original and alt text', () => {
  for (const slot of ['category', 'card', 'tile', 'thumb', 'detail']) {
    const html = photo(original, slot);
    assert.ok(html.includes(`src="${original}"`));
    assert.ok(html.includes('alt="Red &quot;gift&quot;"'));
    const candidates = html.match(/srcset="([^"]+)"/)[1].split(', ');
    const widths = candidates.map(c => Number(c.match(/ (\d+)w$/)[1]));
    assert.deepEqual([...new Set(widths)].sort((a,b) => a-b), widths);
    for (const [i,w] of widths.entries()) {
      assert.equal(candidates[i], `${prefix}c_lfill,g_center,h_${w},w_${w}/f_auto/q_auto/${file} ${w}w`);
    }
    if (slot === 'detail') {
      assert.match(html, /loading="eager" fetchpriority="high"/);
      assert.ok(widths.includes(1280));
    } else {
      assert.match(html, /loading="lazy"/);
      if (slot === 'thumb') assert.ok(Math.max(...widths) <= 320);
    }
  }
});

it('keeps external, signed, transformed, unsupported and unversioned sources intact', () => {
  for (const url of ['https://example.org/image.jpg', prefix + 's--test--/' + file,
    prefix + 'w_200/' + file, original + '?token=abc', prefix + 'image.jpg', original + '.svg']) {
    const html = photo(url);
    assert.ok(html.includes(`src="${url}"`));
    assert.doesNotMatch(html, /srcset|sizes=/);
  }
  assert.match(UL.artFor({ images: [null] }), /<svg/);
});

/*
 * Temporary product artwork (inline SVG).
 *
 * These are PLACEHOLDER illustrations drawn in code so the preview has
 * something pretty to show before the owner supplies real photos. They are
 * not photos of real products. When a product has `images[0].url`, the
 * storefront shows that photo instead (see UL.artFor).
 *
 * Animated parts use CSS classes defined in css/styles.css
 * (.twinkle, .flicker, .sway, .pop-items, .lid, .pop-heart).
 */
(function () {
  const UL = (window.UL = window.UL || {});
  UL.art = {};

  const svg = (inner, cls = '') =>
    `<svg class="art ${cls}" viewBox="0 0 400 400" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">${inner}</svg>`;

  const bgRect = (c) =>
    `<rect width="400" height="400" fill="${c}"/><circle cx="60" cy="70" r="90" fill="#fff" opacity=".35"/><circle cx="350" cy="360" r="110" fill="#fff" opacity=".3"/>`;

  const sparkle = (x, y, s, d = 0) =>
    `<path class="twinkle" style="animation-delay:${d}s" d="M${x} ${y - s} Q${x} ${y} ${x + s} ${y} Q${x} ${y} ${x} ${y + s} Q${x} ${y} ${x - s} ${y} Q${x} ${y} ${x} ${y - s}Z" fill="#fff"/>`;

  const sparkles = () => sparkle(54, 60, 12, 0) + sparkle(348, 92, 9, 0.8) + sparkle(332, 330, 11, 1.5) + sparkle(70, 338, 8, 2.1);

  const heart = (x, y, s, fill, cls = '', rot = 0) =>
    `<g transform="translate(${x} ${y}) rotate(${rot}) scale(${s})"><path class="${cls}" d="M0 12 C-22 -4 -14 -22 0 -10 C14 -22 22 -4 0 12Z" fill="${fill}"/></g>`;

  const pearl = (x, y, r) =>
    `<circle cx="${x}" cy="${y}" r="${r}" fill="#FFF8F1" stroke="#E7C9D0" stroke-width=".8"/><circle cx="${x - r * 0.3}" cy="${y - r * 0.3}" r="${r * 0.3}" fill="#fff"/>`;

  const pearlLine = (d, w = 7) =>
    `<path d="${d}" fill="none" stroke="#E7C9D0" stroke-width="${w + 1.6}" stroke-linecap="round" stroke-dasharray="0 ${w * 1.5}"/>` +
    `<path d="${d}" fill="none" stroke="#FFF8F1" stroke-width="${w}" stroke-linecap="round" stroke-dasharray="0 ${w * 1.5}"/>`;

  const bowShape = (x, y, c, s = 1) =>
    `<g transform="translate(${x} ${y}) scale(${s})"><ellipse cx="-22" cy="0" rx="22" ry="12" transform="rotate(-22 -22 0)" fill="${c}"/><ellipse cx="22" cy="0" rx="22" ry="12" transform="rotate(22 22 0)" fill="${c}"/><path d="M-4 6 L-18 34 L-6 30 L0 38Z" fill="${c}"/><path d="M4 6 L18 34 L6 30 L0 38Z" fill="${c}"/><circle r="9" fill="${c}"/><circle r="9" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="2"/></g>`;

  /* ---------- Strawberry keychains ---------- */
  function berry(x, y, s, fill, dark, rot = 0) {
    const pearls = [[-26, -4], [0, -10], [26, -4], [-14, 16], [14, 16], [-30, 28], [30, 28], [0, 38]];
    return `<g transform="translate(${x} ${y}) rotate(${rot}) scale(${s})"><g class="sway">
      <path d="M0 -40 C38 -52 62 -20 50 20 C42 52 14 78 0 84 C-14 78 -42 52 -50 20 C-62 -20 -38 -52 0 -40Z" fill="${fill}"/>
      <path d="M-30 -20 C-34 0 -26 30 -8 60" fill="none" stroke="${dark}" stroke-width="3" opacity=".25" stroke-linecap="round"/>
      ${pearls.map(([px, py]) => pearl(px, py, 6)).join('')}
      <path d="M0 -40 C-20 -60 -42 -50 -36 -36 C-24 -44 -12 -42 0 -40 C12 -42 24 -44 36 -36 C42 -50 20 -60 0 -40Z" fill="#6F9A74"/>
      <path d="M0 -42 L0 -62" stroke="#557d5b" stroke-width="6" stroke-linecap="round"/>
    </g></g>`;
  }

  UL.art.strawberry = (o = {}) => {
    const { bg = '#FCE7EA', berry: c = '#E8506E', dark = '#B8304E', pair = true } = o;
    let inner = bgRect(bg) + sparkles();
    inner += `<circle cx="200" cy="62" r="26" fill="none" stroke="#D9A86C" stroke-width="7"/><rect x="190" y="84" width="20" height="12" rx="4" fill="#D9A86C"/>`;
    if (pair) {
      inner += pearlLine('M200 98 Q184 138 142 188') + pearlLine('M200 98 Q216 148 262 204');
      inner += berry(140, 252, 1.05, c, dark, -6) + berry(262, 272, 1.05, o.berry2 || c, dark, 8);
    } else {
      inner += pearlLine('M200 98 L200 158');
      inner += berry(200, 258, 1.5, c, dark, 0);
    }
    return svg(inner);
  };

  /* ---------- Blossom candle holders ---------- */
  function flower(x, y, r, color, n = 8) {
    let petals = '';
    for (let i = 0; i < n; i++) {
      petals += `<ellipse cx="0" cy="${-r * 0.52}" rx="${r * 0.3}" ry="${r * 0.46}" transform="rotate(${(i * 360) / n})" fill="${color}" stroke="#4A2330" stroke-opacity=".18" stroke-width="1.5"/>`;
    }
    return `<g transform="translate(${x} ${y})">${petals}
      <circle r="${r * 0.4}" fill="#FFF3E2"/>
      <circle r="${r * 0.4}" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" stroke-dasharray="0 9"/>
      <circle r="${r * 0.62}" fill="#FFD27A" opacity=".2" class="glow"/>
      <circle r="${r * 0.24}" fill="#FFE2A0"/>
      <g class="flicker"><path transform="translate(0 ${-r * 0.06})" d="M0 -2 C7 -12 5 -22 0 -32 C-5 -22 -7 -12 0 -2Z" fill="#FF9F43"/><path transform="translate(0 ${-r * 0.06})" d="M0 -3 C3 -9 2 -15 0 -21 C-2 -15 -3 -9 0 -3Z" fill="#FFD66B"/></g>
    </g>`;
  }

  UL.art.candle = (o = {}) => {
    const { bg = '#FFF1DC', petals = ['#E58A8A', '#B23A48', '#6FA3C7', '#F2A65A'], single = false } = o;
    let inner = bgRect(bg) + sparkles();
    if (single) {
      inner += `<ellipse cx="90" cy="300" rx="60" ry="20" transform="rotate(-20 90 300)" fill="#4F7F58"/><ellipse cx="315" cy="105" rx="56" ry="18" transform="rotate(-25 315 105)" fill="#4F7F58"/>`;
      inner += flower(200, 205, 125, petals[0], 9);
    } else {
      const leaves = [[70, 70, -30], [340, 70, 30], [60, 330, 25], [345, 335, -25]];
      inner += leaves.map(([lx, ly, a]) => `<ellipse cx="${lx}" cy="${ly}" rx="46" ry="17" transform="rotate(${a} ${lx} ${ly})" fill="#4F7F58"/>`).join('');
      const pos = [[125, 125, 68], [285, 138, 64], [132, 282, 62], [282, 290, 66]];
      inner += pos.map(([px, py, r], i) => flower(px, py, r, petals[i % petals.length])).join('');
    }
    return svg(inner);
  };

  /* ---------- Tulip bouquets ---------- */
  function tulip(x, y, s, c1, c2, rot = 0) {
    return `<g transform="translate(${x} ${y}) rotate(${rot}) scale(${s})"><g class="sway">
      <path d="M-26 0 C-30 -34 -14 -52 0 -60 C14 -52 30 -34 26 0 C22 22 -22 22 -26 0Z" fill="${c1}"/>
      <path d="M0 -60 C-10 -34 -9 -8 0 18 C9 -8 10 -34 0 -60Z" fill="${c2}"/>
      <path d="M-26 0 C-18 -28 -12 -44 0 -60" fill="none" stroke="#fff" stroke-opacity=".4" stroke-width="3" stroke-linecap="round"/>
    </g></g>`;
  }

  UL.art.tulip = (o = {}) => {
    const { bg = '#DFECF7', tulips = ['#6AA6D9', '#8EC0E8', '#5B93C9'], tulip2 = '#3E79AD', wrap = '#FFF8F1', bow = '#8C2F4B', eye = true } = o;
    let inner = bgRect(bg) + sparkles();
    inner += `<path d="M200 300 C150 262 108 238 88 168 C140 186 184 232 200 300Z" fill="#6F9A74"/><path d="M200 300 C250 262 292 238 312 168 C260 186 216 232 200 300Z" fill="#5E8F63"/>`;
    inner += `<g stroke="#5E8F63" stroke-width="8" stroke-linecap="round" fill="none"><path d="M132 176 Q150 244 200 304"/><path d="M200 150 L200 304"/><path d="M270 186 Q252 244 200 304"/></g>`;
    inner += tulip(132, 182, 1.15, tulips[0], tulip2, -12) + tulip(200, 156, 1.35, tulips[1], tulip2, 0) + tulip(270, 192, 1.15, tulips[2], tulip2, 12);
    inner += `<path d="M96 246 Q200 222 304 246 L226 380 Q200 390 174 380Z" fill="${wrap}" stroke="#F1D5DB" stroke-width="3"/><path d="M200 232 L200 384" stroke="#F1D5DB" stroke-width="2" opacity=".8"/><path d="M150 244 L190 372M250 244 L210 372" stroke="#F1D5DB" stroke-width="2" opacity=".7"/>`;
    inner += bowShape(200, 276, bow, 1);
    if (eye) {
      inner += `<path d="M224 282 Q250 300 252 328" fill="none" stroke="#D9A86C" stroke-width="3" stroke-linecap="round"/>
      <g transform="translate(252 346)"><g class="sway"><circle r="17" fill="#2F6DB5"/><circle r="12" fill="#fff"/><circle r="7.5" fill="#4AA3E0"/><circle r="3.8" fill="#1B2A4A"/></g></g>`;
    }
    return svg(inner);
  };

  /* ---------- Dandiya jewellery ---------- */
  function jhumka(x, y, s, main, accent, gold) {
    return `<g transform="translate(${x} ${y}) scale(${s})"><g class="sway">
      <circle cy="-92" r="7" fill="${gold}"/>
      <path d="M-30 -55 A30 30 0 0 1 30 -55Z" fill="${gold}"/>
      <path d="M-32 -55 C-32 -20 -46 -8 -46 8 L46 8 C46 -8 32 -20 32 -55Z" fill="${main}"/>
      <path d="M-18 -50 C-18 -20 -26 -6 -26 8 M0 -50 L0 8 M18 -50 C18 -20 26 -6 26 8" stroke="${accent}" stroke-width="4" fill="none" stroke-linecap="round"/>
      ${[-36, -18, 0, 18, 36].map((px) => `<circle cx="${px}" cy="10" r="5" fill="${gold}"/>`).join('')}
      ${[[-36, 25], [-18, 29], [0, 31], [18, 29], [36, 25]].map(([px, py]) => pearl(px, py, 5)).join('')}
    </g></g>`;
  }

  UL.art.dandiya = (o = {}) => {
    const { bg = '#FFE9D6', main = '#C2185B', accent = '#00897B', gold = '#D9A86C' } = o;
    let inner = bgRect(bg) + sparkles();
    inner += `<path d="M70 80 Q200 330 330 80" fill="none" stroke="${gold}" stroke-width="4"/>`;
    inner += `<path d="M70 80 Q200 330 330 80" fill="none" stroke="${gold}" stroke-width="11" stroke-linecap="round" stroke-dasharray="0 17"/>`;
    inner += `<path d="M96 78 Q200 276 304 78" fill="none" stroke="${accent}" stroke-width="8" stroke-linecap="round" stroke-dasharray="0 14"/>`;
    inner += `<g transform="translate(200 214)"><g class="sway"><circle r="24" fill="${gold}"/><circle r="18" fill="${main}"/><circle r="8" fill="${accent}"/>${pearl(-14, 34, 6)}${pearl(0, 40, 6)}${pearl(14, 34, 6)}</g></g>`;
    inner += jhumka(130, 332, 0.62, main, accent, gold) + jhumka(270, 332, 0.62, main, accent, gold);
    return svg(inner);
  };

  UL.art.jhumka = (o = {}) => {
    const { bg = '#FDEBEF', main = '#B23A48', accent = '#D9A86C', gold = '#D9A86C' } = o;
    let inner = bgRect(bg) + sparkles();
    inner += jhumka(128, 210, 1.55, main, accent, gold) + jhumka(272, 210, 1.55, main, accent, gold);
    return svg(inner);
  };

  /* ---------- Crochet flowers (category art: Crochet Gifts) ---------- */
  function crochetFlower(x, y, s, petal, centre, stitch) {
    const petals = [0, 60, 120, 180, 240, 300].map((a) => `<ellipse cx="0" cy="-30" rx="19" ry="31" transform="rotate(${a})" fill="${petal}" stroke="${stitch}" stroke-width="2.4" stroke-dasharray="4 4" stroke-linecap="round"/>`).join('');
    return `<g transform="translate(${x} ${y}) scale(${s})"><g class="sway">${petals}<circle r="17" fill="${centre}" stroke="${stitch}" stroke-width="2.4" stroke-dasharray="3 3.5"/><circle r="7" fill="${stitch}" opacity=".55"/></g></g>`;
  }

  UL.art.crochet = (o = {}) => {
    const { bg = '#FFF1E6', petal = '#F4A9BC', petal2 = '#FFF8F1', petal3 = '#F7B98B', centre = '#FFD98A', stitch = '#B8304E' } = o;
    let inner = bgRect(bg) + sparkles();
    inner += `<g stroke="#5E8F63" stroke-width="8" stroke-linecap="round" fill="none"><path d="M128 190 Q150 270 200 340"/><path d="M200 168 L200 340"/><path d="M276 200 Q256 276 200 340"/></g>`;
    inner += `<path d="M200 300 C160 280 128 288 112 262 C150 250 184 268 200 300Z" fill="#6F9A74"/><path d="M200 306 C240 288 274 296 290 270 C252 258 218 276 200 306Z" fill="#5E8F63"/>`;
    inner += crochetFlower(128, 168, 0.78, petal2, centre, stitch) + crochetFlower(276, 182, 0.78, petal3, centre, stitch) + crochetFlower(200, 150, 1, petal, centre, stitch);
    inner += `<path d="M150 322 L250 322 L238 376 Q200 386 162 376Z" fill="#fff" stroke="#F1D5DB" stroke-width="3"/>${bowShape(200, 330, '#8C2F4B', 0.85)}`;
    return svg(inner, 'crochet');
  };

  /* ---------- Crochet collection: yarn, granny square, hook (category art: Crochet-Collection) ---------- */
  UL.art.yarn = (o = {}) => {
    const { bg = '#EAF3EC', yarn = '#E8708E', yarn2 = '#F2C94C', yarn3 = '#7DB7A1', dark = '#B8304E' } = o;
    let inner = bgRect(bg) + sparkles();
    // granny square (nested squares in the collection palette)
    inner += `<g transform="translate(262 150) rotate(8)"><rect x="-70" y="-70" width="140" height="140" rx="12" fill="${yarn3}"/><rect x="-52" y="-52" width="104" height="104" rx="9" fill="${yarn2}"/><rect x="-34" y="-34" width="68" height="68" rx="7" fill="${yarn}"/><rect x="-16" y="-16" width="32" height="32" rx="5" fill="#FFF8F1"/>
      <rect x="-70" y="-70" width="140" height="140" rx="12" fill="none" stroke="#fff" stroke-width="2.4" stroke-dasharray="4 5" opacity=".8"/></g>`;
    // yarn ball
    inner += `<g transform="translate(140 262)"><g class="sway"><circle r="88" fill="${yarn}"/><g fill="none" stroke="${dark}" stroke-width="3.2" stroke-linecap="round" opacity=".45"><path d="M-70 -30 C-20 -64 40 -64 76 -24"/><path d="M-84 6 C-30 -34 40 -34 86 14"/><path d="M-76 44 C-24 4 38 4 76 52"/><path d="M-52 74 C-8 38 34 38 56 78"/></g><path d="M62 54 C100 96 124 100 150 92" fill="none" stroke="${yarn}" stroke-width="9" stroke-linecap="round"/></g></g>`;
    // crochet hook
    inner += `<g transform="translate(250 322) rotate(-28)"><rect x="-86" y="-6" width="172" height="12" rx="6" fill="#D9A86C"/><path d="M86 -6 q16 -2 16 -12 q-1 -6 -8 -4" fill="none" stroke="#D9A86C" stroke-width="9" stroke-linecap="round"/><rect x="-60" y="-9" width="36" height="18" rx="9" fill="#C97B8E"/></g>`;
    inner += heart(330, 318, 1.5, '#D4607E', 'pop-heart', 10);
    return svg(inner, 'yarn');
  };

  /* ---------- Assorted handmade gifts (category art: Handmade Gifts) ---------- */
  UL.art.handmade = (o = {}) => {
    const { bg = '#FDF1E3', kraft = '#E3BE8F', twine = '#8C2F4B', glass = '#FFFFFF', pom = ['#F4A9BC', '#FFF8F1', '#E8708E'] } = o;
    let inner = bgRect(bg) + sparkles();
    // kraft parcel with twine and a heart tag
    inner += `<rect x="64" y="196" width="188" height="150" rx="14" fill="${kraft}"/><path d="M158 196 V346 M64 270 H252" stroke="${twine}" stroke-width="7"/>`;
    inner += `<g transform="translate(158 270)"><circle r="12" fill="${twine}"/></g><path d="M158 258 Q120 214 112 190 M158 258 Q196 214 204 190" fill="none" stroke="${twine}" stroke-width="6" stroke-linecap="round"/>`;
    inner += `<g transform="translate(222 300) rotate(12)"><rect x="-30" y="-22" width="60" height="44" rx="8" fill="#fff"/><circle cx="-20" cy="-12" r="3.5" fill="${kraft}"/>${heart(4, 2, 1.1, '#D4607E')}</g>`;
    // jar of hand-made heart pom-poms
    inner += `<g transform="translate(300 260)"><rect x="-44" y="-86" width="88" height="22" rx="6" fill="#D9A86C"/><path d="M-40 -64 H40 V70 Q40 90 20 90 H-20 Q-40 90 -40 70Z" fill="${glass}" fill-opacity=".75" stroke="#EAD3D8" stroke-width="4"/>
      ${[[-18, 58, 0], [14, 62, 1], [-4, 34, 2], [-22, 22, 1], [18, 26, 0], [-2, 6, 1]].map(([px, py, k]) => `<circle cx="${px}" cy="${py}" r="14" fill="${pom[k]}"/>`).join('')}</g>`;
    // little stitched heart cushion
    inner += `<g transform="translate(138 120) rotate(-8)"><g class="sway">${heart(0, 0, 3.4, '#E8708E')}<path d="M0 -26 C-16 -42 -34 -26 -26 -10 M0 -26 C16 -42 34 -26 26 -10" fill="none" stroke="#fff" stroke-width="2.4" stroke-dasharray="4 4" stroke-linecap="round" opacity=".9"/></g></g>`;
    return svg(inner, 'handmade');
  };

  /* ---------- Hampers ---------- */
  UL.art.hamper = (o = {}) => {
    const { bg = '#FCE7EA', box = '#F6C1CC', lid = '#D4607E', ribbon = '#FFF8F1', bow = '#8C2F4B', hero = false } = o;
    let inner = bgRect(bg) + sparkles();
    // Lid leaning against the back of the box
    inner += `<g transform="translate(304 168) rotate(26)"><g class="lid"><rect x="-108" y="-24" width="216" height="46" rx="14" fill="${lid}"/><rect x="-12" y="-24" width="24" height="46" fill="${ribbon}"/>${bowShape(0, -30, bow, 0.8)}</g></g>`;
    // Peeking gifts
    inner += `<g class="pop-items">${tulip(142, 188, 0.85, '#F2A0B5', '#C75A78', -8)}${heart(214, 168, 2.7, '#E8506E', hero ? 'pop-heart' : '')}${berry(286, 190, 0.5, '#E8506E', '#B8304E', 10)}</g>`;
    // Box body
    inner += `<rect x="84" y="214" width="232" height="142" rx="16" fill="${box}"/><rect x="188" y="214" width="24" height="142" fill="${ribbon}"/>`;
    inner += `<path d="M92 218 l14 -14 l14 14 l14 -14 l14 14 l14 -14 l14 14 M232 218 l14 -14 l14 14 l14 -14 l14 14 l14 -14 l14 14" fill="none" stroke="#FFE2A0" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/>`;
    inner += `<g transform="translate(138 296) rotate(-8)"><rect x="-24" y="-16" width="48" height="32" rx="6" fill="#fff" opacity=".85"/>${heart(0, 0, 0.9, '#D4607E')}</g>`;
    if (hero) {
      inner += heart(70, 120, 1.2, '#F09AAE', 'pop-heart') + heart(330, 90, 1, '#D4607E', 'pop-heart') + heart(320, 250, 0.8, '#F6C1CC', 'pop-heart');
    }
    return svg(inner, 'hamper');
  };

  // Match the square, centre-cropped photo slots in styles.css. Share widths
  // across views so a category and a product can reuse the same download.
  const grid = '(max-width: 18.5rem) calc(100vw - 2.5rem), (max-width: 640px) calc(50vw - 1.6rem), (max-width: 1020px) calc(33.34vw - 1.6rem), ';
  const slots = {
    card:     [grid + 'min(276px, calc(25vw - 1.6rem))', [192, 320, 384, 640, 960]],
    category: [grid + 'min(222px, calc(20vw - 1.3rem))', [192, 320, 384, 640, 960]],
    tile:     ['(max-width: 1020px) 30vw, 140px', [128, 192, 320, 384, 640]],
    thumb:    ['(max-width: 640px) 72px, 92px', [128, 192, 320]],
    detail:   ['(max-width: 1020px) calc(100vw - 2.5rem), min(594px, calc(52.5vw - 2.85rem))', [320, 384, 640, 768, 960, 1280]],
  };

  // Only ordinary versioned uploads. Preserve external, signed, transformed
  // and query-bearing URLs exactly as supplied.
  const upload = /^(https:\/\/res\.cloudinary\.com\/[\w-]+\/image\/upload\/)(v\d+\/(?:[\w-]+\/)*[\w-]+\.(?:jpe?g|png|webp))$/i;
  function responsivePhoto(url, slot) {
    const match = upload.exec(url);
    if (!match) return '';
    const [sizes, widths] = slots[slot];
    const candidates = widths.map(w =>
      `${match[1]}c_lfill,g_center,h_${w},w_${w}/f_auto/q_auto/${match[2]} ${w}w`);
    // Explicit slot sizes avoid a resize loop when a lazy derivative fails.
    return ` sizes="${sizes}" srcset="${UL.esc(candidates.join(', '))}"`;
  }

  // A failed derivative gets one retry using the untouched src. Capture
  // errors because image errors don't bubble through the storefront.
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('error', (event) => {
      const img = event.target;
      if (!img.matches?.('img.photo[srcset]') || !upload.test(img.getAttribute('src'))) return;
      img.removeAttribute('srcset');
      img.removeAttribute('sizes');
    }, true);
  }

  /* Resolve art/photo HTML for a product-like object { images, art } */
  UL.artFor = (p, alt, slot = 'card') => {
    // Order snapshots can contain an older photo outside the mapped catalogue.
    const photo = p.images?.find(UL.isStorePhoto);
    const img = photo?.url;
    if (img) {
      const a = UL.esc((photo.alt?.trim() || alt || p.name || '').toString());
      return `<img class="photo" width="320" height="320"${responsivePhoto(img, slot)} src="${UL.esc(img)}" alt="${a}" ${slot === 'detail' ? 'loading="eager" fetchpriority="high"' : 'loading="lazy"'} decoding="async">`;
    }
    const fn = UL.art[p.art && p.art.kind] || UL.art.hamper;
    return fn(p.art || {});
  };
})();

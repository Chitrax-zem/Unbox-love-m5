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

  /* Resolve art/photo HTML for a product-like object { images, art } */
  UL.artFor = (p, alt) => {
    const img = p.images && p.images[0] && p.images[0].url;
    if (img) {
      const a = UL.esc((p.images[0].alt || alt || p.name || '').toString());
      return `<img class="photo" src="${UL.esc(img)}" alt="${a}" loading="lazy" decoding="async">`;
    }
    const fn = UL.art[p.art && p.art.kind] || UL.art.hamper;
    return fn(p.art || {});
  };
})();

/* Product discovery uses only the current public catalogue. */
(function () {
  const UL = window.UL;
  const e = UL.esc;
  const key = 'ul_recent_gifts';
  let ids = [];
  try {
    const saved = JSON.parse(sessionStorage.getItem(key));
    if (Array.isArray(saved)) ids = [...new Set(saved.filter(id => typeof id === 'string'))].slice(0, 8);
  } catch (_) { /* Private browsing or malformed storage. */ }

  function save(next) {
    ids = next;
    try {
      if (ids.length) sessionStorage.setItem(key, JSON.stringify(ids));
      else sessionStorage.removeItem(key);
    } catch (_) { /* Still works in memory. */ }
  }
  function clear() { save([]); }
  UL.on('auth', clear);

  function record(id) {
    save([id, ...ids.filter(x => x !== id)].slice(0, 8));
  }

  function recent(exclude) {
    const products = new Map(UL.db.products.filter(p => p.status === 'published').map(p => [p._id, p]));
    return ids.filter(id => id !== exclude).map(id => products.get(id)).filter(Boolean).slice(0, 4);
  }

  function related(p, skip = []) {
    const seen = new Set([p._id, ...skip.map(x => x._id)]);
    return UL.db.products.filter(x => UL.isPurchasable(x) && !seen.has(x._id))
      .map(x => ({
        item: x,
        category: Number(x.categorySlug === p.categorySlug),
        occasions: x.occasions.filter(o => p.occasions.includes(o)).length,
        distance: Math.abs(x.pricePaise - p.pricePaise),
      }))
      .sort((a, b) => b.category - a.category || b.occasions - a.occasions || a.distance - b.distance)
      .slice(0, 4).map(x => x.item);
  }

  const normalize = s => s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
  function suggest(query, { cat, occ }) {
    const q = normalize(query);
    if (q.length < 2) return [];
    const words = q.split(' ');
    const matches = [];
    for (const p of UL.db.products) {
      if (!UL.isPurchasable(p) || (cat && cat !== p.categorySlug) || (occ && !p.occasions.includes(occ))) continue;
      const name = normalize(p.name);
      const text = normalize([name, p.categoryName, ...p.occasions].join(' '));
      if (!words.every(word => text.includes(word))) continue;
      matches.push({ item: p, rank: name === q ? 0 : name.startsWith(q) ? 1 : name.includes(q) ? 2 : 3 });
    }
    return matches.sort((a, b) => a.rank - b.rank).slice(0, 4).map(x => x.item);
  }

  const preview = p => `<span class="gift-thumb">${UL.artFor(p, null, 'thumb')}</span>
    <span class="gift-caption"><strong>${e(p.name)}</strong><small>${p.stock ? UL.formatINR(p.pricePaise) : 'Sold out'}</small></span>`;

  function historyHTML(items = recent()) {
    if (!items.length) return '';
    return `<section class="recent-gifts container" aria-labelledby="recent-heading">
      <div class="section-head"><h2 id="recent-heading">Recently viewed</h2>
        <button type="button" class="link-btn" data-action="clear-recent">Clear history</button></div>
      <div class="recent-list">${items.map(p =>
        `<a href="#/product/${e(p.slug)}">${preview(p)}</a>`).join('')}</div></section>`;
  }

  // Keep text entry and ordinary Enter searches independent of keyboard selection.
  function attachSuggestions(input, filters) {
    const list = input.parentElement.querySelector('[role="listbox"]');
    let items = [], index = -1;
    function close() {
      list.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
      index = -1;
    }
    function show() {
      close();
      items = suggest(input.value, filters);
      if (!items.length) return;
      list.innerHTML = items.map((p, i) =>
        `<div role="option" aria-selected="false" id="gift-option-${i}" data-option="${i}">${preview(p)}</div>`).join('');
      list.hidden = false;
      list.scrollTop = 0;
      input.setAttribute('aria-expanded', 'true');
    }
    function choose(i) {
      close();
      location.hash = '#/product/' + encodeURIComponent(items[i].slug);
    }
    input.addEventListener('input', show);
    input.addEventListener('focus', show);
    input.addEventListener('blur', close);
    list.addEventListener('mousedown', ev => ev.preventDefault());
    list.addEventListener('click', ev => {
      const option = ev.target.closest('[data-option]');
      if (option) choose(Number(option.dataset.option));
    });
    return ev => {
      if (ev.isComposing || list.hidden) return false;
      if (ev.key === 'Escape') close();
      else if (ev.key === 'Enter' && index !== -1) choose(index);
      else if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        const step = ev.key === 'ArrowDown' ? 1 : -1;
        index = index < 0 ? (step > 0 ? 0 : items.length - 1) : (index + step + items.length) % items.length;
        const option = list.children[index];
        [...list.children].forEach(el => el.setAttribute('aria-selected', String(el === option)));
        input.setAttribute('aria-activedescendant', option.id);
        option.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      } else return false;
      ev.preventDefault();
      return true;
    };
  }

  function galleryHTML(p) {
    const photos = p.images.filter(x => x?.url);
    if (!photos.length) return `<div class="pdp-media">${UL.artFor(p, null, 'detail')}</div>`;
    return `<div class="gallery" role="group" aria-label="Product photos">
      <button type="button" class="pdp-media" aria-label="Enlarge photo of ${e(p.name)}">
        ${UL.artFor({ ...p, images: photos }, null, 'detail')}
        <span class="photo-counter" aria-hidden="true">${UL.icon('search')}<span>1 / ${photos.length}</span></span>
      </button>
      ${photos.length > 1 ? `<div class="photo-strip">${photos.map((photo, i) =>
        `<button type="button" data-photo="${i}" aria-label="Show photo ${i} of ${photos.length}" aria-pressed="${i === 0}">
          ${UL.artFor({ name: p.name, images: [photo] }, null, 'thumb')}</button>`).join('')}</div>` : ''}
    </div>`;
  }

  function attachGallery(box, p) {
    const gallery = box.querySelector('.gallery');
    if (!gallery) return;
    const photos = p.images.filter(x => x?.url);
    const main = gallery.querySelector('.pdp-media');
    const buttons = [...gallery.querySelectorAll('[data-photo]')];
    let current = 0;

    function select(n) {
      current = (n + photos.length) % photos.length;
      const photo = photos[current];
      main.querySelector('img').outerHTML = UL.artFor({ ...p, images: [photo] }, null, 'detail');
      main.querySelector('.photo-counter span').textContent = `${current + 1} / ${photos.length}`;
      main.setAttribute('aria-label', 'Enlarge ' + (photo.alt || p.name) + ', photo ' + (current + 1));
      buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(i === current)));
      const strip = gallery.querySelector('.photo-strip');
      if (strip) {
        const b = buttons[current];
        strip.scrollLeft = b.offsetLeft - (strip.clientWidth - b.offsetWidth) / 2;
      }
    }
    buttons.forEach((b, i) => b.addEventListener('click', () => select(i)));
    gallery.addEventListener('keydown', ev => {
      if (photos.length < 2 || !['ArrowLeft', 'ArrowRight'].includes(ev.key)) return;
      ev.preventDefault();
      select(current + (ev.key === 'ArrowRight' ? 1 : -1));
      if (ev.target !== main) buttons[current].focus({ preventScroll: true });
    });
    let start;
    main.addEventListener('touchstart', ev => {
      start = ev.touches.length === 1 ? ev.touches[0] : null;
    }, { passive: true });
    main.addEventListener('touchend', ev => {
      if (!start || photos.length < 2) return;
      const end = ev.changedTouches[0];
      const dx = end.clientX - start.clientX;
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(end.clientY - start.clientY)) {
        if (ev.cancelable) ev.preventDefault();
        select(current + (dx < 0 ? 1 : -1));
      }
      start = null;
    }, { passive: false });
    main.addEventListener('click', () => {
      const photo = photos[current];
      UL.modal.open(`<img class="full-photo" src="${e(photo.url)}" alt="${e(photo.alt || p.name)}">`,
        p.name + ' — enlarged photo', true);
    });
  }

  UL.discovery = { clear, record, recent, related, suggest, historyHTML, attachSuggestions, galleryHTML, attachGallery };
})();

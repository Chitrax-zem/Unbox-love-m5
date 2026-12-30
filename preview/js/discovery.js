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

  function availablePicks() {
    if (UL.catalogue?.refreshError) return [];
    return UL.db.products.filter(x => UL.isPurchasable(x) && !UL.cart?.qtyOf(x._id));
  }

  function related(p, skip = []) {
    const seen = new Set([p._id, ...skip.map(x => x._id)]);
    const picks = availablePicks();
    const savedCategories = new Set(picks.filter(x => UL.wish?.has(x._id)).map(x => x.categorySlug));
    return picks.filter(x => !seen.has(x._id))
      .map(x => ({
        item: x,
        category: Number(x.categorySlug === p.categorySlug),
        occasions: x.occasions.filter(o => p.occasions.includes(o)).length,
        affinity: Number(savedCategories.has(x.categorySlug)),
        distance: Math.abs(x.pricePaise - p.pricePaise),
      }))
      .sort((a, b) => b.category - a.category || b.occasions - a.occasions || b.affinity - a.affinity || a.distance - b.distance)
      .slice(0, 4).map(x => x.item);
  }

  const normalize = s => s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
  // Refreshed products replace old objects, so their cached search entries expire naturally.
  const searchIndex = new WeakMap();
  function indexed(p) {
    if (!searchIndex.has(p)) {
      const name = normalize(p.name);
      const text = normalize([name, p.categoryName, ...p.occasions].join(' '));
      searchIndex.set(p, { name, text, tokens: text.split(' ') });
    }
    return searchIndex.get(p);
  }

  // One missing, extra, substituted or transposed letter in a longer word.
  function nearby(a, b) {
    if (a.length < 4 || b.length < 4 || Math.abs(a.length - b.length) > 1) return false;
    if (a.length > b.length) return nearby(b, a);
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    if (a.length < b.length) return a.slice(i) === b.slice(i + 1);
    return a.slice(i + 1) === b.slice(i + 1) ||
      (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  }

  function suggest(query, { cat, occ, min, budget } = {}) {
    if (query.length > 80 || UL.catalogue?.refreshError) return [];
    const q = normalize(query);
    if (q.length < 2) return [];
    const words = q.split(' ');
    if (words.length > 5) return [];
    const matches = [];
    for (const p of UL.db.products) {
      if ((min && p.pricePaise < Number(min) * 100) || (budget && p.pricePaise > Number(budget) * 100) ||
          !UL.isPurchasable(p) || (cat && cat !== p.categorySlug) || (occ && !p.occasions.includes(occ))) continue;
      const { name, text, tokens } = indexed(p);
      const missing = words.filter(word => !text.includes(word));
      if (missing.length > 1 || (missing.length && !tokens.some(t => nearby(missing[0], t)))) continue;
      matches.push({ item: p, rank: missing.length ? 4 : name === q ? 0 : name.startsWith(q) ? 1 : name.includes(q) ? 2 : 3 });
    }
    return matches.sort((a, b) => a.rank - b.rank).slice(0, 4).map(x => x.item);
  }

  const preview = p => `<span class="gift-thumb">${UL.artFor(p, null, 'thumb')}</span>
    <span class="gift-caption"><strong>${e(p.name)}</strong><small>${p.stock ? UL.formatINR(p.pricePaise) : 'Sold out'}</small></span>`;

  // Keep empty-state suggestions local to the current account and catalogue.
  function starterPicks(useSaved) {
    const picks = availablePicks();
    const saved = useSaved ? picks.filter(p => UL.wish?.has(p._id)) : [];
    if (saved.length) return { title: 'From your favourites', items: saved.slice(0, 3) };
    const viewed = recent().filter(p => picks.includes(p));
    if (viewed.length) return { title: 'Take another look', items: viewed.slice(0, 3) };
    const ranked = picks.map(p => ({ item: p, rank: p.featured ? 0 : p.isNew ? 1 : 2 }));
    ranked.sort((a, b) => a.rank - b.rank || a.item.pricePaise - b.item.pricePaise);
    const categories = new Set(), distinct = [], rest = [];
    for (const { item } of ranked) {
      (categories.has(item.categorySlug) ? rest : distinct).push(item);
      categories.add(item.categorySlug);
    }
    return { title: 'Ideas to get you started', items: distinct.concat(rest).slice(0, 3) };
  }
  function starterHTML(useSaved) {
    const { title, items } = starterPicks(useSaved);
    if (!items.length) return '';
    return `<section class="gift-starters" aria-label="${e(title)}">
      <h2>${e(title)}</h2><div class="recent-list">${items.map(p =>
        `<a href="#/product/${e(p.slug)}">${preview(p)}</a>`).join('')}</div></section>`;
  }

  function alternativesHTML(filters) {
    const items = suggest(filters.q, filters);
    if (!items.length) return '';
    return `<section class="gift-starters"><h2>Did you mean one of these?</h2>
      <div class="recent-list">${items.map(p => `<a href="#/product/${e(p.slug)}">${preview(p)}</a>`).join('')}</div></section>`;
  }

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
      <button type="button" class="pdp-media" aria-label="Enlarge photo of ${e(p.name)}, 1 / ${photos.length}">
        ${UL.artFor({ ...p, images: photos }, null, 'detail')}
        <span class="photo-counter" aria-hidden="true">${UL.icon('search')}<span>1 / ${photos.length}</span></span>
      </button>
      ${photos.length > 1 ? `<div class="photo-strip">${photos.map((photo, i) =>
        `<button type="button" data-photo="${i}" aria-label="Show photo ${i + 1} of ${photos.length}" aria-pressed="${i === 0}">
          ${UL.artFor({ name: p.name, images: [photo] }, null, 'thumb')}</button>`).join('')}</div>` : ''}
    </div>`;
  }

  // Horizontal swipes switch photos. Leave vertical scrolling and pinch gestures alone.
  function onSwipe(element, move) {
    let start;
    element.addEventListener('touchstart', ev => {
      start = ev.touches.length === 1 ? ev.touches[0] : null;
    }, { passive: true });
    element.addEventListener('touchcancel', () => { start = null; });
    element.addEventListener('touchend', ev => {
      if (!start) return;
      const end = ev.changedTouches[0];
      const dx = end.clientX - start.clientX;
      const dy = end.clientY - start.clientY;
      start = null;
      if (Math.abs(dx) <= 40 || Math.abs(dx) <= Math.abs(dy)) return;
      if (ev.cancelable) ev.preventDefault();
      move(dx < 0 ? 1 : -1);
    }, { passive: false });
  }

  function openViewer(p, photos, index, select) {
    const multiple = photos.length > 1;
    UL.modal.open(`<section class="photo-viewer">
      <div class="viewer-title" role="status"></div>
      <div class="photo-stage" tabindex="0" role="group" aria-label="Full photo"></div>
      <div class="photo-tools">
        ${multiple ? '<button type="button" aria-label="Previous photo" data-step="-1">‹</button>' : ''}
        <button type="button" class="viewer-zoom" aria-pressed="false">Zoom 2×</button>
        ${multiple ? '<button type="button" aria-label="Next photo" data-step="1">›</button>' : ''}
      </div>
    </section>`, p.name + ' — enlarged photo', true);
    const viewer = document.querySelector('#modal-root .photo-viewer');
    const stage = viewer.querySelector('.photo-stage');
    const zoom = viewer.querySelector('.viewer-zoom');

    function setZoom(on) {
      stage.classList.toggle('zoomed', on);
      zoom.textContent = on ? 'Fit photo' : 'Zoom 2×';
      zoom.setAttribute('aria-pressed', String(on));
      stage.scrollLeft = (stage.scrollWidth - stage.clientWidth) / 2;
      stage.scrollTop = (stage.scrollHeight - stage.clientHeight) / 2;
    }

    function show() {
      const photo = photos[index];
      viewer.querySelector('.viewer-title').textContent = `Photo ${index + 1} of ${photos.length}`;
      const image = new Image();
      image.className = 'full-photo';
      image.alt = photo.alt?.trim() || p.name;
      image.addEventListener('error', () => {
        if (!stage.contains(image)) return;
        setZoom(false);
        zoom.disabled = true;
        stage.innerHTML = '<p role="status">Photo unavailable</p><p><button type="button" class="btn btn-soft" data-retry-photo>Retry photo</button></p>';
        stage.querySelector('[data-retry-photo]').onclick = () => {
          stage.focus({ preventScroll: true });
          select(index);
          show();
        };
      });
      stage.replaceChildren(image);
      zoom.disabled = false;
      setZoom(false);
      image.src = photo.url;
    }
    function move(step) {
      index = (index + step + photos.length) % photos.length;
      select(index);
      show();
    }
    viewer.querySelectorAll('[data-step]').forEach(b =>
      b.addEventListener('click', () => move(Number(b.dataset.step))));
    zoom.addEventListener('click', () => setZoom(!stage.classList.contains('zoomed')));
    if (multiple) {
      onSwipe(stage, step => { if (!stage.classList.contains('zoomed')) move(step); });
      viewer.closest('.modal').addEventListener('keydown', ev => {
        if (ev.target === stage && stage.classList.contains('zoomed')) return;
        if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
        ev.preventDefault();
        move(ev.key === 'ArrowRight' ? 1 : -1);
      });
    }
    show();
  }

  function attachGallery(box, p) {
    const gallery = box.querySelector('.gallery');
    if (!gallery) return;
    const photos = p.images.filter(x => x?.url);
    const main = gallery.querySelector('.pdp-media');
    const buttons = [...gallery.querySelectorAll('[data-photo]')];
    let current = 0;

    // art.js retries a failed Cloudinary derivative with the original first.
    gallery.addEventListener('error', ev => {
      const img = ev.target;
      if (!img.matches('img.photo') || !img.complete || img.naturalWidth) return;
      if (img.closest('.photo-strip')) {
        img.replaceWith(String(Number(img.parentElement.dataset.photo) + 1));
      } else if (main.contains(img)) {
        img.replaceWith(Object.assign(document.createElement('span'), {
          className: 'missing-photo', textContent: 'Photo unavailable',
        }));
        main.setAttribute('aria-label', `Photo unavailable, ${current + 1} / ${photos.length}. Retry in viewer`);
      }
    }, true);

    function select(n) {
      current = (n + photos.length) % photos.length;
      const photo = photos[current];
      main.querySelector('img, .missing-photo').outerHTML = UL.artFor({ ...p, images: [photo] }, p.name + ', photo ' + (current + 1), 'detail');
      main.querySelector('.photo-counter span').textContent = `${current + 1} / ${photos.length}`;
      main.setAttribute('aria-label', 'Enlarge ' + (photo.alt?.trim() || p.name) + ', photo ' + (current + 1) + ' / ' + photos.length);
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
    if (photos.length > 1) onSwipe(main, step => select(current + step));
    main.addEventListener('click', () => openViewer(p, photos, current, select));
  }

  UL.discovery = { clear, record, recent, related, suggest, alternativesHTML, starterPicks, starterHTML, historyHTML, attachSuggestions, galleryHTML, attachGallery };
})();

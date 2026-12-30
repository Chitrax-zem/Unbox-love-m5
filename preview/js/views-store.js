/*
 * Storefront views: home, shop, product detail, cart, checkout.
 * Each view returns { title, html, mount?(root, ctx) }.
 * Migration note: each becomes a Next.js route under src/app/ and the
 * UL.api.* calls become server-side data fetching.
 */
(function () {
  const UL = window.UL;
  const e = UL.esc;
  const V = (UL.views = UL.views || {});
  const P = (UL.parts = UL.parts || {});

  const STATES = ['Andaman and Nicobar Islands', 'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chandigarh', 'Chhattisgarh', 'Dadra and Nagar Haveli and Daman and Diu', 'Delhi', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jammu and Kashmir', 'Jharkhand', 'Karnataka', 'Kerala', 'Ladakh', 'Lakshadweep', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Puducherry', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal'];
  UL.STATES = STATES;

  UL.whatsappUrl = (text) => {
    const n = (UL.config.contact.whatsappNumber || '').replace(/\D/g, '');
    return n ? `https://wa.me/${n}?text=${encodeURIComponent(text || '')}` : '';
  };

  /* ---------- shared parts ---------- */
  function wishButton(p) {
    const wished = UL.wish.has(p._id);
    return `<button data-product-name="${e(p.name)}" class="wish ${wished ? 'on' : ''}" type="button" data-action="wish" data-id="${e(p._id)}" aria-pressed="${wished}" aria-label="${wished ? 'Remove' : 'Save'} ${e(p.name)} ${wished ? 'from' : 'to'} favourites">${UL.icon('heart')}</button>`;
  }

  // The second photo stays inert until the shopper looks for another angle.
  function otherAngle(p) {
    const second = p.images?.find(photo => photo?.url && photo.url !== p.images[0]?.url);
    if (!p.images?.[0]?.url || !second) return '';
    return `<template>${UL.artFor({ name: p.name, images: [second] })}</template>
      <button type="button" class="angle-toggle" aria-label="Second photo of ${e(p.name)}" aria-pressed="false">
        <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round">
          <rect x="7" y="3" width="14" height="15" rx="3"/><path d="M3 7v11q0 3 3 3h11M7 14l4-4 4 4 2-2 4 4"/><circle cx="16.5" cy="7.5" r="1"/>
        </svg>
      </button>`;
  }

  function revealAngle(shot) {
    const template = shot.querySelector('template');
    if (!template) return;
    const image = template.content.firstElementChild;
    const button = shot.querySelector('.angle-toggle');
    image.classList.add('other-angle');
    image.setAttribute('aria-hidden', 'true');
    image.onload = () => image.classList.add('loaded');
    image.onerror = () => {
      if (image.hasAttribute('srcset') || !image.complete || image.naturalWidth) return;
      image.remove();
      if (button.getAttribute('aria-pressed') === 'true') UL.toast('Second photo unavailable.', 'info');
      if (button === document.activeElement) shot.querySelector('.card-media').focus();
      button.remove();
    };
    shot.querySelector('.card-media').prepend(image);
    template.remove();
  }
  document.addEventListener('pointerover', event => {
    if (event.pointerType !== 'mouse') return;
    const link = event.target.closest('.card-media');
    if (link && !link.contains(event.relatedTarget) && link.parentElement.querySelector('.angle-toggle')) {
      revealAngle(link.parentElement);
    }
  });
  document.addEventListener('click', event => {
    const button = event.target.closest('.angle-toggle');
    if (!button) return;
    const shot = button.closest('.card-shot');
    revealAngle(shot);
    button.setAttribute('aria-pressed', String(button.getAttribute('aria-pressed') !== 'true'));
  });

  P.productCard = (p, i = 0) => {
    const cat = UL.catBySlug(p.categorySlug);
    const sold = p.stock <= 0;
    const low = !sold && p.stock <= UL.config.lowStockThreshold;
    const badges = [p.isNew && 'New', sold ? 'Sold out' : low && `Only ${p.stock} left`].filter(Boolean);
    const hasVariants = (p.variants || []).length > 0;
    return `<article class="card reveal" style="--d:${(i % 4) * 70}ms">
      <div class="card-shot"><a class="card-media" data-gift-link href="/gifts/${encodeURIComponent(p.slug)}" aria-label="${e([p.name, ...badges].join(' '))}">${UL.artFor(p)}
        <span class="badges">${p.isNew ? '<span class="badge b-new">New</span>' : ''} ${sold ? '<span class="badge b-sold">Sold out</span>' : low ? `<span class="badge b-low">Only ${p.stock} left</span>` : ''}</span>
      </a>
        ${otherAngle(p)}
        <button class="quick-trigger" type="button" data-action="quick-look" data-id="${e(p._id)}" data-slug="${e(p.slug)}" aria-haspopup="dialog" aria-label="Quick view of ${e(p.name)}">Quick view</button>
      </div>
      ${wishButton(p)}
      <div class="card-body">
        <p class="eyebrow">${e(cat.name)}</p>
        <h3 class="card-title"><a data-gift-link href="/gifts/${encodeURIComponent(p.slug)}">${e(p.name)}</a></h3>
        <div class="review-score" data-rating="${e(p._id)}"></div>
        <div class="price-row"><span class="price">${UL.formatINR(p.pricePaise)}</span>${p.comparePricePaise ? `<span class="compare">${UL.formatINR(p.comparePricePaise)}</span>` : ''}</div>
        <div class="card-actions">
          ${sold ? '<button class="btn btn-ghost btn-sm" type="button" disabled>Sold out</button>'
            : hasVariants ? `<a class="btn btn-soft btn-sm" data-gift-link href="/gifts/${encodeURIComponent(p.slug)}">Choose options</a>`
            : `<button class="btn btn-primary btn-sm" type="button" data-action="add" data-id="${e(p._id)}">Add to box</button>`}
        </div>
      </div>
    </article>`;
  };

  // Open in place so paging, filters and scroll position survive browsing.
  P.quickLook = async trigger => {
    const { id, slug } = trigger.dataset;
    if (!id || !slug) return;
    const known = UL.productById(id);
    trigger.focus({ preventScroll: true });
    UL.modal.open(`<section class="quick-look" aria-live="polite">
      <div class="quick-photo">${known ? UL.artFor(known, null, 'detail') : ''}</div>
      <div><h2>${e(known?.name || 'Gift preview')}</h2><p role="status">Checking price and stock…</p></div>
    </section>`, 'Quick view', true);
    const panel = document.querySelector('#modal-root .quick-look');
    const close = panel.closest('.modal').querySelector('.modal-x');
    close.focus({ preventScroll: true });
    const href = '#/product/' + encodeURIComponent(slug);
    async function load() {
      let p;
      try {
        p = await UL.api.getProduct(slug);
      } catch {
        if (!panel.isConnected) return;
        panel.innerHTML = '<div><h2>Couldn’t check this gift</h2><p>Check your connection and try again.</p><button class="btn btn-soft" type="button">Retry</button></div>';
        panel.querySelector('button').onclick = ev => {
          ev.currentTarget.disabled = true;
          close.focus();
          void load();
        };
        return;
      }
      if (!panel.isConnected) return;
      if (!p || p._id !== id) {
        panel.innerHTML = '<p role="status">This gift is no longer available. Please choose another.</p>';
        return;
      }
      UL.discovery.record(id);
      const history = document.getElementById('shop-history');
      if (history) history.innerHTML = UL.discovery.historyHTML();
      const photos = (p.images || []).filter(x => x?.url);
      const price = UL.formatINR(p.pricePaise);
      const stock = p.stock <= 0 ? 'Sold out' : p.stock <= UL.config.lowStockThreshold ? 'Only ' + p.stock + ' left' : 'In stock';
      const canAdd = UL.isPurchasable(p) && !p.variants.length && UL.cart.qtyOf(id) < p.stock;
      const similar = UL.discovery.related(p).slice(0, 2);
      panel.innerHTML = `<div>
        <div class="quick-photo"></div>
        ${photos.length > 1 ? '<div class="quick-steps"><button type="button" aria-label="Previous photo">‹</button><span role="status"></span><button type="button" aria-label="Next photo">›</button></div>' : ''}
        </div><div class="quick-info">
          <p class="eyebrow">${e(p.categoryName)}</p>
          <h2>${e(p.name)}</h2>
          <div class="price-row"><strong class="price">${price}</strong>${p.comparePricePaise > p.pricePaise ? `<s class="compare">${UL.formatINR(p.comparePricePaise)}</s>` : ''}</div>
          <span class="stock ${!p.stock ? 'out' : ''}">${stock}</span>
          ${p.description ? `<p class="quick-description">${e(p.description)}</p>` : ''}
          ${canAdd ? `<button type="button" class="btn btn-primary" data-action="add" data-id="${e(id)}">Add to box</button>` :
            p.stock && !p.variants.length ? '<a class="btn btn-soft" href="#/cart">View box</a>' : ''}
          <a class="quick-details" href="${href}">${p.variants.length ? 'See options' : 'View full details'} →</a>
          ${similar.length ? `<div class="quick-related"><strong>Similar gifts</strong>${similar.map(x => `<a href="#/product/${e(x.slug)}"><span>${e(x.name)}</span> <span>${UL.formatINR(x.pricePaise)}</span></a>`).join('')}</div>` : ''}
        </div>`;
      let index = 0;
      function show(step) {
        index = (index + step + photos.length) % (photos.length || 1);
        panel.querySelector('.quick-photo').innerHTML = UL.artFor(photos.length ? { ...p, images: [photos[index]] } : p, null, 'detail');
        if (photos.length > 1) panel.querySelector('.quick-steps span').textContent = (index + 1) + ' / ' + photos.length;
      }
      show(0);
      panel.querySelectorAll('.quick-steps button').forEach((button, i) => {
        button.onclick = () => show(i ? 1 : -1);
      });
    }
    await load();
  };

  P.skeletonGrid = (n = 8) =>
    `<div class="grid-products" aria-hidden="true">${Array.from({ length: n }, () => '<div class="skel-card"><div class="skel"></div><div class="skel skel-line"></div><div class="skel skel-line short"></div><div class="skel skel-line" style="margin-bottom:1rem;height:34px"></div></div>').join('')}</div>`;

  P.state = ({ emoji, title, text, actions = '', error = false }) =>
    `<div class="state ${error ? 'error' : ''}" role="${error ? 'alert' : 'status'}"><span class="big" aria-hidden="true">${emoji}</span><h3>${e(title)}</h3><p class="muted">${e(text)}</p>${actions ? `<div class="state-actions">${actions}</div>` : ''}</div>`;

  P.variantText = (variant) => Object.entries(variant || {}).map(([k, v]) => `${e(k)}: ${e(v)}`).join(' · ');

  P.cartLine = (l) => {
    const p = l.product;
    if (!p) return '';
    const unavailable = l.issue === 'unavailable';
    const variant = P.variantText(l.variant);
    const maxed = !unavailable && l.qty >= Math.min(p.stock ?? Infinity, UL.config.maxQtyPerLine);
    return `<div class="line">
      <a class="line-img" href="#/product/${e(p.slug)}" tabindex="-1" aria-hidden="true">${UL.artFor(p, null, 'thumb')}</a>
      <div>
        <h3><a href="#/product/${e(p.slug)}">${e(p.name)}</a></h3>
        ${variant ? `<div class="meta">${variant}</div>` : ''}
        ${unavailable ? '<div class="line-warn">No longer available — please remove.</div>' : l.issue === 'insufficient_stock' ? `<div class="line-warn">Only ${p.stock} in stock — please lower the quantity.</div>` : l.issue === 'quantity_limit' ? `<div class="line-warn">The most you can order of one item is ${UL.config.maxQtyPerLine} — please lower the quantity.</div>` : `<div class="meta">${UL.formatINR(l.unitPaise)} each</div>`}
      </div>
      <div class="line-side">
        ${unavailable ? '' : `<div class="qty" role="group" aria-label="Quantity for ${e(p.name)}">
          <button type="button" data-action="qty-dec" data-key="${e(l.key)}" aria-label="Decrease quantity" ${l.qty <= 1 ? 'disabled' : ''}>${UL.icon('minus')}</button>
          <output tabindex="-1" aria-live="polite">${l.qty}</output>
          <button type="button" data-action="qty-inc" data-key="${e(l.key)}" aria-label="Increase quantity" ${maxed ? 'disabled title="That is all we have in stock"' : ''}>${UL.icon('plus')}</button>
        </div>`}
        <div class="line-total">${l.issue ? '—' : UL.formatINR(l.linePaise)}</div>
        <button class="link-btn" type="button" data-action="remove" data-key="${e(l.key)}" aria-label="Remove ${e(p.name)}">Remove</button>
      </div>
    </div>`;
  };

  P.cartError = () => P.state({
    error: true, emoji: '🎁', title: 'We couldn’t load your box',
    text: 'Check your connection and try again to see your saved gifts.',
    actions: '<button type="button" class="btn btn-primary" data-action="retry-cart">Try again</button>',
  });
  const emptyBox = () => P.state({
    emoji: pip(), title: 'Your box is empty', text: 'Start with a favourite or explore the gift collection.',
    actions: '<a class="btn btn-primary btn-sm" href="#/shop" data-action="drawer-close">Shop gifts</a><a class="btn btn-ghost btn-sm" href="#/favourites" data-action="drawer-close">My favourites</a>',
  });

  function priceRows(t, lines) {
    const count = lines.reduce((n, l) => n + (l.issue ? 0 : l.qty), 0);
    const shipping = !count ? '—' : t.shippingPaise === 0 ? 'Free' : UL.formatINR(t.shippingPaise);
    return `<div class="price-rows">
      ${lines.some(l => l.issue) ? '<p class="line-warn">Totals exclude items that need attention.</p>' : ''}
      <div class="sum-row"><span>Subtotal (${count} ${count === 1 ? 'item' : 'items'})</span><strong>${UL.formatINR(t.subtotalPaise)}</strong></div>
      <div class="sum-row"><span>Shipping</span><strong data-shipping>${shipping}</strong></div>
      <div class="sum-row total" aria-live="polite"><span>Total</span><strong>${UL.formatINR(t.totalPaise)}</strong></div>
    </div>`;
  }

  P.totalsBox = (t, lines) => `<div class="summary">
      <h2>Order summary</h2>
      ${priceRows(t, lines)}
      ${t.canCheckout ? '<a class="btn btn-primary btn-block" href="#/checkout">Continue to checkout</a>' : '<button class="btn btn-primary btn-block" type="button" disabled title="Fix the items marked above first">Continue to checkout</button>'}
    </div>`;

  P.drawerBody = () => {
    const lines = UL.cart.lines();
    const t = UL.cart.totals();
    if (!UL.auth.user()) {
      return `<div class="drawer-body">${P.state({ emoji: '🎁', title: 'Log in to see your box', text: 'Your box is saved to your account, so you can pick it up on any device.', actions: '<a class="btn btn-primary btn-sm" href="#/login?next=cart" data-action="drawer-close">Log in</a><a class="btn btn-ghost btn-sm" href="#/register?next=cart" data-action="drawer-close">Create account</a>' })}</div>`;
    }
    if (UL.cart.readFailed() || !lines.length) {
      return `<div class="drawer-body">${UL.cart.readFailed() ? P.cartError() : emptyBox()}</div>`;
    }
    return `<div class="drawer-body">${lines.map(P.cartLine).join('')}</div>
      <div class="drawer-foot">
        ${priceRows(t, lines)}
        <div style="display:grid;gap:.5rem;margin-top:.6rem">${t.canCheckout ? '<a class="btn btn-primary" href="#/checkout" data-action="drawer-close">Checkout</a>' : '<button class="btn btn-primary" type="button" disabled>Checkout</button>'}<a class="btn btn-ghost btn-sm" href="#/cart" data-action="drawer-close">View full cart</a></div>
      </div>`;
  };

  const sectionHead = (eyebrow, title, sub, link) =>
    `<div class="section-head reveal"><div><p class="eyebrow">${e(eyebrow)}</p><h2>${title}</h2>${sub ? `<p>${sub}</p>` : ''}</div>${link ? `<a class="btn btn-ghost btn-sm" href="${link[0]}">${link[1]}</a>` : ''}</div>`;

  /* ---------- HOME ---------- */
  // Resolve from the storefront script even when the entry URL is a shared gift.
  const pipURL = new URL('../pip.webp', document.currentScript.src).href;
  const pip = () => `<img src="${e(pipURL)}" class="pip" width="420" height="420" alt="" loading="lazy" decoding="async">`;
  P.confirmEmptyBox = count => `<div class="empty-confirm">
    ${pip()}
    <h2>Empty your gift box?</h2>
    <p id="empty-details">This will remove ${count === 1 ? '1 item' : 'all ' + count + ' items'} from your box. Your favourites will stay saved.</p>
    <div class="state-actions">
      <button autofocus class="btn btn-primary" type="button" data-action="modal-close">Keep my gifts</button>
      <button class="btn btn-ghost" type="button" data-empty-confirm>Empty the box</button>
    </div>
  </div>`;
  const seasons = {
    'new-year': ['lilac', 'A little sparkle for the New Year', 'Here’s to another year of making the ordinary days worth remembering. Happy New Year!'],
    'valentines-week': ['rose', 'A little love for Valentine’s Day', 'Of all the little things I look forward to, seeing you is my favourite. Happy Valentine’s Day!'],
    'raksha-bandhan': ['honey', 'A surprise for your sibling this Rakhi', 'For the secrets we kept, the snacks we stole and the times we stood up for each other. Happy Rakhi!'],
    diwali: ['honey', 'A little glow for Diwali', 'May your home be full of light, your sweet box full of favourites and your table full of friends. Happy Diwali!'],
    holi: ['lilac', 'A splash of colour for Holi', 'Thank you for bringing so much colour to my days. Happy Holi!'],
    christmas: ['mint', 'Something cosy for Christmas', 'Wishing you a slow morning, a full stocking and your favourite people close by. Merry Christmas!'],
  };
  function activeSeason(now = new Date()) {
    const calendar = UL.occasionCalendar;
    const today = calendar.istDate(now);
    const event = calendar.seasonal(now).find(item => item.showFrom <= today &&
      today <= item.festivalDate && Object.hasOwn(seasons, item.slug));
    if (!event) return null;
    const [paper, greeting, line] = seasons[event.slug];
    return { paper, greeting, line, label: event.name };
  }


  const boxArt = new URL('../gift-box.webp', document.currentScript.src).href;
  P.brandArt = () => `<img class="brand-box" src="${e(boxArt)}" width="880" height="880"
    alt="" fetchpriority="high" decoding="async">`;
  document.addEventListener('error', event => {
    if (event.target.matches?.('img.pip')) event.target.hidden = true;
    if (event.target.matches?.('img.brand-box')) {
      event.target.outerHTML = UL.art.hamper({ hero: true, bg: '#FFF8F1' });
    }
  }, true);

  // Only recommend gifts from visible collections, using the same paise prices as the shop.
  function availableGifts() {
    const visible = new Set(UL.db.categories.filter(c => c.visible).map(c => c.slug));
    return UL.db.products.filter(p => visible.has(p.categorySlug) && UL.isPurchasable(p));
  }

  P.availableGifts = availableGifts;

  function openSurprise(trigger) {
    trigger.focus({ preventScroll: true });
    UL.modal.open(`<section class="gift-pick">
      <p class="eyebrow">A little surprise</p>
      <label>Gift budget
        <select autofocus><option value="">Any price</option>${UL.budgets.map(x =>
          `<option value="${x}">Up to ${UL.formatINR(Number(x) * 100)}</option>`).join('')}</select>
      </label>
      <div class="pick-result" aria-live="polite" aria-atomic="true"></div>
      <button class="btn btn-ghost" type="button" data-another>${UL.icon('sparkle')} Show another</button>
    </section>`, 'Surprise me');
    const panel = document.querySelector('#modal-root .gift-pick');
    const limit = panel.querySelector('select');
    const result = panel.querySelector('.pick-result');
    const another = panel.querySelector('[data-another]');
    const seen = new Set();
    let previous;
    function draw() {
      const cap = limit.value ? Number(limit.value) * 100 : Infinity;
      const gifts = availableGifts().filter(p => p.pricePaise <= cap);
      another.hidden = gifts.length < 2;
      if (!gifts.length) {
        result.innerHTML = `<h2>${limit.value ? 'No picks in this budget' : 'No picks available right now'}</h2>
          <p>${limit.value ? 'Try another budget or tell us what you have in mind.' : 'Tell us about the person you’re shopping for.'}</p>
          <a class="btn btn-primary" href="#/customize">Customise a hamper</a>`;
        return;
      }
      let pool = gifts.filter(p => !seen.has(p._id));
      if (!pool.length) { seen.clear(); pool = gifts.filter(p => p._id !== previous); }
      const gift = pool[Math.floor(Math.random() * pool.length)] || gifts[0];
      seen.add(gift._id);
      previous = gift._id;
      result.innerHTML = `<div class="pick-photo" aria-hidden="true">${UL.artFor(gift, null, 'detail')}</div>
        <h2>${e(gift.name)}</h2><strong>${UL.formatINR(gift.pricePaise)}</strong>
        <a class="btn btn-primary" data-gift-link href="/gifts/${encodeURIComponent(gift.slug)}">View gift</a>`;
    }
    limit.onchange = () => { seen.clear(); draw(); };
    another.onclick = draw;
    draw();
  }

  const notes = {
    'Just because': [
      'I saw this and thought of you. That’s the whole occasion.',
      'A little something for making ordinary days feel special.',
      'No big reason. Just a small reminder that you’re loved.',
    ],
    Birthday: [
      'I hope this year brings you more of the things you lose track of time doing. Happy birthday!',
      'Save me a slice of cake. I’m saving you the biggest hug. Happy birthday!',
      'Here’s to another year of stories we’ll still be laughing about when we’re old.',
    ],
    Thanks: [
      'You made a hard day easier. I haven’t forgotten. Thank you.',
      'For all the little things you do, even the ones you think nobody notices.',
      'Thank you for showing up for me. This is a tiny piece of my gratitude.',
    ],
    Love: [
      'I still get excited when I see your name on my phone.',
      'My favourite part of the day is telling you about it.',
      'If I could wrap up all our little moments, I’d need a much bigger box.',
    ],
  };

  function noteStudio(season) {
    const styles = { rose: 'Rose', lilac: 'Lilac', honey: 'Honey', mint: 'Mint' };
    const options = [...(season ? [season.label] : []), ...Object.keys(notes), 'Write my own'];
    return `<section class="section note-studio" aria-labelledby="note-heading">
      <div class="container stationery">
        <div>
          <p class="eyebrow">Pip’s little post office</p>
          <h2 id="note-heading" tabindex="-1">A note just <em>for them</em></h2>
          <p>Pick a message or write your own. Save a card to send, or copy the words for your gift.</p>
          <div class="note-moods" role="group" aria-label="Note style">
            ${options.map((m,i) => `<button type="button" aria-pressed="${!i}">${e(m)}</button>`).join('')}
          </div>
          <label>Their name <span class="muted">(optional)</span>
            <input type="text" maxlength="40" autocomplete="off" placeholder="Someone special"></label>
          <div class="write-note" hidden>
            <label>Message<textarea rows="3" maxlength="180" autocomplete="off" placeholder="Something only the two of you would understand…"></textarea></label>
          </div>
          <div class="paper-options" role="group" aria-label="Card colour">
            ${Object.entries(styles).map(([id, label]) => `<button type="button" data-paper="${id}" aria-pressed="${id === (season?.paper || 'rose')}">${label}</button>`).join('')}
          </div>
        </div>
        <div class="note-desk">
          <div class="note-paper" data-paper="${season?.paper || 'rose'}">
            <div class="note-stamp" aria-hidden="true">${UL.icon('heart')}</div>
            <p class="note-to" dir="auto"></p>
            <p class="note-words" aria-live="polite" dir="auto"></p>
            <div class="postmark">${pip()} Unbox Love</div>
          </div>
          <div class="note-tools">
            <button class="btn btn-primary" type="button" data-save-card>Save card</button>
            <button class="link-btn" type="button" data-copy>Copy note</button>
            <button class="link-btn" type="button" data-next-note>Another idea</button>
          </div>
          <small role="status"></small>
        </div>
      </div>
    </section>`;
  }

  function mountHome(root, previousDesk, season) {
    const trigger = root.querySelector('[data-surprise]');
    trigger.disabled = false;
    trigger.onclick = () => openSurprise(trigger);
    const jump = root.querySelector('[data-postcard]');
    jump.disabled = false;
    jump.onclick = () => {
      root.querySelector('#note-heading').focus({ preventScroll: true });
      root.querySelector('.stationery').scrollIntoView({ block: 'start', behavior: UL.reduceMotion() ? 'instant' : 'smooth' });
    };
    const desk = root.querySelector('.stationery');
    // A background stock refresh should leave an in-progress note intact.
    if (previousDesk) {
      desk.replaceWith(previousDesk);
      return;
    }
    const input = desk.querySelector('input');
    const custom = desk.querySelector('textarea');
    const paper = desk.querySelector('.note-paper');
    const greeting = desk.querySelector('.note-to');
    const words = desk.querySelector('.note-words');
    const feedback = desk.querySelector('[role=status]');
    const moods = desk.querySelectorAll('.note-moods button');
    const colours = desk.querySelectorAll('button[data-paper]');
    const more = desk.querySelector('[data-next-note]');
    const save = desk.querySelector('[data-save-card]');
    const copy = desk.querySelector('[data-copy]');
    const ideas = { ...notes };
    if (season) ideas[season.label] = [season.line, 'This little gift comes with my favourite wish for you. More time for whatever makes you happiest.'];
    let lines = ideas[moods[0].textContent], index = 0;
    function update() {
      const text = lines ? lines[index] : custom.value.trim();
      greeting.textContent = input.value.trim() ? 'Dear ' + input.value.trim() + ',' : '';
      words.textContent = text || 'Your words will appear here.';
      save.disabled = copy.disabled = !text;
      feedback.textContent = '';
    }
    input.oninput = custom.oninput = update;
    moods.forEach(button => {
      button.onclick = () => {
        moods.forEach(b => b.setAttribute('aria-pressed', String(b === button)));
        lines = ideas[button.textContent];
        index = 0;
        more.hidden = !lines;
        desk.querySelector('.write-note').hidden = !!lines;
        if (!lines) custom.focus();
        update();
      };
    });
    colours.forEach(button => {
      button.onclick = () => {
        colours.forEach(b => b.setAttribute('aria-pressed', String(b === button)));
        paper.dataset.paper = button.dataset.paper;
        feedback.textContent = '';
      };
    });
    more.onclick = () => {
      index = (index + 1) % lines.length;
      update();
    };
    const message = () => [greeting.textContent, words.textContent].filter(Boolean).join('\n');
    save.onclick = async () => {
      if (save.getAttribute('aria-busy') === 'true') return;
      const before = message(), theme = paper.dataset.paper;
      save.setAttribute('aria-busy', 'true');
      try {
        const { downloadCard } = await import('./card-export.js');
        if (!desk.isConnected || message() !== before || theme !== paper.dataset.paper) return;
        await downloadCard(paper, greeting.textContent, words.textContent);
        feedback.textContent = 'Card ready. Check your downloads for the PNG.';
      } catch {
        feedback.textContent = 'Couldn’t save the image. Try again or use Copy note.';
      } finally {
        save.removeAttribute('aria-busy');
      }
    };

    copy.onclick = async () => {
      const value = message();
      try {
        await navigator.clipboard.writeText(value);
        if (message() === value) feedback.textContent = 'Copied! Paste it into your gift message.';
      } catch {
        if (!desk.isConnected || message() !== value) return;
        const range = document.createRange();
        range.setStartBefore(greeting);
        range.setEndAfter(words);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        feedback.textContent = 'Select and copy the note above.';
      }
    };
    update();
  }

  P.homeHero = (season = activeSeason()) => `
      <section class="hero" data-season="${season?.paper || ''}" aria-labelledby="hero-title">
        <div class="hero-petals" aria-hidden="true"></div>
        <div class="hero-tools">
          <span class="hero-clock" aria-live="off" hidden></span>
        </div>
        <div class="hero-helper">
          <span role="status"></span>
          <button type="button" aria-label="Say hello to Pip">${pip()}</button>
        </div>
        <div class="container hero-grid">
          <div>
            <p class="hero-kicker">${UL.icon('sparkle')} ${e(season?.greeting || UL.config.brand.bioLine)}</p>
            <h1 id="hero-title">A little box,<br><em>a lot of <span class="hero-original">love.</span><span aria-hidden="true"><span class="hero-word">love</span>.</span><svg aria-hidden="true" viewBox="0 0 200 14"><path d="M3 11Q70 -2 194 6Q138 5 102 12" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="3"/></svg></em></h1>
            <p class="lead">Pick a gift or build a hamper around their favourite things. Add a note in your own words.</p>
            <div class="hero-cta">
              <a class="btn btn-primary" href="#/shop">Shop gifts</a>
              <a class="btn btn-ghost" href="#/customize">Build a hamper</a>
              <a class="finder-link" href="#/finder">${UL.icon('sparkle')} Gift finder</a>
            </div>
            <ul class="trust"><li>${UL.icon('truck')} ${e(UL.config.shipping.coverage)} delivery</li><li>${UL.icon('heart')} Made with love</li><li>${UL.icon('edit')} Personal notes</li></ul>
          </div>
          <div class="hero-art">
            <button type="button" class="frame" aria-label="Sprinkle hearts over the gift">${P.brandArt()}</button>
            <svg class="star-pair" aria-hidden="true" viewBox="0 0 76 76">
              <path fill="#df9440" d="M28 0Q30 26 56 30Q30 32 28 60Q25 33 0 30Q25 26 28 0"/>
              <path fill="#d4607e" d="M60 42Q61 57 76 59Q62 61 60 76Q58 61 44 59Q58 56 60 42"/>
            </svg>
            <button type="button" data-postcard disabled aria-label="Make a card with Pip">${pip()}<span>Make a card</span></button>
            <button type="button" data-surprise aria-haspopup="dialog" disabled>
              <span aria-hidden="true">${UL.icon('gift')}</span>Surprise me
            </button>
          </div>
        </div>
      </section>`;

  V.home = ({ heroReady = false } = {}) => {
    const season = activeSeason();
    const previousDesk = document.querySelector('#app .stationery');
    const gifts = availableGifts();
    const featured = gifts.filter(p => p.featured).slice(0, 4);
    const fresh = gifts.filter(p => p.isNew && !featured.includes(p)).slice(0, 4);
    const cats = UL.db.categories.filter((c) => c.visible).sort((a, b) => a.order - b.order);
    const handle = UL.config.brand.instagramHandle;

    return {
      title: 'Unbox Love — a little box, a lot of love',
      mount: root => mountHome(root, previousDesk, season),
      html: `${heroReady ? '' : P.homeHero(season)}
      ${UL.catalogue.error ? `<div class="container" style="padding-top:1rem">${P.state({ error: true, emoji: '😿', title: 'Couldn’t load the shop', text: UL.catalogue.error, actions: '<button class="btn btn-primary btn-sm" type="button" onclick="location.reload()">Try again</button>' })}</div>` : ''}


      <section class="section" aria-labelledby="cats-h">
        <div class="container">
          ${sectionHead('Shop by category', '<span id="cats-h">Find the perfect little something</span>')}
          ${!cats.length && !UL.catalogue.error ? '<a class="btn btn-ghost" href="#/customize">Tell us about your occasion</a>' : ''}
          <div class="grid-cats">${cats.map((c, i) => `<a class="cat-tile reveal" style="--d:${i * 70}ms" href="#/shop?cat=${e(c.slug)}"><div class="cat-art">${UL.artFor({ art: c.art, name: c.name, images: UL.categoryImages(c.slug) }, null, 'category')}</div><span class="cat-name">${e(c.name)}</span></a>`).join('')}</div>
        </div>
      </section>

      ${featured.length ? `<section class="section tint" aria-labelledby="feat-h">
        <div class="container">
          ${sectionHead('Featured picks', '<span id="feat-h">Cute things, hand-picked</span>', 'Chosen by the Unbox Love team.', ['#/shop', 'See everything'])}
          <div class="grid-products">${featured.map(P.productCard).join('')}</div>
        </div>
      </section>` : ''}

      ${fresh.length ? `<section class="section" aria-labelledby="new-h">
        <div class="container">
          ${sectionHead('Fresh in the box', '<span id="new-h">New arrivals</span>', '', ['#/shop?sort=newest', 'View new'])}
          <div class="grid-products">${fresh.map(P.productCard).join('')}</div>
        </div>
      </section>` : ''}

      <section class="section tint" aria-labelledby="occ-h">
        <div class="container">
          ${sectionHead('Gift by occasion', '<span id="occ-h">What are we celebrating?</span>')}
          <div class="grid-occ">${UL.occasionCalendar.cards().map((o, i) => `<a class="occ-card reveal" style="--d:${i * 70}ms" href="${e(UL.occasionCalendar.href(o))}"><span class="occ-emoji" aria-hidden="true">${e(o.emoji)}</span><strong>${e(o.name)}</strong><small>${e(o.blurb)}</small></a>`).join('')}</div>
        </div>
      </section>

      ${UL.discovery.historyHTML()}

      ${noteStudio(season)}

      <section class="section" aria-labelledby="story-h">
        <div class="container story">
          <div class="story-art reveal">${UL.art.strawberry({ bg: '#FCE7EA', berry: '#E8506E', dark: '#B8304E', pair: true })}</div>
          <div class="reveal">
            <p class="eyebrow">Our story</p>
            <h2 id="story-h">Gifting should feel like <em>love</em>, not a chore.</h2>
            <p class="muted">Unbox Love is all about the little moments — the tiny charm, the cute hamper, the note tucked inside. Tell us who it’s for and we’ll help you make it unforgettable.</p>
            <div class="benefits">
              <div class="benefit"><span class="ic">${UL.icon('gift')}</span><div><h3>Made with love</h3><p>Hampers made with love &amp; a little chaos.</p></div></div>
              <div class="benefit"><span class="ic">${UL.icon('sparkle')}</span><div><h3>Customised for them</h3><p>Share the occasion and your ideas — we’ll come back with options.</p></div></div>
              <div class="benefit"><span class="ic">${UL.icon('truck')}</span><div><h3>${e(UL.config.shipping.coverage)} delivery</h3><p>Planning for a specific day? <a href="#/contact">Check the date with us</a> before ordering.</p></div></div>
            </div>
          </div>
        </div>
      </section>

      <section class="section tint" aria-labelledby="rev-h">
        <div class="container">
          ${sectionHead('Reviews', '<span id="rev-h">Kind words</span>')}
          <div class="reviews-empty reveal">
            <span style="font-size:2.2rem" aria-hidden="true">🎀</span>
            <h3>From people who received their gifts</h3>
            <p class="muted" style="margin:0">Look for verified reviews on each gift’s page. Received yours? Open the gift and share a rating or photo.</p>
          </div>
        </div>
      </section>

      <section class="section" aria-labelledby="ig-h">
        <div class="container">
          <div class="insta reveal">
            <div>
              <p class="eyebrow">Follow along</p>
              <h2 id="ig-h">@${e(handle)}</h2>
              <p>Explore gift ideas and see how we put our hampers together. Send us a message about your occasion.</p>
            </div>
            <a class="btn" href="${e(UL.config.brand.instagramUrl)}" target="_blank" rel="noopener noreferrer">${UL.icon('insta')} Open Instagram</a>
          </div>
        </div>
      </section>

      <section class="section" aria-labelledby="faq-h" style="padding-top:0">
        <div class="container">
          ${sectionHead('Good to know', '<span id="faq-h">Questions, answered</span>')}
          <div class="faq reveal">
            <details><summary>Do you deliver across India?</summary><p>Yes — Unbox Love delivers ${e(UL.config.shipping.coverage)}. Allow 1–2 days for preparation and an estimated 5–7 working days after dispatch. See <a href="#/policy/shipping">shipping charges</a> and contact us about your deadline before ordering.</p></details>
            <details><summary>Can I customise a hamper?</summary><p>Yes! Send an enquiry from the <a href="#/customize">customise page</a> with the occasion, budget and ideas. An enquiry isn’t an order — we’ll reply with options and pricing first, and you only pay once you agree.</p></details>
            <details><summary>How do I pay?</summary><p>Online payment availability depends on the current store configuration. This preview is for testing only.</p></details>
            <details><summary>What if something arrives damaged or wrong?</summary><p>Please report damage within 48 hours of delivery. Damaged, defective, incorrect, misdescribed or delayed orders are always looked at. See the <a href="#/policy/refunds">cancellation, return &amp; refund policy</a>.</p></details>
            <details><summary>Need help with an order?</summary><p>Open <a href="#/account">My orders</a> and select Get help. If you can’t sign in, <a href="#/contact">contact support</a>.</p></details>
          </div>
        </div>
      </section>`,
    };
  };

  /* ---------- SHOP ---------- */
  let favouriteSort = 'saved';
  V.favourites = async () => {
    let mount;
    const user = UL.auth.user();
    let content;

    if (!user) {
      content = P.state({
        emoji: '♡',
        title: 'Sign in to view favourites',
        text: 'Your saved gifts are linked to your account.',
        actions: '<a class="btn btn-primary" href="#/login?next=favourites">Sign in</a>',
      });
    } else if (user.role !== 'customer') {
      content = P.state({
        emoji: '♡',
        title: 'Customer account required',
        text: 'Favourites are available to customers.',
      });
    } else if (UL.wish.error) {
      content = P.state({
        emoji: '!',
        error: true,
        title: 'Could not load favourites',
        text: 'Check your connection and try again.',
        actions: '<button type="button" class="btn btn-primary" data-action="retry-favourites">Try again</button>',
      });
    } else if (!UL.wish.ready) {
      content = '<p>Loading your favourites...</p>';
    } else {
      const products = [];
      const missing = [];
      let failed = false;
      const ids = [...UL.wish.ids];

      const published = new Map(UL.db.products.filter(p => p.status === 'published').map(p => [p._id, p]));
      // Bound concurrent lookups for saved items outside the loaded catalogue.
      for (let i = 0; i < ids.length; i += 4) {
        if (UL.auth.user()?.id !== user.id) break;
        const batch = ids.slice(i, i + 4);
        const results = await Promise.allSettled(batch.map(id => published.get(id) || UL.api.getProduct(id)));
        results.forEach((result, index) => {
          if (result.status === 'rejected') failed = true;
          else if (result.value) products.push(result.value);
          else missing.push(batch[index]);
        });
      }

      if (UL.auth.user()?.id !== user.id) {
        content = '<p>Account changed. Please refresh.</p>';
      } else {
        content = '';
        if (products.length) {
          const count = products.filter(UL.isPurchasable).length;
          content = `<div class="saved-tools">
            <span>${ids.length} saved · ${count} in stock</span>
            <label>Sort by <select id="saved-sort">
              <option value="saved">Saved order</option><option value="stock">In stock first</option>
              <option value="asc">Price ↑</option><option value="desc">Price ↓</option>
            </select></label>
          </div><div class="grid-products" id="saved-gifts">${products.map(P.productCard).join('')}</div>`;
          mount = root => {
            const grid = root.querySelector('#saved-gifts');
            const select = root.querySelector('#saved-sort');
            const entries = products.map((item, i) => ({ item, card: grid.children[i] }));
            const sort = () => {
              favouriteSort = select.value;
              const rank = p => favouriteSort === 'stock' ? Number(!UL.isPurchasable(p))
                : favouriteSort === 'asc' ? p.pricePaise : favouriteSort === 'desc' ? -p.pricePaise : 0;
              const sorted = entries.slice().sort((a, b) => rank(a.item) - rank(b.item));
              grid.append(...sorted.map(entry => entry.card));
            };
            select.value = favouriteSort;
            if (favouriteSort !== 'saved') sort();
            select.addEventListener('change', sort);
          };
        }

        if (!ids.length) {
          content = P.state({
            emoji: UL.icon('heart', 'box-sketch'),
            title: 'No favourites yet',
            text: 'Tap a heart on a gift to save it here.',
            actions: '<a class="btn btn-primary" href="#/shop">Explore gifts</a><a class="btn btn-ghost" href="#/finder">Gift finder</a>',
          }) + UL.discovery.starterHTML(false);
        }

        if (failed) {
          content += P.state({
            emoji: '!',
            error: true,
            title: 'Some gifts could not be loaded',
            text: 'Your favourites have not been removed.',
            actions: '<button class="btn btn-primary" type="button" data-action="reload-route">Try again</button>',
          });
        }

        if (missing.length) {
          content += `<div style="margin-top:2rem">
            <h2>Unavailable gifts</h2>
            ${missing.map(id => `<p>Gift currently unavailable
              <button class="btn btn-ghost btn-sm" type="button"
                data-action="wish" data-id="${e(id)}">Remove</button>
            </p>`).join('')}
          </div>`;
        }
      }
    }

    return {
      title: 'My favourites — Unbox Love',
      mount,
      html: `<div class="page-head"><div class="container">
        <h1>My favourites</h1>
        <p>Save a gift here and come back to it on any device.</p>
      </div></div>
      <section class="container saved-area">
        ${user ? P.accountNav('favourites') : ''}
        <div>${content}
      </div></section>`,
    };
  };

  // Load the quiz only when requested so it doesn't delay storefront startup.
  V.finder = async ctx => {
    await import('./finder.js');
    return UL.finder.view(ctx);
  };

  V.shop = (ctx) => {
    const st = UL.shopFilters(ctx.query);
    const cats = UL.db.categories.filter((c) => c.visible).sort((a, b) => a.order - b.order);
    const occasions = UL.occasionCalendar.cards();
    // Keep a bookmarked filter visible even after its campaign ends.
    if (st.occ && !occasions.some(o => o.slug === st.occ)) {
      const saved = UL.occasionCalendar.find(st.occ);
      if (saved) occasions.push(saved);
    }
    const pressed = (key, val) => (key === 'occasion' ? st.occ : st[key]) === val;
    const chip = (key, val, label) => `<button class="chip" type="button" data-filter="${key}" data-val="${e(val)}" aria-pressed="${pressed(key, val)}">${e(label)}</button>`;

    return {
      title: 'Shop gifts — Unbox Love',
      html: `
      <div class="page-head shop-head"><div class="container">
        <nav class="crumbs" aria-label="Breadcrumb"><a href="#/">Home</a> / <span>Shop</span></nav>
        <div class="finder-row"><h1 id="shop-title">Shop gifts</h1>
          <a class="finder-link" href="#/finder">${UL.icon('sparkle')} Gift finder</a></div>
        <p id="shop-sub">Cute, thoughtful and ready to be unboxed.</p>
      </div></div>
      <div class="container">
        <div class="toolbar">
          <div class="search"><label class="sr" for="shop-search">Search gifts</label>${UL.icon('search')}<input id="shop-search" type="search" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="gift-options" enterkeyhint="search" placeholder="Search gifts…" value="${e(st.q)}" autocomplete="off">
            <div id="gift-options" role="listbox" aria-label="Suggested gifts" hidden></div>
          </div>
          <select class="select mobile-filter" data-select="cat" aria-label="Filter by category"></select>
          <select class="select mobile-filter" data-select="occ" aria-label="Filter by occasion"></select>
          <select class="select" id="shop-budget" aria-label="Maximum price">
            <option value="">Any price</option>
            <option value="custom">Custom range…</option>
            ${UL.budgets.map(b => `<option value="${b}">Up to ₹${b}</option>`).join('')}
          </select>
          <label class="sr" for="shop-sort">Sort</label>
          <select class="select" id="shop-sort">
            ${[['featured', 'Featured'], ['newest', 'Newest'], ['price-asc', 'Price: low to high'], ['price-desc', 'Price: high to low'], ['name', 'Name A–Z']].map(([v, l]) => `<option value="${v}" ${st.sort === v ? 'selected' : ''}>${l}</option>`).join('')}
          </select>
        </div>
        <form class="price-range" hidden novalidate aria-label="Custom price range">
          <label>Min ₹<input type="text" name="low" inputmode="numeric" maxlength="7" placeholder="0"></label>
          <label>Max ₹<input type="text" name="high" inputmode="numeric" maxlength="7" placeholder="Any"></label>
          <button class="btn btn-soft btn-sm" type="submit">Apply range</button>
          <button class="link-btn" type="button" data-any-price>Reset price</button>
          <p role="alert"></p>
        </form>
        <div class="chips" role="group" aria-label="Filter by category">${chip('cat', '', 'All')}${cats.map((c) => chip('cat', c.slug, c.name)).join('')}</div>
        <div class="chips" role="group" aria-label="Filter by occasion">${chip('occasion', '', 'Any occasion')}${occasions.map(o => chip('occasion', o.slug, `${o.emoji} ${o.name}`)).join('')}</div>
        <div class="shop-status">
          <label class="stock-choice"><input type="checkbox" id="shop-stock"> In stock only</label>
          <button type="button" class="link-btn filter-reset" hidden>Clear filters</button>
          <p class="result-meta" id="result-meta" tabindex="-1" aria-live="polite"></p>
        </div>
        <div id="results"></div>
        <div id="shop-history">${UL.discovery.historyHTML()}</div>
      </div>`,

      mount(root) {
        const out = root.querySelector('#results');
        const meta = root.querySelector('#result-meta');
        const input = root.querySelector('#shop-search');
        const sort = root.querySelector('#shop-sort');
        const budget = root.querySelector('#shop-budget');
        const range = root.querySelector('.price-range');
        const { low, high } = range.elements;
        const priceError = range.querySelector('[role=alert]');
        function syncPrice() {
          const custom = !!st.min || (!!st.budget && !UL.budgets.includes(st.budget));
          budget.value = custom ? 'custom' : st.budget;
          range.hidden = !custom;
          low.value = st.min;
          high.value = st.budget;
          priceError.textContent = '';
        }
        const stock = root.querySelector('#shop-stock');
        const reset = root.querySelector('.filter-reset');
        const selects = root.querySelectorAll('[data-select]');
        // Use the same options for desktop buttons and the mobile native pickers.
        selects.forEach(select => {
          const key = select.dataset.select === 'cat' ? 'cat' : 'occasion';
          root.querySelectorAll(`[data-filter="${key}"]`).forEach(b => {
            const label = b.dataset.val ? b.textContent : (key === 'cat' ? 'Category' : 'Occasion');
            select.add(new Option(label, b.dataset.val));
          });
        });
        let reqId = 0;

        const syncUrl = () => {
          if (!out.isConnected) return;
          const qs = new URLSearchParams();
          Object.entries(st).forEach(([k, v]) => { if (v && !(k === 'sort' && v === 'featured')) qs.set(k, v); });
          history.replaceState(null, '', '#/shop' + (qs.toString() ? '?' + qs : ''));
          root.querySelectorAll('[data-filter]').forEach((b) => b.setAttribute('aria-pressed', String(pressed(b.dataset.filter, b.dataset.val))));
          selects.forEach(select => { select.value = st[select.dataset.select] || ''; });
          if (range.hidden) syncPrice();
          stock.checked = !!st.inStock;
          reset.hidden = !qs.toString();
          const cat = UL.db.categories.find((c) => c.slug === st.cat);
          const occ = occasions.find(o => o.slug === st.occ) || UL.db.occasions.find((o) => o.slug === st.occ);
          root.querySelector('#shop-title').textContent = cat ? cat.name : occ ? `${occ.name} gifts` : 'Shop gifts';
          root.querySelector('#shop-sub').classList.toggle('generic', !cat && !occ);
          root.querySelector('#shop-sub').textContent = cat ? cat.description || '' : occ ? occ.blurb : 'Cute, thoughtful and ready to be unboxed.';
        };

        let page = 0;
        const shown = new Set();
        function showCount() {
          meta.textContent = `Showing ${shown.size} gift${shown.size === 1 ? '' : 's'}`;
        }
        async function more(button) {
          if (button.disabled || !button.isConnected) return;
          const id = ++reqId;
          button.disabled = true;
          button.textContent = 'Loading…';
          try {
            const next = await UL.api.shopPage(st, page + 1);
            if (id !== reqId || !button.isConnected) return;
            const grid = out.querySelector('.grid-products');
            const offset = grid.children.length;
            const fresh = next.items.filter(p => {
              if (shown.has(p._id)) return false;
              shown.add(p._id);
              return true;
            });
            grid.insertAdjacentHTML('beforeend', fresh.map(P.productCard).join(''));
            page++;
            showCount();
            UL.initReveal();
            button.disabled = false;
            button.textContent = 'Show more gifts';
            const first = grid.children[offset]?.querySelector('a');
            if (first) first.focus();
            if (page >= next.pages) {
              button.parentElement.remove();
              if (!first) meta.focus();
            } else if (!first) button.focus();
          } catch {
            if (id !== reqId || !button.isConnected) return;
            meta.textContent = 'Couldn’t load the next gifts. Your results are still here.';
            button.disabled = false;
            button.textContent = 'Retry loading more';
            button.focus();
          }
        }
        async function load() {
          if (!out.isConnected) return;
          const id = ++reqId;
          if (st.min && st.budget && Number(st.min) > Number(st.budget)) {
            meta.textContent = 'Check your price range';
            priceError.textContent = 'Minimum price must be at most the maximum.';
            out.replaceChildren();
            return;
          }
          const problem = UL.searchProblem(st.q);
          if (problem) {
            meta.textContent = problem;
            out.innerHTML = '<button type="button" class="link-btn" data-edit-search>Edit search</button>';
            return;
          }
          out.innerHTML = P.skeletonGrid(8);
          meta.textContent = 'Finding gifts…';
          try {
            const early = id === 1 && ctx.earlyRead ? await ctx.earlyRead : null;
            if (early?.error) throw early.error;
            const result = early ? early.value : await UL.api.shopPage(st);
            if (id !== reqId || !out.isConnected) return;
            const list = result.items;
            page = 1;
            shown.clear();
            list.forEach(p => shown.add(p._id));
            if (!list.length) {
              meta.textContent = '0 gifts found';
              out.innerHTML = P.state({ emoji: '🔍', title: 'No gifts match that yet', text: st.q ? `We couldn’t find anything for “${st.q}”. Try another word, or clear the filters.` : 'Try another price, category or occasion.', actions: '<button class="btn btn-primary btn-sm" type="button" data-filter-clear>Clear filters</button><a class="btn btn-ghost btn-sm" href="#/customize">Ask for something custom</a>' }) + UL.discovery.alternativesHTML(st);
              return;
            }
            showCount();
            out.innerHTML = `<div class="grid-products">${list.map(P.productCard).join('')}</div>`;
            if (result.pages > 1) out.insertAdjacentHTML('beforeend',
              '<div class="center more-gifts"><button type="button" class="btn btn-soft" data-more-gifts>Show more gifts</button></div>');
            // Make first-row results readable without waiting for staggered animations.
            out.querySelectorAll('.card:nth-child(-n+4)').forEach(card => card.classList.add('in'));
            UL.initReveal();
          } catch (err) {
            if (id !== reqId || !out.isConnected) return;
            meta.textContent = '';
            out.innerHTML = P.state({ error: true, emoji: '😿', title: 'Couldn’t load the gifts', text: 'Something went wrong while fetching products. ' + err.message, actions: '<button class="btn btn-primary btn-sm" type="button" data-retry>Try again</button>' });
          }
        }

        function update(changes) {
          if (!out.isConnected) return;
          const next = { ...st, q: input.value, ...changes };
          if (Object.keys(st).every(key => st[key] === next[key])) return;
          Object.assign(st, next);
          syncUrl();
          load();
        }
        input.addEventListener('input', UL.debounce(() => update(), 280));
        const handleSuggestion = UL.discovery.attachSuggestions(input, st);
        input.addEventListener('keydown', ev => {
          if (handleSuggestion(ev)) return;
          if (ev.key !== 'Enter' || ev.isComposing) return;
          ev.preventDefault();
          update();
          input.blur();
        });
        budget.addEventListener('change', () => {
          if (budget.value === 'custom') {
            range.hidden = false;
            low.focus();
            return;
          }
          update({ min: '', budget: budget.value });
          syncPrice();
        });
        range.addEventListener('submit', ev => {
          ev.preventDefault();
          const values = [low, high].map(input => input.value.trim());
          const bad = values.findIndex(v => v && (!/^\d{1,7}$/.test(v) || Number(v) > 1000000));
          if (bad >= 0 || (values.every(Boolean) && Number(values[0]) > Number(values[1]))) {
            priceError.textContent = bad >= 0 ? 'Enter whole rupees from 0 to 10,00,000.' : 'Minimum price must be at most the maximum.';
            (bad === 0 ? low : high).focus();
            return;
          }
          const [min, max] = values.map(v => v && String(Number(v)));
          update({ min, budget: max });
          syncPrice();
          if (range.hidden) budget.focus({ preventScroll: true });
        });
        range.querySelector('[data-any-price]').addEventListener('click', () => {
          update({ min: '', budget: '' });
          syncPrice();
          budget.focus({ preventScroll: true });
        });
        stock.addEventListener('change', () => update({ inStock: stock.checked ? 'true' : '' }));
        sort.addEventListener('change', () => update({ sort: sort.value }));
        selects.forEach(select => select.addEventListener('change', () =>
          update({ [select.dataset.select]: select.value })));
        root.querySelectorAll('[data-filter]').forEach(b => b.addEventListener('click', () => {
          const { filter, val } = b.dataset;
          update({ [filter === 'occasion' ? 'occ' : filter]: val });
        }));
        function clearFilters() {
          input.value = '';
          sort.value = 'featured';
          update({ cat: '', occ: '', sort: 'featured', min: '', budget: '', inStock: '' });
          syncPrice();
          sort.focus({ preventScroll: true });
        }
        reset.addEventListener('click', clearFilters);
        out.addEventListener('click', ev => {
          const button = ev.target.closest('[data-more-gifts]');
          if (button) void more(button);
          if (ev.target.closest('[data-edit-search]')) input.focus();
          if (ev.target.closest('[data-retry]')) load();
          if (ev.target.closest('[data-filter-clear]')) clearFilters();
        });
        syncUrl();
        load();
      },
    };
  };

  /* ---------- PRODUCT DETAIL ---------- */
  function pdpHTML(p) {
    const cat = p.categoryName ? { name: p.categoryName, slug: p.categorySlug } : UL.catBySlug(p.categorySlug);
    const sold = p.stock <= 0;
    const low = !sold && p.stock <= UL.config.lowStockThreshold;
    const wa = UL.whatsappUrl(`Hi Unbox Love! I'm interested in "${p.name}" and would like to customise it.`);
    const link = new URL('/gifts/' + encodeURIComponent(p.slug), location.origin).href;
    const share = 'https://wa.me/?text=' + encodeURIComponent(p.name + ' — Unbox Love\n' + link);
    const d = p.details || {};
    const rows = [['Materials', d.materials], ['Dimensions', d.dimensions], ['What’s inside', d.contents], ['Care', d.care]].filter(([, v]) => v);
    return `
      ${UL.discovery.galleryHTML(p)}
      <div data-pdp data-id="${e(p._id)}">
        <p class="eyebrow"><a href="/collections/${encodeURIComponent(cat.slug)}" style="color:inherit">${e(cat.name)}</a></p>
        <div class="gift-heading"><h1>${e(p.name)}</h1>${wishButton(p)}</div>
        <div class="pdp-price"><span>${UL.formatINR(p.pricePaise)}</span>${p.comparePricePaise ? `<span class="compare">${UL.formatINR(p.comparePricePaise)}</span>` : ''}</div>
        <p><span class="stock ${sold ? 'out' : low ? 'low' : ''}">${sold ? 'Sold out' : low ? `Only ${p.stock} left` : 'In stock'}</span> </p>
        ${(p.variants || []).length ? `<div class="note-box"><strong>Options:</strong> ${(p.variants || []).map((v) => `${e(v.label)}: ${v.options.map(e).join(', ')}`).join(' · ')}<br><small>Choosing an option isn’t recorded by online orders yet — message us on Instagram to confirm yours before you pay.</small></div>` : ''}
        ${sold ? (UL.auth.user() ? '<div id="watch-gift"></div>' : '<p><a href="#/login">Log in</a> to watch for a restock in My Account.</p>') : ''}
        <div class="buy-row gift-controls">
          ${sold ? '<button class="btn btn-ghost" type="button" disabled>Sold out</button>' : `
          <div class="qty" role="group" aria-label="Quantity">
            <button type="button" data-action="pdp-dec" disabled aria-label="Decrease quantity">${UL.icon('minus')}</button>
            <output id="pdp-qty" aria-live="polite">1</output>
            <button type="button" data-action="pdp-inc" ${p.stock <= 1 ? 'disabled' : ''} aria-label="Increase quantity">${UL.icon('plus')}</button>
          </div>
          <button class="btn btn-primary" type="button" data-action="add" data-id="${e(p._id)}" data-from="pdp">Add to box</button>
          <a class="btn btn-primary full-box" href="#/cart" hidden>View box</a>`}
        </div>
        ${sold ? '' : '<p id="box-status" class="hint" role="status" hidden></p>'}
        <div class="gift-share" role="group" aria-label="Share this gift">
          <a class="btn btn-soft btn-sm" href="${e(share)}" target="_blank" rel="noopener noreferrer">Share on WhatsApp</a>
          ${typeof navigator.share === 'function' ? '<button class="btn btn-ghost btn-sm" type="button" data-action="share-gift">Share…</button>' : ''}
          <button class="btn btn-ghost btn-sm" type="button" data-action="copy-gift">Copy link</button>
          <input aria-label="Gift link" type="text" readonly hidden value="${e(link)}">
        </div>
        ${p.description ? `<p>${e(p.description)}</p>` : ''}
        ${p.customizable ? `<div class="buy-row" style="margin-top:-.4rem"><a class="btn btn-soft btn-sm" href="#/customize?product=${e(p.slug)}">💌 Ask for customisation</a>${wa ? `<a class="btn btn-ghost btn-sm" href="${e(wa)}" target="_blank" rel="noopener noreferrer">${UL.icon('chat')} WhatsApp us</a>` : ''}</div>` : ''}
        <ul class="info-list">
          <li>${UL.icon('truck')}<span><strong>${e(UL.config.shipping.coverage)} delivery.</strong> <a href="#/policy/shipping">Check shipping charges</a> or <a href="#/contact">ask about a delivery date</a>.</span></li>
          <li>${UL.icon('shield')}<span>Online payment availability is subject to store configuration.</span></li>
        </ul>
        <div class="note-box policy"><strong>Before you buy:</strong> No change-of-mind returns. Request cancellation before dispatch or within 7 days after delivery. We review each request before deciding on a refund. Please report damage within 48 hours. This doesn’t limit your rights under Indian consumer law — damaged, defective, wrong, misdescribed or late orders are always reviewed. <a href="#/policy/refunds">Read the policy</a>.</div>
        ${rows.length ? `<details open><summary>Product details</summary><dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${e(v)}</dd>`).join('')}</dl></details>` : ''}
      </div>`;
  }

  // The public stock value is a per-order ceiling unless the API reports low stock.
  P.syncPurchase = (root, p, step = 0) => {
    const output = root.querySelector('#pdp-qty');
    if (!output || !p) return;
    const inBox = UL.cart.qtyOf(p._id);
    const limit = Math.max(0, p.stock - inBox);
    const qty = Math.min(limit, Math.max(1, Number(output.textContent) + step));
    output.textContent = String(qty);
    const add = root.querySelector('[data-from="pdp"]');
    const busy = add.hasAttribute('aria-busy');
    root.querySelector('[data-action="pdp-dec"]').disabled = busy || qty <= 1;
    root.querySelector('[data-action="pdp-inc"]').disabled = busy || qty >= limit;
    add.disabled = !limit || busy;
    add.hidden = !limit;
    output.closest('.qty').hidden = !limit;
    root.querySelector('.full-box').hidden = !!limit;
    const status = root.querySelector('#box-status');
    const badge = root.querySelector('.stock');
    const capped = p.stock >= UL.config.maxQtyPerLine;
    if (inBox > p.stock) badge.textContent = 'Stock changed';
    else if (!limit) badge.textContent = capped ? 'Order limit reached' : 'All available units in your box';
    else if (p.stock <= UL.config.lowStockThreshold) {
      badge.textContent = inBox ? `${limit} more available` : `Only ${p.stock} left`;
    } else badge.textContent = 'In stock';
    const atLimit = qty === limit;
    status.hidden = !inBox && !atLimit && qty === 1;
    if (limit) {
      const selected = qty > 1 ? `${qty} × ${UL.formatINR(p.pricePaise)} = ${UL.formatINR(qty * p.pricePaise)}. ` : '';
      const saved = inBox ? `${inBox} in your box. <a href="#/cart">View box</a> ` : '';
      const reason = capped ? 'Order limit reached.' : 'All remaining units selected.';
      status.innerHTML = selected + saved + (atLimit ? reason : '');
    } else {
      status.textContent = `${inBox} in your box.` + (inBox > p.stock ? ' Review the quantity before checkout.' : '');
    }
  };

  V.product = (ctx) => ({
    title: 'Loading… — Unbox Love',
    html: `<div class="container"><nav class="crumbs" style="padding-top:1.4rem" aria-label="Breadcrumb"><a href="#/">Home</a> / <a href="#/shop">Shop</a> / <span id="crumb-name">…</span></nav>
      <div id="pdp-root"><div class="pdp" aria-busy="true"><div class="skel" style="aspect-ratio:1;border-radius:22px"></div><div><div class="skel" style="height:18px;width:30%;margin-bottom:1rem"></div><div class="skel" style="height:44px;margin-bottom:1rem"></div><div class="skel" style="height:28px;width:35%;margin-bottom:1.4rem"></div><div class="skel" style="height:90px;margin-bottom:1.4rem"></div><div class="skel" style="height:50px"></div></div></div></div>
      <section id="reviews"></section><div id="related"></div></div>`,
    async mount(root) {
      const box = root.querySelector('#pdp-root');
      let p;
      try {
        // Show recent public artwork while the server checks price and availability.
        const recent = UL.catalogue.loaded && !UL.catalogue.refreshError &&
          Date.now() - UL.catalogue.loadedAt < 60000;
        const known = recent && UL.db.products.find(x => x.status === 'published' && x.slug === ctx.params.slug);
        if (known) {
          root.querySelector('#crumb-name').textContent = known.name;
          box.innerHTML = `<div class="pdp" aria-busy="true">
            <div class="pdp-media">${UL.artFor(known, null, 'detail')}</div>
            <div><h1>${e(known.name)}</h1><p role="status">Checking price and availability…</p></div>
          </div>`;
        }
        const early = ctx.earlyRead ? await ctx.earlyRead : null;
        if (early?.error) throw early.error;
        p = early ? early.value : await UL.api.getProduct(ctx.params.slug);
        if (!box.isConnected) return;
        if (!p) {
          box.innerHTML = P.state({ emoji: '🫥', title: 'We couldn’t find that gift', text: 'It may have been unpublished or the link might be old.', actions: '<a class="btn btn-primary btn-sm" href="#/shop">Browse all gifts</a>' });
          root.querySelector('#crumb-name').textContent = 'Not found';
          document.title = 'Not found — Unbox Love';
          document.querySelectorAll('[data-gift-meta]').forEach(tag => tag.remove());
          document.querySelector('meta[name="description"]').content = 'Gift unavailable. Browse more gifts at Unbox Love.';
          return;
        }
        document.title = `${p.name} — Unbox Love`;
        const meta = document.querySelector('meta[name="description"]');
        const info = [p.name, UL.formatINR(p.pricePaise), p.stock > 0 ? 'In stock' : 'Sold out'].join(' · ');
        if (meta) meta.content = Array.from(info + '. ' + (p.description || p.categoryName || 'Unbox Love').trim().replace(/\s+/g, ' ')).slice(0, 165).join('');
        root.querySelector('#crumb-name').textContent = p.name;
        box.innerHTML = `<div class="pdp">${pdpHTML(p)}</div>`;
        if (!document.querySelector('link[rel="canonical"]')) {
          const canonical = document.createElement('link');
          canonical.rel = 'canonical';
          canonical.dataset.giftMeta = '';
          canonical.href = box.querySelector('.gift-share input').value;
          document.head.append(canonical);
        }
        UL.discovery.attachGallery(box, p);
        const watch = box.querySelector('#watch-gift');
        const customer = UL.auth.user();
        if (watch && customer?.role === 'customer') {
          import('./stock-alerts.js').then(m => m.offer(watch,p._id,customer.id)).catch(() => { watch.textContent = 'Stock alerts unavailable.'; });
        }
        const reviews = root.querySelector('#reviews');
        if (/^[a-f0-9]{24}$/.test(p._id)) {
          import('./reviews.js').then(m => m.detail(reviews,p._id)).catch(() => { reviews.textContent = 'Reviews unavailable.'; });
        }
        P.syncPurchase(box, p);
        UL.discovery.record(p._id);
      } catch (err) {
        if (!box.isConnected) return;
        document.title = 'Gift unavailable — Unbox Love';
        root.querySelector('#crumb-name').textContent = 'Unavailable';
        box.innerHTML = P.state({ error: true, emoji: '😿', title: 'Couldn’t load this gift', text: err.message, actions: '<button class="btn btn-primary btn-sm" type="button" data-action="reload-route">Try again</button><a class="btn btn-ghost btn-sm" href="#/shop">Browse gifts</a>' });
        return;
      }
      // A later navigation can replace the page while the catalogue refreshes.
      if (ctx.catalogueReady && !(await ctx.catalogueReady)) return;
      if (!box.isConnected || UL.catalogue.refreshError) return;
      const viewed = UL.discovery.recent(p._id);
      const rel = UL.discovery.related(p, viewed);
      root.querySelector('#related').innerHTML = (rel.length ? `<section class="section" style="padding-top:1rem"><div class="section-head"><div><p class="eyebrow">You might also love</p><h2>More gifts to explore</h2></div></div><div class="grid-products">${rel.map(P.productCard).join('')}</div></section>` : '') + UL.discovery.historyHTML(viewed);
      UL.initReveal();
    },
  });

  /* ---------- CART ---------- */
  V.cart = () => {
    if (!UL.auth.user()) {
      return { title: 'Your box — Unbox Love', html: `<div class="page-head"><div class="container"><h1>Your gift box</h1></div></div><div class="container" style="padding:2.5rem 0 4rem">${P.state({ emoji: '🎁', title: 'Log in to see your box', text: 'Your box is saved to your account, so it follows you across devices.', actions: '<a class="btn btn-primary" href="#/login?next=cart">Log in</a><a class="btn btn-ghost" href="#/register?next=cart">Create account</a>' })}</div>` };
    }
    if (UL.cart.readFailed()) return { title: 'Your box — Unbox Love', html: `<div class="container auth-wrap">${P.cartError()}</div>` };
    const lines = UL.cart.lines();
    const t = UL.cart.totals();
    return {
      title: 'Your box — Unbox Love',
      html: `<div class="page-head"><div class="container"><h1>Your gift box</h1><p>${lines.length ? 'Review your picks before checkout.' : 'Nothing in here yet.'}</p></div></div>
      <div class="container">${lines.length ? `<div class="cart-layout">
        <div><div class="cart-lines">${lines.map(P.cartLine).join('')}</div><p style="margin-top:1rem"><button class="link-btn" type="button" data-action="clear-cart">Empty the box</button></p></div>
        <aside aria-label="Order summary">${P.totalsBox(t, lines)}</aside></div>`
        : `<div style="padding:2.5rem 0 4rem">${emptyBox()}<p class="center"><a href="#/customize">Customise a hamper</a></p>${UL.discovery.starterHTML(true)}</div>`}
      </div>`,
    };
  };

  /* ---------- CHECKOUT (POST /api/checkout; payment is a separate step on the order page) ---------- */
  const wraps = [['standard', 'Standard packaging'], ['ribbon', 'Ribbon wrap'], ['kraft', 'Kraft paper wrap']];
  P.wraps = wraps;
  P.wrapPreview = (open = false) => `<div class="wrap-model ${open ? 'is-open' : ''}" data-wrap="standard" aria-hidden="true">
    <div class="parcel">
      ${open ? '<div class="parcel-items"></div>' : ''}
      <div class="parcel-front"><span class="parcel-band"></span><span class="parcel-seal">${UL.icon('heart')}</span></div>
    </div>
  </div>`;
  P.giftCard = g => `<div class="ul-note-card" dir="auto">
    <span aria-hidden="true">— ♡ —</span>
    <strong>Dear ${e(g.recipient || '…')},</strong>
    <p>${e(g.message || 'A little something just for you.')}</p>
    ${g.sender ? `<em>From ${e(g.sender)}</em>` : ''}
    <small>Unbox Love</small>
  </div>`;
  P.giftSummary = g => `<section class="ul-gift"><h2>Your gift card</h2>
    ${P.giftCard(g)}
    <p>${e(wraps.find(([id]) => id === g.wrap)?.[1])}${g.surprise ? ' · Surprise parcel' : ''}${g.hidePrices ? ' · Leave prices out of the box' : ''}</p>
  </section>`;
  function giftOptions() {
    return `<section class="ul-gift" aria-label="Gift options">
      <label class="check"><input type="checkbox" name="sendGift" aria-controls="checkout-gift-fields">
        <span><strong>Send as a gift</strong><small>Add a card and choose your wrapping</small></span></label>
      <div id="checkout-gift-fields" hidden>
        <div class="form-grid">
          ${UL.field({ name: 'giftTo', label: 'To', required: true, placeholder: 'Name on the card', autocomplete: 'off', attrs: 'maxlength="60"' })}
          ${UL.field({ name: 'giftFrom', label: 'From (optional)', placeholder: 'Your signature', autocomplete: 'off', attrs: 'maxlength="60"' })}
        </div>
        ${UL.field({ name: 'giftMessage', label: 'Personal message (optional)', rows: 3, placeholder: 'A little something just for you.', autocomplete: 'off', attrs: 'maxlength="240"', hint: '0 / 240 · Up to 8 lines' })}
        <p class="eyebrow">Card preview</p>
        <div data-card-preview></div>
        ${UL.field({ name: 'giftWrap', label: 'Wrapping request', options: wraps, hint: 'No extra charge. Subject to availability.' })}
        <div class="wrap-sample">${P.wrapPreview()}<span>Wrapping preview</span></div>
        <label class="check"><input type="checkbox" name="surprise"><span>Keep it a surprise<small>Use a plain outer parcel. The courier may contact the recipient.</small></span></label>
        <label class="check"><input type="checkbox" name="hidePrices" checked><span>Leave prices out of the box<small>Required for surprises. Your order summary still shows the total.</small></span></label>
      </div>
    </section>`;
  }
  V.checkout = () => {
    const lines = UL.cart.lines();
    const user = UL.auth.user();
    if (!user) {
      return { title: 'Checkout — Unbox Love', html: `<div class="container auth-wrap">${P.state({ emoji: '💌', title: 'Log in to check out', text: 'Browsing is open to everyone, but we need an account to place an order and track it for you.', actions: '<a class="btn btn-primary" href="#/login?next=checkout">Log in</a><a class="btn btn-ghost" href="#/register?next=checkout">Create account</a>' })}</div>` };
    }
    if (UL.cart.readFailed() || !lines.length) {
      return { title: 'Checkout — Unbox Love', html: `<div class="container auth-wrap">${UL.cart.readFailed() ? P.cartError() : emptyBox()}</div>` };
    }
    const t = UL.cart.totals();
    const unavailable = lines.some((l) => l.issue);
    const count = lines.reduce((n, l) => n + l.qty, 0);
    const book = user.role === 'customer' && user.emailVerified;
    return {
      title: 'Checkout — Unbox Love',
      html: `<div class="page-head"><div class="container"><h1>Checkout</h1><p>Almost there — just a few details.</p></div></div>
      <div class="container"><div class="checkout-layout">
        <aside class="summary" aria-label="Order summary">
          <details ${window.matchMedia('(max-width: 1020px)').matches ? '' : 'open'}>
          <summary>Order summary <strong>${UL.formatINR(t.totalPaise)}</strong></summary>
          ${lines.map(l => `<div class="mini-line">
            <div class="review-photo">${UL.artFor(l.product || { name: 'Gift' }, null, 'thumb')}</div>
            <span>${e(l.product?.name || 'Item')}<small>${l.issue ? 'Review in your box' : UL.formatINR(l.unitPaise) + ' × ' + l.qty}</small></span>
            <strong>${l.issue ? '—' : UL.formatINR(l.linePaise)}</strong>
          </div>`).join('')}
          ${priceRows(t, lines)}
          <div class="review-links"><a class="edit-box" href="#/cart">Edit your box</a>
            <button type="button" class="link-btn" data-return-delivery>Continue checkout</button>
          </div>
          </details>
        </aside>
        <form class="form-card" data-form="checkout" novalidate>
          <input type="hidden" name="reviewedQuote" value="${e(JSON.stringify({
            items: lines.map(l => ({
              productId: l.productId,
              quantity: l.qty,
              unitPricePaise: l.unitPaise,
            })),
            shippingPaise: t.shippingPaise,
            totalPaise: t.totalPaise,
          }))}">
          <div class="note-box">This preview is for testing only. Payment is a separate step after placing your order.</div>
          ${unavailable ? '<div class="mock-banner" style="background:#FDECEF;border-color:#F0B9C3;color:#7A1F31" role="alert">Some items in your box need attention. Please fix them in your <a href="#/cart">cart</a>.</div>' : ''}
          <div class="recipient-head">
            <h2>Recipient</h2>
            ${book ? '<button type="button" class="link-btn" data-address-toggle aria-expanded="false" aria-controls="saved-recipients">Saved addresses</button>' : ''}
          </div>
          ${book ? '<div id="saved-recipients" hidden></div><p class="book-note" role="status" data-book-note></p>' : ''}
          <div class="form-grid">
            ${UL.field({ name: 'fullName', label: 'Full name', required: true, value: user.name, autocomplete: 'name', attrs: 'enterkeyhint="next"' })}
            ${UL.field({ name: 'phone', label: 'Mobile number', required: true, type: 'tel', autocomplete: 'tel', attrs: 'enterkeyhint="next"', placeholder: '98765 43210', hint: 'For delivery updates. 10 digits, starting 6–9.' })}
          </div>
          <h2 style="font-size:1.35rem;margin-top:.6rem">Delivery address</h2>
          <div class="form-grid">
            <div class="full">${UL.field({ name: 'line1', label: 'Address line 1', required: true, autocomplete: 'address-line1', attrs: 'enterkeyhint="next"', placeholder: 'House or flat number, street and area' })}</div>
            <div class="full">${UL.field({ name: 'line2', label: 'Address line 2 / landmark', autocomplete: 'address-line2', attrs: 'enterkeyhint="next"', placeholder: 'Nearby landmark (optional)' })}</div>
            ${UL.field({ name: 'city', label: 'City', required: true, autocomplete: 'address-level2', attrs: 'enterkeyhint="next"' })}
            ${UL.field({ name: 'state', label: 'State / UT', required: true, options: [['', 'Select…'], ...STATES], autocomplete: 'address-level1' })}
            ${UL.field({ name: 'pin', label: 'PIN code', required: true, attrs: 'inputmode="numeric" enterkeyhint="done"', autocomplete: 'postal-code', placeholder: '226001', hint: 'Enter 6 digits, e.g. 226 001.' })}
          </div>
          <section class="delivery-review" data-delivery-review hidden>
            <div><strong>Deliver to</strong><button class="link-btn" type="button" data-edit-address>Edit address</button></div>
            <p></p>
            ${book ? '<button type="button" class="link-btn" data-save-address>Save recipient and address to my account</button><small role="status" data-save-note></small>' : ''}
          </section>
          ${giftOptions()}
          ${!unavailable && t.canCheckout ? `<div class="checkout-code">
            <label for="checkout-code">Coupon code <small>(optional)</small></label>
            <div><input id="checkout-code" autocapitalize="characters" autocomplete="off" maxlength="24" aria-describedby="coupon-note">
              <button type="button" class="btn btn-ghost" data-apply-code>Apply</button></div>
            <p role="status" id="coupon-note"></p>
          </div>` : ''}
          <div class="note-box policy"><strong>Cancellation, returns &amp; refunds.</strong> No change-of-mind returns. Request cancellation before dispatch or within 7 days after delivery. We review each request before deciding on a refund. Please report damage within 48 hours. This does not affect your rights under applicable Indian consumer law. Damaged, defective, incorrect, misdescribed or late orders are reviewed. <a href="#/policy/refunds" target="_blank" rel="noopener">Read the full policy</a>.</div>
          <label class="check" data-field="ack"><input type="checkbox" name="ack" id="f-ack" required aria-describedby="f-ack-err"><span>I have read and accept the cancellation, return &amp; refund policy (version <code>${e(UL.config.policyVersion)}</code>).</span></label>
          <p class="field-error" id="f-ack-err" role="alert"></p>
          <div class="review-total">
            <button type="button" class="link-btn" data-review-box>Review ${count} ${count === 1 ? 'item' : 'items'}</button>
            <span>${unavailable ? 'Check availability' : UL.formatINR(t.subtotalPaise) + ' + ' + (t.shippingPaise ? UL.formatINR(t.shippingPaise) + ' delivery' : 'free delivery')}</span>
          </div>
          <p class="field-error" data-form-error role="alert"></p>
          <a href="#/account" target="_blank" rel="noopener" data-check-orders hidden>Check order history</a>
          <button class="btn btn-primary btn-block" type="submit" ${unavailable || !t.canCheckout ? 'disabled' : ''}>Place order — ${UL.formatINR(t.totalPaise)}</button>
        </form>
      </div></div>`,
      mount(root) { UL.checkout.mount(root.querySelector('[data-form="checkout"]')); },
    };
  };
})();

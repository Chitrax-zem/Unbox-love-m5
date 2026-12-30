/*
 * App shell: hash router, header/footer, cart drawer, global event handling.
 * Migration note: routing is replaced by the Next.js App Router; the header,
 * footer and drawer become React components in src/components/layout.
 */
(function () {
  const UL = window.UL;
  const e = UL.esc;
  const V = UL.views;
  const P = UL.parts;
  const $app = document.getElementById('app');

  // Keep account and form scripts off the initial browsing path. Resolve from
  // app.js so shared /gifts/ links load the same assets as /preview/index.html.
  const scriptBase = document.currentScript.src;
  const loadedScripts = new Map();
  function loadScript(name) {
    if (!loadedScripts.has(name)) {
      const request = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = new URL(name, scriptBase).href;
        script.onload = () => resolve();
        script.onerror = () => {
          script.remove();
          loadedScripts.delete(name);
          reject(new Error('Could not load ' + name));
        };
        document.head.append(script);
      });
      loadedScripts.set(name, request);
    }
    return loadedScripts.get(name);
  }
  const formViews = new Set(['login', 'register', 'forgot', 'customize', 'track', 'checkout', 'order']);

  /* ---------- routes ---------- */
  const ROUTES = [
    ['/', 'home'], ['/shop', 'shop'], ['/product/:slug', 'product'], ['/cart', 'cart'], ['/checkout', 'checkout'],
    ['/login', 'login'], ['/register', 'register'], ['/forgot-password', 'forgot'], ['/account', 'account'], ['/favourites', 'favourites'],
    ['/track', 'track'], ['/customize', 'customize'], ['/about', 'about'], ['/contact', 'contact'], ['/policy/:slug', 'policy'],
    ['/order/:id', 'order'], ['/finder', 'finder'],
  ].map(([pattern, view]) => {
    const keys = [];
    const re = new RegExp('^' + pattern.replace(/:([a-z]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
    return { re, keys, view };
  });

  const sharedSlug = document.documentElement.dataset.gift;
  const initialTags = Array.from(document.querySelectorAll('[data-gift-meta]'));
  const sharedEntry = () => sharedSlug && location.pathname === '/gifts/' + sharedSlug && !location.hash;
  const description = document.querySelector('meta[name="description"]');
  const storeSummary = sharedSlug ? 'Unbox Love: gift hampers, jewellery and cute gifts with Pan India delivery.' : description?.content;
  const pageSummaries = new Map([
    ['/shop', 'Browse Unbox Love gift hampers, jewellery and handmade gifts by occasion, budget and availability.'],
    ['/customize', 'Request a personalised Unbox Love hamper. Share your occasion, budget and preferred delivery date.'],
    ['/finder', 'Find a thoughtful gift by occasion, recipient and budget with the Unbox Love gift finder.'],
    ['/contact', 'Contact Unbox Love for order support, delivery questions or help creating a custom gift.'],
    ['/about', 'Meet Unbox Love and discover our approach to personalised gifting across India.'],
    ['/policy/shipping', 'Check delivery coverage, shipping charges, preparation time and tracking for Unbox Love orders.'],
    ['/policy/refunds', 'Learn how to request a cancellation, report a delivery problem or follow up on a refund.'],
    ['/policy/privacy', 'Learn how Unbox Love handles account, order and gift enquiry information.'],
    ['/policy/terms', 'Read the terms for ordering, customising and receiving gifts from Unbox Love.'],
  ]);
  const parseHash = () => {
    const raw = location.hash.slice(1) || (sharedEntry() ? '/product/' + sharedSlug : '/');
    const [path, qs] = raw.split('?');
    return { path: path || '/', query: Object.fromEntries(new URLSearchParams(qs || '')) };
  };

  let token = 0;
  let current = null;
  let firstRender = true;
  let booting = true;

  function slowNotice() {
    const status = $app.querySelector(':scope > [role="status"]');
    if (!status) return;
    setTimeout(() => {
      if (status.isConnected) status.textContent = 'Still loading… Please check your connection if this continues.';
    }, 3500);
  }
  const showLoading = () => {
    $app.innerHTML = '<div class="container" style="min-height:30vh;padding:3rem 0;text-align:center" role="status">Loading Unbox Love…</div>';
    slowNotice();
  };

  // The public hero has no dependency on session, cart, favourites or stock.
  let stopHero;
  function startHome() {
    document.getElementById('splash')?.remove();
    $app.innerHTML = P.homeHero() + '<div id="home-pending" class="container" style="padding:3rem 0;text-align:center" role="status">Loading gifts…</div>';
    stopHero = UL.heroEffects?.($app.querySelector('.hero'));
    slowNotice();
    closeMobileNav();
    UL.drawer.close(true);
    window.scrollTo(0, 0);
  }

  function needsCatalogue(path, query) {
    const route = path.replace(/\/$/, '') || '/';
    return ['/', '/shop', '/customize', '/favourites'].includes(route) ||
      (route === '/finder' && query.show === 'ideas');
  }

  // Start independent public reads alongside the catalogue. Discard on navigation.
  function readRoute() {
    const { path, query } = parseHash();
    let request;
    if (path === '/shop' && (query.q || query.cat || query.occ || query.min || query.budget || query.inStock || (query.sort && query.sort !== 'featured'))) {
      request = UL.api.shopPage(query);
    } else if (/^\/product\/[^/]+\/?$/.test(path)) {
      try { request = UL.api.getProduct(decodeURIComponent(path.split('/')[2])); }
      catch (_) { return null; }
    }
    return request?.then(value => ({ value }), error => ({ error }));
  }

  async function render({ keepScroll = false, earlyRead = null, catalogueReady = null } = {}) {
    const my = ++token;
    const { path, query } = parseHash();
    const pending = path === '/' && $app.querySelector('#home-pending');
    // Initial markup and hashchange already provide a loading state.
    let params = {};
    let viewName = 'notFound';
    for (const r of ROUTES) {
      const m = r.re.exec(path);
      if (!m) continue;
      try {
        params = Object.fromEntries(r.keys.map((key, i) => [key, decodeURIComponent(m[i + 1])]));
        viewName = r.view;
      } catch (err) {
        // A truncated percent escape in a shared link should render the normal not-found page.
        if (!(err instanceof URIError)) throw err;
      }
      break;
    }
    current = { path, query, params, viewName };
    const ctx = { path, query, params, earlyRead, catalogueReady, heroReady: !!pending };
    let res;
    try {
      const scripts = [];
      if (!V[viewName] || viewName === 'favourites') scripts.push(loadScript('views-forms.js'));
      if (formViews.has(viewName)) scripts.push(loadScript('forms.js'));
      if (scripts.length) await Promise.all(scripts);
      if (my !== token) return;
      res = await Promise.resolve(V[viewName](ctx));
    } catch (err) {
      console.error(err);
      res = { title: 'Something went wrong — Unbox Love', html: `<div class="container" style="padding:3rem 0">${P.state({ error: true, emoji: '😿', title: 'Something went wrong', text: 'This page failed to load. Please try again.', actions: '<button class="btn btn-primary" type="button" data-action="reload-route">Try again</button>' })}</div>` };
    }
    if (my !== token) return; // a newer navigation won
    if (pending) pending.outerHTML = res.html;
    else {
      stopHero?.();
      $app.innerHTML = res.html;
      stopHero = path === '/' ? UL.heroEffects?.($app.querySelector('.hero'), true) : undefined;
    }
    if (viewName === 'cart' && clearingBox) updateClearButton();
    document.title = res.title;
    if (!sharedEntry()) {
      document.querySelectorAll('[data-gift-meta]').forEach(tag => tag.remove());
      if (description) description.content = pageSummaries.get(path) || storeSummary;
    } else if (!document.querySelector('[data-gift-meta]')) {
      document.head.append(...initialTags);
    }
    if (!keepScroll) { closeMobileNav(); UL.drawer.close(true); }
    UL.modal.isOpen() && path !== '/' && UL.modal.close();
    markNav(path, query);
    if (!$app.querySelector('h1')) {
      // status-only pages (not found, login required...) still get one level-1 heading
      const h = $app.querySelector('.state h3');
      if (h) { h.setAttribute('role', 'heading'); h.setAttribute('aria-level', '1'); }
    }
    UL.initReveal();
    if (res.mount) {
      try { res.mount($app, ctx); } catch (err) { console.error(err); }
    }
    if (!keepScroll && !pending) {
      window.scrollTo({ top: 0, behavior: 'instant' });
      // Move focus to <main> after in-app navigation (so screen readers announce the new page),
      // but not on the very first load, which would skip the header and skip link.
      if (viewName === 'shop' && query.focus) focusSearch();
      else if (!firstRender) $app.focus({ preventScroll: true });
    }
    firstRender = false;
  }

  const catalogueViews = new Set(['home', 'shop', 'product', 'favourites', 'finder']);
  let availabilityRefresh = null;
  async function refreshAvailability(force = false) {
    if (!current || !catalogueViews.has(current.viewName)) return false;
    if (current.viewName === 'finder' && current.query.show !== 'ideas') return false;
    if (!force && (document.hidden || UL.modal.isOpen() || UL.drawer.isOpen() ||
        document.activeElement?.matches('input, textarea, select, [contenteditable="true"]'))) return false;
    if (availabilityRefresh) return availabilityRefresh;
    const route = location.hash;
    const started = token;
    availabilityRefresh = (async () => {
      const previousRead = UL.catalogue.loadedAt;
      const ok = await UL.catalogue.refresh(force ? 0 : 5000);
      if (route !== location.hash || started !== token) return false;
      if (!ok) { UL.toast('Could not refresh availability. Please try again.', 'error'); return false; }
      if (!force && (document.hidden || UL.modal.isOpen() || UL.drawer.isOpen() ||
          document.activeElement?.matches('input, textarea, select, [contenteditable="true"]'))) return false;
      if (!force && previousRead === UL.catalogue.loadedAt) return true;
      await render({ keepScroll: true });
      return true;
    })().finally(() => { availabilityRefresh = null; });
    return availabilityRefresh;
  }

  UL.router = { refreshAvailability, refresh: () => render({ keepScroll: true }), go: (h) => { location.hash = h; } };

  /* ---------- header / footer ---------- */
  function renderLogo() {
    const b = UL.config.brand;
    const mark = b.logoSrc
      ? `<img class="logo-mark" src="${e(b.logoSrc)}" alt="" width="44" height="44">`
      : `<svg class="logo-mark" viewBox="0 0 44 44" aria-hidden="true"><circle cx="22" cy="22" r="21" fill="#FCE7EA" stroke="#F6C1CC" stroke-width="2"/><rect x="11" y="23" width="22" height="12" rx="2.5" fill="#F6C1CC"/><rect x="9" y="18" width="26" height="6" rx="2.5" fill="#D4607E"/><rect x="20" y="18" width="4" height="17" fill="#FFF8F1"/><path d="M22 18c-1-5-6-6-7-3.5s3 3.5 7 3.5zM22 18c1-5 6-6 7-3.5s-3 3.5-7 3.5z" fill="#8C2F4B"/></svg>`;
    document.getElementById('logo-link').removeAttribute('aria-label');
    document.getElementById('logo-link').innerHTML = `${mark}<span class="logo-text"><span class="logo-name">Unbox <b>Love</b></span> <span class="logo-tag">${e(b.tagline)}</span></span><span class="sr"> — home</span>`;
  }

  function renderAnnounce() {
    const items = [`📦 ${UL.config.shipping.coverage} delivery`, '🎁 Hampers made with love & a little chaos', '💌 Customised · cute · unforgettable', `🎀 ${UL.config.brand.bioLine}`];
    const track = document.getElementById('announce-track');
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    function syncMotion() {
      track.tabIndex = motion.matches ? 0 : -1;
      track.scrollLeft = 0;
    }
    syncMotion();
    motion.addEventListener?.('change', syncMotion);
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'announce-toggle';
    function pause(paused) {
      track.style.animationPlayState = paused ? 'paused' : '';
      toggle.textContent = paused ? '▶' : 'Ⅱ';
      toggle.setAttribute('aria-label', paused ? 'Resume announcements' : 'Pause announcements');
    }
    pause(false);
    toggle.addEventListener('click', () => pause(track.style.animationPlayState !== 'paused'));
    track.after(toggle);
    const html = items.map((t) => `<span>${e(t)}</span>`).join('');
    track.innerHTML = html + `<span aria-hidden="true" style="display:contents">${html}</span>`;
  }

  function renderFooter() {
    const b = UL.config.brand;
    document.getElementById('footer').innerHTML = `<div class="container">
      <div class="footer-grid">
        <div class="footer-brand"><h3>Unbox Love</h3><p class="script">${e(b.tagline)}</p><p>Gift hampers &amp; jewellery, made with love and a little chaos. ${e(UL.config.shipping.coverage)} delivery.</p>
          <a href="${e(b.instagramUrl)}" target="_blank" rel="noopener noreferrer">${UL.icon('insta')} @${e(b.instagramHandle)}</a></div>
        <div><h3>Shop</h3><ul><li><a href="#/shop">All gifts</a></li>${UL.db.categories.filter((c) => c.visible).map((c) => `<li><a href="#/shop?cat=${e(c.slug)}">${e(c.name)}</a></li>`).join('')}</ul></div>
        <div><h3>Help</h3><ul><li><a href="#/customize">Customise a hamper</a></li><li><a href="#/track">Track order</a></li><li><a href="#/account">My account</a></li><li><a href="#/contact">Contact</a></li><li><a href="#/about">Our story</a></li></ul></div>
        <div><h3>Policies</h3><ul><li><a href="#/policy/shipping">Shipping</a></li><li><a href="#/policy/refunds">Cancellation, returns &amp; refunds</a></li><li><a href="#/policy/privacy">Privacy</a></li><li><a href="#/policy/terms">Terms</a></li></ul></div>
      </div>
      <div class="footer-bottom"><span>© ${new Date().getFullYear()} Unbox Love</span></div>
    </div>`;
  }

  function updateChrome() {
    const n = UL.cart.count();
    const badge = document.getElementById('cart-count');
    const pending = pendingQuantity();
    badge.textContent = pending ? String(n + pending) + '…' : n ? String(n) : '';
    const saving = pending ? ', adding ' + pending : '';
    document.getElementById('cart-btn').setAttribute('aria-label', `Open your gift box (${n} item${n === 1 ? '' : 's'}${saving})`);
    const u = UL.auth.user();
    document.getElementById('account-link').setAttribute('aria-label', u ? `Account — ${u.name}` : 'Log in or register');
    document.getElementById('account-link-m').textContent = u ? `My account (${u.name})` : 'Login / Register';
  }

  function markNav(path, query) {
    document.querySelectorAll('.nav a').forEach((a) => a.removeAttribute('aria-current'));
    let key = '';
    if (path === '/shop') key = query.cat === 'gift-hampers' ? 'hampers' : query.cat === 'jewellery' ? 'jewellery' : 'shop';
    else if (path === '/finder' || path.startsWith('/product')) key = 'shop';
    else if (path === '/customize') key = 'customize';
    else if (path === '/about') key = 'about';
    else if (path === '/contact') key = 'contact';
    document.querySelectorAll('#mobile-nav a').forEach(link => {
      if (link.hash === location.hash) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    const a = document.querySelector(`.nav a[data-nav="${key}"]`);
    if (a) a.setAttribute('aria-current', 'page');
  }

  /* ---------- mobile nav ---------- */
  function focusSearch() {
    const input = $app.querySelector('#shop-search');
    input?.focus({ preventScroll: true });
    input?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  }

  const mobileNav = document.getElementById('mobile-nav');
  const burger = document.getElementById('burger');
  function sizeNav() {
    if (!mobileNav.classList.contains('open')) return;
    if (!burger.offsetWidth) return closeMobileNav();
    const bottom = document.getElementById('header').getBoundingClientRect().bottom;
    mobileNav.style.maxHeight = Math.max(0, window.innerHeight - bottom) + 'px';
  }
  window.addEventListener('resize', sizeNav);
  let navFrame = 0;
  window.addEventListener('scroll', () => {
    if (!navFrame && mobileNav.classList.contains('open')) {
      navFrame = requestAnimationFrame(() => { navFrame = 0; sizeNav(); });
    }
  }, { passive: true });
  document.addEventListener('focusin', ev => {
    if (!mobileNav.contains(ev.target) && ev.target !== burger) closeMobileNav();
  });

  function closeMobileNav() {
    if (!mobileNav.classList.contains('open')) return;
    mobileNav.classList.remove('open');
    burger.setAttribute('aria-expanded', 'false');
    burger.setAttribute('aria-label', 'Open menu');
    burger.innerHTML = UL.icon('menu');
  }

  /* ---------- cart drawer ---------- */
  function captureCartFocus(container) {
    const active = document.activeElement;
    if (!container.contains(active) || !active.dataset.key) return () => {};
    const { key, action } = active.dataset;
    return () => {
      const buttons = [...container.querySelectorAll('button[data-key]')];
      const same = buttons.find(b => b.dataset.key === key && b.dataset.action === action);
      // At a limit, keep focus on the quantity so another Enter cannot reverse it.
      const target = (same?.disabled ? same.closest('.qty')?.querySelector('output') : same)
        || container.querySelector('.line h3 a, a[href]:not([tabindex="-1"])')
        || document.querySelector('.drawer-head button');
      target?.focus({ preventScroll: true });
    };
  }

  let drawerFocus = null;
  UL.drawer = {
    isOpen: () => !!document.getElementById('drawer-root').firstChild,
    open() {
      const root = document.getElementById('drawer-root');
      if (root.firstChild) return;
      drawerFocus = document.activeElement;
      root.innerHTML = `<div class="drawer-backdrop" data-action="drawer-close"></div>
        <aside class="drawer" role="dialog" aria-modal="true" aria-label="Your gift box">
          <div class="drawer-head"><h2>Your gift box 🎁</h2><button class="icon-btn" type="button" data-action="drawer-close" aria-label="Close cart">${UL.icon('close')}</button></div>
          <div id="drawer-content" style="display:contents">${drawerBody()}</div>
        </aside>`;
      UL.syncDialogs();
      root.querySelector('.drawer-head button').focus();
    },
    render() {
      const c = document.getElementById('drawer-content');
      if (!c) return;
      const scroll = c.querySelector('.drawer-body')?.scrollTop || 0;
      const focus = captureCartFocus(c);
      c.innerHTML = drawerBody();
      c.querySelector('.drawer-body').scrollTop = scroll;
      focus();
    },
    close(silent) {
      const root = document.getElementById('drawer-root');
      if (!root.firstChild) return;
      root.innerHTML = '';
      UL.syncDialogs();
      if (!silent && drawerFocus && drawerFocus.focus) drawerFocus.focus();
    },
  };

  /* ---------- actions ---------- */
  function updatePurchase(step) {
    const detail = $app.querySelector('[data-pdp]');
    if (detail) P.syncPurchase(detail, UL.productById(detail.dataset.id), step);
  }

  const pendingAdds = new Map();
  function pendingQuantity() {
    let qty = 0;
    for (const entry of pendingAdds.values()) qty += entry.qty;
    return qty;
  }
  function drawerBody() {
    if (!pendingAdds.size) return P.drawerBody();
    const items = [...pendingAdds.values()].map(item =>
      `<p>${item.qty} × ${e(item.name)}</p>`).join('');
    const saved = UL.cart.lines().map(line =>
      `<p>${line.qty} × ${e(line.product.name)}</p>`).join('');
    // Keep checkout and quantity controls out of reach until prices are confirmed.
    return `<div class="drawer-body" role="status"><strong>Saving to your box…</strong>${items}${saved ? '<strong>Already in your box</strong>' + saved : ''}</div>`;
  }
  let clearingBox = false;
  // Each successful removal replaces the cart markup, including this button.
  function updateClearButton() {
    const button = $app.querySelector('[data-action="clear-cart"]');
    if (!button) return;
    button.disabled = clearingBox;
    button.textContent = clearingBox ? 'Emptying your box…' : 'Empty the box';
  }
  const actions = {
    'quick-look'(el) { void P.quickLook(el); },
    'clear-recent'(el) {
      UL.discovery.clear();
      el.closest('.recent-gifts').remove();
      UL.toast('Recently viewed gifts cleared.', 'info');
      $app.focus({ preventScroll: true });
    },
    async add(el) {
      if (el.disabled) return;
      const id = el.dataset.id;
      const p = UL.productById(id);
      let qty = 1;
      if (el.dataset.from === 'pdp') qty = Number(el.closest('[data-pdp]').querySelector('#pdp-qty').textContent) || 1;
      if (!UL.auth.user()) { UL.toast('Please log in to add items to your box.', 'info'); location.hash = '#/login?next=cart'; return; }
      const pendingKey = UL.auth.user().id + '/' + id;
      if (pendingAdds.has(pendingKey)) {
        UL.toast('Already adding this gift to your box.', 'info');
        return;
      }
      const entry = { qty, name: p?.name || 'Gift' };
      pendingAdds.set(pendingKey, entry);
      updateChrome();
      // Optional motion must never interrupt the write on older browsers.
      if (typeof el.animate === 'function') UL.flyToCart(el);
      document.querySelector('.toast-add-error')?.remove();
      document.querySelector('.toast-added')?.remove();
      const label = el.textContent;
      el.disabled = true;
      el.setAttribute('aria-busy', 'true');
      if (el.dataset.from === 'pdp') updatePurchase();
      el.textContent = 'Saving…';
      const slowAdd = setTimeout(() => {
        if (el.isConnected) el.textContent = 'Still saving…';
      }, 1500);
      let res;
      try {
        res = await UL.cart.add(id, qty, { silent: true });
      } catch {
        res = { ok: false, reason: 'Could not confirm this gift. Check your box before retrying.' };
      } finally {
        clearTimeout(slowAdd);
        if (pendingAdds.get(pendingKey) === entry) {
          pendingAdds.delete(pendingKey);
          if (res?.ok || res?.status === 401) UL.emit('cart');
          else { updateChrome(); UL.drawer.render(); }
        }
        el.textContent = label;
        el.removeAttribute('aria-busy');
        el.disabled = false;
        if (el.isConnected && el.dataset.from === 'pdp') updatePurchase();
      }
      if (res.stale) return;
      if (!res.ok) {
        UL.toast(res.reason, 'error')?.classList.add('toast-add-error');
        if (res.code === 'insufficient_stock' || res.code === 'product_unavailable') {
          try { await UL.api.getProduct(id); } catch (_) { /* catalogue refresh retries */ }
          await refreshAvailability(true);
        }
        return;
      }
      UL.toast(`Added ${qty} × ${p ? p.name : 'item'}`, 'added', 5000);
      if (!el.isConnected) return;
      if (el.closest('.quick-look')) UL.modal.close();
    },
    async wish(el) {
      const user = UL.auth.user();

      if (!user) {
        UL.toast('Please sign in to save favourites');
        location.hash = '#/login?next=favourites';
        return;
      }

      if (user.role !== 'customer') {
        UL.toast('Customer account required', 'error');
        return;
      }

      el.disabled = true;

      try {
        const r = await UL.wish.toggle(el.dataset.id);

        if (r.stale) return;

        if (!r.ok) {
          UL.toast(r.reason, 'error');
          return;
        }

        UL.toast(r.on ? 'Saved to favourites' : 'Removed from favourites');
        if (current?.viewName === 'favourites') {
          const buttons = () => [...$app.querySelectorAll('[data-action="wish"]')];
          const index = buttons().indexOf(el);
          await UL.router.refresh();
          if (current?.viewName === 'favourites') {
            const remaining = buttons();
            (remaining[Math.min(index, remaining.length - 1)] || $app.querySelector('.state a'))?.focus({ preventScroll: true });
          }
        } else {
          // A product can appear in multiple sections on the same page.
          $app.querySelectorAll('button.wish').forEach(button => {
            if (button.dataset.id !== el.dataset.id) return;
            button.classList.toggle('on', r.on);
            button.setAttribute('aria-pressed', String(r.on));
            button.setAttribute('aria-label', `${r.on ? 'Remove' : 'Save'} ${button.dataset.productName} ${r.on ? 'from' : 'to'} favourites`);
          });
        }
      } finally {
        el.disabled = false;
      }
    },
    async 'qty-inc'(el) { const r = await UL.cart.adjustQty(el.dataset.key, +1); if (!r.ok) UL.toast(r.reason, 'error'); },
    async 'qty-dec'(el) { const r = await UL.cart.adjustQty(el.dataset.key, -1); if (!r.ok) UL.toast(r.reason, 'error'); },
    async remove(el) { const r = await UL.cart.remove(el.dataset.key); UL.toast(r.ok ? 'Removed from your box' : r.reason, r.ok ? 'info' : 'error'); },
    'clear-cart'(el) {
      if (clearingBox || UL.modal.isOpen()) return;
      const owner = UL.auth.user()?.id;
      const count = UL.cart.lines().reduce((sum, line) => sum + line.qty, 0);
      if (!owner || !count) return;
      el.focus({ preventScroll: true });
      UL.modal.open(P.confirmEmptyBox(count), 'Empty your gift box?');
      const confirm = document.querySelector('[data-empty-confirm]');
      confirm.closest('.modal').setAttribute('aria-describedby', 'empty-details');
      confirm.onclick = async () => {
        UL.modal.close();
        if (!el.isConnected || owner !== UL.auth.user()?.id || parseHash().path !== '/cart') {
          UL.toast('Your box changed. Review it before trying again.', 'info');
          return;
        }
        clearingBox = true;
        updateClearButton();
        let result;
        try {
          result = await UL.cart.clear();
        } finally {
          clearingBox = false;
          updateClearButton();
        }
        if (owner !== UL.auth.user()?.id || parseHash().path !== '/cart') return;
        const empty = result.ok && !UL.cart.lines().length;
        UL.toast(empty ? 'Your box is empty' : result.reason || 'Review the remaining gifts in your box.', empty ? 'info' : 'error');
        if (document.activeElement === document.body || document.activeElement === el) {
          $app.querySelector(empty ? '.state a' : '[data-action="clear-cart"]')?.focus();
        }
      };
    },
    async 'share-gift'(el) {
      const url = el.closest('.gift-share').querySelector('input').value;
      try {
        await navigator.share({title:document.title, url});
      } catch (err) {
        if (err.name !== 'AbortError') UL.toast('Sharing unavailable. Choose Copy link instead.', 'info');
      }
    },
    async 'copy-gift'(el) {
      const input = el.closest('.gift-share').querySelector('input');
      try {
        await navigator.clipboard.writeText(input.value);
        UL.toast('Gift link copied', 'info');
      } catch {
        input.hidden = false;
        input.focus();
        input.select();
        UL.toast('Select Copy to save this gift link.', 'info');
      }
    },
    async 'copy-number'(el) {
      const label = el.dataset.tracking ? 'Tracking number' : 'Order number';
      try {
        await navigator.clipboard.writeText(el.dataset.number);
        UL.toast(label + ' copied', 'info');
      } catch {
        const range = document.createRange();
        el.textContent = el.dataset.number;
        range.selectNodeContents(el);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        UL.toast('Select Copy to save the ' + label.toLowerCase() + '.', 'info');
      }
    },
    async 'refresh-order'(el) {
      if (el.disabled) return;
      el.disabled = true;
      el.textContent = 'Checking…';
      await UL.router.refresh();
      $app.querySelector('[data-action="refresh-order"]')?.focus({ preventScroll: true });
    },
    async 'retry-favourites'(el) {
      if (el.disabled) return;
      el.disabled = true;
      await UL.wish.load();
      if (el.isConnected) await UL.router.refresh();
    },
    async 'pay-order'(el) { await UL.payOrder(el); },
    async 'copy-enquiry'() {
      const reference = document.getElementById('enquiry-reference');
      if (!reference) return;
      try {
        await navigator.clipboard.writeText(reference.textContent);
        UL.toast('Reference copied');
      } catch {
        const range = document.createRange();
        range.selectNodeContents(reference);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        UL.toast('Use Copy to save the selected reference.', 'info');
      }
    },
    'pdp-inc'() { updatePurchase(1); },
    'pdp-dec'() { updatePurchase(-1); },
    'drawer-open'() { UL.drawer.open(); },
    'drawer-close'() { UL.drawer.close(); },
    'menu-toggle'() {
      if (mobileNav.classList.contains('open')) return closeMobileNav();
      const { path, query } = parseHash();
      markNav(path, query);
      // A tall announcement or enlarged preview notice can leave no room for links.
      const header = document.getElementById('header');
      if (window.innerHeight - header.getBoundingClientRect().bottom < 160) {
        header.scrollIntoView({ block: 'start', behavior: 'instant' });
      }
      mobileNav.classList.add('open');
      mobileNav.scrollTop = 0;
      burger.setAttribute('aria-expanded', 'true');
      burger.setAttribute('aria-label', 'Close menu');
      burger.innerHTML = UL.icon('close');
      sizeNav();
    },
    'dismiss-note'() { document.getElementById('preview-note').hidden = true; try { sessionStorage.setItem('ul_note', '1'); } catch (er) { /* ignore */ } },
    'modal-close'() { UL.modal.close(); },
    skip(el, ev) { ev.preventDefault(); $app.focus(); $app.scrollIntoView({ block: 'start' }); },
    'scroll-top'() { window.scrollTo({ top: 0, behavior: UL.reduceMotion() ? 'auto' : 'smooth' }); },
    'reload-route'() { render(); },
    async 'retry-cart'(el) {
      if (el.disabled) return;
      el.disabled = true;
      el.textContent = 'Loading…';
      try { await UL.cart.load(); }
      finally { el.disabled = false; el.textContent = 'Try again'; }
    },
    'otp-resend'(el) { if (!el.disabled) UL.forms.resendOtp(el.form); },
    'otp-back'(el) { if (!el.disabled) render(); },
    async 'refresh-session'(el) {
      el.disabled = true;
      try {
        await UL.auth.load();
        if (UL.auth.loadError) { UL.toast(UL.auth.loadError, 'error'); return; }
        // Rebuild account counts and cart from the newly confirmed session.
        UL.emit('auth');
      } finally { el.disabled = false; }
    },
    async logout(el) {
      if (el.disabled) return;
      el.disabled = true;
      el.textContent = 'Logging out…';
      const result = await UL.auth.signOut();
      if (!result.ok) {
        UL.toast(result.error.message, 'error');
        if (parseHash().path !== '/account') location.hash = '#/account';
        return;
      }
      UL.toast('Logged out', 'info');
      location.hash = '#/';
    },
  };

  document.addEventListener('click', (ev) => {
    if (!burger.contains(ev.target)) closeMobileNav();
    // Keep real product URLs for copy, new tabs and crawlers. Ordinary clicks use the fast store router.
    const gift = ev.target.closest('a[data-gift-link]');
    if (gift && !ev.defaultPrevented && ev.button === 0 && !ev.ctrlKey && !ev.metaKey &&
        !ev.altKey && !ev.shiftKey && gift.origin === location.origin && gift.pathname.startsWith('/gifts/')) {
      ev.preventDefault();
      location.hash = '#/product/' + gift.pathname.slice('/gifts/'.length);
      return;
    }
    if (ev.target.closest('a[href="#/shop?focus=1"]') && $app.querySelector('#shop-search') &&
        !ev.ctrlKey && !ev.metaKey && !ev.shiftKey && !ev.altKey) {
      ev.preventDefault();
      focusSearch();
      return;
    }
    if (ev.target.classList && ev.target.classList.contains('modal-backdrop')) return UL.modal.close();
    const el = ev.target.closest('[data-action]');
    if (!el) return;
    const fn = actions[el.dataset.action];
    if (fn) fn(el, ev);
  });

  document.addEventListener('submit', (ev) => {
    const f = ev.target.closest('form[data-form]');
    if (!f) return;
    ev.preventDefault();
    const h = UL.forms?.[f.dataset.form];
    if (h) h(f);
  });

  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      if (UL.modal.isOpen()) UL.modal.close();
      else if (UL.drawer.isOpen()) UL.drawer.close();
      else if (mobileNav.classList.contains('open')) { closeMobileNav(); burger.focus(); }
    }
    if (ev.key === 'Tab') {
      const box = UL.modal.isOpen() ? document.querySelector('.modal') : UL.drawer.isOpen() ? document.querySelector('.drawer') : null;
      if (!box) return;
      const f = [...box.querySelectorAll('a[href],button,input,select,textarea,[tabindex]')]
        .filter(n => n.tabIndex >= 0 && !n.matches(':disabled') && !n.closest('[inert]') &&
          n.getClientRects().length && getComputedStyle(n).visibility === 'visible');
      if (!f.length) { ev.preventDefault(); return; }
      const index = f.indexOf(document.activeElement);
      if (index === -1 || (ev.shiftKey ? index === 0 : index === f.length - 1)) {
        ev.preventDefault();
        f[ev.shiftKey ? f.length - 1 : 0].focus();
      }
    }
  });

  /* ---------- state change reactions ---------- */
  UL.on('cart', () => {
    updateChrome();
    updatePurchase();
    UL.drawer.render();
    if (!booting && current && current.viewName === 'cart') {
      const focus = captureCartFocus($app);
      UL.router.refresh().then(focus);
    } else if (!booting && current?.viewName === 'checkout' && parseHash().path === '/checkout') {
      UL.checkout?.refresh($app);
    }
  });
  UL.on('auth', async () => {
    pendingAdds.clear();
    document.querySelector('.toast-added')?.remove();
    UL.cart.reset({ silent: true });
    const route = location.hash;
    const loading = Promise.allSettled([UL.wish.load(), UL.cart.load({ silent: true })]);
    UL.auth.ready = loading; // wait for this customer's cart before returning to checkout
    updateChrome();
    UL.drawer.render();
    await loading;
    updateChrome();
    UL.drawer.render();
    const path = parseHash().path;
    // Login/register handlers own their navigation; never replace an in-flight form.
    if (!booting && route === location.hash && path !== '/login' && path !== '/register') {
      await UL.router.refresh();
    }
  });
  UL.on('catalogue', () => { renderFooter(); });

  // Leave the clean product address intact on entry and on browser Back.
  // Later routes must never reuse another gift's link on refresh or sharing.
  function normaliseGiftNavigation() {
    if (sharedSlug && location.hash && location.pathname.startsWith('/gifts/')) {
      history.replaceState(history.state, '', '/preview/index.html' + location.hash);
    }
  }
  normaliseGiftNavigation();
  let previousPath = location.pathname;
  window.addEventListener('hashchange', navigate);
  // History traversal across different pathnames does not fire hashchange.
  if (sharedSlug) window.addEventListener('popstate', () => {
    if (location.pathname !== previousPath) void navigate();
  });
  async function navigate() {
    stopHero?.();
    stopHero = undefined;
    normaliseGiftNavigation();
    previousPath = location.pathname;
    document.querySelector('.toast-added')?.remove();
    if (document.querySelector('#modal-root .photo-viewer, #modal-root .quick-look')) UL.modal.close();
    const route = location.hash;
    const { path, query } = parseHash();
    const navigation = ++token; // prevent an earlier async view from overwriting the new route
    current = null;
    if (path === '/') {
      startHome();
      if (!firstRender) $app.focus({ preventScroll: true });
    } else {
      closeMobileNav();
      UL.drawer.close(true);
      showLoading();
    }
    if (booting) return; // boot renders the latest hash when its reads finish
    document.getElementById('splash')?.remove();
    let earlyRead, catalogueReady;
    try {
      if (needsCatalogue(path, query) || path.startsWith('/product/')) {
        // The product endpoint always checks this item's price and stock. Only
        // recommendations need the full catalogue, which can span many pages.
        const product = path.startsWith('/product/');
        catalogueReady = UL.catalogue.refresh(product && !UL.catalogue.refreshError ? 60000 : 5000);
        earlyRead = readRoute();
        if (!product) await Promise.all([
          catalogueReady,
          path === '/favourites' && !UL.wish.busy ? UL.wish.load() : undefined,
        ]);
      }
      if (path === '/cart' || path === '/checkout') {
        const result = await UL.cart.load({ silent: true });
        if (!result.ok && !result.stale && route === location.hash) UL.toast(result.reason, 'error');
        updateChrome(); UL.drawer.render();
      }
    } catch (_) {
      if (route === location.hash) UL.toast('Could not refresh this page. Please try again.', 'error');
    } finally {
      if (navigation === token && route === location.hash) await render({ earlyRead, catalogueReady });
    }
  }
  window.addEventListener('focus', () => { void refreshAvailability(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void refreshAvailability(); });

  /* ---------- boot ---------- */
  function initSplash() {
    const s = document.getElementById('splash');
    let skip = sharedSlug || matchMedia('(max-width: 860px)').matches || parseHash().path === '/' || /nosplash/.test(location.search) || UL.reduceMotion();
    try { if (sessionStorage.getItem('ul_splash')) skip = true; sessionStorage.setItem('ul_splash', '1'); } catch (er) { /* ignore */ }
    if (skip) { s.remove(); return; }
    document.getElementById('splash-art').innerHTML = P.brandArt();
    setTimeout(() => s.remove(), 2200);
  }

  try { document.getElementById('preview-note').hidden = !!sessionStorage.getItem('ul_note'); } catch (er) { document.getElementById('preview-note').hidden = false; }
  renderLogo();
  renderAnnounce();
  renderFooter();
  initSplash();
  if (parseHash().path === '/') startHome();
  else if (!sharedSlug) slowNotice();
  (async () => {
    // Public catalogue reads do not depend on the customer session.
    const initialRoute = location.hash;
    const catalogueReady = UL.catalogue.initialRead || Promise.resolve().then(() => UL.catalogue.load()).catch(() => false);
    const earlyRead = readRoute();
    try {
      await (UL.auth.initialRead || UL.auth.load());
    } catch (_) {
      UL.auth.loadError = 'Could not check your session. Please try again.';
    }
    await Promise.allSettled([UL.cart.load({ silent: true }), UL.wish.load()]);
    updateChrome();
    booting = false;
    // Let navigation take over while a slow catalogue fills in. Only wait for
    // views that use the full list on entry, including empty-box suggestions.
    const navigation = token;
    const { path, query } = parseHash();
    if (needsCatalogue(path, query) || path === '/cart') await catalogueReady;
    if (navigation !== token) return;
    await render({ earlyRead: initialRoute === location.hash ? earlyRead : null, catalogueReady });
    document.getElementById('splash')?.remove();
  })().catch(() => {
    booting = false;
    document.getElementById('splash')?.remove();
    $app.innerHTML = '<div class="container" style="padding:3rem 0"><p>Could not load the store.</p><button class="btn btn-primary" data-action="reload-route" type="button">Try again</button></div>';
  });
})();

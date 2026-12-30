/*
 * Cart and favourites (REAL, server-side).
 *
 * The cart lives in the backend, one per signed-in customer:
 *   GET    /api/cart                     -> CartView
 *   POST   /api/cart/items               { productId, quantity }   (adds)
 *   PATCH  /api/cart/items/:productId    { quantity }              (sets)
 *   DELETE /api/cart/items/:productId
 * There is no "empty the whole cart" endpoint, so clear() removes the lines one by one.
 *
 * This module keeps the last CartView from the server in memory purely for rendering. Prices, line
 * totals, shipping and the order total are always the server's numbers. Nothing is stored in the
 * browser, and a signed-out visitor has no cart (add-to-cart asks them to log in first).
 *
 * The backend cart records productId + quantity only: product options (variants) are not stored.
 */
(function () {
  const UL = window.UL;
  const LS = UL.LS;
  const KEYS = UL.KEYS;

  let view = null; // CartView | null
  let account = null;
  let readFailed = false;
  let generation = 0;
  let queue = Promise.resolve();
  const customer = () => { const u = UL.auth.user(); return u && u.role === 'customer' ? u.id : null; };
  const syncAccount = () => {
    const id = customer();
    if (id !== account) { account = id; generation++; view = null; readFailed = false; queue = Promise.resolve(); }
    return id;
  };
  const valid = (id, gen) => syncAccount() === id && generation === gen;
  const stale = () => ({ ok: false, stale: true, reason: 'Cart changed. Please try again.' });

  const apply = (data) => { if (data && Array.isArray(data.lines)) { view = data; return true; } return false; };

  /** Fills in name/image/slug for cart lines from the server's own line data. */
  const productFor = (l) => {
    const cached = UL.productById(l.productId);
    if (cached) return { ...cached, name: l.name || cached.name, slug: l.slug || cached.slug, stock: l.stock };
    return {
      _id: l.productId, slug: l.slug, name: l.name, stock: l.stock, pricePaise: l.unitPricePaise, categorySlug: '',
      images: l.image && l.image.url ? [{ url: l.image.url, alt: l.image.alt || l.name }] : [], art: { kind: 'hamper' }, variants: [], occasions: [], status: 'published',
    };
  };

  const perform = (request, silent = false, reading = false) => {
    const id = syncAccount(), gen = generation;
    if (!id) return Promise.resolve({ ok: false, needsLogin: true, reason: 'Please log in to use your box.' });
    const task = queue.then(async () => {
      if (!valid(id, gen)) return stale();
      const r = await request();
      if (!valid(id, gen)) return stale();
      if (r.stale) return r;
      if (r.ok && apply(r.data)) {
        readFailed = false;
        if (!silent) UL.emit('cart');
        return { ok: true };
      }
      if (r.status === 401) view = null;
      if (reading || r.status === 401) {
        readFailed = true;
        if (!silent) UL.emit('cart');
      }
      return { ok: false, status: r.status, code: r.error?.code, reason: r.error?.message || 'Could not refresh your box.' };
    });
    queue = task.catch(() => {});
    return task;
  };

  UL.cart = {
    readFailed() { syncAccount(); return readFailed; },
    async load({ silent = false } = {}) {
      if (!syncAccount()) { if (!silent) UL.emit('cart'); return { ok: true }; }
      return perform(() => UL.net.get('/api/cart'), silent, true);
    },
    reset({ silent = false } = {}) {
      generation++; view = null; readFailed = false; account = customer(); queue = Promise.resolve();
      if (!silent) UL.emit('cart');
    },
    async add(productId, qty = 1, { silent = false } = {}) {
      qty = Math.max(1, Math.floor(Number(qty) || 1));
      const start = performance.now();
      let sent;
      const result = await perform(() => {
        sent = performance.now();
        return UL.net.post('/api/cart/items', { productId, quantity: qty });
      }, silent);
      // Keep only the last pair of anonymous timings in this tab's Performance panel.
      if (sent !== undefined && !result.stale) {
        try {
          performance.clearMeasures('cart-queue');
          performance.clearMeasures('cart-add');
          performance.measure('cart-queue', { start, end: sent });
          performance.measure('cart-add', { start });
        } catch { /* Older browsers may not support numeric marks. */ }
      }
      return result;
    },
    // Resolve each tap against the latest server reply, inside the account queue.
    async adjustQty(productId, delta) {
      return perform(() => {
        const line = view?.lines.find(l => l.productId === productId);
        if (!line || line.issue === 'unavailable') return stale();
        const quantity = line.quantity + delta;
        if (quantity < 1 || (delta > 0 && quantity > Math.min(line.stock ?? Infinity, UL.config.maxQtyPerLine))) {
          // The previous queued tap has already reached the limit.
          return { ok: true, data: view };
        }
        return UL.net.patch('/api/cart/items/' + encodeURIComponent(productId), { quantity });
      });
    },
    async setQty(productId, qty) {
      qty = Math.floor(Number(qty) || 0);
      if (qty <= 0) return this.remove(productId);
      return perform(() => UL.net.patch('/api/cart/items/' + encodeURIComponent(productId), { quantity: qty }));
    },
    async remove(productId) { return perform(() => UL.net.del('/api/cart/items/' + encodeURIComponent(productId))); },
    async clear() {
      const id = syncAccount(), gen = generation;
      let last = { ok: true };
      for (const l of (view ? view.lines.slice() : [])) {
        if (!valid(id, gen)) return stale();
        last = await this.remove(l.productId); if (!last.ok) break;
      }
      return last;
    },

    qtyOf(productId) { syncAccount(); const l = view && view.lines.find((x) => x.productId === productId); return l ? l.quantity : 0; },
    count() { syncAccount(); return view ? view.lines.reduce((n, l) => n + (l.issue === 'unavailable' ? 0 : l.quantity), 0) : 0; },

    /** Server lines in the shape the cart views render. */
    lines() {
      syncAccount();
      return (view ? view.lines : []).map((l) => ({
        key: l.productId, productId: l.productId, variant: {}, qty: l.quantity,
        product: productFor(l), unitPaise: l.unitPricePaise, linePaise: l.lineTotalPaise, issue: l.issue, stock: l.stock,
      }));
    },
    /** Server totals. Nothing is calculated in the browser. */
    totals() {
      syncAccount();
      return view
        ? { subtotalPaise: view.subtotalPaise, shippingPaise: view.shippingPaise, totalPaise: view.totalPaise, canCheckout: !!view.canCheckout }
        : { subtotalPaise: 0, shippingPaise: 0, totalPaise: 0, canCheckout: false };
    },
  };

  /* ---------- favourites: authenticated customer account ---------- */
  let wishVersion = 0;

  UL.wish = {
    ids: [],
    ready: false,
    busy: false,
    error: null,

    has(id) {
      return this.ids.includes(id);
    },

    async load() {
      const version = ++wishVersion;
      const user = UL.auth.user();

      this.ids = [];
      this.ready = false;
      this.busy = false;
      this.error = null;

      if (!user || user.role !== 'customer') {
        return false;
      }

      const r = await UL.net.get('/api/favourites');

      if (version !== wishVersion ||
          UL.auth.user()?.id !== user.id) {
        return false;
      }

      if (!r.ok || !Array.isArray(r.data?.ids)) {
        this.error = 'Could not load your favourites.';
        return false;
      }

      this.ids = r.data.ids;
      this.ready = true;
      return true;
    },

    async toggle(id) {
      const user = UL.auth.user();

      if (!user || user.role !== 'customer') {
        return { ok: false, reason: 'Please sign in as a customer.' };
      }

      if (this.busy || !this.ready) {
        return { ok: false, reason: 'Favourites are not ready. Please try again.' };
      }

      const version = wishVersion;
      this.busy = true;

      try {
        const r = this.has(id)
          ? await UL.net.del('/api/favourites/' + encodeURIComponent(id))
          : await UL.net.post('/api/favourites', { productId: id });

        if (version !== wishVersion ||
            UL.auth.user()?.id !== user.id) {
          return { ok: false, stale: true };
        }

        if (!r.ok || !Array.isArray(r.data?.ids)) {
          return {
            ok: false,
            reason: r.error?.message || 'Could not update favourites.',
          };
        }

        this.ids = r.data.ids;

        return { ok: true, on: this.has(id) };
      } finally {
        if (version === wishVersion) this.busy = false;
      }
    },
  };
})();

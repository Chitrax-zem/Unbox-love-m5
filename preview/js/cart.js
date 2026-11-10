/*
 * Cart (REAL, server-side) + wishlist (this browser only).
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

  const done = (r) => {
    if (r.ok) { apply(r.data); UL.emit('cart'); return { ok: true }; }
    return { ok: false, status: r.status, code: r.error.code, reason: r.error.message };
  };

  UL.cart = {
    /** Loads the signed-in customer's cart from the server (or empties the local view when signed out). */
    async load() {
      if (!UL.auth.user()) { view = null; UL.emit('cart'); return { ok: true }; }
      const r = await UL.net.get('/api/cart');
      if (r.ok) { apply(r.data); UL.emit('cart'); return { ok: true }; }
      if (r.status === 401) { view = null; UL.emit('cart'); }
      return { ok: false, reason: r.error.message };
    },
    reset() { view = null; UL.emit('cart'); },

    async add(productId, qty = 1) {
      if (!UL.auth.user()) return { ok: false, needsLogin: true, reason: 'Please log in to add items to your box.' };
      qty = Math.max(1, Math.floor(Number(qty) || 1));
      return done(await UL.net.post('/api/cart/items', { productId, quantity: qty }));
    },
    async setQty(productId, qty) {
      qty = Math.floor(Number(qty) || 0);
      if (qty <= 0) return this.remove(productId);
      return done(await UL.net.patch('/api/cart/items/' + encodeURIComponent(productId), { quantity: qty }));
    },
    async remove(productId) { return done(await UL.net.del('/api/cart/items/' + encodeURIComponent(productId))); },
    async clear() {
      let last = { ok: true };
      for (const l of (view ? view.lines.slice() : [])) { last = await this.remove(l.productId); if (!last.ok) break; }
      return last;
    },

    qtyOf(productId) { const l = view && view.lines.find((x) => x.productId === productId); return l ? l.quantity : 0; },
    count() { return view ? view.lines.reduce((n, l) => n + (l.issue === 'unavailable' ? 0 : l.quantity), 0) : 0; },

    /** Server lines in the shape the cart views render. */
    lines() {
      return (view ? view.lines : []).map((l) => ({
        key: l.productId, productId: l.productId, variant: {}, qty: l.quantity,
        product: productFor(l), unitPaise: l.unitPricePaise, linePaise: l.lineTotalPaise, issue: l.issue, stock: l.stock,
      }));
    },
    /** Server totals. Nothing is calculated in the browser. */
    totals() {
      return view
        ? { subtotalPaise: view.subtotalPaise, shippingPaise: view.shippingPaise, totalPaise: view.totalPaise, canCheckout: !!view.canCheckout }
        : { subtotalPaise: 0, shippingPaise: 0, totalPaise: 0, canCheckout: false };
    },
  };

  /* ---------- wishlist (favourites): this browser only, no backend for it ---------- */
  UL.wish = {
    ids: LS.get(KEYS.wish, []),
    has(id) { return this.ids.includes(id); },
    toggle(id) {
      this.ids = this.has(id) ? this.ids.filter((x) => x !== id) : [...this.ids, id];
      LS.set(KEYS.wish, this.ids);
      return this.has(id);
    },
  };
})();

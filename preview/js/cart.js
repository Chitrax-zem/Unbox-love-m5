/*
 * Cart + wishlist logic (PREVIEW).
 *
 * Pure business rules, no DOM. The cart stores only { productId, variant, qty };
 * prices and stock are ALWAYS re-read from the catalogue, so a tampered
 * localStorage cart cannot change what anything costs. In the real app the
 * checkout API repeats this on the server and is the only source of truth.
 *
 * Migration note: becomes src/store/cart.ts (Zustand) for display state plus
 * src/services/cart-pricing.ts on the server.
 */
(function () {
  const UL = window.UL;
  const LS = UL.LS;
  const KEYS = UL.KEYS;

  /* ---------- cart ---------- */
  UL.cart = {
    items: LS.get(KEYS.cart, []),
    _save() { LS.set(KEYS.cart, this.items); UL.emit('cart'); },
    keyOf(productId, variant) {
      return productId + '|' + Object.entries(variant || {}).sort().map(([k, v]) => `${k}=${v}`).join(',');
    },

    /** Returns { ok, reason?, clamped? } — never trusts the caller about price. */
    add(productId, qty = 1, variant = {}) {
      const p = UL.productById(productId);
      if (!p || p.status !== 'published') return { ok: false, reason: 'This item is no longer available.' };
      if (p.stock <= 0) return { ok: false, reason: 'Sorry, this one is sold out.' };
      qty = Math.max(1, Math.floor(Number(qty) || 1));
      const key = this.keyOf(productId, variant);
      const existing = this.items.find((i) => i.key === key);
      // Stock is per product across all variants of it in the cart.
      const inCart = this.items.filter((i) => i.productId === productId).reduce((n, i) => n + i.qty, 0);
      const room = p.stock - inCart;
      if (room <= 0) return { ok: false, reason: `You already have all ${p.stock} available in your box.` };
      const add = Math.min(qty, room);
      if (existing) existing.qty += add; else this.items.push({ key, productId, variant, qty: add });
      this._save();
      return { ok: true, clamped: add < qty, added: add };
    },

    setQty(key, qty) {
      const it = this.items.find((i) => i.key === key);
      if (!it) return { ok: false };
      const p = UL.productById(it.productId);
      qty = Math.floor(Number(qty) || 0);
      if (qty <= 0) return this.remove(key);
      const others = this.items.filter((i) => i.productId === it.productId && i.key !== key).reduce((n, i) => n + i.qty, 0);
      const max = p ? Math.max(0, p.stock - others) : 0;
      const clamped = qty > max;
      it.qty = Math.max(1, Math.min(qty, max || 1));
      this._save();
      return { ok: true, clamped, max };
    },

    remove(key) { this.items = this.items.filter((i) => i.key !== key); this._save(); return { ok: true }; },
    clear() { this.items = []; this._save(); },
    count() { return this.lines().reduce((n, l) => n + (l.issue === 'unavailable' ? 0 : l.qty), 0); },

    /** Joins cart items with the CURRENT catalogue — prices are never stored in the cart. */
    lines() {
      return this.items.map((it) => {
        const p = UL.productById(it.productId);
        if (!p || p.status !== 'published' || p.stock <= 0) {
          return { ...it, product: p || null, qty: it.qty, unitPaise: p ? p.pricePaise : 0, linePaise: 0, issue: 'unavailable' };
        }
        const qty = Math.min(it.qty, p.stock);
        return { ...it, product: p, qty, unitPaise: p.pricePaise, linePaise: p.pricePaise * qty, issue: qty < it.qty ? 'reduced' : null };
      });
    },

    totals() {
      const lines = this.lines();
      const subtotalPaise = lines.reduce((n, l) => n + l.linePaise, 0);
      const { flatPaise, freeAbovePaise } = UL.config.shipping;
      const shippingPaise = subtotalPaise === 0 ? 0 : subtotalPaise >= freeAbovePaise ? 0 : flatPaise;
      return { subtotalPaise, shippingPaise, totalPaise: subtotalPaise + shippingPaise, freeShipAwayPaise: Math.max(0, freeAbovePaise - subtotalPaise) };
    },
  };

  /* ---------- wishlist ---------- */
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

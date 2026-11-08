/*
 * Local data layer (PREVIEW ONLY).
 *
 * Everything here talks to the browser's localStorage and the mock catalogue.
 * It is deliberately shaped like the server API the real app will expose:
 *
 *   UL.api.listProducts / getProduct       ->  GET  /api/products
 *   UL.api.createEnquiry                    ->  POST /api/enquiries
 *   UL.cart (totals)                        ->  server recalculates at checkout
 *   UL.auth                                 ->  Auth.js sessions (roles set server-side)
 *   UL.admin.*                              ->  admin-only route handlers
 *
 * IMPORTANT: nothing here is secure. Prices, stock and "login" live in the
 * visitor's own browser and can be edited by them. The real app keeps all of
 * that on the server.
 */
(function () {
  const UL = window.UL;

  const KEYS = {
    products: 'ul_products_v1', cart: 'ul_cart_v1', user: 'ul_user_v1', enq: 'ul_enquiries_v1',
    wish: 'ul_wish_v1', err: 'ul_sim_error', admin: 'ul_admin_preview',
  };
  UL.KEYS = KEYS;

  /* ---------- storage that never throws ---------- */
  const mem = {};
  const LS = {
    get(k, d) {
      try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); }
      catch (e) { return k in mem ? mem[k] : d; }
    },
    set(k, v) {
      try { localStorage.setItem(k, JSON.stringify(v)); return true; }
      catch (e) { mem[k] = v; return false; }
    },
    del(k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } delete mem[k]; },
  };
  UL.LS = LS;

  /* ---------- tiny event bus ---------- */
  const handlers = {};
  UL.on = (evt, fn) => { (handlers[evt] = handlers[evt] || []).push(fn); };
  UL.emit = (evt, data) => (handlers[evt] || []).forEach((fn) => fn(data));

  const clone = (o) => JSON.parse(JSON.stringify(o));
  const uid = (p) => p + '_' + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-3);

  /* ---------- catalogue ("database") ---------- */
  UL.db = {
    categories: clone(UL.seed.categories),
    occasions: clone(UL.seed.occasions),
    products: LS.get(KEYS.products, null) || clone(UL.seed.products),
  };
  const saveProducts = () => {
    const ok = LS.set(KEYS.products, UL.db.products);
    UL.emit('catalogue');
    if (!ok) UL.toast('Browser storage is full or blocked — this change will be lost when you reload.', 'error', 6000);
    return ok;
  };

  UL.catBySlug = (slug) => UL.db.categories.find((c) => c.slug === slug) || { name: 'Gifts', slug: 'gifts', art: { kind: 'hamper' } };
  UL.productById = (id) => UL.db.products.find((p) => p._id === id);
  UL.isPurchasable = (p) => !!p && p.status === 'published' && p.stock > 0;

  /* ---------- live public catalogue API ---------- */
  const delay = (ms) => new Promise((r) => setTimeout(r, ms));

  const fromPublicProduct = (p) => {
    const stock = p.availability === 'sold_out'
      ? 0
      : p.availability === 'low_stock'
        ? Number(p.stockLeft || 1)
        : 9999; // Public API intentionally hides exact stock above the low-stock threshold.
    const old = UL.db.products.find((x) => x._id === p.id);
    const category = p.category || {};
    const categorySeed = UL.seed.categories.find((c) => c.slug === category.slug);
    return {
      _id: p.id,
      slug: p.slug,
      name: p.name,
      description: p.description,
      categorySlug: category.slug || '',
      occasions: Array.isArray(p.occasions) ? p.occasions : [],
      pricePaise: p.pricePaise,
      comparePricePaise: p.comparePricePaise ?? null,
      stock,
      status: 'published',
      featured: !!p.featured,
      isNew: !!p.isNew,
      customizable: !!p.customizable,
      variants: Array.isArray(p.variants) ? p.variants : [],
      details: p.details || { materials: '', dimensions: '', contents: '', care: '' },
      images: Array.isArray(p.images) ? p.images : [],
      art: old?.art || categorySeed?.art || { kind: 'hamper' },
      isSample: false,
      categoryName: category.name || 'Gifts',
      availability: p.availability,
    };
  };

  const mergeProducts = (incoming) => {
    for (const product of incoming) {
      const index = UL.db.products.findIndex((p) => p._id === product._id);
      if (index >= 0) UL.db.products[index] = product;
      else UL.db.products.push(product);
    }
  };

  async function fetchJson(url) {
    const response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      credentials: 'same-origin',
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(body?.error?.message || `Catalogue request failed (${response.status}).`);
      error.status = response.status;
      throw error;
    }
    return body;
  }

  UL.api = {
    simulateError: () => false,

    async loadLiveCatalogue() {
      const [categoryBody, firstPage] = await Promise.all([
        fetchJson('/api/categories'),
        fetchJson('/api/products?limit=48&page=1&sort=featured'),
      ]);

      const pages = Number(firstPage.pagination?.totalPages || 1);
      const laterPages = await Promise.all(
        Array.from({ length: Math.max(0, pages - 1) }, (_, index) =>
          fetchJson(`/api/products?limit=48&page=${index + 2}&sort=featured`)
        )
      );
      const allProducts = [
        ...(firstPage.items || []),
        ...laterPages.flatMap((page) => page.items || []),
      ];

      const oldCategories = UL.db.categories;
      UL.db.categories = (categoryBody.items || []).map((c) => {
        const old = oldCategories.find((x) => x.slug === c.slug)
          || UL.seed.categories.find((x) => x.slug === c.slug);
        return {
          _id: old?._id || c.slug,
          slug: c.slug,
          name: c.name,
          description: c.description || '',
          visible: true,
          order: Number(c.order || 0),
          art: old?.art || { kind: 'hamper' },
        };
      });

      UL.db.products = allProducts.map(fromPublicProduct);
      UL.liveCatalogueReady = true;
      UL.emit('catalogue');
      return { categories: UL.db.categories.length, products: UL.db.products.length };
    },

    async listProducts({ q = '', cat = '', occ = '', sort = 'featured' } = {}) {
      const params = new URLSearchParams({ limit: '48', page: '1', sort });
      if (q.trim()) params.set('q', q.trim());
      if (cat) params.set('category', cat);
      if (occ) params.set('occasion', occ);
      const body = await fetchJson(`/api/products?${params.toString()}`);
      const products = (body.items || []).map(fromPublicProduct);
      mergeProducts(products);
      return products;
    },

    async getProduct(slug) {
      try {
        const body = await fetchJson(`/api/products/${encodeURIComponent(slug)}`);
        if (!body.product) return null;
        const product = fromPublicProduct(body.product);
        mergeProducts([product]);
        return product;
      } catch (error) {
        if (error && error.status === 404) return null;
        throw error;
      }
    },

    async createEnquiry(data) {
      // Enquiry submission remains preview-only until its server endpoint is implemented.
      await delay(UL.config.apiDelayMs);
      const list = LS.get(KEYS.enq, []);
      const rec = {
        _id: uid('enq'), ref: 'ENQ-' + Math.random().toString(36).slice(2, 7).toUpperCase(),
        status: 'new', internalNotes: '', proposedPricePaise: null, deliveryEstimate: '',
        createdAt: new Date().toISOString(), ...data,
      };
      list.unshift(rec);
      LS.set(KEYS.enq, list);
      UL.emit('enquiries');
      return rec;
    },
  };

  /* ---------- mock auth ---------- */
  UL.auth = {
    user: () => LS.get(KEYS.user, null),
    // Mock only: no password is stored or checked. The real app uses Auth.js,
    // hashed passwords, and a role assigned on the server (never from the client).
    signIn(email, name) {
      const u = { name: name || email.split('@')[0], email, role: 'customer', preview: true };
      LS.set(KEYS.user, u); UL.emit('auth'); return u;
    },
    signOut() { LS.del(KEYS.user); UL.emit('auth'); },
    adminPreview: () => !!LS.get(KEYS.admin, false),
    setAdminPreview(on) { on ? LS.set(KEYS.admin, true) : LS.del(KEYS.admin); UL.emit('auth'); },
  };

  /* ---------- admin preview operations ---------- */
  UL.enquiries = {
    list: () => LS.get(KEYS.enq, []),
    update(id, patch) {
      const list = LS.get(KEYS.enq, []);
      const i = list.findIndex((e) => e._id === id);
      if (i < 0) return false;
      list[i] = { ...list[i], ...patch, updatedAt: new Date().toISOString() };
      LS.set(KEYS.enq, list); UL.emit('enquiries'); return true;
    },
    clear() { LS.del(KEYS.enq); UL.emit('enquiries'); },
  };

  /** Mirrors the Zod product schema we will use on the server. */
  UL.validateProduct = (f, existing) => {
    const errors = {};
    const name = String(f.name || '').trim();
    if (name.length < 3 || name.length > 120) errors.name = 'Enter a name between 3 and 120 characters.';
    const slug = UL.slugify(f.slug || name);
    if (!slug) errors.slug = 'A URL slug is required.';
    else if (UL.db.products.some((p) => p.slug === slug && (!existing || p._id !== existing._id))) errors.slug = 'Another product already uses this slug.';
    const sku = String(f.sku || '').trim().toUpperCase();
    if (!/^[A-Z0-9-]{3,30}$/.test(sku)) errors.sku = 'SKU: 3–30 letters, numbers or dashes.';
    else if (UL.db.products.some((p) => p.sku.toUpperCase() === sku && (!existing || p._id !== existing._id))) errors.sku = 'This SKU is already in use.';
    if (!UL.db.categories.some((c) => c.slug === f.categorySlug)) errors.categorySlug = 'Choose a category.';
    const description = String(f.description || '').trim();
    if (description.length < 10) errors.description = 'Add a description (at least 10 characters).';
    const pricePaise = UL.rupeesToPaise(f.price);
    if (pricePaise == null || pricePaise <= 0) errors.price = 'Enter a price above ₹0 (e.g. 299 or 299.50).';
    let comparePricePaise = null;
    if (String(f.comparePrice || '').trim() !== '') {
      comparePricePaise = UL.rupeesToPaise(f.comparePrice);
      if (comparePricePaise == null) errors.comparePrice = 'Enter a valid amount or leave blank.';
      else if (pricePaise != null && comparePricePaise <= pricePaise) errors.comparePrice = 'A comparison price must be higher than the selling price.';
    }
    const stockN = Number(f.stock);
    if (!/^\d+$/.test(String(f.stock).trim()) || stockN > 9999) errors.stock = 'Stock must be a whole number from 0 to 9999.';
    if (!['draft', 'published', 'archived'].includes(f.status)) errors.status = 'Choose a status.';
    return {
      errors,
      value: Object.keys(errors).length ? null : {
        name, slug, sku, categorySlug: f.categorySlug, description, pricePaise, comparePricePaise,
        stock: stockN, status: f.status, featured: !!f.featured, isNew: !!f.isNew, customizable: !!f.customizable,
      },
    };
  };

  UL.admin = {
    saveProduct(value, existingId) {
      if (existingId) {
        const p = UL.productById(existingId);
        if (!p) return null;
        Object.assign(p, value);
        saveProducts();
        return p;
      }
      const cat = UL.catBySlug(value.categorySlug);
      const p = {
        _id: uid('p'), occasions: [], variants: [], images: [], isSample: false,
        details: { materials: '', dimensions: '', contents: '', care: '' },
        art: clone(cat.art), ...value,
      };
      UL.db.products.unshift(p);
      saveProducts();
      return p;
    },
    patchProduct(id, patch) {
      const p = UL.productById(id);
      if (!p) return false;
      Object.assign(p, patch); saveProducts(); return true;
    },
    resetCatalogue() {
      UL.db.products = clone(UL.seed.products);
      LS.del(KEYS.products);
      UL.cart.clear();
      UL.emit('catalogue');
    },
    exportCatalogueJSON() {
      return JSON.stringify({ exportedAt: new Date().toISOString(), note: 'Preview export — money in paise. Review before seeding MongoDB.', categories: UL.db.categories, products: UL.db.products }, null, 2);
    },
  };
})();

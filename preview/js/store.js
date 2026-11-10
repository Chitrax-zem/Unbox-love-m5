/*
 * Data layer.
 *
 * REAL (talks to the backend through UL.net, see api.js):
 *   UL.catalogue / UL.api.listProducts / getProduct  ->  GET /api/products, /api/products/:id, /api/categories
 *   UL.auth                                           ->  /api/auth/register | login | logout | me (HTTP-only cookie)
 *
 * STILL LOCAL (no backend exists for these yet):
 *   Wishlist (favourites) -> this browser only (UL.wish in cart.js). There is no enquiry API either,
 *   so the customise form does not pretend to send anything (see forms.js).
 *   The old sample admin screens were removed; the real admin is the Next.js /admin.
 *
 * Nothing about a session, password or token is ever stored in the browser by this file.
 */
(function () {
  const UL = window.UL;

  const KEYS = {
    wish: 'ul_wish_v1',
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

  /* ---------- catalogue ("database") ---------- */
  UL.db = {
    categories: [], // filled from GET /api/categories by UL.catalogue.load()
    occasions: clone(UL.taxonomy.occasions),
    products: [], // filled from GET /api/products by UL.catalogue.load()
  };

  /* ---------- catalogue (REAL: public GET /api/products, /api/categories) ---------- */
  const catArt = (slug) => clone(UL.taxonomy.categoryArt[slug] || UL.taxonomy.defaultArt);

  /** Maps a backend PublicProduct onto the shape the storefront views already render. */
  UL.mapProduct = (p) => {
    const stock = p.availability === 'sold_out' ? 0 : p.availability === 'low_stock' ? (p.stockLeft == null ? 1 : p.stockLeft) : UL.config.maxQtyPerLine;
    return {
      _id: p.id, slug: p.slug, name: p.name, description: p.description,
      categorySlug: p.category.slug, categoryName: p.category.name, occasions: p.occasions || [],
      pricePaise: p.pricePaise, comparePricePaise: p.comparePricePaise || null,
      stock, // exact stock is private; the server enforces the real limit on every cart write
      status: 'published', featured: !!p.featured, isNew: !!p.isNew, customizable: !!p.customizable,
      variants: p.variants || [], details: p.details || {}, images: p.images || [], art: catArt(p.category.slug),
    };
  };

  const cache = new Map(); // id -> mapped product (display data only; prices are re-read from the server cart)
  const remember = (p) => { const m = UL.mapProduct(p); cache.set(m._id, m); return m; };

  UL.catalogue = {
    error: null,
    loaded: false,
    async load() {
      const cats = await UL.net.get('/api/categories');
      if (!cats.ok) { UL.catalogue.error = cats.error.message; return false; }
      UL.db.categories = cats.data.items.map((c) => ({ ...c, _id: c.slug, visible: true, art: catArt(c.slug) }));
      const all = [];
      for (let page = 1; page <= 20; page++) {
        const r = await UL.net.get('/api/products?limit=48&page=' + page);
        if (!r.ok) { UL.catalogue.error = r.error.message; return false; }
        all.push(...r.data.items);
        const pg = r.data.pagination || {};
        if (!pg.totalPages || page >= pg.totalPages) break;
      }
      UL.db.products = all.map(remember);
      UL.catalogue.error = null; UL.catalogue.loaded = true;
      UL.emit('catalogue');
      return true;
    },
  };

  UL.catBySlug = (slug) => UL.db.categories.find((c) => c.slug === slug) || { name: 'Gifts', slug: 'gifts', art: { kind: 'hamper' } };
  UL.productById = (id) => cache.get(id) || UL.db.products.find((p) => p._id === id);
  UL.isPurchasable = (p) => !!p && p.status === 'published' && p.stock > 0;
  /** Product details for an id that may not be in the loaded list (e.g. a cart line); null if the server no longer lists it. */
  UL.fetchProduct = async (id) => {
    const r = await UL.net.get('/api/products/' + encodeURIComponent(id));
    return r.ok ? remember(r.data.product) : null;
  };

  UL.api = {
    async listProducts({ q = '', cat = '', occ = '', sort = 'featured' } = {}) {
      const qs = new URLSearchParams({ limit: '48', sort });
      if (q.trim()) qs.set('q', q.trim());
      if (cat) qs.set('category', cat);
      if (occ) qs.set('occasion', occ);
      const r = await UL.net.get('/api/products?' + qs);
      if (!r.ok) throw new Error(r.error.message);
      return r.data.items.map(remember);
    },

    async getProduct(slug) {
      const r = await UL.net.get('/api/products/' + encodeURIComponent(slug));
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(r.error.message);
      return remember(r.data.product);
    },
  };


  /* ---------- auth (REAL: HTTP-only session cookie issued by the backend) ---------- */
  let me = null; // { id, name, email, role } from the last successful /api/auth/me (memory only)

  const refreshSession = async () => {
    const r = await UL.net.get('/api/auth/me');
    if (r.ok && r.data && r.data.user) { me = r.data.user; UL.net.setCsrf(r.data.csrfToken); }
    else { me = null; UL.net.setCsrf(null); }
    return r;
  };

  UL.auth = {
    user: () => me,
    /** Asks the server who we are. Called at boot, so a refresh keeps the session (the cookie does the work). */
    async load() {
      const r = await refreshSession();
      if (!r.ok && r.status !== 401) UL.auth.loadError = r.error.message;
      return me;
    },
    async register({ name, email, password }) {
      const r = await UL.net.post('/api/auth/register', { name, email, password });
      if (!r.ok) return r;
      await refreshSession();
      UL.emit('auth');
      return r;
    },
    async signIn({ email, password, next }) {
      const r = await UL.net.post('/api/auth/login', { email, password, next: next || undefined });
      if (!r.ok) return r;
      await refreshSession();
      UL.emit('auth');
      return r;
    },
    async signOut() {
      const r = await UL.net.post('/api/auth/logout');
      // Whatever the server said, this browser no longer treats itself as signed in.
      me = null; UL.net.setCsrf(null);
      UL.emit('auth');
      return r;
    },
  };
})();

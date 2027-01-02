/*
 * Data layer.
 *
 * REAL (talks to the backend through UL.net, see api.js):
 *   UL.catalogue / UL.api.listProducts / getProduct  ->  GET /api/products, /api/products/:id, /api/categories
 *   UL.auth                                           ->  /api/auth/register | login | logout | me (HTTP-only cookie)
 *
 *   Favourites use the server API (UL.wish in cart.js).
 *   Custom gift requests use POST /api/enquiries (see forms.js).
 *   The old sample admin screens were removed; the real admin is the Next.js /admin.
 *
 * Nothing about a session, password or token is ever stored in the browser by this file.
 */
(function () {
  const UL = window.UL;

  const KEYS = {
    // Favourites are stored on the server.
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
  // Keep database identifiers intact for product links and filters.
  const label = c => c.slug === 'jwellery' ? 'Jewellery' : c.name;
  const legacyHamper = p => p.categorySlug === 'cloudinary-test' && p.slug === 'pastel-pink-surprise-hamper';
  const catArt = (slug, name) => clone(UL.taxonomy.artFor(slug, name));

  // This version of a test upload is an unrelated portrait. Allow its replacement
  // automatically, even if the shop reuses the product or Cloudinary public ID.
  const unrelatedUpload = '/v1793977373/unbox-love/products/zufah2xzem7h8amo6cob.jpg';
  UL.isStorePhoto = photo => typeof photo?.url === 'string' && !!photo.url.trim() &&
    !photo.url.split(/[?#]/)[0].trim().endsWith(unrelatedUpload);

  /** Maps a backend PublicProduct onto the shape the storefront views already render. */
  UL.mapProduct = (p) => {
    const stock = p.availability === 'in_stock' ? UL.config.maxQtyPerLine : p.availability === 'low_stock' && Number.isInteger(p.stockLeft) && p.stockLeft > 0 ? Math.min(p.stockLeft, UL.config.maxQtyPerLine) : 0;
    return {
      _id: p.id, slug: p.slug, name: p.name, description: p.description,
      categorySlug: p.category.slug, categoryName: p.category.slug === 'cloudinary-test' ? 'Gifts' : label(p.category), occasions: p.occasions || [],
      pricePaise: p.pricePaise, comparePricePaise: p.comparePricePaise || null,
      stock, // exact stock is private; the server enforces the real limit on every cart write
      status: 'published', featured: !!p.featured, isNew: !!p.isNew, customizable: !!p.customizable,
      variants: p.variants || [], details: p.details || {}, images: (p.images || []).filter(UL.isStorePhoto), art: /\bcandle holder\b/i.test(p.name) ? { kind: 'candle', single: !/\bset\b/i.test(p.name) } : catArt(p.category.slug, p.category.name),
    };
  };

  const cache = new Map(); // id -> mapped product (display data only; prices are re-read from the server cart)
  let sequence = 0;
  let pending = null;
  let featuredPage = null;
  let featuredPages = 1;
  const versions = new Map();
  const remember = (p, seq, updateList = true) => {
    const m = UL.mapProduct(p);
    if ((versions.get(m._id) || 0) > seq) return cache.get(m._id) || null;
    versions.set(m._id, seq);
    cache.set(m._id, m);
    if (!updateList) return m; // A full read replaces the entire list below.
    const i = UL.db.products.findIndex(x => x._id === m._id);
    if (i >= 0) UL.db.products[i] = m;
    return m;
  };
  const forget = (key, seq) => {
    for (const [id, p] of cache) {
      if ((id === key || p.slug === key) && (versions.get(id) || 0) <= seq) {
        versions.set(id, seq); cache.delete(id);
        UL.db.products = UL.db.products.filter(x => x._id !== id);
      }
    }
  };

  UL.catalogue = {
    error: null,
    loaded: false,
    loadedAt: null,
    refreshError: null,
    async refresh(maxAge = 5000) {
      if (pending) return pending;
      if (this.loadedAt !== null && Date.now() - this.loadedAt < maxAge) return true;
      return this.load();
    },
    load() {
      if (pending) return pending;
      pending = this.read().catch(() => {
        this.refreshError = "Could not refresh catalogue.";
        if (!this.loaded) this.error = this.refreshError;
        return false;
      }).finally(() => { pending = null; });
      return pending;
    },
    async read() {
      const seq = ++sequence;
      // Start both public reads together. Keep later pages and publication ordered.
      const [cats, firstPage] = await Promise.all([
        UL.net.get('/api/categories'),
        UL.net.get('/api/products?limit=48&page=1'),
      ]);
      if (!cats.ok) { UL.catalogue.refreshError = cats.error.message; if (!UL.catalogue.loaded) UL.catalogue.error = cats.error.message; return false; }
      const categories = cats.data.items.filter(c => c.slug !== 'cloudinary-test').map((c) => ({ ...c, name: label(c), _id: c.slug, visible: true, art: catArt(c.slug, c.name) }));
      const fail = r => {
        UL.catalogue.refreshError = r.error.message;
        if (!UL.catalogue.loaded) UL.catalogue.error = r.error.message;
        return false;
      };
      if (!firstPage.ok) return fail(firstPage);
      const all = firstPage.data.items.slice();
      // Bound parallel reads and preserve server order. Publish only a complete batch.
      let last = Math.min(20, firstPage.data.pagination?.totalPages || 1);
      const width = typeof navigator !== 'undefined' && navigator.connection?.saveData ? 1 : 3;
      for (let start = 2; start <= last; start += width) {
        const batch = [];
        for (let page = start; page <= Math.min(last, start + width - 1); page++) {
          batch.push(UL.net.get('/api/products?limit=48&page=' + page));
        }
        const responses = await Promise.all(batch);
        for (const [offset, r] of responses.entries()) {
          if (start + offset > last) break;
          if (!r.ok) return fail(r);
          last = Math.min(last, r.data.pagination?.totalPages ?? last);
          if (start + offset <= last) all.push(...r.data.items);
        }
      }
      const fresh = all.map(p => remember(p, seq, false)).filter(Boolean);
      // Absence is not proof of deletion when the existing pagination cap is reached.
      // Keep the exact first page, including its server-defined sort and page boundary.
      featuredPages = firstPage.data.pagination?.totalPages || 1;
      featuredPage = firstPage.data.items.map(p => cache.get(p.id)).filter(Boolean);
      // Hide empty collection links only after a complete public catalogue read.
      const complete = firstPage.data.pagination?.total === fresh.length;
      const populated = new Set(fresh.map(p => p.categorySlug));
      if (fresh.some(legacyHamper)) populated.add('gift-hampers');
      for (const c of categories) c.visible = !complete || populated.has(c.slug);
      UL.db.categories = categories;
      UL.db.products = [...new Map(fresh.map(p => [p._id, p])).values()];
      UL.catalogue.error = null; UL.catalogue.refreshError = null; UL.catalogue.loaded = true; UL.catalogue.loadedAt = Date.now();
      UL.emit('catalogue');
      return true;
    },
  };

  // Overlap public data loading with the remaining deferred UI scripts.
  if (typeof document !== 'undefined' && document.currentScript?.hasAttribute('data-start-catalogue')) {
    UL.catalogue.initialRead = UL.catalogue.load();
  }

  // A saved cover wins, including on an empty category. Otherwise use its first published photo or artwork.
  UL.categoryImages = (slug) => {
    const cover = UL.db.categories.find((c) => c.slug === slug && c.visible !== false)?.image;
    if (UL.isStorePhoto(cover) && /^https:\/\/res\.cloudinary\.com\//i.test(cover.url)) return [cover];
    for (const p of UL.db.products) {
      if (p.status !== 'published' || p.categorySlug !== slug) continue;
      const image = (p.images || []).find((i) => i && typeof i.url === 'string' && /^https?:\/\//i.test(i.url.trim()));
      if (image) return [image];
    }
    return [];
  };

  UL.catBySlug = (slug) => UL.db.categories.find((c) => c.slug === slug) || { name: 'Gifts', slug: 'gifts', art: { kind: 'hamper' } };
  UL.productById = (id) => cache.get(id) || UL.db.products.find((p) => p._id === id);
  UL.isPurchasable = (p) => !!p && p.status === 'published' && p.stock > 0;
  /** Product details for an id that may not be in the loaded list (e.g. a cart line); null if the server no longer lists it. */
  UL.fetchProduct = async (id) => {
    try { return await UL.api.getProduct(id); } catch (_) { return null; }
  };

  // Keep at most eight short-lived public result pages in this tab. Never cache cart or user data.
  const pages = new Map(), loading = new Map();
  const invalidatePages = () => { pages.clear(); loading.clear(); };
  UL.on('catalogue', invalidatePages);
  UL.on('cart', invalidatePages);
  const amount = x => typeof x === 'string' && /^(?:0|[1-9]\d{0,6})$/.test(x) && Number(x) <= 1000000 ? x : '';
  // Store the ceiling in rupees in shareable shop URLs. The API uses paise.
  UL.budgets = ['300', '500', '1000', '2000'];
  function categoryFilter(slug) {
    if (slug === 'jewellery' && !UL.db.categories.some(c => c.slug === slug) &&
        UL.db.categories.some(c => c.slug === 'jwellery')) return 'jwellery';
    return slug || '';
  }
  UL.shopFilters = (query = {}) => ({
    q: query.q || '', cat: categoryFilter(query.cat), occ: query.occ || '',
    sort: ['newest', 'price-asc', 'price-desc', 'name'].includes(query.sort) ? query.sort : 'featured',
    min: amount(query.min), budget: amount(query.budget),
    inStock: query.inStock === 'true' ? 'true' : '',
  });
  UL.searchProblem = (q) => q.trim().length > 80 ? 'Use up to 80 characters in your search.'
    : q.trim().split(/\s+/).length > 5 ? 'Try a shorter search with up to five words.' : '';

  UL.api = {
    async listProducts(query) {
      return (await UL.api.shopPage(query)).items;
    },
    async shopPage(query, page = 1) {
      const { q, cat, occ, sort, min, budget, inStock } = UL.shopFilters(query);
      const problem = UL.searchProblem(q);
      if (problem) throw new Error(problem);
      if (min && budget && Number(min) > Number(budget)) throw new Error('Minimum price exceeds maximum price.');
      if (page === 1 && !min && !budget && !inStock && !q.trim() && !cat && !occ && sort === 'featured' && featuredPage &&
          !pending && !UL.catalogue.refreshError && Date.now() - UL.catalogue.loadedAt < 5000 &&
          featuredPage.every(p => cache.get(p._id) === p)) {
        return { items: featuredPage.slice(), pages: featuredPages };
      }
      const qs = new URLSearchParams({ limit: '48', sort });
      if (page > 1) qs.set('page', String(page));
      if (min) qs.set('minPrice', String(Number(min) * 100));
      if (budget) qs.set('maxPrice', String(Number(budget) * 100));
      if (inStock) qs.set('inStock', 'true');
      if (q.trim()) qs.set('q', q.trim());
      if (cat === 'jewellery' && !UL.catalogue.loaded) await UL.catalogue.initialRead;
      if (cat) qs.set('category', categoryFilter(cat));
      if (occ) qs.set('occasion', occ);
      const url = '/api/products?' + qs;
      const saved = pages.get(url);
      if (saved && !pending && !UL.catalogue.refreshError && Date.now() - saved.at < 5000 &&
          saved.items.every(item => cache.get(item._id) === item)) {
        return { items: saved.items.slice(), pages: saved.pages };
      }
      if (loading.has(url)) return loading.get(url);
      const seq = ++sequence;
      const request = UL.net.get(url).then(async r => {
        if (!r.ok) throw new Error(r.error.message);
        const items = r.data.items.map(p => remember(p, seq)).filter(Boolean);
        if (cat === 'gift-hampers' && !items.length && !UL.catalogue.loaded) await UL.catalogue.initialRead;
        // Recover published hampers filed under the legacy upload category.
        // Keep all price, occasion, search, stock and sorting options server-side.
        if (cat === 'gift-hampers' && page === 1 && !items.length && !r.data.pagination?.total &&
            UL.db.categories.some(c => c.slug === cat) &&
            UL.db.products.some(legacyHamper)) {
          const legacy = new URLSearchParams(qs);
          legacy.set('category', 'cloudinary-test');
          const extra = await UL.net.get('/api/products?' + legacy);
          if (extra.ok) {
            for (const product of extra.data.items) {
              if (product.category.slug !== 'cloudinary-test' || product.slug !== 'pastel-pink-surprise-hamper') continue;
              const mapped = remember(product, seq);
              if (mapped && legacyHamper(mapped)) items.push(mapped);
            }
          }
        }
        const result = { items, pages: r.data.pagination?.totalPages || 1 };
        if (loading.get(url) === request && items.length && (page > 1 || min || budget || inStock || q.trim() || cat || occ || sort !== 'featured')) {
          pages.delete(url);
          if (pages.size >= 8) pages.delete(pages.keys().next().value);
          pages.set(url, { ...result, items: items.slice(), at: Date.now() });
        }
        return result;
      }).finally(() => { if (loading.get(url) === request) loading.delete(url); });
      loading.set(url, request);
      return request;
    },

    async getProduct(slug) {
      const seq = ++sequence;
      const r = await UL.net.get('/api/products/' + encodeURIComponent(slug));
      if (r.status === 404) { invalidatePages(); forget(slug, seq); return null; }
      if (!r.ok) throw new Error(r.error.message);
      return remember(r.data.product, seq);
    },
  };


  /* ---------- auth (REAL: HTTP-only session cookie issued by the backend) ---------- */
  let me = null; // { id, name, email, role } from the last successful /api/auth/me (memory only)

  // Other tabs share the cookie but keep independent customer data in memory.
  let sessionChannel, pendingReads = 0;
  function recheckSession() {
    if (!me && !pendingReads) return;
    // Hide private content before the network round trip. Discard outstanding reads too.
    document.body.hidden = true;
    location.reload();
  }
  if (typeof window !== 'undefined' && window.addEventListener && typeof document !== 'undefined') {
    try {
      sessionChannel = new window.BroadcastChannel('ul-session');
      sessionChannel.onmessage = event => {
        if (event.data === 'signed-out') recheckSession();
      };
    } catch {
      window.addEventListener('storage', event => {
        if (event.key === 'ul_signed_out' && event.newValue === '1') recheckSession();
      });
    }
    window.addEventListener('pageshow', event => {
      if (event.persisted && me) recheckSession();
    });
  }
  function announceLogout() {
    try {
      if (sessionChannel) sessionChannel.postMessage('signed-out');
      else {
        localStorage.setItem('ul_signed_out', '1');
        localStorage.removeItem('ul_signed_out');
      }
    } catch { /* Cross-tab notifications may be blocked by browser settings. */ }
  }

  const refreshSession = async () => {
    const r = await UL.net.get('/api/auth/me');
    const id = r.data?.user?.id, token = r.data?.csrfToken;
    if (r.ok && r.status === 200 && typeof id === 'string' && id.trim() &&
        typeof token === 'string' && token.trim()) {
      me = r.data.user;
      UL.net.setCsrf(token);
    } else {
      me = null;
      UL.net.setCsrf(null);
      // Only a 401 confirms a guest. A proxy error page can arrive with status 200.
      if (r.ok) return authError('Could not check your session. Please try again.');
    }
    return r;
  };

  const authError = message => ({ ok: false, status: 0, error: { message, problems: [] } });
  const otpResponse = r => {
    if (!r.ok) return r;
    if (r.status === 202 && r.data?.otpRequired === true && typeof r.data.challenge === 'string' &&
        /^[a-f0-9]{96}$/.test(r.data.challenge)) return r;
    return authError('Could not start verification. Please log in again.');
  };

  // A successful request alone is not a session. Confirm the cookie and load the CSRF token.
  async function signedIn(r) {
    if (!r.ok) return r;
    if (r.status !== 200 || !r.data?.user?.id) return authError('Please log in again.');
    const user = await UL.auth.load();
    if (!user || user.id !== r.data.user.id || !UL.net.hasCsrf()) {
      me = null;
      UL.net.setCsrf(null);
      UL.emit('auth');
      return authError('We could not confirm your session. Please log in again.');
    }
    UL.emit('auth');
    await UL.auth.ready;
    return r;
  }

  UL.auth = {
    user: () => me,
    loadError: null,
    ready: Promise.resolve(),
    async load() {
      pendingReads++;
      const r = await refreshSession().finally(() => { pendingReads--; });
      UL.auth.loadError = !r.ok && r.status !== 401 ? r.error.message : null;
      return me;
    },
    async register({ name, email, password }) {
      return otpResponse(await UL.net.post('/api/auth/register', { name, email, password }));
    },
    async signIn({ email, password, next }) {
      const r = await UL.net.post('/api/auth/login', { email, password, next: next || undefined });
      return r.status === 202 ? otpResponse(r) : signedIn(r);
    },
    async resendOtp({ email, challenge }) {
      return otpResponse(await UL.net.post('/api/auth/verification/resend', { email, challenge }));
    },
    async verifyOtp({ email, challenge, code }) {
      const r = await UL.net.post('/api/auth/verification/confirm', { email, challenge, code });
      if (r.ok && r.data?.verified !== true) return authError('Please log in again.');
      return signedIn(r);
    },
    async signOut() {
      const r = await UL.net.post('/api/auth/logout');
      // Hide local account data even if the session cookie may still be valid.
      const confirmed = r.ok && r.status === 200 && r.data?.ok === true;
      if (confirmed) announceLogout();
      me = null; UL.net.setCsrf(null);
      UL.auth.loadError = confirmed ? null :
        'We couldn’t confirm logout. You may still be signed in. Choose Try again to check your account, then log out if it reopens.';
      UL.emit('auth');
      return confirmed ? r : authError(UL.auth.loadError);
    },
  };
  // Start the existing session read while deferred view scripts are still downloading.
  if (typeof document !== 'undefined' && document.currentScript?.hasAttribute('data-start-catalogue')) {
    UL.auth.initialRead = UL.auth.load().then(() => undefined, () => {
      UL.auth.loadError = 'Could not check your session. Please try again.';
    });
  }
})();

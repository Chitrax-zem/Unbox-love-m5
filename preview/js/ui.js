/*
 * Small UI helpers: escaping, formatting, toasts, modal, form fields,
 * and the cute stuff (heart burst, fly-to-cart).
 */
(function () {
  const UL = (window.UL = window.UL || {});

  /* ---------- formatting & safety ---------- */
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  UL.esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ESC[c]);

  UL.formatINR = (paise) =>
    new Intl.NumberFormat('en-IN', {
      style: 'currency', currency: 'INR', maximumFractionDigits: paise % 100 === 0 ? 0 : 2,
    }).format(paise / 100);

  /** "299" or "299.50" -> 29900 / 29950 paise; null when malformed. */
  UL.rupeesToPaise = (s) => {
    const t = String(s == null ? '' : s).trim();
    if (!/^\d{1,7}(\.\d{1,2})?$/.test(t)) return null;
    return Math.round(parseFloat(t) * 100);
  };

  UL.slugify = (s) =>
    String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

  UL.icon = (name, cls = '') =>
    `<svg class="icon ${cls}" aria-hidden="true" focusable="false"><use href="#i-${name}"></use></svg>`;

  UL.reduceMotion = () => !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);

  UL.debounce = (fn, ms = 250) => {
    let t;
    return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  };

  UL.fmtDate = (iso) => {
    try { return new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }); }
    catch (e) { return iso; }
  };

  /* ---------- validation helpers (mirror the future Zod schemas) ---------- */
  UL.v = {
    email: (s) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(s || '').trim()),
    // Indian mobile: optional +91 / 91 / 0 prefix, then 10 digits starting 6-9.
    phone: (s) => /^[6-9]\d{9}$/.test(String(s || '').replace(/[\s-]/g, '').replace(/^(\+91|91|0)(?=\d{10}$)/, '')),
    pin: (s) => /^[1-9]\d{5}$/.test(String(s || '').trim()),
  };

  /* ---------- toasts ---------- */
  UL.toast = (msg, type = 'ok', ms = 3400) => {
    const root = document.getElementById('toasts');
    if (!root) return;
    const el = document.createElement('div');
    el.className = `toast toast-${type}`;
    el.innerHTML = `<span aria-hidden="true">${type === 'error' ? '⚠️' : type === 'info' ? '💌' : '💗'}</span><span>${UL.esc(msg)}</span>`;
    if (type === 'added') {
      root.querySelector('.toast-added')?.remove();
      el.insertAdjacentHTML('beforeend', '<a href="#/cart">View box</a>');
    }
    root.appendChild(el);
    function dismiss() {
      if (el.contains(document.activeElement)) {
        el.addEventListener('focusout', dismiss, { once: true });
        return;
      }
      el.classList.add('out');
      setTimeout(() => el.remove(), 350);
    }
    setTimeout(dismiss, ms);
    return el;
  };

  /* ---------- modal ---------- */
  // Keep the underlying page out of keyboard and assistive navigation.
  UL.syncDialogs = () => {
    const modal = UL.modal.isOpen();
    const open = modal || !!document.getElementById('drawer-root').firstChild;
    document.body.classList.toggle('no-scroll', open);
    document.querySelectorAll('.skip,.announce,#preview-note,#header,#app,#footer').forEach(el => {
      el.inert = open;
    });
    document.getElementById('drawer-root').inert = modal;
  };
  let lastFocus = null;
  UL.modal = {
    open(html, label = 'Dialog', wide = false) {
      const root = document.getElementById('modal-root');
      if (!root.firstChild) lastFocus = document.activeElement;
      root.innerHTML = `<div class="modal-backdrop"><div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${UL.esc(label)}" tabindex="-1">
        <button class="icon-btn modal-x" data-action="modal-close" aria-label="Close dialog">${UL.icon('close')}</button>${html}</div></div>`;
      UL.syncDialogs();
      const m = root.querySelector('.modal');
      (m.querySelector('[autofocus]') || m).focus();
    },
    close() {
      const root = document.getElementById('modal-root');
      if (!root.firstChild) return;
      root.innerHTML = '';
      UL.syncDialogs();
      if (lastFocus && lastFocus.focus) lastFocus.focus();
    },
    isOpen: () => !!document.getElementById('modal-root').firstChild,
  };

  /* ---------- form fields ---------- */
  UL.field = ({ name, label, type = 'text', value = '', required = false, hint = '', options = null, rows = 0, attrs = '', placeholder = '', autocomplete = '', id: idOverride = '' }) => {
    // `id` override keeps element ids unique when the same form repeats on a page.
    const id = idOverride || `f-${name}`;
    const req = required ? ' <span class="req" aria-hidden="true">*</span>' : '';
    const common = `id="${id}" name="${name}" ${required ? 'required' : ''} aria-describedby="${id}-err${hint ? ` ${id}-hint` : ''}" ${autocomplete ? `autocomplete="${autocomplete}"` : ''} ${attrs}`;
    let control;
    if (options) {
      control = `<select ${common}>${options.map((o) => {
        const [v, l] = Array.isArray(o) ? o : [o, o];
        return `<option value="${UL.esc(v)}" ${String(v) === String(value) ? 'selected' : ''}>${UL.esc(l)}</option>`;
      }).join('')}</select>`;
    } else if (rows) {
      control = `<textarea ${common} rows="${rows}" placeholder="${UL.esc(placeholder)}">${UL.esc(value)}</textarea>`;
    } else {
      control = `<input type="${type}" ${common} value="${UL.esc(value)}" placeholder="${UL.esc(placeholder)}">`;
    }
    return `<div class="field" data-field="${name}"><label for="${id}">${UL.esc(label)}${req}</label>${control}${hint ? `<p class="hint" id="${id}-hint">${UL.esc(hint)}</p>` : ''}<p class="field-error" id="${id}-err" role="alert"></p></div>`;
  };

  UL.clearErrors = (form) => {
    form.querySelectorAll('.field-error').forEach((n) => (n.textContent = ''));
    form.querySelectorAll('[aria-invalid]').forEach((n) => n.removeAttribute('aria-invalid'));
    form.querySelectorAll('.field.invalid').forEach((n) => n.classList.remove('invalid'));
  };

  /** errors: { fieldName: 'message' } — focuses the first invalid control. */
  UL.showErrors = (form, errors) => {
    UL.clearErrors(form);
    let first = null;
    Object.entries(errors).forEach(([name, msg]) => {
      const wrap = form.querySelector(`[data-field="${name}"]`);
      if (!wrap) return;
      wrap.classList.add('invalid');
      const out = wrap.querySelector('.field-error');
      if (out) out.textContent = msg;
      const ctl = wrap.querySelector('input,select,textarea');
      if (ctl) { ctl.setAttribute('aria-invalid', 'true'); if (!first) first = ctl; }
    });
    if (first) first.focus();
    return !first;
  };

  /** Decode an image File, shrink it to maxPx, return a JPEG data URL (preview-only storage). */
  UL.readImage = (file, maxPx = 900) => new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, maxPx / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * s));
      c.height = Math.max(1, Math.round(img.naturalHeight * s));
      const g = c.getContext('2d');
      g.fillStyle = '#fff';
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      try { resolve(c.toDataURL('image/jpeg', 0.82)); } catch (err) { reject(err); }
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not decode image')); };
    img.src = url;
  });

  /* ---------- cute motion ---------- */
  UL.burst = (x, y, emojis = ['💗', '✨', '🎀', '💖']) => {
    if (UL.reduceMotion()) return;
    for (let i = 0; i < 9; i++) {
      const s = document.createElement('span');
      s.className = 'burst';
      s.textContent = emojis[i % emojis.length];
      s.style.left = x + 'px';
      s.style.top = y + 'px';
      document.body.appendChild(s);
      const ang = (Math.PI * 2 * i) / 9 + Math.random() * 0.5;
      const dist = 40 + Math.random() * 46;
      s.animate(
        [
          { transform: 'translate(-50%,-50%) scale(.4)', opacity: 1 },
          { transform: `translate(calc(-50% + ${Math.cos(ang) * dist}px), calc(-50% + ${Math.sin(ang) * dist - 18}px)) scale(1.1)`, opacity: 0 },
        ],
        { duration: 750 + Math.random() * 250, easing: 'cubic-bezier(.2,.8,.3,1)' }
      ).onfinish = () => s.remove();
    }
  };

  UL.bumpCart = () => {
    const b = document.getElementById('cart-btn');
    if (!b) return;
    b.classList.remove('pop');
    void b.offsetWidth; // restart the animation
    b.classList.add('pop');
  };

  UL.flyToCart = (fromEl) => {
    const cart = document.getElementById('cart-btn');
    if (!fromEl || !cart) return UL.bumpCart();
    const a = fromEl.getBoundingClientRect();
    const c = cart.getBoundingClientRect();
    UL.burst(a.left + a.width / 2, a.top + a.height / 2);
    if (UL.reduceMotion()) return UL.bumpCart();
    const h = document.createElement('span');
    h.className = 'fly';
    h.textContent = '🎁';
    document.body.appendChild(h);
    const sx = a.left + a.width / 2, sy = a.top + a.height / 2;
    const ex = c.left + c.width / 2, ey = c.top + c.height / 2;
    h.animate(
      [
        { transform: `translate(${sx}px,${sy}px) translate(-50%,-50%) scale(1)`, opacity: 1 },
        { transform: `translate(${(sx + ex) / 2}px,${Math.min(sy, ey) - 80}px) translate(-50%,-50%) scale(1.3) rotate(-12deg)`, opacity: 1, offset: 0.5 },
        { transform: `translate(${ex}px,${ey}px) translate(-50%,-50%) scale(.4)`, opacity: 0.2 },
      ],
      { duration: 700, easing: 'cubic-bezier(.5,0,.3,1)' }
    ).onfinish = () => { h.remove(); UL.bumpCart(); };
  };

  /* Scroll-reveal */
  let revealObserver, ratingObserver;
  UL.initReveal = () => {
    ratingObserver?.disconnect();
    const scores = document.querySelectorAll('[data-rating]:empty:not([data-loading])');
    if (scores.length) {
      const loadRatings = () => import('./reviews.js').then(m => m.cards()).catch(() => { /* Optional. */ });
      // Keep the existing batched request, but wait until a shopper approaches a card.
      if (document.getElementById('hero-title') && 'IntersectionObserver' in window) {
        ratingObserver = new IntersectionObserver((entries, observer) => {
          if (observer !== ratingObserver || !entries.some(e => e.isIntersecting && e.target.isConnected)) return;
          observer.disconnect();
          loadRatings();
        }, { rootMargin: '300px 0px' });
        scores.forEach(el => ratingObserver.observe(el));
      } else loadRatings();
    }
    revealObserver?.disconnect();
    const els = document.querySelectorAll('.reveal:not(.in)');
    if (!els.length) return;
    if (!('IntersectionObserver' in window) || UL.reduceMotion()) {
      els.forEach((el) => el.classList.add('in'));
      return;
    }
    const io = new IntersectionObserver((entries) => {
      entries.forEach((en) => {
        if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); }
      });
    }, { rootMargin: '100px 0px', threshold: 0 });
    revealObserver = io;
    els.forEach((el) => io.observe(el));
  };
})();

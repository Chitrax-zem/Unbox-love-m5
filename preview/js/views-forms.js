/*
 * Forms and content pages: customise enquiry, login / register / forgot-password, account,
 * order history + order detail, order tracking, about, contact and policy pages.
 * Submit handlers live in forms.js and talk to the real backend.
 */
(function () {
  const UL = window.UL;
  const e = UL.esc;
  const V = UL.views;
  const P = UL.parts;

  /* ---------- CUSTOMISE ---------- */
  const storefront = new URL(document.documentElement.hasAttribute('data-storefront-root') ? '/' : '../index.html', document.currentScript.src);
  function hamperStudio() {
    return `<fieldset class="hamper-studio" aria-label="Build your hamper">
      <div class="hamper-shelf">
        <div class="hamper-row"><h2>Pick your gifts</h2><button type="button" class="link-btn" data-skip>Skip to enquiry ↓</button></div>
        <p>Pick up to four favourites to preview. You can ask for more in your notes.</p>
        <input type="search" placeholder="Search gifts" aria-label="Search hamper gifts" autocomplete="off">
        <button type="button" class="hamper-jump link-btn"></button>
        <div class="hamper-choices"></div>
        <div class="hamper-row hamper-pages">
          <button type="button" class="link-btn" data-prev>← Back</button>
          <span role="status"></span>
          <button type="button" class="link-btn" data-next>Next →</button>
        </div>
      </div>
      <div class="hamper-desk" tabindex="-1">
        <p class="eyebrow">${UL.icon('sparkle')} Your little box</p>
        ${P.wrapPreview(true)}
        <div class="hamper-picked"></div>
        <div role="group" aria-label="Choose wrapping" class="hamper-wraps">
          ${P.wraps.map(([id, name], i) => `<label><input type="radio" name="hamper-paper" value="${id}" ${i === 0 ? 'checked' : ''}><span>${name}</span></label>`).join('')}
        </div>
        <div class="hamper-row hamper-price" role="status"></div>
        <p class="hint">Illustrative preview. We’ll confirm availability, wrapping, delivery and the final price with you.</p>
        <button type="button" class="btn btn-primary" data-review>Review enquiry ↓</button>
        <div class="hamper-share" hidden>
          <div class="gift-share" role="group" aria-label="Share this hamper">
            <button type="button" class="link-btn" data-action="copy-gift">Copy hamper link</button>
            ${typeof navigator.share === 'function' ? '<button type="button" class="link-btn" data-action="share-gift">Share hamper</button>' : ''}
            <input hidden readonly aria-label="Hamper link">
          </div>
          <small>Only gifts and wrapping are shared. Your notes and contact details stay private.</small>
        </div>
      </div>
    </fieldset>`;
  }

  function mountHamper(root, gifts, query) {
    const studio = root.querySelector('.hamper-studio');
    if (!studio) return;
    const form = root.querySelector('[data-form=enquiry]');
    const search = studio.querySelector('input[type=search]');
    const shelf = studio.querySelector('.hamper-choices');
    const pages = studio.querySelector('.hamper-pages');
    const back = pages.querySelector('[data-prev]');
    const next = pages.querySelector('[data-next]');
    const box = studio.querySelector('.wrap-model');
    const picked = studio.querySelector('.hamper-picked');
    const summary = form.querySelector('[data-hamper-summary]');
    const notes = form.elements.notes;
    // A failed original photo should leave a usable, labelled gift choice.
    studio.addEventListener('error', event => {
      const img = event.target;
      if (img.matches?.('img.photo') && img.complete && !img.naturalWidth) {
        img.outerHTML = UL.art.hamper({});
      }
    }, true);
    const selected = new Set();
    const share = studio.querySelector('.hamper-share');
    if (query.box) {
      const slugs = query.box.length <= 1000 ? query.box.split(',') : [];
      const wrap = [...studio.querySelectorAll('[name=hamper-paper]')].find(r => r.value === query.wrap);
      for (const slug of slugs.slice(0, 4)) {
        const product = gifts.find(p => p.slug === slug);
        if (product) selected.add(product);
      }
      if (wrap && selected.size) wrap.checked = true;
      const notice = root.querySelector('.hamper-arrival');
      notice.textContent = !selected.size ? 'This hamper is unavailable. Pick new gifts below.'
        : selected.size !== slugs.length || !wrap
          ? 'Some choices are unavailable. Review the gifts, wrapping and current prices below.'
          : 'Someone picked these gifts for you to see. Prices reflect the current catalogue.';
    }
    const perPage = 4;
    let page = 0;

    function showShelf() {
      const q = search.value.trim().toLowerCase();
      const matches = gifts.filter(p => (p.name + ' ' + p.categoryName).toLowerCase().includes(q));
      const count = Math.ceil(matches.length / perPage);
      const start = page * perPage;
      shelf.innerHTML = matches.slice(start, start + perPage).map(p => `
        <button type="button" class="hamper-choice" data-pick="${gifts.indexOf(p)}" aria-pressed="${selected.has(p)}">
          <span class="hamper-photo" aria-hidden="true">${UL.artFor(p)}</span>
          <span>${e(p.name)}<strong>${UL.formatINR(p.pricePaise)}</strong></span>
          <span class="hamper-tick">${UL.icon('plus')}${UL.icon('check')}</span>
        </button>`).join('') || '<p>No matching gifts. Try another name or describe your idea below.</p>';
      pages.querySelector('[role=status]').textContent = count ? `Page ${page + 1} of ${count}` : 'No matches';
      back.hidden = next.hidden = count <= 1;
      back.disabled = page === 0;
      next.disabled = page + 1 >= count;
      syncChoices();
    }

    function syncChoices() {
      for (const b of shelf.querySelectorAll('button')) {
        const active = selected.has(gifts[b.dataset.pick]);
        b.setAttribute('aria-pressed', String(active));
        b.disabled = !active && selected.size >= 4;
      }
    }

    function update() {
      const items = [...selected];
      const wrap = studio.querySelector('input:checked').value;
      // Rebuild from an allowlist. Never copy the current URL or any enquiry fields.
      const link = new URL(storefront);
      link.hash = '/customize?' + new URLSearchParams({ box: items.map(p => p.slug).join(','), wrap });
      const field = share.querySelector('input');
      field.hidden = true;
      field.value = items.length ? link.href : '';
      share.hidden = !items.length;
      const label = P.wraps.find(([id]) => id === wrap)[1];
      box.dataset.wrap = wrap;
      box.querySelector('.parcel-items').innerHTML = items.map(p =>
        `<span>${UL.artFor(p, '', 'thumb')}</span>`).join('') || UL.icon('heart');
      picked.innerHTML = items.map((p, i) => `<button type="button" data-remove="${i}" aria-label="Remove ${e(p.name)}">
        ${e(p.name)} ${UL.icon('close')}</button>`).join('');
      const total = items.reduce((sum, p) => sum + p.pricePaise, 0);
      studio.querySelector('.hamper-jump').textContent = `Preview box · ${items.length}/4 · ${UL.formatINR(total)} ↓`;
      studio.querySelector('.hamper-price').innerHTML = `<span>${items.length} of 4 gifts · Item estimate</span><strong>${UL.formatINR(total)}</strong>`;
      // The summary stays separate from the customer's editable text until submission.
      const lines = items.length ? ['Hamper ideas', ...items.map(p => '• ' + p.name)] : [];
      if (items.length || wrap !== 'standard') lines.push('Wrapping request — ' + label);
      summary.textContent = lines.join('\n');
      summary.hidden = !lines.length;
      notes.required = !items.length;
      form.querySelector('label[for=f-notes]').textContent = items.length ? 'More ideas (optional)' : 'Personalisation ideas *';
      form.querySelector('#f-notes-hint').textContent = lines.length
        ? 'Up to ' + Math.max(0, 998 - summary.textContent.length) + ' more characters. Your selection above is included.'
        : 'Tell us about their favourite colours, interests or the message you’d like to add.';
      syncChoices();
    }

    studio.querySelector('.hamper-jump').onclick = () => {
      const desk = studio.querySelector('.hamper-desk');
      desk.focus({ preventScroll: true });
      desk.scrollIntoView({ block: 'start', behavior: UL.reduceMotion() ? 'instant' : 'smooth' });
    };
    search.oninput = () => { page = 0; showShelf(); };
    back.onclick = () => { page--; showShelf(); shelf.querySelector('button:enabled')?.focus(); };
    next.onclick = () => { page++; showShelf(); shelf.querySelector('button:enabled')?.focus(); };
    shelf.onclick = event => {
      const button = event.target.closest('button[data-pick]');
      if (!button || button.disabled) return;
      const product = gifts[button.dataset.pick];
      if (selected.has(product)) selected.delete(product);
      else selected.add(product);
      update();
    };
    picked.onclick = event => {
      const button = event.target.closest('button[data-remove]');
      if (!button) return;
      const index = Number(button.dataset.remove);
      selected.delete([...selected][index]);
      update();
      (picked.children[index] || picked.lastElementChild || search).focus();
    };
    studio.querySelector('.hamper-wraps').onchange = update;
    for (const b of studio.querySelectorAll('[data-review],[data-skip]')) {
      b.onclick = () => {
        form.elements.name.focus({ preventScroll: true });
        form.scrollIntoView({ block: 'start', behavior: UL.reduceMotion() ? 'instant' : 'smooth' });
      };
    }
    showShelf();
    update();
  }


  V.customize = (ctx) => {
    const gifts = P.availableGifts();
    const pre = gifts.find(p => p.slug === ctx.query.product && p.customizable);
    const options = [['', 'No specific product'], ...gifts.filter(p => p.customizable).map((p) => [p.name, p.name])];
    const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
    const wa = UL.whatsappUrl('Hi Unbox Love! I would like to customise a gift.');
    return {
      title: 'Build a hamper — Unbox Love',
      mount: root => mountHamper(root, gifts, ctx.query),
      html: `<div class="page-head"><div class="container"><nav class="crumbs"><a href="#/">Home</a> / Customise</nav><h1>Build a hamper</h1><p>${gifts.length ? 'Choose their favourites, pick a wrap and tell us who it’s for.' : 'Tell us who it’s for and what they love.'}</p></div></div>
      <div class="container" id="enq-root">
        ${ctx.query.box ? '<p role="status" class="hamper-arrival">This hamper is unavailable. You can still send a custom enquiry.</p>' : ''}
        ${gifts.length ? hamperStudio() : '<p class="center">Have a special gift in mind? Describe it in the form below.</p>'}
        <form class="form-card" data-form="enquiry" novalidate>
          <div class="note-box">💌 <strong>Tell us what you have in mind.</strong> We’ll get back to you with ideas, pricing and a delivery estimate. Sending a request creates no order.</div>
          <p data-hamper-summary hidden></p>
          <p class="hint">We’ll save your request and contact details for follow-up. <a href="#/policy/privacy" target="_blank" rel="noopener">Privacy details</a></p>
          <div class="form-grid">
            ${UL.field({ name: 'name', label: 'Your name', required: true, autocomplete: 'name', attrs: 'maxlength="80"' })}
            ${UL.field({ name: 'phone', label: 'Mobile number', required: true, type: 'tel', autocomplete: 'tel' })}
            <div class="full">${UL.field({ name: 'email', label: 'Email', required: true, type: 'email', autocomplete: 'email' })}</div>
            <div class="full">${UL.field({ name: 'product', label: 'Product inspiration (optional)', options, value: pre ? pre.name : '' })}</div>
            ${UL.field({ name: 'occasion', label: 'Occasion', required: true, options: [['', 'Select…'], ...UL.db.occasions.map((o) => [o.name, o.name]), ['Other', 'Something else']] })}
            ${UL.field({ name: 'deliveryDate', label: 'Needed by', type: 'date', attrs: `min="${today}"`, required: true })}
            <div class="full">${UL.field({ name: 'budget', label: 'Budget range (optional)', options: [['', 'No preference'], ['Under ₹1,000', 'Under ₹1,000'], ['₹1,000 – ₹2,500', '₹1,000 – ₹2,500'], ['₹2,500 – ₹5,000', '₹2,500 – ₹5,000'], ['₹5,000+', '₹5,000+']] })}</div>
            <div class="full">${UL.field({ name: 'notes', label: 'Personalisation ideas', required: true, rows: 5, attrs: 'maxlength="1000"', placeholder: 'A name, a message or any other details…', hint: 'The more you tell us, the cuter it gets.' })}</div>
          </div>
          <label class="check" data-field="consent"><input type="checkbox" name="consent" id="f-consent"><span>I agree to be contacted about this enquiry by phone, WhatsApp or email.</span></label>
          <p class="field-error" id="f-consent-err" role="alert"></p>
          <p class="field-error" data-form-error role="alert"></p>
          <div style="display:flex;gap:.8rem;flex-wrap:wrap"><button class="btn btn-primary" type="submit" style="flex:1 1 220px">Send my enquiry 💌</button>
          ${wa ? `<a class="btn btn-ghost" href="${e(wa)}" target="_blank" rel="noopener noreferrer">${UL.icon('chat')} Chat on WhatsApp</a>` : ''}</div>
        </form>
      </div>`,
    };
  };


  /* ---------- AUTH (real: /api/auth/*) ---------- */
  V.login = (ctx) => ({
    title: 'Log in — Unbox Love',
    html: `<div class="container auth-wrap"><h1>Welcome back</h1>
      <form class="form-card" data-form="login" data-next="${e(ctx.query.next || '')}" novalidate>
        ${UL.field({ name: 'email', label: 'Email', type: 'email', required: true, autocomplete: 'email' })}
        ${UL.field({ name: 'password', label: 'Password', type: 'password', required: true, autocomplete: 'current-password' })}
        <p class="field-error" data-form-error role="alert"></p>
        <button class="btn btn-primary btn-block" type="submit">Log in</button>
        <p class="form-foot"><a href="#/forgot-password">Forgot password?</a> · New here? <a href="#/register${ctx.query.next ? '?next=' + e(ctx.query.next) : ''}">Create an account</a></p>
      </form></div>`,
  });

  V.register = (ctx) => ({
    title: 'Create account — Unbox Love',
    html: `<div class="container auth-wrap"><h1>Join Unbox Love</h1>
      <form class="form-card" data-form="register" data-next="${e(ctx.query.next || '')}" novalidate>
        ${UL.field({ name: 'name', label: 'Full name', required: true, autocomplete: 'name' })}
        ${UL.field({ name: 'email', label: 'Email', type: 'email', required: true, autocomplete: 'email' })}
        ${UL.field({ name: 'password', label: 'Password', type: 'password', required: true, autocomplete: 'new-password', hint: '10–128 characters. Avoid common passwords.' })}
        ${UL.field({ name: 'confirm', label: 'Confirm password', type: 'password', required: true, autocomplete: 'new-password' })}
        <p class="hint">We’ll ask for your mobile number at checkout, where it’s used for delivery updates.</p>
        <p class="field-error" data-form-error role="alert"></p>
        <button class="btn btn-primary btn-block" type="submit">Create account</button>
        <p class="form-foot">Already have an account? <a href="#/login${ctx.query.next ? '?next=' + e(ctx.query.next) : ''}">Log in</a></p>
      </form></div>`,
  });

  // No credential, code or challenge is interpolated into the markup.
  P.otp = (email, registering, next) => `
    <form class="form-card otp-card" data-form="verifyOtp" novalidate>
      <svg class="otp-letter" viewBox="0 0 100 74" aria-hidden="true">
        <circle cx="50" cy="37" r="36" fill="#FCE7EA"/>
        <g stroke="#8C2F4B" stroke-width="1.8" stroke-linejoin="round" transform="rotate(-7 50 38)">
          <rect x="21" y="20" width="58" height="39" rx="6" fill="#fff"/>
          <path d="M23 57 47 37Q50 35 53 37L77 57" fill="#FCE7EA"/>
          <path d="M22 23 47 42Q50 44 53 42L78 23" fill="#F6C1CC"/>
          <path d="M50 48C33 37 47 30 50 37C53 30 67 37 50 48Z" fill="#B03A5E"/>
        </g>
        <path fill="#B03A5E" d="M15 10l2 6 6 2-6 2-2 6-2-6-6-2 6-2zm72 32 2 5 5 2-5 2-2 5-2-5-5-2 5-2z"/>
      </svg>
      <h1>Enter your 6-digit code</h1>
      <p class="otp-address" id="otp-address">Check your inbox and spam folder at <strong>${e(email)}</strong></p>
      <label class="sr" for="f-code">6-digit email verification code</label>
      <input id="f-code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code"
        pattern="[0-9]{6}" maxlength="6" required placeholder="••••••" spellcheck="false"
        aria-describedby="otp-address otp-help otp-error">
      <p class="hint" id="otp-help">Use the latest code. It expires in 10 minutes.</p>
      <p class="field-error" role="alert" id="otp-error" data-form-error></p>
      <button type="submit" class="btn btn-primary btn-block">Verify and sign in</button>
      <button type="button" class="otp-link" data-action="otp-resend" aria-live="off" disabled>Resend code in 30s</button>
      <p class="hint" data-otp-status role="status"></p>
      <div class="otp-options">
        <button class="otp-link" type="button" data-action="otp-back">${registering ? 'Change email' : 'Back to login'}</button>
        ${registering ? `<a href="#/login${next ? '?next=' + encodeURIComponent(next) : ''}">Already registered? Log in</a>` : ''}
      </div>
    </form>`;

  V.forgot = () => ({
    title: 'Reset password — Unbox Love',
    html: `<div class="container auth-wrap"><h1>Reset your password</h1>
      <form class="form-card" data-form="forgot">
        <p class="muted" role="status">Enter your verified customer email to request a reset code.</p>
        ${UL.field({ name: 'email', label: 'Email', type: 'email', required: true, autocomplete: 'email' })}
        <fieldset hidden disabled style="border:0;padding:0;margin:0;min-width:0">
          <legend>Choose a new password</legend>
          ${UL.field({ name: 'code', label: 'Reset code', hint: 'Paste the 20 characters from the latest email within 10 minutes.', required: true, autocomplete: 'one-time-code' })}
          ${UL.field({ name: 'password', label: 'New password', type: 'password', hint: '10–128 characters. Avoid common passwords.', required: true, autocomplete: 'new-password', attrs: 'minlength="10" maxlength="128"' })}
          ${UL.field({ name: 'repeat', label: 'Confirm new password', type: 'password', required: true, autocomplete: 'new-password' })}
          <button class="btn btn-ghost" type="button" data-restart>Change email or request another code</button>
        </fieldset>
        <p class="field-error" data-form-error role="alert"></p>
        <button class="btn btn-primary btn-block" type="submit">Email reset code</button>
        <p class="form-foot"><a href="#/login">Back to log in</a></p>
      </form>
    </div>`,
  });


  /* ---------- ORDERS (real: GET /api/orders, GET /api/orders/:id) ---------- */
  const STATUS = { pending_payment: 'Awaiting payment', confirmed: 'Confirmed', processing: 'Being prepared', shipped: 'Shipped', delivered: 'Delivered', cancelled: 'Cancelled', expired: 'Expired reservation' };
  const PAY = { pending: 'Payment pending', paid: 'Paid', failed: 'Payment failed' };
  UL.orderStatusLabel = (o) => `${e(STATUS[o.status] || o.status)} · ${e(PAY[o.paymentStatus] || o.paymentStatus)}`;
  const when = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }); };

  const accountPage = (ctx) => {
    const n = Number(ctx.query?.page);
    return Number.isInteger(n) && n > 0 && n <= 1000 ? n : 1;
  };
  const historyUrl = n => n > 1 ? '#/account?page=' + n : '#/account';

  P.accountNav = active => `<nav class="customer-nav" aria-label="My account">
    ${[['account', 'gift', 'Orders'], ['favourites', 'heart', 'Favourites'], ['track', 'truck', 'Track order']].map(([route, icon, title]) =>
      `<a href="#/${route}" ${route === active ? 'aria-current="page"' : ''}>${UL.icon(icon)}<span>${title}</span></a>`).join('')}
  </nav>`;

  const statusChip = o => {
    const tone = ['cancelled', 'expired'].includes(o.status) ? 'closed' :
      o.status === 'pending_payment' ? 'waiting' : o.status === 'delivered' ? 'complete' : 'active';
    return `<span class="order-chip ${tone}">${e(STATUS[o.status] || o.status)}</span>`;
  };

  function orderUpdate(o) {
    if (o.refund?.status === 'pending') return 'Refund pending';
    if (o.refund?.status === 'recorded') return 'Refund recorded';
    if (o.refund?.status === 'review_required') return 'Refund under review';
    if (o.status === 'shipped' && o.shipment) return 'Tracking available';
    if (o.canResumePayment) return 'Complete payment';
    return '';
  }

  function shipmentCard(o) {
    const s = o.shipment;
    if (!s || !['shipped', 'delivered'].includes(o.status)) return '';
    const courierSites = new Map([
      ['Delhivery', 'https://www.delhivery.com/tracking'],
      ['Blue Dart', 'https://www.bluedart.com/how-to-track'],
      ['DTDC', 'https://www.dtdc.com/track-your-shipment/'],
      ['India Post', 'https://www.indiapost.gov.in/'],
    ]);
    const link = !!s.url && courierSites.get(s.carrier) === s.url;
    return `<section class="shipment-card" aria-labelledby="tracking-title">
      <h2 id="tracking-title">${UL.icon('truck')} Parcel tracking</h2>
      <div class="meta">${s.carrier === 'Other' ? '' : e(s.carrier) + ' · '}Tracking number</div>
      <div class="shipment-id"><strong>${e(s.waybill)}</strong>
        <button class="link-btn" type="button" data-action="copy-number" data-tracking="yes" data-number="${e(s.waybill)}">Copy tracking number</button>
      </div>
      ${link ? `<p>Enter this number on the courier’s site to see the latest scans.</p>
        <a class="btn btn-primary btn-sm" href="${e(s.url)}" target="_blank" rel="noopener noreferrer">Track with ${e(s.carrier)} ↗</a>` : '<p>Ask the store for courier updates using your order number.</p>'}
    </section>`;
  }

  function deliveryHelp(o) {
    if (!['shipped', 'delivered'].includes(o.status)) return '';
    const delivered = o.status === 'delivered';
    return `<details class="form-card">
      <summary>${delivered ? 'Marked delivered but missing?' : 'Parcel delayed or tracking stuck?'}</summary>
      <p>${delivered ? 'Check with the recipient and anyone who may have accepted the parcel.' :
        'If the expected delivery window has passed or the courier hasn’t updated tracking, ask us to check the parcel.'}</p>
      <p>Quote order <strong>${e(o.orderNumber)}</strong> when you <a href="#/contact">contact the store</a>.</p>
    </details>`;
  }

  UL.trackingSummary = o => progress(o) + shipmentCard(o) + deliveryHelp(o);

  function supportBox(o) {
    const topics = ['Delivery', 'Damaged item', 'Refund', 'Other'];
    const elapsed = Date.now() - Date.parse(o.history?.find(h => h.status === 'delivered')?.at);
    if (['confirmed','processing'].includes(o.status) ||
        (o.status === 'delivered' && elapsed >= 0 && elapsed <= 7 * 86400000)) topics.unshift('Cancellation');
    return `<details class="form-card" data-support style="margin-block:1rem;min-width:0;overflow-wrap:anywhere">
      <summary style="cursor:pointer"><strong>Order support · Requests and replies</strong></summary>
      <p>Ask about ${e(o.orderNumber)}. The store reviews each request. Sending a message won’t cancel an order or issue a refund.</p>
      <div data-thread></div>
      <p role="status" data-feedback></p>
      <button class="link-btn" type="button" data-reload>Refresh replies</button>
      <form>
        <label class="field">What do you need help with?
          <select name="topic" required style="width:100%;padding:.7rem">
            <option value="">Choose a reason</option>
            ${topics.map(t => '<option>' + t + '</option>').join('')}
          </select>
        </label>
        <label class="field">Message for the store
          <textarea name="message" rows="4" minlength="5" maxlength="700" required style="width:100%;padding:.7rem"></textarea>
        </label>
        <p class="hint">Include the item and what happened. Please report damage within 48 hours of delivery and keep photos of the item and packaging. Leave out passwords, OTPs and bank details.</p>
        <button type="submit" disabled class="btn btn-primary btn-block">Send request</button>
      </form>
    </details>`;
  }

  function mountSupport(root, orderId, userId) {
    const box = root.querySelector('[data-support]');
    if (!box) return;
    root.querySelector('[data-open-support]').onclick = () => {
      box.open = true;
      box.querySelector('summary').focus();
      box.scrollIntoView({block:'center'});
    };
    const form = box.querySelector('form');
    const send = form.querySelector('button');
    const refresh = box.querySelector('[data-reload]');
    const feedback = box.querySelector('[data-feedback]');
    let version, busy = false;
    async function run(write) {
      if (busy || (write && version === undefined) || UL.auth.user()?.id !== userId) return;
      const topic = form.elements.topic;
      const message = form.elements.message;
      if (write && message.value.trim().length < 5) {
        feedback.textContent = 'Please add at least five characters.';
        return;
      }
      busy = send.disabled = refresh.disabled = true;
      message.readOnly = topic.disabled = write;
      feedback.textContent = write ? 'Sending…' : 'Loading replies…';
      const result = write
        ? await UL.net.post('/api/support', {orderId, version, topic:topic.value, message:message.value.trim()})
        : await UL.net.get('/api/support?orderId=' + encodeURIComponent(orderId));
      if (!box.isConnected || UL.auth.user()?.id !== userId) return;
      busy = refresh.disabled = message.readOnly = topic.disabled = false;
      if (!result.ok || !result.data || (write && !result.data.ticket)) {
        version = undefined;
        feedback.textContent = (result.error?.message || 'Could not confirm the request.') + ' Refresh replies before sending again.';
        return;
      }
      const t = result.data.ticket;
      version = t?.version || 0;
      box.querySelector('[data-thread]').innerHTML = t ? `<h3>${e(t.topic)} · ${e(t.status)}</h3>` +
        t.entries.map(m => `<p style="white-space:pre-wrap"><strong>${e(m.by)} · ${e(m.label)}</strong> · ${when(m.at)}<br>${e(m.message)}</p>`).join('') : '';
      if (write) message.value = '';
      if (!topic.value && t) topic.value = t.topic;
      send.disabled = false;
      send.textContent = t ? 'Send follow-up' : 'Send request';
      feedback.textContent = write ? 'Message saved. Check here for replies.' : t ? 'Sending a follow-up reopens the request.' : 'No requests yet.';
    }
    box.addEventListener('toggle', () => { if (box.open) run(false); });
    refresh.onclick = () => run(false);
    form.onsubmit = ev => { ev.preventDefault(); run(true); };
  }

  function orderRow(o, page) {
    const update = orderUpdate(o);
    const first = o.items[0];
    const count = o.items.reduce((sum, item) => sum + item.quantity, 0);
    return `<a class="line order-row" href="#/order/${encodeURIComponent(o.id)}${page > 1 ? '?page=' + page : ''}">
      <div class="line-img" aria-hidden="true">${first?.image?.url ? UL.artFor({ images: [first.image] }, '', 'thumb') : UL.icon('gift')}</div>
      <div class="order-info">
        <div class="meta">${e(o.orderNumber)} · ${when(o.createdAt)}</div>
        <h3>${e(first?.name || 'Gift box')}${o.items.length > 1 ? ' + ' + (o.items.length - 1) + ' more' : ''}</h3>
        <div class="order-flags">${statusChip(o)} <span>${e(PAY[o.paymentStatus] || o.paymentStatus)}</span></div>
        ${update ? `<strong class="order-update">${e(update)}</strong>` : ''}
      </div>
      <div class="order-value"><strong>${UL.formatINR(o.totalPaise)}</strong>
        <span>${count} ${count === 1 ? 'item' : 'items'}</span><span>View order →</span></div>
    </a>`;
  }

  async function loadHistory(root, userId, page) {
    const panel = root.querySelector('#my-orders');
    const r = await UL.net.get('/api/orders?limit=10&page=' + page);
    if (!panel.isConnected || userId !== UL.auth.user()?.id) return;
    panel.setAttribute('aria-busy', 'false');
    const pg = r.data?.pagination;
    if (!r.ok || !Array.isArray(r.data?.items) || !Number.isInteger(pg?.total)) {
      panel.innerHTML = P.state({ error: true, emoji: '📦', title: 'Couldn’t load your orders',
        text: r.error?.message || 'Please try again.',
        actions: r.status === 401 ? '<a href="#/login?next=account" class="btn btn-primary">Log in</a>' :
          '<button class="btn btn-primary btn-sm" type="button" data-action="reload-route">Try again</button>' });
      return;
    }
    root.querySelector('#order-count').textContent = pg.total;
    if (!r.data.items.length) {
      panel.innerHTML = pg.total ? P.state({ emoji: '📦', title: 'No orders on this page',
        text: 'Return to your most recent orders.', actions: '<a href="#/account">Latest orders</a>' }) :
        P.state({ emoji: '📦', title: 'No orders yet', text: 'Your orders and delivery updates will appear here.',
          actions: '<a class="btn btn-primary btn-sm" href="#/shop">Start gifting</a>' });
      return;
    }
    const pages = Math.min(1000, pg.totalPages);
    panel.innerHTML = `<div class="cart-lines">${r.data.items.map(o => orderRow(o, page)).join('')}</div>
      ${pages > 1 ? `<nav class="order-pages" aria-label="Order history pages">
        ${page > 1 ? `<a href="${historyUrl(page - 1)}">← Newer</a>` : '<span></span>'}
        <span>Page ${page} of ${pages}</span>
        ${page < pages ? `<a href="${historyUrl(page + 1)}">Older →</a>` : '<span></span>'}
      </nav>` : ''}`;
  }

  function progress(o) {
    const guidance = {
      confirmed: 'Your order is confirmed. The next update will show when preparation starts.',
      processing: 'We’re preparing your order. Check back here for dispatch and tracking details.',
      shipped: o.shipment ? 'Use the courier details on this page to follow your parcel.' : 'Your parcel has shipped. Tracking details are currently unavailable.',
      cancelled: 'This order was cancelled. If you paid, check your refund status separately.',
      expired: o.paymentStatus === 'paid'
        ? 'We received your payment after the reservation expired. We can’t fulfil this order. Please don’t pay again. ' +
          (orderUpdate(o) || 'Contact us about your refund') + '.'
        : 'This order expired. Check your payment history before placing a new order.'
    }[o.status];
    // Use only recorded milestones. A cancelled or expired order has no future delivery stages.
    const events = [...(o.history || [])];
    if (events.at(-1)?.status !== o.status) events.push({ status: o.status });
    return `<section class="order-progress" aria-label="Order progress">
      <h2>Order progress</h2><ol>${events.map((event, i) => {
        const current = i === events.length - 1;
        return `<li ${current ? 'aria-current="step"' : ''}>
          <span class="event-marker" aria-hidden="true">${current ? '' : UL.icon('check')}</span>
          <span>${e(current && event.status === 'expired' && o.paymentStatus === 'paid' && o.paidAt && event.at === o.paidAt
            ? 'Payment received after expiry' : STATUS[event.status] || event.status)}</span>
          ${event.at ? `<time datetime="${e(event.at)}">${when(event.at)}</time>` : ''}
        </li>`;
      }).join('')}</ol>
      ${guidance ? '<p>' + e(guidance) + '</p>' : ''}
    </section>`;
  }


  V.account = (ctx = {}) => {
    const u = UL.auth.user();
    if (!u && UL.auth.loadError) {
      return { title: 'Account — Unbox Love', html: `<div class="container auth-wrap">${P.state({ error: true, emoji: '😿', title: 'Could not check your account', text: UL.auth.loadError, actions: '<button class="btn btn-primary" type="button" data-action="refresh-session">Try again</button>' })}</div>` };
    }
    if (!u) {
      return { title: 'Account — Unbox Love', html: `<div class="container auth-wrap">${P.state({ emoji: '🎀', title: 'Log in to see your account', text: 'Your profile and orders live here.', actions: '<a class="btn btn-primary" href="#/login?next=account">Log in</a><a class="btn btn-ghost" href="#/register?next=account">Create account</a>' })}</div>` };
    }
    const page = accountPage(ctx);
    return {
      title: 'My account — Unbox Love',
      html: `<div class="page-head"><div class="container customer-profile">
        <div><h1>Hi, ${e(u.name)}</h1><p>${e(u.email)}
          ${u.emailVerified === true ? `<span class="verified-email">${UL.icon('check')} Email verified</span>` : ''}</p>
        </div><button class="btn btn-ghost btn-sm" type="button" data-action="logout">Log out</button>
      </div></div>
      <div class="container customer-area">
        ${P.accountNav('account')}
        <div class="account-counts">
          <div><strong id="order-count">—</strong> Orders placed</div>
          <a href="#/favourites"><strong>${UL.wish.ready ? UL.wish.ids.length : '—'}</strong> My favourites</a>
          <a href="#/cart"><strong>${UL.cart.readFailed() ? '—' : UL.cart.count()}</strong> In my box</a>
        </div>
        <div id="stock-alerts"></div>
        <div class="customer-heading"><h2>Order history</h2><a href="#/track">Find by number</a></div>
        <p class="hint">Open an order and choose Get help to send a request or read store replies.</p>
        <div id="my-orders" aria-live="polite" aria-busy="true"><p>Loading your orders…</p></div>
      </div>`,
      mount(root) {
        void loadHistory(root, u.id, page);
        const alerts = root.querySelector('#stock-alerts');
        if (u.role === 'customer') import('./stock-alerts.js').then(m=>m.account(alerts,u.id)).catch(()=>{ alerts.textContent = 'Stock alerts unavailable.'; });
      },
    };
  };

  // Once per order in this page session. Only the authenticated server receipt qualifies.
  const celebrated = new Set();
  function celebrate(root, order) {
    const receipt = root.querySelector('.order-receipt');
    if (!receipt || order.status !== 'confirmed' || order.paymentStatus !== 'paid' ||
        !order.id || celebrated.has(order.id) || UL.reduceMotion()) return;
    celebrated.add(order.id);
    const confetti = document.createElement('span');
    confetti.className = 'receipt-confetti';
    confetti.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 18; i++) confetti.append(document.createElement('i'));
    receipt.append(confetti);
    setTimeout(() => confetti.remove(), 1800);
  }

  V.order = async (ctx) => {
    if (!UL.auth.user()) {
      return { title: 'Order — Unbox Love', html: `<div class="container auth-wrap">${P.state({ emoji: '🎀', title: 'Log in to see this order', text: 'Orders are only visible to the account that placed them.', actions: '<a class="btn btn-primary" href="#/login?next=account">Log in</a>' })}</div>` };
    }
    const userId = UL.auth.user().id;
    const r = await UL.net.get('/api/orders/' + encodeURIComponent(ctx.params.id));
    if (userId !== UL.auth.user()?.id || r.status === 401) {
      return { title: 'My orders', html: '<div class="container auth-wrap"><a href="#/login?next=account">Log in to view your orders</a></div>' };
    }
    if (r.status === 404) return { title: 'Order not found — Unbox Love', html: `<div class="container" style="padding:3rem 0">${P.state({ emoji: '🫥', title: 'We couldn’t find that order', text: 'It doesn’t exist on your account.', actions: '<a class="btn btn-primary btn-sm" href="#/account">My orders</a>' })}</div>` };
    if (!r.ok || !r.data?.order) return { title: 'Order — Unbox Love', html: `<div class="container" style="padding:3rem 0">${P.state({ error: true, emoji: '😿', title: 'Couldn’t load this order', text: r.error?.message || 'Please try again.', actions: '<button class="btn btn-primary btn-sm" type="button" data-action="reload-route">Try again</button>' })}</div>` };
    const o = r.data.order;
    const a = o.address || {};
    const back = historyUrl(accountPage(ctx));
    const receipt = o.status === 'pending_payment'
      ? (o.canResumePayment ? 'Order saved · Payment pending' : 'Order saved · Checking payment')
      : o.status === 'confirmed' && o.paymentStatus === 'paid' ? 'Payment received · Order confirmed' : '';
    const payNote = o.paymentStatus === 'paid' ? `Paid${o.paidAt ? ' on ' + when(o.paidAt) : ''}.`
      : o.status === 'pending_payment' && o.canResumePayment
        ? `We’ve saved your order. Complete payment${o.reservationExpiresAt ? ' by ' + when(o.reservationExpiresAt) : ''} to confirm it.`
      : o.status === 'pending_payment' ? 'Payment is awaiting an update. Refresh the status before trying again.'
      : o.status === 'expired' ? 'The payment window closed. Check availability in the shop to order again.' : '';
    return {
      mount: root => {
        mountSupport(root, o.id, userId);
        celebrate(root, o);
      },
      title: `${o.orderNumber} — Unbox Love`,
      html: `<div class="page-head"><div class="container">
        <nav class="crumbs"><a href="${back}">← Order history</a></nav>
        <h1 class="order-title">Order <span>${e(o.orderNumber)}</span></h1>
        <div class="order-flags">${statusChip(o)}<span>Placed ${when(o.createdAt)}</span></div>
        ${receipt ? `<div class="order-receipt" role="status"><strong>${receipt}</strong>
          <span>${UL.formatINR(o.totalPaise)} · ${e(a.city)} ${e(a.pincode)}</span>
          ${o.status === 'pending_payment' ? '<small>Use this order to finish payment. You don’t need to place it again.</small>' : ''}
        </div>` : ''}
      </div></div>
      <div class="container order-detail">
        <div class="order-tools">
          <button class="link-btn" type="button" data-action="copy-number" data-number="${e(o.orderNumber)}" aria-label="Copy number for this order">Copy number</button>
          <button class="link-btn" type="button" data-action="refresh-order">Refresh status</button>
          <button class="link-btn" type="button" data-open-support>Get help</button>
        </div>
        <div class="checkout-layout">
        <div class="order-items">
          ${shipmentCard(o)}
          ${deliveryHelp(o)}
          ${supportBox(o)}
          ${progress(o)}
          <h2>Gifts in this order</h2>
          <div class="cart-lines">${o.items.map((i) => `<div class="line"><div class="line-img">${UL.artFor({ images: [i.image], name: i.name }, null, 'thumb')}</div><div><h3>${e(i.name)}</h3><div class="meta">${UL.formatINR(i.unitPricePaise)} × ${i.quantity}</div></div><div class="line-side"><div class="line-total">${UL.formatINR(i.lineTotalPaise)}</div></div></div>`).join('')}</div>
          ${o.gift ? P.giftSummary(o.gift) : ''}
          <h2>Delivery address</h2>
          <p>${e(o.customer.name)} · ${e(o.customer.phone)}<br>${e(a.line1)}${a.line2 ? ', ' + e(a.line2) : ''}<br>${e(a.city)}, ${e(a.state)} ${e(a.pincode)}</p>
          ${o.refund && o.refund.status !== 'not_required' ? `<section class="note-box" aria-label="Refund information">
            <h2 style="font-size:1.35rem">Refund information</h2>
            ${o.refund.status === 'pending'
              ? '<p>Refund pending. A refund has not yet been recorded.</p>'
              : o.refund.status === 'recorded'
                ? `<p><strong>Refund recorded</strong></p>${o.refund.recordedAt ? `<p>Recorded on ${e(when(o.refund.recordedAt))}</p>` : ''}<p class="muted">This record does not confirm that funds have reached your bank account.</p>`
                : '<p>Refund information requires review. Please contact us about this order.</p>'}
          </section>` : ''}
        </div>
        <aside class="summary" aria-label="Order summary"><h2>Summary</h2>
          <div class="sum-row"><span>Subtotal</span><strong>${UL.formatINR(o.subtotalPaise)}</strong></div>
          ${o.coupon ? `<div class="sum-row"><span>Coupon · ${e(o.coupon.code)}</span><strong>${o.coupon.productOffPaise ? '−' + UL.formatINR(o.coupon.productOffPaise) : UL.formatINR(o.coupon.shippingOffPaise) + ' delivery saved'}</strong></div>` : ''}
          <div class="sum-row"><span>Shipping</span><strong>${o.shippingPaise === 0 ? 'Free' : UL.formatINR(o.shippingPaise)}</strong></div>
          <div class="sum-row total"><span>Total</span><span>${UL.formatINR(o.totalPaise)}</span></div>
          <p class="hint">${e(PAY[o.paymentStatus] || o.paymentStatus)}</p>
          ${payNote ? `<div class="note-box">${payNote}</div>` : ''}
          <p class="payment-feedback" role="status" data-payment-feedback></p>
          ${o.canResumePayment ? `<button class="btn btn-primary btn-block" type="button" data-action="pay-order" data-id="${e(o.id)}" data-number="${e(o.orderNumber)}">${o.canPay ? "Pay now" : "Continue payment"}</button>` : ''}
        </aside>
      </div></div>`,
    };
  };

  /* ---------- TRACK (looks up the signed-in customer's own orders) ---------- */
  V.track = () => {
    if (!UL.auth.user()) {
      return { title: 'Track your order — Unbox Love', html: `<div class="container auth-wrap">${P.state({ emoji: '📦', title: 'Log in to track an order', text: 'We show order status only to the account that placed the order.', actions: '<a class="btn btn-primary" href="#/login?next=track">Log in</a>' })}</div>` };
    }
    return {
      title: 'Track your order — Unbox Love',
      html: `<div class="page-head"><div class="container"><h1>Track your order</h1><p>Enter an order number from your account.</p></div></div>
      <div class="container customer-area" id="track-root">
        ${P.accountNav('track')}
        <form class="form-card" data-form="track" novalidate>
          ${UL.field({ name: 'orderNumber', label: 'Order number', required: true, placeholder: 'UL-AB12CD34', attrs: 'autocapitalize="characters" spellcheck="false" enterkeyhint="search"', hint: 'You can paste the number with or without UL-.' })}
          <button class="btn btn-primary btn-block" type="submit">Track</button>
        </form>
        <div id="track-result" aria-live="polite"></div>
        <p class="center"><a href="#/account">View all my orders</a></p>
      </div>`,
      mount(root) {
        const result = root.querySelector('#track-result');
        root.querySelector('#f-orderNumber').addEventListener('input', () => result.replaceChildren());
      },
    };
  };


  /* ---------- ABOUT / CONTACT ---------- */
  V.about = () => ({
    title: 'Our story — Unbox Love',
    html: `<div class="page-head"><div class="container"><h1>Our story</h1><p>A little box, a lot of love.</p></div></div>
      <div class="container static">
        <p>Unbox Love is a gifting and jewellery brand for people who love giving something cute. The promise is simple: <em>hampers made with love &amp; a little chaos</em> — customised, cute and unforgettable, delivered ${e(UL.config.shipping.coverage)}.</p>
        <p>Want something made just for them? <a href="#/customize">Send us an enquiry</a> or say hi on <a href="${e(UL.config.brand.instagramUrl)}" target="_blank" rel="noopener noreferrer">Instagram</a>.</p>
      </div>`,
  });

  V.contact = () => {
    const c = UL.config.contact;
    const row = (label, val, href) => `<li><strong>${label}:</strong> <a href="${e(href)}">${e(val)}</a></li>`;
    const wa = UL.whatsappUrl('Hi Unbox Love!');
    return {
      title: 'Contact — Unbox Love',
      html: `<div class="page-head"><div class="container"><h1>Customer support</h1><p>Get help with an order or ask about a gift.</p></div></div>
      <div class="container static">
        <section class="note-box">
          <h2>Orders and returns</h2>
          <p>Sign in with the account you used at checkout. Open your order and select <strong>Get help</strong> to request a cancellation or refund, report damage or read replies.</p>
          <a class="btn btn-primary" href="#/account">Open my orders</a>
          <p><a href="#/track">Track a parcel</a> · <a href="#/policy/refunds">Returns and refund policy</a></p>
        </section>
        ${complaints()}
        <h2>Custom gifts and other enquiries</h2><p>Already sent a custom request? Include your enquiry reference when you contact us. You can share a reference photo separately.</p>
        <ul class="info-list">
          <li><a href="${e(UL.config.brand.instagramUrl)}" target="_blank" rel="noopener noreferrer">Instagram · @${e(UL.config.brand.instagramHandle)}</a></li>
          ${wa ? row('WhatsApp', '+' + c.whatsappNumber, wa) : ''}
          ${c.email ? row('Email', c.email, 'mailto:' + c.email) : ''}
          ${c.phone ? row('Phone', c.phone, 'tel:' + c.phone) : ''}
        </ul>
        <a class="btn btn-primary" href="#/customize">Send a customisation enquiry</a>
      </div>`,
    };
  };

  /* ---------- POLICIES ---------- */
  const supportEmail = () => `<a href="mailto:${e(UL.config.contact.email)}">${e(UL.config.contact.email)}</a>`;
  const complaints = () => `<h2>Complaints and escalation</h2>
    <p>Email ${supportEmail()} with your order or enquiry reference, what happened and the outcome you need. You can also email us if you cannot sign in. Never share passwords or verification codes.</p>
    <p>We will acknowledge complaints within 48 hours and resolve them within one month of receipt.</p>`;
  const POLICIES = {
    shipping: {
      title: 'Shipping policy',
      body: () => `<p>Delivery coverage · ${e(UL.config.shipping.coverage)}</p>
        <h2>Charges and timing</h2><p data-standard-fee role="status">Check your cart for delivery charges.</p>
        <p>Allow 1–2 days for preparation. Estimated delivery takes 5–7 working days after dispatch.</p>
        <p>Review the final delivery charge and any discounts at checkout. If you need a gift by a particular date, <a href="#/contact">check with us</a> before ordering. A requested date on a custom enquiry is an estimate until confirmed.</p>
        <h2>Custom orders and delays</h2><p>For personalised items, confirm the preparation time with us before ordering. Delivery depends on courier coverage at your PIN code. If an estimate passes, contact us with your order number so we can check the shipment and discuss <a href="#/policy/refunds">replacement or refund options</a>.</p>
        <h2>Track your gift</h2><p><a href="#/track">Track a parcel</a> or open <a href="#/account">My orders</a> and select Get help if a delivery is late or damaged.</p>`,
    },
    refunds: {
      title: 'Cancellation, return & refund policy',
      body: () => `
        <h2>Request help with an order</h2><p>Open <a href="#/account">My orders</a>, choose your order and select <strong>Get help</strong>. Choose the relevant issue and explain what happened. Check the same order for replies.</p>
        <h2>Before dispatch</h2><p>Select Cancellation under Get help as soon as possible. For a custom gift, tell us which details you want to change. We will check whether work has started and explain the options before confirming a change or cancellation.</p>
        <h2>After delivery</h2><p>You may request cancellation within 7 days after delivery. Tell us why and keep the item and packaging if possible. We review each request. Sending a request does not automatically cancel the order or issue a refund. We do not accept change-of-mind returns, including for personalised gifts.</p>
        <h2>Problems with your order</h2><p>Please report damage within 48 hours of delivery and share photos if available. For missing, damaged, defective, incorrect, misdescribed or late orders, contact us even if the reporting window has passed. These timeframes do not limit your rights under applicable law.</p>
        <p>We will check the issue and arrange a replacement or refund as appropriate. If we need an item returned because of an order problem, we will provide instructions and cover the return cost. Please contact us before sending anything back.</p>
        <h2>Approved refunds</h2><p>We aim to initiate refunds to the original payment method within 5 working days of approval. Your bank may take additional time to show the credit. If a refund is missing, contact us with your order number.</p>
        ${complaints()}`,
    },
    privacy: {
      title: 'Privacy policy',
      body: () => `<h2>Gift enquiries</h2><p>We save your name, phone number, email, request details and contact consent so the store owner can follow up. Leave out passwords, payment details and private information about the recipient.</p>
        <h2>Accounts and orders</h2><p>We use account details for sign-in and email verification, and save favourites and cart items for signed-in customers. Order details include the delivery address, gift message if supplied, payment status and support requests.</p>
        <h2>How we use and share information</h2><p>We use these details to fulfil orders, provide support and protect accounts. Service providers may process the details needed for hosting, email, payments and delivery. We may also disclose information when required by law. Only share recipient details you have permission to provide.</p>
        <p>Browser storage helps keep your session, cart and preferences available. Clearing it may sign you out. Approved reviews may be displayed publicly, so keep personal information out of reviews.</p>
        <h2>Retention and requests</h2><p>We keep information as needed to provide services, maintain records, resolve disputes and meet legal obligations. To request access, correction or deletion, or withdraw consent for follow-up, email ${supportEmail()} from your account address. We may need to verify your identity and explain any records we must retain.</p>
        <p>For questions about your information, <a href="#/contact">contact us</a>.</p>`,
    },
    terms: {
      title: 'Terms & conditions',
      body: () => `<h2>Choosing your gift</h2><p>Review availability, quantity, price, address and delivery charges before placing an order. Check your order status before retrying an interrupted payment.</p>
        <h2>Custom gifts</h2><p>An enquiry starts a conversation. Confirm the design, price and delivery estimate with the store before ordering.</p>
        <h2>Orders and availability</h2><p>Unbox Love lists prices in Indian rupees. Check your order summary for discounts, shipping and the final total. If we cannot fulfil an order, we will contact you and refund any amount paid for unavailable items. We will ask before substituting a gift.</p>
        <h2>Your account</h2><p>Keep sign-in details private. Tell us promptly if you notice an unfamiliar order. Provide accurate delivery information and confirm names, spelling and design details for personalised gifts.</p>
        <p>See our <a href="#/policy/privacy">privacy policy</a> for information about your data. These terms do not limit your rights under applicable law.</p>
        <p>Read about <a href="#/policy/shipping">delivery</a> and <a href="#/policy/refunds">cancellations, returns and refunds</a>.</p>`,
    },
  };
  V.policy = (ctx) => {
    const p = POLICIES[ctx.params.slug];
    if (!p) return V.notFound();
    return {
      async mount(root) {
        const line = root.querySelector('[data-standard-fee]');
        if (!line) return;
        const result = await UL.net.get('/api/shipping');
        const fee = result.data?.feePaise;
        if (!line.isConnected || !result.ok || !Number.isSafeInteger(fee) || fee < 0) return;
        line.textContent = fee === 0 ? 'Standard shipping is free.' : 'Standard shipping is ' + UL.formatINR(fee) + ' per order.';
        const threshold = result.data?.freeFromPaise;
        if (fee && Number.isSafeInteger(threshold) && threshold > 0)
          line.textContent += ' Free delivery on item subtotals of ' + UL.formatINR(threshold) + ' or more before discounts.';
      },
      title: `${p.title} — Unbox Love`, html: `<div class="page-head"><div class="container"><h1>${e(p.title)}</h1></div></div><div class="container static"><p class="policy-meta">Unbox Love · Version ${e(UL.config.policyVersion)} · Updated 28 December 2026</p>${p.body()}<aside class="note-box"><strong>Need help?</strong> Email ${supportEmail()} or <a href="#/contact">see all support options</a>.</aside></div>` };
  };

  V.notFound = () => ({
    title: 'Page not found — Unbox Love',
    html: `<div class="container" style="padding:3rem 0">${P.state({ emoji: '🧸', title: 'This page wandered off', text: 'We couldn’t find what you were looking for.', actions: '<a class="btn btn-primary" href="#/">Back home</a><a class="btn btn-ghost" href="#/shop">Shop gifts</a>' })}</div>`,
  });

})();

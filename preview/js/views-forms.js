/*
 * Forms and content pages: customise enquiry, login / register / forgot-password, account,
 * order history + order detail, order tracking, about, contact and policy pages (DRAFT).
 * Submit handlers live in forms.js and talk to the real backend.
 */
(function () {
  const UL = window.UL;
  const e = UL.esc;
  const V = UL.views;
  const P = UL.parts;

  /* ---------- CUSTOMISE ---------- */
  V.customize = (ctx) => {
    const pre = UL.db.products.find((p) => p.slug === ctx.query.product);
    const options = [['', 'Not sure yet — surprise me'], ...UL.db.products.filter((p) => p.status === 'published' && p.customizable).map((p) => [p.name, p.name])];
    const today = new Date().toISOString().slice(0, 10);
    const wa = UL.whatsappUrl('Hi Unbox Love! I would like to customise a gift.');
    return {
      title: 'Customise a hamper — Unbox Love',
      html: `<div class="page-head"><div class="container"><nav class="crumbs"><a href="#/">Home</a> / Customise</nav><h1>Customise a hamper</h1><p>Customised · cute · unforgettable. Tell us who it’s for and we’ll make it special.</p></div></div>
      <div class="container" style="max-width:820px;padding:2rem 0 4rem" id="enq-root">
        <form class="form-card" data-form="enquiry" novalidate>
          <div class="note-box">💌 <strong>This is an enquiry, not an order.</strong> We’ll get back to you with ideas, pricing and a delivery estimate — you only pay once you agree.</div>
          <div class="mock-banner" role="note"><span aria-hidden="true">ℹ️</span><span><strong>Heads up:</strong> online enquiries aren’t switched on yet. After you fill this in you’ll get a ready-to-send message to share with us on Instagram or WhatsApp — nothing is sent from this page.</span></div>
          <div class="form-grid">
            ${UL.field({ name: 'name', label: 'Your name', required: true, autocomplete: 'name' })}
            ${UL.field({ name: 'phone', label: 'Mobile number', required: true, type: 'tel', autocomplete: 'tel' })}
            <div class="full">${UL.field({ name: 'email', label: 'Email', required: true, type: 'email', autocomplete: 'email' })}</div>
            <div class="full">${UL.field({ name: 'product', label: 'Product or hamper of interest', options, value: pre ? pre.name : '' })}</div>
            ${UL.field({ name: 'occasion', label: 'Occasion', required: true, options: [['', 'Select…'], ...UL.db.occasions.map((o) => [o.name, o.name]), ['Other', 'Something else']] })}
            ${UL.field({ name: 'deliveryDate', label: 'Needed by', type: 'date', attrs: `min="${today}"`, required: true })}
            <div class="full">${UL.field({ name: 'budget', label: 'Budget range (optional)', options: [['', 'No preference'], ['Under ₹1,000', 'Under ₹1,000'], ['₹1,000 – ₹2,500', '₹1,000 – ₹2,500'], ['₹2,500 – ₹5,000', '₹2,500 – ₹5,000'], ['₹5,000+', '₹5,000+']] })}</div>
            <div class="full">${UL.field({ name: 'notes', label: 'Personalisation ideas', required: true, rows: 5, placeholder: 'Their favourite colours, a name or message, things they love… ✨', hint: 'The more you tell us, the cuter it gets.' })}</div>
            <div class="full">${UL.field({ name: 'image', label: 'Reference image (optional)', type: 'file', attrs: 'accept="image/jpeg,image/png,image/webp"', hint: 'JPG, PNG or WebP, up to 5 MB. This form can’t upload files yet; attach it when you message us is kept.' })}</div>
          </div>
          <label class="check" data-field="consent"><input type="checkbox" name="consent" id="f-consent"><span>I agree to be contacted about this enquiry by phone, WhatsApp or email.</span></label>
          <p class="field-error" id="f-consent-err" role="alert"></p>
          <div style="display:flex;gap:.8rem;flex-wrap:wrap"><button class="btn btn-primary" type="submit" style="flex:1 1 220px">Send my enquiry 💌</button>
          ${wa ? `<a class="btn btn-ghost" href="${e(wa)}" target="_blank" rel="noopener noreferrer">${UL.icon('chat')} Chat on WhatsApp</a>` : '<button class="btn btn-ghost" type="button" disabled title="The owner hasn’t supplied a WhatsApp number yet">WhatsApp — not set up yet</button>'}</div>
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
      ${P.state({ emoji: '📬', title: 'Password reset by email isn’t available yet', text: 'This feature hasn’t been built. If you’re locked out of your account, please message us on Instagram and we’ll help.', actions: `<a class="btn btn-primary" href="${e(UL.config.brand.instagramUrl)}" target="_blank" rel="noopener noreferrer">Message us</a><a class="btn btn-ghost" href="#/login">Back to log in</a>` })}
    </div>`,
  });


  /* ---------- ORDERS (real: GET /api/orders, GET /api/orders/:id) ---------- */
  const STATUS = { pending_payment: 'Awaiting payment', confirmed: 'Confirmed', processing: 'Being prepared', shipped: 'Shipped', delivered: 'Delivered', cancelled: 'Cancelled', expired: 'Expired (not paid in time)' };
  const PAY = { pending: 'Payment pending', paid: 'Paid', failed: 'Payment failed' };
  UL.orderStatusLabel = (o) => `${e(STATUS[o.status] || o.status)} · ${e(PAY[o.paymentStatus] || o.paymentStatus)}`;
  const when = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }); };

  V.account = async () => {
    const u = UL.auth.user();
    if (!u && UL.auth.loadError) {
      return { title: 'Account — Unbox Love', html: `<div class="container auth-wrap">${P.state({ error: true, emoji: '😿', title: 'Could not check your account', text: UL.auth.loadError, actions: '<button class="btn btn-primary" type="button" data-action="refresh-session">Try again</button>' })}</div>` };
    }
    if (!u) {
      return { title: 'Account — Unbox Love', html: `<div class="container auth-wrap">${P.state({ emoji: '🎀', title: 'Log in to see your account', text: 'Your profile and orders live here.', actions: '<a class="btn btn-primary" href="#/login?next=account">Log in</a><a class="btn btn-ghost" href="#/register?next=account">Create account</a>' })}</div>` };
    }
    const verification = u.emailVerified === true ? '<p class="note-box">Email verified</p>' : '';
    const r = await UL.net.get('/api/orders?limit=20');
    const orders = r.ok ? r.data.items : [];
    const total = r.ok ? r.data.pagination.total : 0;
    const list = !r.ok ? P.state({ error: true, emoji: '😿', title: 'Couldn’t load your orders', text: r.error.message, actions: '<button class="btn btn-primary btn-sm" type="button" data-action="reload-route">Try again</button>' })
      : !orders.length ? P.state({ emoji: '📦', title: 'No orders yet', text: 'Orders you place will show up here. Only you can see them.', actions: '<a class="btn btn-primary btn-sm" href="#/shop">Start gifting</a>' })
      : `<div class="cart-lines">${orders.map((o) => `<a class="line" href="#/order/${e(o.id)}" style="text-decoration:none;color:inherit"><div></div><div><h3>${e(o.orderNumber)}</h3><div class="meta">${when(o.createdAt)} · ${o.items.reduce((n, i) => n + i.quantity, 0)} item(s)</div><div class="meta">${UL.orderStatusLabel(o)}</div></div><div class="line-side"><div class="line-total">${UL.formatINR(o.totalPaise)}</div></div></a>`).join('')}</div>${total > orders.length ? `<p class="hint">Showing your latest ${orders.length} of ${total} orders.</p>` : ''}`;
    return {
      title: 'My account — Unbox Love',
      html: `<div class="page-head"><div class="container"><h1>Hi, ${e(u.name)} 💗</h1><p>${e(u.email)}</p></div></div>
      <div class="container" style="padding:2rem 0 4rem;max-width:820px">
        ${verification}
        <div class="grid-3" style="grid-template-columns:repeat(auto-fit,minmax(220px,1fr))">
          <div class="stat"><b>${r.ok ? total : '—'}</b><span>Orders placed</span></div>
          <div class="stat"><b>${UL.wish.ready ? UL.wish.ids.length : "-"}</b><span><a href="#/favourites">My favourites</a></span></div>
        </div>
        <h2 style="margin-top:2rem">Order history</h2>
        ${list}
        <div class="state-actions" style="justify-content:flex-start"><a class="btn btn-ghost" href="#/track">Find an order by number</a><button class="btn btn-soft" type="button" data-action="logout">Log out</button></div>
      </div>`,
    };
  };

  V.order = async (ctx) => {
    if (!UL.auth.user()) {
      return { title: 'Order — Unbox Love', html: `<div class="container auth-wrap">${P.state({ emoji: '🎀', title: 'Log in to see this order', text: 'Orders are only visible to the account that placed them.', actions: '<a class="btn btn-primary" href="#/login?next=account">Log in</a>' })}</div>` };
    }
    const r = await UL.net.get('/api/orders/' + encodeURIComponent(ctx.params.id));
    if (r.status === 404) return { title: 'Order not found — Unbox Love', html: `<div class="container" style="padding:3rem 0">${P.state({ emoji: '🫥', title: 'We couldn’t find that order', text: 'It doesn’t exist on your account.', actions: '<a class="btn btn-primary btn-sm" href="#/account">My orders</a>' })}</div>` };
    if (!r.ok) return { title: 'Order — Unbox Love', html: `<div class="container" style="padding:3rem 0">${P.state({ error: true, emoji: '😿', title: 'Couldn’t load this order', text: r.error.message, actions: '<button class="btn btn-primary btn-sm" type="button" data-action="reload-route">Try again</button>' })}</div>` };
    const o = r.data.order;
    const a = o.address || {};
    const payNote = o.paymentStatus === 'paid' ? `Paid${o.paidAt ? ' on ' + when(o.paidAt) : ''}.`
      : o.status === 'pending_payment' ? `Your items are being held for you${o.reservationExpiresAt ? ' until ' + when(o.reservationExpiresAt) : ''}. Pay before then or the order expires automatically.`
      : o.status === 'expired' ? 'This order wasn’t paid in time and has been released.' : '';
    return {
      title: `${o.orderNumber} — Unbox Love`,
      html: `<div class="page-head"><div class="container"><nav class="crumbs"><a href="#/account">My account</a> / <span>${e(o.orderNumber)}</span></nav><h1>Order ${e(o.orderNumber)}</h1><p>${UL.orderStatusLabel(o)} · placed ${when(o.createdAt)}</p></div></div>
      <div class="container" style="padding:2rem 0 4rem"><div class="checkout-layout">
        <div>
          ${payNote ? `<div class="note-box">${payNote}</div>` : ''}
          <div class="cart-lines">${o.items.map((i) => `<div class="line"><div class="line-img">${i.image && i.image.url ? `<img class="photo" src="${e(i.image.url)}" alt="${e(i.image.alt || i.name)}" loading="lazy">` : UL.art.hamper({})}</div><div><h3>${e(i.name)}</h3><div class="meta">${UL.formatINR(i.unitPricePaise)} × ${i.quantity}</div></div><div class="line-side"><div class="line-total">${UL.formatINR(i.lineTotalPaise)}</div></div></div>`).join('')}</div>
          <h2 style="margin-top:1.6rem;font-size:1.35rem">Delivery</h2>
          <p>${e(o.customer.name)} · ${e(o.customer.phone)}<br>${e(a.line1)}${a.line2 ? ', ' + e(a.line2) : ''}<br>${e(a.city)}, ${e(a.state)} ${e(a.pincode)}</p>
          ${o.refund && o.refund.status !== 'not_required' ? `<section class="note-box" aria-label="Refund information">
            <h2 style="font-size:1.35rem">Refund information</h2>
            ${o.refund.status === 'pending'
              ? '<p>Refund pending. A refund has not yet been recorded.</p>'
              : o.refund.status === 'recorded'
                ? `<p><strong>Refund recorded</strong></p>${o.refund.recordedAt ? `<p>Recorded on ${e(when(o.refund.recordedAt))}</p>` : ''}<p class="muted">This record does not confirm that funds have reached your bank account.</p>`
                : '<p>Refund information requires review. Please contact us about this order.</p>'}
          </section>` : ''}
          <h2 style="font-size:1.35rem">Progress</h2>
          <ul class="info-list">${(o.history || []).map((h) => `<li><span><strong>${e(STATUS[h.status] || h.status)}</strong> — ${when(h.at)}</span></li>`).join('')}</ul>
        </div>
        <aside class="summary" aria-label="Order summary"><h2>Summary</h2>
          <div class="sum-row"><span>Subtotal</span><strong>${UL.formatINR(o.subtotalPaise)}</strong></div>
          <div class="sum-row"><span>Shipping</span><strong>${o.shippingPaise === 0 ? 'Free' : UL.formatINR(o.shippingPaise)}</strong></div>
          <div class="sum-row total"><span>Total</span><span>${UL.formatINR(o.totalPaise)}</span></div>
          <p class="hint">${e(PAY[o.paymentStatus] || o.paymentStatus)}</p>
          ${o.canResumePayment ? `<button class="btn btn-primary btn-block" type="button" data-action="pay-order" data-id="${e(o.id)}" data-number="${e(o.orderNumber)}">${o.canPay ? "Pay now" : "Continue payment"}</button>` : ''}
        </aside>
      </div></div>`,
    };
  };

  /* ---------- TRACK (looks up the signed-in customer's own orders) ---------- */
  V.track = () => {
    if (!UL.auth.user()) {
      return { title: 'Track your order — Unbox Love', html: `<div class="container auth-wrap">${P.state({ emoji: '📦', title: 'Log in to track an order', text: 'We show order status only to the account that placed the order.', actions: '<a class="btn btn-primary" href="#/login?next=account">Log in</a>' })}</div>` };
    }
    return {
      title: 'Track your order — Unbox Love',
      html: `<div class="page-head"><div class="container"><h1>Track your order</h1><p>Enter an order number from your account.</p></div></div>
      <div class="container" style="max-width:620px;padding:2rem 0 4rem" id="track-root">
        <form class="form-card" data-form="track" novalidate>
          ${UL.field({ name: 'orderNumber', label: 'Order number', required: true, placeholder: 'e.g. UL-AB12CD34' })}
          <button class="btn btn-primary btn-block" type="submit">Track</button>
        </form>
        <div id="track-result" aria-live="polite"></div>
      </div>`,
    };
  };


  /* ---------- ABOUT / CONTACT ---------- */
  V.about = () => ({
    title: 'Our story — Unbox Love',
    html: `<div class="page-head"><div class="container"><h1>Our story</h1><p>A little box, a lot of love.</p></div></div>
      <div class="container static">
        <div class="draft-banner"><strong>Placeholder copy.</strong> The owner will replace this with the real Unbox Love story. Everything below comes only from the public Instagram bio.</div>
        <p>Unbox Love is a gifting and jewellery brand for people who love giving something cute. The promise is simple: <em>hampers made with love &amp; a little chaos</em> — customised, cute and unforgettable, delivered ${e(UL.config.shipping.coverage)}.</p>
        <p>Want something made just for them? <a href="#/customize">Send us an enquiry</a> or say hi on <a href="${e(UL.config.brand.instagramUrl)}" target="_blank" rel="noopener noreferrer">Instagram</a>.</p>
      </div>`,
  });

  V.contact = () => {
    const c = UL.config.contact;
    const row = (label, val, href) => `<li><strong>${label}:</strong> ${val ? (href ? `<a href="${e(href)}">${e(val)}</a>` : e(val)) : '<em class="muted">not set yet — owner to supply</em>'}</li>`;
    const wa = UL.whatsappUrl('Hi Unbox Love!');
    return {
      title: 'Contact — Unbox Love',
      html: `<div class="page-head"><div class="container"><h1>Say hello</h1><p>We love hearing from you.</p></div></div>
      <div class="container static">
        <ul class="info-list">
          <li>${UL.icon('insta')}<span><strong>Instagram:</strong> <a href="${e(UL.config.brand.instagramUrl)}" target="_blank" rel="noopener noreferrer">@${e(UL.config.brand.instagramHandle)}</a> — DMs are open.</span></li>
        </ul>
        <ul>${row('WhatsApp', wa ? '+' + c.whatsappNumber : '', wa)}${row('Email', c.email, c.email && 'mailto:' + c.email)}${row('Phone', c.phone, c.phone && 'tel:' + c.phone)}</ul>
        <p class="hint">Contact details are configured in <code>js/config.js</code> (later: site settings in the admin). Nothing has been invented here.</p>
        <a class="btn btn-primary" href="#/customize">Send a customisation enquiry</a>
      </div>`,
    };
  };

  /* ---------- POLICIES (DRAFT) ---------- */
  const draftBanner = '<div class="draft-banner"><strong>Draft for owner &amp; legal review.</strong> This text is a starting point, not final legal wording. Items in [brackets] must be decided by the business owner before launch.</div>';
  const POLICIES = {
    shipping: {
      title: 'Shipping policy',
      body: () => `<p>Unbox Love delivers <strong>${e(UL.config.shipping.coverage)}</strong>.</p>
        <h2>Charges</h2><p>The shipping charge is set by the store and the server shows the exact amount in your cart and at checkout before you place an order. <em>[Owner to confirm and describe the real charges here.]</em></p>
        <h2>Dispatch &amp; delivery time</h2><p>[Owner to confirm processing time and typical delivery windows, including festive-season notes.]</p>
        <h2>Delivery problems</h2><p>If your order arrives damaged, is incorrect or is delayed beyond the promised window, contact us — see the <a href="#/policy/refunds">cancellation, return &amp; refund policy</a>.</p>`,
    },
    refunds: {
      title: 'Cancellation, return & refund policy',
      body: () => `<p><strong>Policy version:</strong> <code>${e(UL.config.policyVersion)}</code></p>
        <h2>Change of mind</h2><p>Unless the law says otherwise, we do not offer cancellations, returns or refunds for change of mind after an order is placed. <em>[Owner to confirm this business policy and, if wanted, add the reason — for example items made or customised to order.]</em></p>
        <h2>When we will always help</h2><p>This does <strong>not</strong> limit any rights you have under applicable Indian consumer protection law. Please contact us if your order is:</p>
        <ul><li>damaged or defective on arrival,</li><li>not the item you ordered,</li><li>materially different from its description, or</li><li>delayed well beyond the delivery window we gave you.</li></ul>
        <p>Share your order number and clear photos within [owner to set: number of days] of delivery. We will review every claim fairly and, where a remedy is due, offer a replacement, repair or refund.</p>
        <h2>Customised orders</h2><p>Customisation is agreed with you in writing (price and delivery estimate) before you pay.</p>
        <h2>Complaints and grievances</h2><p>[Owner to supply: name, email and phone of the person who handles complaints, and how quickly complaints are acknowledged and resolved. Indian e-commerce rules generally expect a named grievance contact to be published — please confirm the exact requirements with a legal adviser before launch.]</p>`,
    },
    privacy: {
      title: 'Privacy policy',
      body: () => `<p>We collect only what we need to deliver your gifts: name, contact details, delivery address and order history. Payments will be processed by Razorpay — we never see or store your card details.</p>
        <p>[Owner/legal: add what is collected and why, data retention, third-party processors (hosting, payment, courier, email), your rights, and a grievance contact.]</p>`,
    },
    terms: {
      title: 'Terms & conditions',
      body: () => `<p>[Owner/legal: add terms covering pricing, product availability, customised orders, delivery, intellectual property, liability, and governing law.]</p>`,
    },
  };
  V.policy = (ctx) => {
    const p = POLICIES[ctx.params.slug];
    if (!p) return V.notFound();
    return { title: `${p.title} — Unbox Love`, html: `<div class="page-head"><div class="container"><h1>${e(p.title)}</h1></div></div><div class="container static">${draftBanner}${p.body()}</div>` };
  };

  V.notFound = () => ({
    title: 'Page not found — Unbox Love',
    html: `<div class="container" style="padding:3rem 0">${P.state({ emoji: '🧸', title: 'This page wandered off', text: 'We couldn’t find what you were looking for.', actions: '<a class="btn btn-primary" href="#/">Back home</a><a class="btn btn-ghost" href="#/shop">Shop gifts</a>' })}</div>`,
  });

})();

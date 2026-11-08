/*
 * Forms and content pages: customise enquiry, login/register/forgot (MOCK),
 * account, order tracking (MOCK), about, contact and policy pages (DRAFT).
 * Also contains the submit handlers (UL.forms.*) — these mirror what the
 * future server actions / Zod schemas will validate.
 */
(function () {
  const UL = window.UL;
  const e = UL.esc;
  const V = UL.views;
  const P = UL.parts;

  const MOCK_AUTH = '<div class="mock-banner" role="note"><span aria-hidden="true">⚠️</span><span><strong>Preview only.</strong> This form isn’t connected to a server. Nothing is sent anywhere and no password is stored or checked. The real site will use secure accounts.</span></div>';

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
          <div class="mock-banner" role="note"><span aria-hidden="true">⚠️</span><span><strong>Preview:</strong> your enquiry is saved only in <u>this browser</u> (you can see it under Admin → Enquiries). It is not emailed to anyone yet.</span></div>
          <div class="form-grid">
            ${UL.field({ name: 'name', label: 'Your name', required: true, autocomplete: 'name' })}
            ${UL.field({ name: 'phone', label: 'Mobile number', required: true, type: 'tel', autocomplete: 'tel' })}
            <div class="full">${UL.field({ name: 'email', label: 'Email', required: true, type: 'email', autocomplete: 'email' })}</div>
            <div class="full">${UL.field({ name: 'product', label: 'Product or hamper of interest', options, value: pre ? pre.name : '' })}</div>
            ${UL.field({ name: 'occasion', label: 'Occasion', required: true, options: [['', 'Select…'], ...UL.db.occasions.map((o) => [o.name, o.name]), ['Other', 'Something else']] })}
            ${UL.field({ name: 'deliveryDate', label: 'Needed by', type: 'date', attrs: `min="${today}"`, required: true })}
            <div class="full">${UL.field({ name: 'budget', label: 'Budget range (optional)', options: [['', 'No preference'], ['Under ₹1,000', 'Under ₹1,000'], ['₹1,000 – ₹2,500', '₹1,000 – ₹2,500'], ['₹2,500 – ₹5,000', '₹2,500 – ₹5,000'], ['₹5,000+', '₹5,000+']] })}</div>
            <div class="full">${UL.field({ name: 'notes', label: 'Personalisation ideas', required: true, rows: 5, placeholder: 'Their favourite colours, a name or message, things they love… ✨', hint: 'The more you tell us, the cuter it gets.' })}</div>
            <div class="full">${UL.field({ name: 'image', label: 'Reference image (optional)', type: 'file', attrs: 'accept="image/jpeg,image/png,image/webp"', hint: 'JPG, PNG or WebP, up to 5 MB. In this preview only the file name is kept.' })}</div>
          </div>
          <label class="check" data-field="consent"><input type="checkbox" name="consent" id="f-consent"><span>I agree to be contacted about this enquiry by phone, WhatsApp or email.</span></label>
          <p class="field-error" id="f-consent-err" role="alert"></p>
          <div style="display:flex;gap:.8rem;flex-wrap:wrap"><button class="btn btn-primary" type="submit" style="flex:1 1 220px">Send my enquiry 💌</button>
          ${wa ? `<a class="btn btn-ghost" href="${e(wa)}" target="_blank" rel="noopener noreferrer">${UL.icon('chat')} Chat on WhatsApp</a>` : '<button class="btn btn-ghost" type="button" disabled title="The owner hasn’t supplied a WhatsApp number yet">WhatsApp — not set up yet</button>'}</div>
        </form>
      </div>`,
    };
  };


  /* ---------- AUTH (MOCK) ---------- */
  V.login = (ctx) => ({
    title: 'Log in — Unbox Love',
    html: `<div class="container auth-wrap"><h1>Welcome back</h1>${MOCK_AUTH}
      <form class="form-card" data-form="login" data-next="${e(ctx.query.next || '')}" novalidate>
        ${UL.field({ name: 'email', label: 'Email', type: 'email', required: true, autocomplete: 'email' })}
        ${UL.field({ name: 'password', label: 'Password', type: 'password', required: true, autocomplete: 'current-password' })}
        <button class="btn btn-primary btn-block" type="submit">Log in</button>
        <p class="form-foot"><a href="#/forgot-password">Forgot password?</a> · New here? <a href="#/register${ctx.query.next ? '?next=' + e(ctx.query.next) : ''}">Create an account</a></p>
      </form></div>`,
  });

  V.register = (ctx) => ({
    title: 'Create account — Unbox Love',
    html: `<div class="container auth-wrap"><h1>Join Unbox Love</h1>${MOCK_AUTH}
      <form class="form-card" data-form="register" data-next="${e(ctx.query.next || '')}" novalidate>
        ${UL.field({ name: 'name', label: 'Full name', required: true, autocomplete: 'name' })}
        ${UL.field({ name: 'email', label: 'Email', type: 'email', required: true, autocomplete: 'email' })}
        ${UL.field({ name: 'phone', label: 'Mobile number', type: 'tel', required: true, autocomplete: 'tel' })}
        ${UL.field({ name: 'password', label: 'Password', type: 'password', required: true, autocomplete: 'new-password', hint: 'At least 8 characters.' })}
        ${UL.field({ name: 'confirm', label: 'Confirm password', type: 'password', required: true, autocomplete: 'new-password' })}
        <button class="btn btn-primary btn-block" type="submit">Create account</button>
        <p class="form-foot">Already have an account? <a href="#/login${ctx.query.next ? '?next=' + e(ctx.query.next) : ''}">Log in</a></p>
      </form></div>`,
  });

  V.forgot = () => ({
    title: 'Reset password — Unbox Love',
    html: `<div class="container auth-wrap"><h1>Reset your password</h1>${MOCK_AUTH}
      <form class="form-card" data-form="forgot" novalidate>
        <p class="muted">Enter your email and we’ll send a link that expires and works once. <em>(Emails aren’t connected in this preview.)</em></p>
        ${UL.field({ name: 'email', label: 'Email', type: 'email', required: true, autocomplete: 'email' })}
        <button class="btn btn-primary btn-block" type="submit">Send reset link</button>
        <p class="form-foot"><a href="#/login">Back to log in</a></p>
      </form></div>`,
  });


  /* ---------- ACCOUNT (MOCK) ---------- */
  V.account = () => {
    const u = UL.auth.user();
    if (!u) {
      return { title: 'Account — Unbox Love', html: `<div class="container auth-wrap">${P.state({ emoji: '🎀', title: 'Log in to see your account', text: 'Your profile, saved addresses and orders live here.', actions: '<a class="btn btn-primary" href="#/login">Log in</a><a class="btn btn-ghost" href="#/register">Create account</a>' })}</div>` };
    }
    return {
      title: 'My account — Unbox Love',
      html: `<div class="page-head"><div class="container"><h1>Hi, ${e(u.name)} 💗</h1><p>${e(u.email)} · <span class="preview-pill">MOCK SESSION</span></p></div></div>
      <div class="container" style="padding:2rem 0 4rem;max-width:820px">
        <div class="grid-3" style="grid-template-columns:repeat(auto-fit,minmax(220px,1fr))">
          <div class="stat"><b>${UL.wish.ids.length}</b><span>Favourites saved on this device</span></div>
          <div class="stat na"><b>—</b><span>Orders — not connected in preview</span></div>
          <div class="stat na"><b>—</b><span>Saved addresses — not connected</span></div>
        </div>
        <h2 style="margin-top:2rem">Order history</h2>
        ${P.state({ emoji: '📦', title: 'No orders to show', text: 'Real order history appears here once payments and the database are connected. A customer will only ever see their own orders.' })}
        <div class="state-actions" style="justify-content:flex-start"><a class="btn btn-ghost" href="#/track">Track an order</a><button class="btn btn-soft" type="button" data-action="logout">Log out</button></div>
      </div>`,
    };
  };

  /* ---------- TRACK (MOCK) ---------- */
  V.track = () => ({
    title: 'Track your order — Unbox Love',
    html: `<div class="page-head"><div class="container"><h1>Track your order</h1><p>Enter your order number and the phone or email used at checkout.</p></div></div>
      <div class="container" style="max-width:620px;padding:2rem 0 4rem" id="track-root">
        <form class="form-card" data-form="track" novalidate>
          <div class="mock-banner"><span aria-hidden="true">⚠️</span><span><strong>Preview:</strong> there are no real orders yet, so tracking can’t return anything.</span></div>
          ${UL.field({ name: 'orderNumber', label: 'Order number', required: true, placeholder: 'e.g. UL-10234' })}
          ${UL.field({ name: 'contact', label: 'Phone or email', required: true })}
          <button class="btn btn-primary btn-block" type="submit">Track</button>
        </form>
      </div>`,
  });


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
        <h2>Charges</h2><p>Sample rule in this preview: ${UL.formatINR(UL.config.shipping.flatPaise)} flat shipping, free on orders of ${UL.formatINR(UL.config.shipping.freeAbovePaise)} or more. <em>[Owner to confirm real charges.]</em></p>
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

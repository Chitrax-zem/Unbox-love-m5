/*
 * Form handlers: client-side validation (a convenience only) + submit to the REAL backend.
 * Views (views-*.js) only render markup; they mark forms with data-form="name" and app.js routes the
 * submit event to UL.forms[name]. The server re-validates everything and its messages are shown as-is.
 */
(function () {
  const UL = window.UL;
  const e = UL.esc;
  UL.forms = {};

  const formError = (form, msg) => { const o = form.querySelector('[data-form-error]'); if (o) o.textContent = msg || ''; };
  const busy = (form, on, label) => {
    const b = form.querySelector('[type=submit]');
    if (!b) return;
    if (on) { b.dataset.label = b.textContent; b.disabled = true; if (label) b.textContent = label; }
    else { b.disabled = false; if (b.dataset.label) b.textContent = b.dataset.label; }
  };
  /** Only these in-app destinations are honoured after login (never an arbitrary URL). */
  const NEXT = { checkout: '#/checkout', cart: '#/cart', account: '#/account', orders: '#/account', favourites: '#/favourites' };
  const afterAuth = (next) => { location.hash = NEXT[next] || '#/account'; };

  /* ---------- customise enquiry: NO backend exists, so nothing is "sent" ---------- */
  UL.forms.enquiry = (form) => {
    const f = Object.fromEntries(new FormData(form));
    const errors = {};
    if (String(f.name || '').trim().length < 2) errors.name = 'Please tell us your name.';
    if (!UL.v.phone(f.phone)) errors.phone = 'Enter a valid 10-digit Indian mobile number.';
    if (!UL.v.email(f.email)) errors.email = 'Enter a valid email address.';
    if (!f.occasion) errors.occasion = 'Pick an occasion.';
    if (!f.deliveryDate) errors.deliveryDate = 'When do you need it by?';
    else if (f.deliveryDate < new Date().toISOString().slice(0, 10)) errors.deliveryDate = 'Choose today or a future date.';
    if (String(f.notes || '').trim().length < 10) errors.notes = 'Give us a little more detail (at least 10 characters).';
    const consentBox = form.querySelector('#f-consent');
    const consentErr = form.querySelector('#f-consent-err');
    const ok = UL.showErrors(form, errors);
    consentErr.textContent = consentBox.checked ? '' : 'Please tick to let us contact you about this enquiry.';
    form.querySelector('[data-field=consent]').classList.toggle('invalid', !consentBox.checked);
    if (!ok || !consentBox.checked) { if (ok) consentBox.focus(); return; }

    const text = [
      'Hi Unbox Love! I would like to customise a gift.',
      f.product ? `Product: ${f.product}` : '', `Occasion: ${f.occasion}`, `Needed by: ${f.deliveryDate}`, f.budget ? `Budget: ${f.budget}` : '',
      `Ideas: ${f.notes.trim()}`, `Name: ${f.name.trim()}`, `Mobile: ${f.phone.trim()}`, `Email: ${f.email.trim()}`,
    ].filter(Boolean).join('\n');
    const wa = UL.whatsappUrl(text);
    document.getElementById('enq-root').innerHTML = `<div class="form-card success"><span class="big" aria-hidden="true">💌</span><h2>Your enquiry has not been sent yet</h2>
      <p class="muted">Online enquiries aren’t switched on, so nothing has been saved or sent to us. Send the message below on Instagram${wa ? ' or WhatsApp' : ''} and we’ll reply with ideas and pricing.</p>
      <textarea id="enq-text" rows="9" readonly aria-label="Your enquiry message" style="width:100%">${e(text)}</textarea>
      <div class="state-actions"><button class="btn btn-primary" type="button" data-action="copy-enquiry">Copy message</button>
      <a class="btn btn-ghost" href="${e(UL.config.brand.instagramUrl)}" target="_blank" rel="noopener noreferrer">${UL.icon('insta')} Open Instagram</a>
      ${wa ? `<a class="btn btn-ghost" href="${e(wa)}" target="_blank" rel="noopener noreferrer">${UL.icon('chat')} WhatsApp</a>` : ''}</div></div>`;
    window.scrollTo({ top: 0, behavior: UL.reduceMotion() ? 'auto' : 'smooth' });
  };

  /* ---------- login ---------- */
  UL.forms.login = async (form) => {
    const f = Object.fromEntries(new FormData(form));
    const errors = {};
    if (!UL.v.email(f.email)) errors.email = 'Enter a valid email address.';
    if (!f.password) errors.password = 'Enter your password.';
    formError(form, '');
    if (!UL.showErrors(form, errors)) return;
    busy(form, true, 'Logging in…');
    const r = await UL.auth.signIn({ email: f.email.trim(), password: f.password });
    busy(form, false);
    if (!r.ok) {
      const fieldErrs = UL.problemsToErrors(r.error, { email: ['email', 'Email'], password: ['password', 'Password'] });
      if (Object.keys(fieldErrs).length) UL.showErrors(form, fieldErrs); else formError(form, r.error.message);
      return;
    }
    await UL.cart.load();
    UL.toast('Welcome back!');
    afterAuth(form.dataset.next);
  };

  /* ---------- register ---------- */
  UL.forms.register = async (form) => {
    const f = Object.fromEntries(new FormData(form));
    const errors = {};
    if (String(f.name || '').trim().length < 2) errors.name = 'Please enter your name.';
    if (!UL.v.email(f.email)) errors.email = 'Enter a valid email address.';
    if (String(f.password || '').length < 10) errors.password = 'Use at least 10 characters.';
    else if (String(f.password).length > 128) errors.password = 'Use at most 128 characters.';
    if (f.confirm !== f.password) errors.confirm = 'Passwords don’t match.';
    formError(form, '');
    if (!UL.showErrors(form, errors)) return;
    busy(form, true, 'Creating account…');
    // The role is never sent: the server always creates a "customer".
    const r = await UL.auth.register({ name: f.name.trim(), email: f.email.trim(), password: f.password });
    busy(form, false);
    if (!r.ok) {
      if (r.status === 409) { UL.showErrors(form, { email: r.error.message }); return; }
      const fieldErrs = UL.problemsToErrors(r.error, { name: ['name', 'Name'], email: ['email', 'Email'], password: ['password', 'Password'] });
      if (Object.keys(fieldErrs).length) UL.showErrors(form, fieldErrs); else formError(form, r.error.message);
      return;
    }
    await UL.cart.load();
    UL.toast('Account created — welcome!');
    if (r.data?.emailVerification?.required === true) {
      location.hash = '#/account';
      return;
    }
    afterAuth(form.dataset.next);
  };

  /* ---------- email verification ---------- */
  UL.forms.resendVerification = async (form) => {
    const out = form.querySelector('[data-verification-status]');
    if (!UL.auth.needsVerification() || !out) return;
    out.textContent = '';
    busy(form, true, 'Requesting…');
    try {
      const r = await UL.net.post('/api/auth/verification/resend', {});
      out.textContent = r.ok
        ? 'Request accepted. Check your inbox and spam folder when delivery is available.'
        : r.error.message;
    } finally {
      busy(form, false);
    }
  };

  /* ---------- forgot password: no backend flow exists ---------- */
  UL.forms.forgot = () => {};

  /* ---------- track: looks the number up among the signed-in customer's OWN orders ---------- */
  UL.forms.track = async (form) => {
    const f = Object.fromEntries(new FormData(form));
    const num = String(f.orderNumber || '').trim().toUpperCase();
    if (!UL.showErrors(form, /^UL-[A-Z0-9]{4,12}$/.test(num) ? {} : { orderNumber: 'Order numbers look like UL-AB12CD34.' })) return;
    const out = document.getElementById('track-result');
    busy(form, true, 'Looking…');
    out.innerHTML = '';
    let found = null; let failed = null;
    for (let page = 1; page <= 20 && !found; page++) {
      const r = await UL.net.get('/api/orders?limit=50&page=' + page);
      if (!r.ok) { failed = r; break; }
      found = r.data.items.find((o) => o.orderNumber === num) || null;
      if (page >= (r.data.pagination.totalPages || 0)) break;
    }
    busy(form, false);
    if (failed) { out.innerHTML = UL.parts.state({ error: true, emoji: '😿', title: 'Couldn’t look that up', text: failed.error.message }); return; }
    out.innerHTML = found
      ? `<div class="form-card" style="margin-top:1rem"><h2 style="font-size:1.3rem">${e(found.orderNumber)}</h2><p>${UL.orderStatusLabel(found)}</p><a class="btn btn-primary" href="#/order/${e(found.id)}">View order details</a></div>`
      : UL.parts.state({ emoji: '🔎', title: 'No order with that number on your account', text: 'We only show orders placed from the account you’re logged in to. Double-check the number, or log in with the account you ordered with.' });
  };

  /* ---------- checkout: POST /api/checkout (creates the order; does NOT open any payment) ---------- */
  let idemKey = null;
  const newKey = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '') : (Date.now().toString(36) + Math.random().toString(36).slice(2) + 'xxxxxxxxxxxxxxxx').slice(0, 32));

  UL.forms.checkout = async (form) => {
    const f = Object.fromEntries(new FormData(form));
    const errors = {};
    if (String(f.fullName || '').trim().length < 2) errors.fullName = 'Please enter the recipient’s name.';
    const phone = String(f.phone || '').replace(/[\s-]/g, '').replace(/^(\+91|91|0)(?=\d{10}$)/, '');
    if (!/^[6-9]\d{9}$/.test(phone)) errors.phone = 'Enter a valid 10-digit Indian mobile number.';
    if (String(f.line1 || '').trim().length < 5) errors.line1 = 'Enter the street address.';
    if (String(f.city || '').trim().length < 2) errors.city = 'Enter the city.';
    if (!UL.STATES.includes(f.state)) errors.state = 'Select the state or UT.';
    if (!/^[1-9]\d{5}$/.test(String(f.pin || '').trim())) errors.pin = 'Enter a valid 6-digit PIN code.';
    const ack = form.querySelector('#f-ack');
    const ackErr = form.querySelector('#f-ack-err');
    ackErr.textContent = '';
    form.querySelector('[data-field=ack]').classList.toggle('invalid', !ack.checked);
    formError(form, '');
    const ok = UL.showErrors(form, errors);
    if (!ack.checked) ackErr.textContent = 'Please tick to confirm you’ve read the policy.';
    if (!ok || !ack.checked) { if (ok) ack.focus(); return; }
    if (UL.cart.lines().some((l) => l.issue)) { formError(form, 'Some items in your box need attention. Please fix them in your cart first.'); return; }

    // Send the displayed quote for comparison only.
// The server remains authoritative for all prices.
    let reviewedQuote;
    try {
      reviewedQuote = JSON.parse(f.reviewedQuote);
    } catch {
      formError(form, 'Please return to your cart and review your total.');
      return;
    }
    idemKey = idemKey || newKey();
    const body = {
      idempotencyKey: idemKey, name: f.fullName.trim(), phone, reviewedQuote,
      address: { line1: f.line1.trim(), line2: (f.line2 || '').trim(), city: f.city.trim(), state: f.state, pincode: f.pin.trim() },
    };
    busy(form, true, 'Placing your order…');
    const r = await UL.net.post('/api/checkout', body);
    busy(form, false);
    if (!r.ok) {
      if (r.status === 401) { UL.auth.signOut(); return; }
      const map = { name: ['fullName', 'Name'], phone: ['phone', 'Mobile number'], 'address.line1': ['line1', 'Address'], 'address.line2': ['line2', 'Address line 2'], 'address.city': ['city', 'City'], 'address.state': ['state', 'State'], 'address.pincode': ['pin', 'PIN code'] };
      const fieldErrs = UL.problemsToErrors(r.error, map);
      if (Object.keys(fieldErrs).length) UL.showErrors(form, fieldErrs); else formError(form, r.error.message);
      if (r.status === 409) {
        idemKey = null;
        await UL.cart.load();
        if (r.error.code === 'checkout_quote_changed') {
          UL.toast('Your cart or prices changed. Please review your updated box.', 'info');
          location.hash = '#/cart';
        }
      }
      return;
    }
    idemKey = null;
    await UL.cart.load();
    UL.toast('Order created. Check your order page for its current status.', 'info');
    location.hash = '#/order/' + encodeURIComponent(r.data.order.id);
  };

  /* ---------- pay an order: Razorpay Checkout, TEST MODE ONLY ---------- */
  let rzpLoading = null;
  const loadRazorpay = () => {
    if (window.Razorpay) return Promise.resolve(window.Razorpay);
    rzpLoading = rzpLoading || new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://checkout.razorpay.com/v1/checkout.js'; s.async = true;
      s.onload = () => (window.Razorpay ? resolve(window.Razorpay) : reject(new Error('unavailable')));
      s.onerror = () => { rzpLoading = null; reject(new Error('unavailable')); };
      document.head.appendChild(s);
    });
    return rzpLoading;
  };

  /** Gets the Razorpay order the server already created for this order, opens Checkout, and sends the result to
   *  POST /api/payments/verify. The browser's "success" callback is never trusted: the server checks the signature. */
  UL.payOrder = async (btn) => {
    const orderId = btn.dataset.id;
    btn.disabled = true;
    const done = () => { btn.disabled = false; };
    const r = await UL.net.post('/api/orders/' + encodeURIComponent(orderId) + '/payment');
    if (!r.ok) { UL.toast(r.error.message, 'error', 6000); done(); UL.router.refresh(); return; }
    const pay = r.data.payment;
    if (!pay || typeof pay.keyId !== 'string') { UL.toast('Online payment isn’t set up on the server yet.', 'error'); done(); return; }
    if (!/^rzp_test_/.test(pay.keyId)) { UL.toast('This storefront only opens Razorpay in test mode. Payment was not started.', 'error', 7000); done(); return; }
    let Rzp;
    try { Rzp = await loadRazorpay(); } catch (er) { UL.toast('Couldn’t load Razorpay. Check your connection and try again.', 'error'); done(); return; }
    const u = UL.auth.user() || {};
    const outcome = await new Promise((resolve) => {
      const rzp = new Rzp({
        key: pay.keyId, amount: pay.amountPaise, currency: pay.currency, order_id: pay.razorpayOrderId,
        name: 'Unbox Love', description: 'Order ' + (btn.dataset.number || ''), prefill: { name: u.name || '', email: u.email || '' }, theme: { color: '#8C2F4B' },
        handler: async (resp) => {
          const v = await UL.net.post('/api/payments/verify', { orderId, razorpayOrderId: resp.razorpay_order_id, razorpayPaymentId: resp.razorpay_payment_id, razorpaySignature: resp.razorpay_signature });
          resolve(v.ok ? 'paid' : v.error.code === 'paid_after_expiry' ? 'refund' : 'failed');
        },
        modal: { ondismiss: () => resolve('dismissed') },
      });
      rzp.open();
    });
    done();
    UL.toast(outcome === 'paid' ? 'Payment received — thank you!' : outcome === 'refund' ? 'Your payment arrived after the hold expired. We’ll refund it.' : outcome === 'failed' ? 'We couldn’t confirm that payment yet. Check your order status shortly.' : 'Payment cancelled — your order is still held for a short while.', outcome === 'paid' ? 'ok' : 'info', 6000);
    UL.router.refresh();
  };
})();

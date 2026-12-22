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
  const NEXT = { checkout: '#/checkout', cart: '#/cart', account: '#/account', orders: '#/account', track: '#/track', favourites: '#/favourites' };
  const afterAuth = (next) => { location.hash = Object.hasOwn(NEXT, next) ? NEXT[next] : '#/account'; };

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

  // Only pause the action that failed. The server still enforces every limit.
  function retrySeconds(r) {
    if (r.status !== 429 && r.status !== 503) return 0;
    const seconds = r.retryAfterSec;
    if (Number.isSafeInteger(seconds) && seconds > 0 && seconds <= 86400) return seconds;
    return r.status === 429 ? 60 : 30;
  }
  const duration = seconds => seconds < 60 ? `${seconds}s`
    : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;

  function pauseAuthSubmit(form, r) {
    const delay = retrySeconds(r);
    if (!delay) return false;
    const until = Date.now() + delay * 1000;
    const button = form.querySelector('[type=submit]');
    const label = button.textContent;
    formError(form, r.error.message);
    // Keep the alert static so screen readers don't announce every tick.
    function tick() {
      if (!form.isConnected) return;
      const left = Math.ceil((until - Date.now()) / 1000);
      button.disabled = left > 0;
      button.textContent = left > 0 ? `Try again in ${duration(left)}` : label;
      if (left > 0) setTimeout(tick, 1000);
      else formError(form, '');
    }
    tick();
    return true;
  }

  /* ---------- login ---------- */
  UL.forms.login = async (form) => {
    if (form.querySelector('[type=submit]').disabled) return;
    const f = Object.fromEntries(new FormData(form));
    const errors = {};
    if (!UL.v.email(f.email)) errors.email = 'Enter a valid email address.';
    if (!f.password) errors.password = 'Enter your password.';
    formError(form, '');
    if (!UL.showErrors(form, errors)) return;
    busy(form, true, 'Logging in…');
    const r = await UL.auth.signIn({ email: f.email.trim(), password: f.password });
    if (!form.isConnected) return;
    busy(form, false);
    if (!r.ok) {
      if (pauseAuthSubmit(form, r)) return;
      const fieldErrs = UL.problemsToErrors(r.error, { email: ['email', 'Email'], password: ['password', 'Password'] });
      if (Object.keys(fieldErrs).length) UL.showErrors(form, fieldErrs); else formError(form, r.error.message);
      return;
    }
    if (r.status === 202) return showOtp(form, f.email.trim(), r.data);
    UL.toast('Welcome back!');
    afterAuth(form.dataset.next);
  };

  /* ---------- register ---------- */
  UL.forms.register = async (form) => {
    if (form.querySelector('[type=submit]').disabled) return;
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
    if (!form.isConnected) return;
    busy(form, false);
    if (!r.ok) {
      if (pauseAuthSubmit(form, r)) return;
      const fieldErrs = UL.problemsToErrors(r.error, { name: ['name', 'Name'], email: ['email', 'Email'], password: ['password', 'Password'] });
      if (Object.keys(fieldErrs).length) UL.showErrors(form, fieldErrs); else formError(form, r.error.message);
      return;
    }
    showOtp(form, f.email.trim(), r.data);
  };

  /* ---------- pending email verification (in memory for this form only) ---------- */
  const pendingForms = new WeakMap();
  const resendAt = data => Date.now() + 1000 * Math.max(30, Number(data.resendAfterSec) || 30);
  function updateOtpButtons(form, state) {
    clearTimeout(state.timer);
    if (!form.isConnected || pendingForms.get(form) !== state) return;
    const button = form.querySelector('[data-action=otp-resend]');
    const verify = form.querySelector('[type=submit]');
    const seconds = Math.max(0, Math.ceil((state.availableAt - Date.now()) / 1000));
    const verifyWait = Math.max(0, Math.ceil((state.verifyAt - Date.now()) / 1000));
    button.disabled = state.busy || seconds > 0;
    verify.disabled = state.busy || verifyWait > 0;
    const verifyLabel = state.busy && !state.sending ? 'Verifying…'
      : verifyWait ? `Verify in ${duration(verifyWait)}` : state.verifyLabel;
    if (verify.textContent !== verifyLabel) verify.textContent = verifyLabel;
    const label = state.sending ? 'Requesting…' : seconds ? `Resend code in ${duration(seconds)}` : 'Resend code';
    if (button.textContent !== label) button.textContent = label;
    if (seconds || verifyWait) state.timer = setTimeout(() => updateOtpButtons(form, state), 1000);
  }

  function showOtp(previous, email, data) {
    const wrap = previous.closest('.auth-wrap');
    const next = Object.hasOwn(NEXT, previous.dataset.next) ? previous.dataset.next : '';
    const registering = previous.dataset.form === 'register';
    previous.reset();
    wrap.innerHTML = UL.parts.otp(email, registering, next);
    document.title = 'Verify email — Unbox Love';
    const form = wrap.querySelector('form');
    const state = { email, challenge: data.challenge, next, availableAt: resendAt(data), busy: false,
      verifyAt: 0, verifyLabel: form.querySelector('[type=submit]').textContent };
    pendingForms.set(form, state);
    updateOtpButtons(form, state);
    const input = form.elements.namedItem('code');
    input.addEventListener('input', () => {
      input.removeAttribute('aria-invalid');
      formError(form, '');
    });
    window.scrollTo({ top: 0, behavior: 'instant' });
    input.focus();
  }

  async function otpRequest(form, resend) {
    const state = pendingForms.get(form);
    if (!state || state.busy || Date.now() < (resend ? state.availableAt : state.verifyAt)) return;
    const input = form.elements.namedItem('code');
    const status = form.querySelector('[data-otp-status]');
    const back = form.querySelector('[data-action=otp-back]');
    const code = input.value;
    formError(form, '');
    status.textContent = '';
    if (!resend && !/^[0-9]{6}$/.test(code)) {
      input.setAttribute('aria-invalid', 'true');
      formError(form, 'Enter all six digits from the email.');
      input.focus();
      return;
    }
    state.busy = true;
    state.sending = resend;
    input.readOnly = back.disabled = true;
    updateOtpButtons(form, state);
    try {
      const { email, challenge } = state;
      const r = resend ? await UL.auth.resendOtp({ email, challenge })
        : await UL.auth.verifyOtp({ email, challenge, code });
      if (!form.isConnected) return;
      if (!r.ok) {
        const delay = retrySeconds(r);
        if (delay) state[resend ? 'availableAt' : 'verifyAt'] = Date.now() + delay * 1000;
        formError(form, r.error.message);
        if (!resend && r.status === 400) {
          input.setAttribute('aria-invalid', 'true');
          input.value = '';
        }
        return;
      }
      input.value = '';
      if (resend) {
        state.challenge = r.data.challenge;
        state.availableAt = resendAt(r.data);
        input.removeAttribute('aria-invalid');
        status.textContent = 'Check your inbox for the latest code. If no email arrives, try logging in again.';
      } else {
        pendingForms.delete(form);
        clearTimeout(state.timer);
        UL.toast('Email verified. You’re signed in!');
        afterAuth(state.next);
      }
    } catch {
      if (form.isConnected) formError(form, 'Could not complete the request. Please try again.');
    } finally {
      if (form.isConnected && pendingForms.has(form)) {
        state.busy = state.sending = false;
        input.readOnly = back.disabled = false;
        updateOtpButtons(form, state);
        input.focus();
      }
    }
  }
  UL.forms.verifyOtp = form => otpRequest(form, false);
  UL.forms.resendOtp = form => otpRequest(form, true);

  /* ---------- forgot password: no backend flow exists ---------- */
  UL.forms.forgot = () => {};

  /* ---------- track: looks the number up among the signed-in customer's OWN orders ---------- */
  UL.forms.track = async (form) => {
    const userId = UL.auth.user()?.id;
    if (!userId || form.querySelector('[type=submit]').disabled) return;
    const input = form.elements.orderNumber;
    const out = document.getElementById('track-result');
    out.replaceChildren();
    const code = input.value.trim().toUpperCase().replace(/^UL-/, '');
    if (!UL.showErrors(form, /^[A-Z0-9]{4,12}$/.test(code) ? {} : { orderNumber: 'Use an order number like UL-AB12CD34.' })) return;
    const number = 'UL-' + code;
    input.value = number;
    input.readOnly = true;
    busy(form, true, 'Looking up your order…');
    try {
      const r = await UL.net.get('/api/orders?limit=1&orderNumber=' + encodeURIComponent(number));
      if (!form.isConnected || UL.auth.user()?.id !== userId) return;
      if (!r.ok || !Array.isArray(r.data?.items)) {
        out.innerHTML = UL.parts.state({ error: true, emoji: '📦', title: 'Couldn’t look that up',
          text: r.error?.message || 'Try again in a moment.',
          actions: r.status === 401 ? '<a href="#/login?next=track">Log in again</a>' : '' });
        return;
      }
      const found = r.data.items.find(o => o.orderNumber === number);
      out.innerHTML = found
        ? `<div class="form-card"><h2>${e(found.orderNumber)}</h2><p>${UL.orderStatusLabel(found)}</p><a class="btn btn-primary" href="#/order/${encodeURIComponent(found.id)}">View order details</a></div>`
        : UL.parts.state({ emoji: '🔎', title: 'No order with that number on your account', text: 'Check the number and the account you used to order.' });
    } finally {
      input.readOnly = false;
      busy(form, false);
    }
  };

  /* ---------- checkout: POST /api/checkout (creates the order; does NOT open any payment) ---------- */
  let idemKey = null;
  const newKey = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '') : (Date.now().toString(36) + Math.random().toString(36).slice(2) + 'xxxxxxxxxxxxxxxx').slice(0, 32));

  const addressFields = ['fullName', 'phone', 'line1', 'line2', 'city', 'state', 'pin'];
  const cartConflicts = new Set(['checkout_quote_changed', 'cart_has_issues', 'cart_empty',
    'cart_changed', 'insufficient_stock', 'product_unavailable']);
  let submitting = false;
  let pendingRefresh = null;
  UL.on('auth', () => { idemKey = null; });

  function delivery(form) {
    const values = {};
    for (const key of addressFields) values[key] = form.elements[key].value.trim();
    values.phone = values.phone.replace(/[\s-]/g, '').replace(/^(\+91|91|0)(?=\d{10}$)/, '');
    values.pin = values.pin.replace(/\s/g, '');
    return values;
  }

  function deliveryErrors(f) {
    const errors = {};
    function check(key, min, max, message) {
      if (f[key].length < min) errors[key] = message;
      else if (f[key].length > max) errors[key] = 'Use at most ' + max + ' characters.';
      else if (/[\u0000-\u001f<>]/.test(f[key])) errors[key] = 'Remove angle brackets or control characters.';
    }
    check('fullName', 2, 80, 'Enter the recipient’s full name.');
    if (!/^[6-9]\d{9}$/.test(f.phone)) errors.phone = 'Enter a valid 10-digit Indian mobile number.';
    check('line1', 5, 120, 'Enter the house number and street or area (at least 5 characters).');
    check('line2', 0, 120);
    check('city', 2, 60, 'Enter the city or town.');
    if (!UL.STATES.includes(f.state)) errors.state = 'Select the state or UT.';
    if (!/^[1-9]\d{5}$/.test(f.pin)) errors.pin = 'Enter 6 digits. A PIN cannot start with zero.';
    return errors;
  }

  function showField(control, message) {
    control.closest('[data-field]').classList.toggle('invalid', !!message);
    if (message) control.setAttribute('aria-invalid', 'true');
    else control.removeAttribute('aria-invalid');
    control.form.querySelector('#' + control.id + '-err').textContent = message || '';
  }

  UL.checkout = {
    mount(form) {
      form.dataset.customer = UL.auth.user()?.id;
      function validate({ target, type }) {
        if (type === 'input' && !target.hasAttribute('aria-invalid')) return;
        if (addressFields.includes(target.name)) showField(target, deliveryErrors(delivery(form))[target.name]);
        if (target.name === 'ack' && target.checked) showField(target, '');
      }
      form.addEventListener('focusout', validate);
      form.addEventListener('input', validate);
    },

    async refresh(root) {
      if (submitting) { pendingRefresh = root; return; }
      const form = root.querySelector('[data-form="checkout"]');
      const customer = UL.auth.user()?.id;
      // Keep only editable fields across this render. Never copy the quote or consent.
      if (form && form.dataset.customer === customer && UL.cart.readFailed()) {
        // Keep the draft in the current form while the latest quote is unavailable.
        form.hidden = true;
        form.elements.ack.checked = false;
        form.querySelector('[type=submit]').disabled = true;
        const aside = root.querySelector('.checkout-layout aside');
        aside.innerHTML = UL.parts.cartError();
        if (!UL.drawer.isOpen()) aside.querySelector('button').focus();
        return;
      }
      const fields = form && form.dataset.customer === customer && addressFields.map(key => [key, form.elements[key].value]);
      await UL.router.refresh();
      const next = root.querySelector('[data-form="checkout"]');
      if (!fields || !next || !customer || customer !== UL.auth.user()?.id) return;
      for (const [key, value] of fields) next.elements[key].value = value;
      const details = root.querySelector('.checkout-layout details');
      details.open = true;
      details.querySelector('summary').insertAdjacentHTML('afterend', '<p class="review-change" role="status">Your box changed. Review the items and total before confirming again.</p>');
      if (!UL.drawer.isOpen()) details.querySelector('summary').focus();
    },
  };

  UL.forms.checkout = async (form) => {
    const button = form.querySelector('[type=submit]');
    const customer = UL.auth.user()?.id;
    if (submitting || form.hidden || button.disabled || !customer || form.dataset.customer !== customer || !form.isConnected) return;
    const f = delivery(form);
    const ack = form.elements.ack;
    const ok = UL.showErrors(form, deliveryErrors(f));
    showField(ack, ack.checked ? '' : 'Please confirm you’ve read the policy.');
    if (!ok || !ack.checked) { if (ok) ack.focus(); return; }
    if (UL.cart.readFailed() || !UL.cart.totals().canCheckout || UL.cart.lines().some(l => l.issue)) {
      formError(form, 'Please return to your cart to review your items.');
      return;
    }

    // The server compares the displayed quote with current prices before creating an order.
    let reviewedQuote;
    try { reviewedQuote = JSON.parse(form.elements.reviewedQuote.value); }
    catch { formError(form, 'Please return to your cart and review your total.'); return; }
    const key = idemKey || newKey();
    idemKey = key;
    const body = {
      idempotencyKey: key, name: f.fullName, phone: f.phone, reviewedQuote,
      address: { line1: f.line1, line2: f.line2, city: f.city, state: f.state, pincode: f.pin },
    };
    const history = form.querySelector('[data-check-orders]');
    history.hidden = true;
    submitting = true;
    busy(form, true, 'Placing your order…');
    const controls = [...form.querySelectorAll('input, select')];
    controls.forEach(control => { control.disabled = true; });
    let blocked = false;
    try {
      const r = await UL.net.post('/api/checkout', body);
      if (customer !== UL.auth.user()?.id || idemKey !== key) return;
      if (r.ok && r.data?.order?.id) {
        idemKey = null;
        blocked = true;
        if (form.isConnected) {
          UL.toast('Order created. Check your order page for its current status.', 'info');
          location.hash = '#/order/' + encodeURIComponent(r.data.order.id);
        }
        await UL.cart.load();
        return;
      }
      if (r.status === 401) { idemKey = null; await UL.auth.signOut(); return; }
      const code = r.error?.code;
      if (cartConflicts.has(code)) {
        idemKey = null;
        blocked = true;
        await UL.cart.load();
        return;
      }
      if (!form.isConnected) return;
      if (['checkout_attempt_closed', 'payment_unavailable', 'idempotency_conflict'].includes(code)) {
        blocked = true;
        idemKey = null;
        formError(form, r.error.message);
        history.hidden = false;
        await UL.cart.load({ silent: true });
      } else if (r.ok || !r.status || (r.status >= 500 && code !== 'payments_not_configured')) {
        // A lost response can hide a successful order. Only retry on an explicit tap, with the same key.
        formError(form, code === 'payment_setup_pending' ? r.error.message :
          'We couldn’t confirm your order. Check your order history first. If it’s missing, retry here with the same details.');
        history.hidden = false;
      } else {
        const map = { name: ['fullName', 'Name'], phone: ['phone', 'Mobile number'], 'address.line1': ['line1', 'Address'], 'address.line2': ['line2', 'Address line 2'], 'address.city': ['city', 'City'], 'address.state': ['state', 'State'], 'address.pincode': ['pin', 'PIN code'] };
        const fieldErrs = UL.problemsToErrors(r.error, map);
        if (Object.keys(fieldErrs).length) {
          controls.forEach(control => { control.disabled = false; });
          UL.showErrors(form, fieldErrs);
        } else formError(form, r.error.message);
      }
    } finally {
      submitting = false;
      const root = pendingRefresh;
      pendingRefresh = null;
      if (root && form.isConnected && customer === UL.auth.user()?.id && location.hash.split('?')[0] === '#/checkout') {
        await UL.checkout.refresh(root);
      }
      controls.forEach(control => { control.disabled = false; });
      busy(form, false);
      button.disabled = blocked;
      if (blocked && form.isConnected && !history.hidden) button.textContent = 'Review order history first';
      if (form.isConnected && form.querySelector('[data-form-error]').textContent) {
        form.querySelector('[data-form-error]').scrollIntoView({ block: 'nearest' });
      }
    }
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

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

  // Keep the same request ID on retry. No enquiry details go into browser storage.
  UL.forms.enquiry = async (form) => {
    if (form.querySelector('[type=submit]').disabled) return;
    formError(form, '');
    const f = Object.fromEntries(new FormData(form));
    const errors = {};
    if (String(f.name || '').trim().length < 2) errors.name = 'Please tell us your name.';
    if (!UL.v.phone(f.phone)) errors.phone = 'Enter a valid 10-digit Indian mobile number.';
    if (!UL.v.email(f.email)) errors.email = 'Enter a valid email address.';
    if (!f.occasion) errors.occasion = 'Pick an occasion.';
    if (!f.deliveryDate) errors.deliveryDate = 'When do you need it by?';
    else if (f.deliveryDate < new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10)) errors.deliveryDate = 'Choose today or a future date.';
    const summary = form.querySelector('[data-hamper-summary]')?.textContent || '';
    if (form.elements.notes.required && String(f.notes || '').trim().length < 10) {
      errors.notes = 'Give us a little more detail (at least 10 characters).';
    }
    if (summary) f.notes = [summary, f.notes].filter(Boolean).join('\n\n');
    if (f.notes.length > 1000) errors.notes = 'Shorten your ideas by ' + (f.notes.length - 1000) + ' characters to include your hamper.';
    const consentBox = form.querySelector('#f-consent');
    const consentErr = form.querySelector('#f-consent-err');
    const ok = UL.showErrors(form, errors);
    consentBox.setAttribute('aria-describedby', consentErr.id);
    consentBox.setAttribute('aria-invalid', String(!consentBox.checked));
    consentErr.textContent = consentBox.checked ? '' : 'Please tick to let us contact you about this enquiry.';
    form.querySelector('[data-field=consent]').classList.toggle('invalid', !consentBox.checked);
    if (!ok || !consentBox.checked) { if (ok) consentBox.focus(); return; }

    form.dataset.requestId ||= crypto.randomUUID();
    // Keep the visible details in sync with the submitted snapshot, even on slow connections.
    const controls = [...form.querySelectorAll('input:enabled, select:enabled, textarea:enabled')];
    const studio = form.closest('#enq-root')?.querySelector('.hamper-studio');
    if (studio) studio.disabled = true;
    controls.forEach(control => { control.disabled = true; });
    busy(form, true, 'Sending…');
    let r;
    try {
      r = await UL.net.post('/api/enquiries', { ...f, consent: true, requestId: form.dataset.requestId });
    } finally {
      if (studio) studio.disabled = false;
      controls.forEach(control => { control.disabled = false; });
      busy(form, false);
    }
    if (!form.isConnected) return;
    if (!r.ok || !/^ULG-[A-F0-9]{24}$/.test(r.data?.reference || '')) {
      formError(form, r.error?.message || 'Could not confirm your enquiry. Please retry with the same details.');
      return;
    }
    const root = document.getElementById('enq-root');
    root.innerHTML = `<section class="form-card success" role="status">
      <h2 tabindex="-1">Enquiry received</h2>
      <p>Save this reference for follow-up.</p><strong style="overflow-wrap:anywhere" id="enquiry-reference">${e(r.data.reference)}</strong>
      <p><button type="button" class="btn btn-ghost" data-action="copy-enquiry">Copy reference</button></p>
      <p>We’ll contact you about your gift. No order has been placed or payment taken.</p>
      <div class="state-actions"><a class="btn btn-primary" href="#/shop">Continue shopping</a>
      <a class="btn btn-ghost" href="#/contact">Contact us</a></div></section>`;
    root.querySelector('h2').focus();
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

  UL.forms.forgot = async (form) => {
    const button = form.querySelector('[type=submit]');
    if (button.disabled) return;
    const fields = form.querySelector('fieldset');
    const restart = form.querySelector('[data-restart]');
    const info = form.querySelector('[role=status]');
    const f = Object.fromEntries(new FormData(form));
    const body = { email: f.email.trim() };
    formError(form, '');
    if (!fields.disabled) {
      if (f.password !== f.repeat) return formError(form, 'The passwords do not match.');
      body.code = f.code.trim();
      body.password = f.password;
    }
    restart.disabled = true;
    busy(form, true, 'Please wait…');
    const r = await UL.net.post('/api/auth/recovery', body);
    if (!form.isConnected) return;
    busy(form, false);
    restart.disabled = false;
    if (!r.ok) {
      if (!pauseAuthSubmit(form, r)) formError(form, r.error.message);
      return;
    }
    if (!r.data?.message || r.status !== (fields.disabled ? 202 : 200))
      return formError(form, 'Unexpected response. Please try again.');
    info.textContent = r.data.message;
    if (!fields.disabled) {
      form.reset();
      fields.remove();
      button.remove();
      form.elements.email.closest('.field').hidden = true;
      form.querySelector('a').focus();
      return;
    }
    fields.disabled = fields.hidden = false;
    form.elements.email.readOnly = true;
    button.textContent = 'Update password';
    form.elements.code.focus();
    restart.onclick = () => {
      if (button.disabled) return;
      fields.disabled = fields.hidden = true;
      form.elements.email.readOnly = false;
      for (const input of fields.querySelectorAll('input')) input.value = '';
      info.textContent = 'Enter your verified customer email to request a reset code.';
      formError(form, '');
      button.textContent = 'Email reset code';
      form.elements.email.focus();
    };
  };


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
        ? `<div class="form-card"><h2>${e(found.orderNumber)}</h2><p>${UL.orderStatusLabel(found)}</p>${UL.trackingSummary(found)}<a class="btn btn-primary" href="#/order/${encodeURIComponent(found.id)}">View order details</a></div>`
        : UL.parts.state({ emoji: '🔎', title: 'No order with that number on your account', text: 'Check the number and the account you used to order.' });
    } finally {
      input.readOnly = false;
      busy(form, false);
    }
  };

  /* ---------- checkout: POST /api/checkout (creates the order; does NOT open any payment) ---------- */
  // A request can reach the server even when the tab reloads before its response.
  // Store only an opaque retry key for this customer in this tab, never form data.
  let idemKey = null;
  const attemptSlot = customer => 'ul_checkout_attempt_' + customer;
  function rememberAttempt(customer, key) {
    idemKey = key;
    try {
      if (key) sessionStorage.setItem(attemptSlot(customer), key);
      else sessionStorage.removeItem(attemptSlot(customer));
    } catch (_) { /* Keep in-memory protection when storage is unavailable. */ }
  }
  function restoreAttempt(customer) {
    if (idemKey || !customer) return;
    try {
      const key = sessionStorage.getItem(attemptSlot(customer));
      if (/^[a-zA-Z0-9_-]{16,64}$/.test(key || '')) idemKey = key;
    } catch (_) { /* Storage is optional. */ }
  }
  const newKey = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '') : (Date.now().toString(36) + Math.random().toString(36).slice(2) + 'xxxxxxxxxxxxxxxx').slice(0, 32));

  const addressFields = ['fullName', 'phone', 'line1', 'line2', 'city', 'state', 'pin'];
  const cartConflicts = new Set(['checkout_quote_changed', 'cart_has_issues', 'cart_empty',
    'cart_changed', 'insufficient_stock', 'product_unavailable']);
  let submitting = false;
  let pendingRefresh = null;
  UL.on('auth', () => { idemKey = null; });

  const digits = value => value.replace(/[०-९]/g, n => String(n.charCodeAt(0) - 0x0966));
  function delivery(form) {
    const values = {};
    for (const key of addressFields) values[key] = form.elements[key].value.trim();
    values.phone = digits(values.phone).replace(/[\s()-]/g, '').replace(/^(\+91|91|0)(?=\d{10}$)/, '');
    values.pin = digits(values.pin).replace(/\s/g, '').replace(/^(\d{3})-(\d{3})$/, '$1$2');
    for (const key of ['fullName', 'line1', 'line2', 'city']) values[key] = values[key].replace(/ {2,}/g, ' ');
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
    for (const key of ['fullName', 'city', 'line1']) {
      if (!errors[key] && !/\p{L}/u.test(f[key])) errors[key] = key === 'line1'
        ? 'Include a street, village or area name.' : key === 'city'
        ? 'Include letters in the city or town.' : 'Include letters in the name.';
    }
    if (!UL.STATES.includes(f.state)) errors.state = 'Select the state or UT.';
    if (!/^[1-9]\d{5}$/.test(f.pin)) errors.pin = f.pin.startsWith('0')
      ? 'A PIN cannot start with zero.' : 'Enter the 6-digit PIN for your delivery address.';
    return errors;
  }

  function showField(control, message) {
    control.closest('[data-field]').classList.toggle('invalid', !!message);
    if (message) control.setAttribute('aria-invalid', 'true');
    else control.removeAttribute('aria-invalid');
    control.form.querySelector('#' + control.id + '-err').textContent = message || '';
  }

  function updateReview(form) {
    const f = delivery(form);
    const card = form.querySelector('[data-delivery-review]');
    card.hidden = Object.keys(deliveryErrors(f)).length > 0;
    card.querySelector('p').textContent = card.hidden ? '' :
      [f.fullName + ' · ' + f.phone, [f.line1, f.line2].filter(Boolean).join(', '),
        f.city + ', ' + f.state + ' ' + f.pin].join('\n');
  }

  function recipientOf(f) {
    return {
      name: f.fullName, phone: f.phone,
      address: { line1: f.line1, line2: f.line2, city: f.city, state: f.state, pincode: f.pin },
    };
  }

  // Fetch private data only on request. A slow response never fills or replaces a draft.
  function bindAddressBook(form) {
    const toggle = form.querySelector('[data-address-toggle]');
    if (!toggle) return;
    const list = form.querySelector('#saved-recipients');
    const save = form.querySelector('[data-save-address]');
    const feedback = form.querySelector('[data-save-note]');
    const note = form.querySelector('[data-book-note]');
    const path = '/api/account/addresses';
    const active = () => form.isConnected && form.dataset.customer === UL.auth.user()?.id;
    let waiting = false;
    let entries = [];
    function close() {
      toggle.setAttribute('aria-expanded', 'false');
      list.hidden = true;
      list.replaceChildren();
      note.textContent = '';
      entries = [];
    }
    function show(items) {
      entries = items;
      list.innerHTML = entries.map(({ name, phone, address: a }, i) => `
        <section class="saved-recipient">
          <strong>${e(name)}</strong> · ${e(phone)}
          <p>${e([a.line1, a.line2, a.city, a.state, a.pincode].filter(Boolean).join(', '))}</p>
          <div>
            <button class="btn btn-ghost btn-sm" type="button" data-use="${i}">Use address</button>
            <button class="link-btn" type="button" data-remove="${i}">Remove</button>
          </div>
        </section>`).join('');
      list.hidden = false;
      toggle.setAttribute('aria-expanded', 'true');
      note.textContent = entries.length ? '' : 'No saved addresses yet. Fill in the details below to save one.';
    }
    async function request(action, entry) {
      if (waiting || submitting || !active()) return;
      waiting = true;
      const message = action === 'save' ? feedback : note;
      message.textContent = action === 'save' ? 'Saving…' : action === 'remove' ? 'Removing…' : 'Loading saved addresses…';
      toggle.disabled = save.disabled = true;
      try {
        const r = action ? await UL.net.post(path, { action, entry }) : await UL.net.get(path);
        if (!active()) return;
        if (!r.ok || r.data?.customerId !== form.dataset.customer || !Array.isArray(r.data.entries)) {
          close();
          message.textContent = r.error?.message || 'Couldn’t load saved addresses. You can still enter an address.';
          return;
        }
        if (action === 'save') {
          close();
          feedback.textContent = JSON.stringify(entry) === JSON.stringify(recipientOf(delivery(form)))
            ? 'Saved to your account.' : 'Previous details saved. Your edits haven’t been saved.';
        } else {
          show(r.data.entries);
          if (action === 'remove') {
            feedback.textContent = '';
            note.textContent = 'Removed from your account. Your current delivery details are unchanged.';
          }
        }
      } finally {
        waiting = false;
        toggle.disabled = save.disabled = false;
        if (active() && action !== 'save') (list.querySelector('[data-use]') || toggle).focus({ preventScroll: true });
      }
    }
    toggle.addEventListener('click', () => list.hidden ? request() : close());
    save.addEventListener('click', () => {
      const f = delivery(form);
      const errors = deliveryErrors(f);
      if (Object.keys(errors).length) { UL.showErrors(form, errors); return; }
      request('save', recipientOf(f));
    });
    form.addEventListener('input', ev => {
      if (addressFields.includes(ev.target.name)) feedback.textContent = '';
    });
    list.addEventListener('click', ev => {
      const button = ev.target.closest('button');
      if (!button || waiting || submitting || !active()) return;
      const { use, remove } = button.dataset;
      const entry = entries[use ?? remove];
      if (!entry) return;
      if (remove !== undefined) {
        if (window.confirm('Remove this address from your saved addresses?')) request('remove', entry);
        return;
      }
      const f = { fullName: entry.name, phone: entry.phone, ...entry.address, pin: entry.address.pincode };
      for (const key of addressFields) {
        form.elements[key].value = f[key] || '';
        showField(form.elements[key], '');
      }
      form.elements.ack.checked = false;
      showField(form.elements.ack, '');
      feedback.textContent = '';
      close();
      updateReview(form);
      const errors = deliveryErrors(delivery(form));
      if (Object.keys(errors).length) { UL.showErrors(form, errors); return; }
      form.querySelector('[data-edit-address]').focus({ preventScroll: true });
      form.querySelector('[data-delivery-review]').scrollIntoView({ block: 'start' });
    });
  }

  function bindCoupon(form) {
    const input = form.querySelector('#checkout-code');
    if (!input) return;
    const apply = form.querySelector('[data-apply-code]');
    const note = form.querySelector('#coupon-note');
    const submit = form.querySelector('[type=submit]');
    const base = JSON.parse(form.elements.reviewedQuote.value);
    const summary = form.closest('.checkout-layout').querySelector('aside');
    const money = UL.formatINR;
    function display(q) {
      const savings = (q.productOffPaise || 0) + (q.shippingOffPaise || 0);
      summary.querySelector('[data-coupon-row]')?.remove();
      if (q.couponCode) {
        const row = document.createElement('div');
        row.className = 'sum-row';
        row.dataset.couponRow = '';
        row.innerHTML = '<span></span><strong></strong>';
        row.querySelector('span').textContent = q.couponCode;
        row.querySelector('strong').textContent = q.shippingOffPaise ? 'Delivery waived' : '−' + money(savings);
        summary.querySelector('.total').before(row);
      }
      summary.querySelector('[data-shipping]').textContent = q.shippingPaise ? money(q.shippingPaise) : 'Free';
      summary.querySelectorAll('summary strong, .total strong').forEach(el => { el.textContent = money(q.totalPaise); });
      form.querySelector('.review-total span').textContent = money(q.totalPaise - q.shippingPaise) + ' + ' +
        (q.shippingPaise ? money(q.shippingPaise) + ' delivery' : 'free delivery');
      submit.textContent = 'Place order — ' + money(q.totalPaise);
      form.elements.reviewedQuote.value = JSON.stringify(q);
      form.elements.ack.checked = false;
      input.value = q.couponCode || '';
      input.readOnly = !!q.couponCode;
      apply.textContent = q.couponCode ? 'Remove' : 'Apply';
      note.toggleAttribute('data-applied', !!q.couponCode);
      note.textContent = q.couponCode ? 'You save ' + money(savings) + (q.shippingOffPaise ? ' on delivery.' : '.') : 'Coupon removed.';
    }
    input.addEventListener('keydown', event => {
      if (event.key === 'Enter') { event.preventDefault(); if (!input.readOnly) apply.click(); }
    });
    apply.addEventListener('click', async () => {
      if (submitting || submit.disabled || form.dataset.locking || UL.cart.readFailed()) return;
      if (input.readOnly) { display(base); input.focus(); return; }
      const code = input.value.trim();
      if (!code) { note.textContent = 'Enter a code first.'; input.focus(); return; }
      apply.disabled = submit.disabled = input.disabled = true;
      note.textContent = 'Checking your code…';
      try {
        const r = await UL.net.post('/api/checkout/coupon', { code, reviewedQuote: base });
        if (!form.isConnected || form.dataset.customer !== UL.auth.user()?.id) return;
        if (r.ok && r.data?.couponCode) display(r.data);
        else note.textContent = r.error?.message || 'Could not apply this code. Try again.';
      } catch {
        note.textContent = 'Could not check the code. Check your connection.';
      } finally {
        apply.disabled = input.disabled = false;
        submit.disabled = UL.cart.readFailed() || !UL.cart.totals().canCheckout;
      }
    });
  }

  const giftFields = ['sendGift', 'giftTo', 'giftFrom', 'giftMessage', 'giftWrap', 'surprise', 'hidePrices'];
  function readGift(form) {
    const f = form.elements;
    if (!f.sendGift.checked) return undefined;
    return {
      recipient: f.giftTo.value.trim(), sender: f.giftFrom.value.trim(), message: f.giftMessage.value.trim(),
      wrap: f.giftWrap.value, surprise: f.surprise.checked, hidePrices: f.surprise.checked || f.hidePrices.checked,
    };
  }
  function giftErrors(gift) {
    const errors = {};
    if (!gift) return errors;
    if (!gift.recipient) errors.giftTo = 'Enter the name to write on the card.';
    for (const [key, value] of [['giftTo', gift.recipient], ['giftFrom', gift.sender], ['giftMessage', gift.message]]) {
      if (/[\u0000-\u0009\u000b-\u001f\u007f<>\u202a-\u202e\u2066-\u2069]/.test(value)) errors[key] = 'Use plain text without angle brackets or control characters.';
    }
    if (gift.message.split('\n').length > 8) errors.giftMessage = 'Use up to 8 lines.';
    return errors;
  }
  function updateGift(form) {
    const gift = readGift(form);
    const panel = form.querySelector('#checkout-gift-fields');
    panel.hidden = !gift;
    const f = form.elements;
    f.giftTo.required = !!gift;
    f.hidePrices.disabled = f.surprise.checked;
    if (f.surprise.checked) f.hidePrices.checked = true;
    if (!gift) {
      panel.querySelector('[data-card-preview]').replaceChildren();
      for (const key of ['giftTo', 'giftFrom', 'giftMessage']) showField(f[key], '');
      return;
    }
    panel.querySelector('#f-giftMessage-hint').textContent = f.giftMessage.value.length + ' / 240 · Up to 8 lines';
    panel.querySelector('.wrap-model').dataset.wrap = gift.wrap;
    panel.querySelector('[data-card-preview]').innerHTML = UL.parts.giftCard(gift);
  }

  UL.checkout = {
    mount(form) {
      form.dataset.customer = UL.auth.user()?.id;
      bindAddressBook(form);
      bindCoupon(form);
      updateGift(form);
      form.addEventListener('input', ({ target }) => {
        if (!giftFields.includes(target.name)) return;
        updateGift(form);
        if (target.hasAttribute('aria-invalid')) showField(target, giftErrors(readGift(form))[target.name]);
      });
      restoreAttempt(UL.auth.user()?.id);
      if (idemKey) {
        form.querySelector('[data-check-orders]').hidden = false;
        formError(form, 'A previous order may have gone through. Check order history before retrying with the same details.');
      }
      form.querySelector('[data-edit-address]').addEventListener('click', () => form.elements.line1.focus());
      form.closest('.checkout-layout').querySelector('[data-return-delivery]').addEventListener('click', () => {
        const errors = deliveryErrors(delivery(form));
        const first = addressFields.find(key => errors[key]);
        const target = form.elements[first || 'ack'];
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: 'center' });
      });
      form.querySelector('[data-review-box]').addEventListener('click', () => {
        const details = form.closest('.checkout-layout').querySelector('details');
        details.open = true;
        details.querySelector('summary').focus();
        details.scrollIntoView({ block: 'start' });
      });
      function validate({ target, type, relatedTarget }) {
        // Avoid pushing the button away between pointer-down and click.
        // Submission checks the complete form, including the field that lost focus.
        if (type === 'focusout' && relatedTarget?.matches('button[type=submit]')) return;
        if (addressFields.includes(target.name)) updateReview(form);
        if (type === 'focusout' && ['phone', 'pin'].includes(target.name)) {
          const values = delivery(form);
          if (!deliveryErrors(values)[target.name]) target.value = values[target.name];
        }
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
      const fields = form && form.dataset.customer === customer && [...addressFields, ...giftFields].map(key => {
        const prop = form.elements[key].type === 'checkbox' ? 'checked' : 'value';
        return [key, prop, form.elements[key][prop]];
      });
      await UL.router.refresh();
      const next = root.querySelector('[data-form="checkout"]');
      if (!fields || !next || !customer || customer !== UL.auth.user()?.id) return;
      for (const [key, prop, value] of fields) next.elements[key][prop] = value;
      updateGift(next);
      updateReview(next);
      const details = root.querySelector('.checkout-layout details');
      details.open = true;
      details.querySelector('summary').insertAdjacentHTML('afterend', '<p class="review-change" role="status">Your box changed. Review the items and total before confirming again.</p>');
      if (!UL.drawer.isOpen()) details.querySelector('summary').focus();
    },
  };

  // Serialize the same customer's submissions across tabs where Web Locks are available.
  // The server still checks the cart version and idempotency key on every request.
  UL.forms.checkout = async (form) => {
    if (submitting || form.dataset.locking || !form.isConnected) return;
    if (!navigator.locks?.request) return placeOrder(form);
    form.dataset.locking = '1';
    try {
      await navigator.locks.request('ul_checkout_' + form.dataset.customer, { ifAvailable: true }, lock => {
        if (lock) return placeOrder(form);
        if (!form.isConnected) return;
        formError(form, 'Checkout is already open in another tab. Check your order history before trying again.');
        form.querySelector('[data-check-orders]').hidden = false;
      });
    } finally {
      delete form.dataset.locking;
    }
  };

  async function placeOrder(form) {
    const button = form.querySelector('[type=submit]');
    const customer = UL.auth.user()?.id;
    if (submitting || form.hidden || button.disabled || !customer || form.dataset.customer !== customer || !form.isConnected) return;
    const f = delivery(form);
    const ack = form.elements.ack;
    const gift = readGift(form);
    const ok = UL.showErrors(form, { ...deliveryErrors(f), ...giftErrors(gift) });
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
    rememberAttempt(customer, key);
    const body = { idempotencyKey: key, ...recipientOf(f), reviewedQuote };
    if (gift) body.gift = gift;
    if (reviewedQuote.couponCode) body.couponCode = reviewedQuote.couponCode;
    const history = form.querySelector('[data-check-orders]');
    history.hidden = true;
    submitting = true;
    busy(form, true, 'Placing your order…');
    const controls = [...form.querySelectorAll('input, select, textarea')].filter(control => !control.disabled);
    controls.forEach(control => { control.disabled = true; });
    let blocked = false;
    try {
      const r = await UL.net.post('/api/checkout', body);
      if (customer !== UL.auth.user()?.id || idemKey !== key) return;
      if (r.ok && r.data?.order?.id) {
        rememberAttempt(customer, null);
        blocked = true;
        if (form.isConnected) {
          UL.toast(r.status === 200 ? 'Opening your existing order.' : 'Order saved. Check payment status below.', 'info');
          location.hash = '#/order/' + encodeURIComponent(r.data.order.id);
        }
        await UL.cart.load();
        return;
      }
      if (r.status === 401) { idemKey = null; await UL.auth.signOut(); return; }
      const code = r.error?.code;
      if (cartConflicts.has(code)) {
        rememberAttempt(customer, null);
        blocked = true;
        await UL.cart.load();
        return;
      }
      if (!form.isConnected) return;
      if (['checkout_attempt_closed', 'payment_unavailable', 'idempotency_conflict'].includes(code)) {
        blocked = true;
        rememberAttempt(customer, null);
        formError(form, r.error.message);
        history.hidden = false;
        await UL.cart.load({ silent: true });
      } else if (r.ok || !r.status || (r.status >= 500 && code !== 'payments_not_configured')) {
        // A lost response can hide a successful order. Only retry on an explicit tap, with the same key.
        formError(form, code === 'payment_setup_pending' ? r.error.message :
          'We couldn’t confirm your order. Check your order history first. If it’s missing, retry here with the same details.');
        history.hidden = false;
      } else {
        if (code === 'invalid_input' || code === 'coupon_changed') rememberAttempt(customer, null);
        const map = { name: ['fullName', 'Name'], phone: ['phone', 'Mobile number'], 'address.line1': ['line1', 'Address'], 'address.line2': ['line2', 'Address line 2'], 'address.city': ['city', 'City'], 'address.state': ['state', 'State'], 'address.pincode': ['pin', 'PIN code'] };
        Object.assign(map, { 'gift.recipient': ['giftTo', 'Card recipient'], 'gift.sender': ['giftFrom', 'Signature'],
          'gift.message': ['giftMessage', 'Gift message'], 'gift.wrap': ['giftWrap', 'Wrapping'] });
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
  }

  /* ---------- pay an order: Razorpay Checkout, TEST MODE ONLY ---------- */
  let rzpLoading = null;
  const loadRazorpay = () => {
    if (window.Razorpay) return Promise.resolve(window.Razorpay);
    if (rzpLoading) return rzpLoading;
    rzpLoading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      const timer = setTimeout(() => finish(false), 12000);
      function finish(loaded) {
        clearTimeout(timer);
        s.onload = s.onerror = null;
        if (loaded && window.Razorpay) resolve(window.Razorpay);
        else {
          s.remove();
          reject(new Error('unavailable'));
        }
      }
      s.src = 'https://checkout.razorpay.com/v1/checkout.js';
      s.async = true;
      s.onload = () => finish(true);
      s.onerror = () => finish(false);
      document.head.appendChild(s);
    }).finally(() => { rzpLoading = null; });
    return rzpLoading;
  };

  // Only one modal or verification may be active, including after a route refresh.
  let paying = false;
  UL.payOrder = async (btn) => {
    const orderId = btn.dataset.id;
    const user = UL.auth.user();
    if (!user || !btn.isConnected || btn.disabled || paying) return;
    const current = () => btn.isConnected && user.id === UL.auth.user()?.id;
    const feedback = btn.parentElement.querySelector('[data-payment-feedback]');
    const label = btn.textContent;
    let checkFirst = false;
    function notice(text, review = false) {
      if (!current()) return;
      checkFirst = review;
      feedback.textContent = text;
      UL.toast(text, 'info', 6000);
    }
    paying = true;
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    btn.textContent = 'Preparing payment…';
    feedback.textContent = '';
    try {
      const r = await UL.net.post('/api/orders/' + encodeURIComponent(orderId) + '/payment');
      if (!current()) return;
      if (!r.ok) {
        notice(r.error?.message || 'Couldn’t open payment. Refresh the order status.', true);
        return;
      }
      const pay = r.data?.payment;
      if (!pay || typeof pay.keyId !== 'string') {
        notice('Payment isn’t ready. Refresh the order status before trying again.', true);
        return;
      }
      if (!/^rzp_test_/.test(pay.keyId)) {
        notice('This storefront only opens Razorpay in test mode. Payment was not started.');
        return;
      }
      const Rzp = await loadRazorpay();
      if (!current()) return;
      btn.textContent = 'Payment open…';
      const response = await new Promise(resolve => {
        const modal = new Rzp({
          key: pay.keyId, amount: pay.amountPaise, currency: pay.currency, order_id: pay.razorpayOrderId,
          name: 'Unbox Love', description: 'Order ' + (btn.dataset.number || ''),
          prefill: { name: user.name || '', email: user.email || '' }, theme: { color: '#8C2F4B' },
          handler: resolve,
          modal: { ondismiss: () => resolve(null) },
        });
        modal.open();
      });
      if (user.id !== UL.auth.user()?.id) return;
      if (!response) {
        notice('Payment cancelled. Refresh the order status before trying again.');
        return;
      }
      // Resolve the modal once, then verify once, even if it also fires ondismiss.
      btn.textContent = 'Checking payment…';
      checkFirst = true;
      const v = await UL.net.post('/api/payments/verify', {
        orderId, razorpayOrderId: response.razorpay_order_id,
        razorpayPaymentId: response.razorpay_payment_id, razorpaySignature: response.razorpay_signature,
      });
      if (!current()) return;
      if (v.ok && v.data?.order?.id === orderId && v.data.order.paymentStatus === 'paid') {
        if (!['cancelled', 'expired'].includes(v.data.order.status)) {
          UL.toast('Payment received — thank you!', 'ok', 6000);
        }
        await UL.router.refresh();
      } else if (v.error?.code === 'paid_after_expiry') {
        notice('Payment received after the reservation expired. Please don’t pay again. Check your refund status.', true);
        await UL.router.refresh();
      } else {
        notice(v.error?.code === 'payment_mismatch'
          ? v.error.message : 'We couldn’t confirm payment. If you were charged, don’t pay again. Refresh the order status or contact us.', true);
      }
    } catch (_) {
      notice(checkFirst ? 'Check your order status before paying again.' :
        'Couldn’t open Razorpay. Check your connection and try again.', checkFirst);
    } finally {
      paying = false;
      btn.removeAttribute('aria-busy');
      btn.disabled = false;
      btn.textContent = checkFirst ? 'Refresh order status' : label;
      if (checkFirst) btn.dataset.action = 'refresh-order';
    }
  };
})();

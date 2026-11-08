/*
 * Form handlers: validation + submit for every form in the preview.
 * Views (views-*.js) only render markup; they mark forms with data-form="name"
 * and app.js routes the submit event to UL.forms[name].
 *
 * Each handler validates like the future server-side Zod schemas will.
 * Client-side checks are a convenience only: the real API re-validates
 * everything and never trusts the browser.
 *
 * Migration note: each handler becomes a React Hook Form + Zod schema in
 * src/schemas/ and a server action / route handler in src/app/api/.
 */
(function () {
  const UL = window.UL;
  const e = UL.esc;
  UL.forms = {};

  UL.forms.enquiry = async (form) => {
    const f = Object.fromEntries(new FormData(form));
    const errors = {};
    if (String(f.name || '').trim().length < 2) errors.name = 'Please tell us your name.';
    if (!UL.v.phone(f.phone)) errors.phone = 'Enter a valid 10-digit Indian mobile number.';
    if (!UL.v.email(f.email)) errors.email = 'Enter a valid email address.';
    if (!f.occasion) errors.occasion = 'Pick an occasion.';
    if (!f.deliveryDate) errors.deliveryDate = 'When do you need it by?';
    else if (f.deliveryDate < new Date().toISOString().slice(0, 10)) errors.deliveryDate = 'Choose today or a future date.';
    if (String(f.notes || '').trim().length < 10) errors.notes = 'Give us a little more detail (at least 10 characters).';
    const file = form.querySelector('input[type=file]').files[0];
    if (file) {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) errors.image = 'Please upload a JPG, PNG or WebP image.';
      else if (file.size > 5 * 1024 * 1024) errors.image = 'That image is over 5 MB — please choose a smaller one.';
    }
    const consentBox = form.querySelector('#f-consent');
    const consentErr = form.querySelector('#f-consent-err');
    const ok = UL.showErrors(form, errors); // clears every error message first
    consentErr.textContent = consentBox.checked ? '' : 'Please tick to let us contact you about this enquiry.';
    form.querySelector('[data-field=consent]').classList.toggle('invalid', !consentBox.checked);
    if (!ok || !consentBox.checked) { if (ok) consentBox.focus(); return; }

    const btn = form.querySelector('[type=submit]');
    btn.disabled = true; btn.textContent = 'Sending…';
    try {
      const rec = await UL.api.createEnquiry({
        name: f.name.trim(), phone: f.phone.trim(), email: f.email.trim(), product: f.product || '', occasion: f.occasion,
        deliveryDate: f.deliveryDate, budget: f.budget || '', notes: f.notes.trim(), imageName: file ? file.name : '', consent: true,
      });
      const root = document.getElementById('enq-root');
      root.innerHTML = `<div class="form-card success"><span class="big" aria-hidden="true">💌</span><h2>Enquiry sent!</h2><p class="muted">Thank you, ${e(f.name.trim().split(' ')[0])}. Your reference is <strong>${e(rec.ref)}</strong>.<br>In the real site we’ll reply with ideas and pricing — for now it’s saved in this browser.</p><div class="state-actions"><a class="btn btn-primary" href="#/shop">Keep browsing</a><a class="btn btn-ghost" href="#/customize">Send another</a></div></div>`;
      const r = root.getBoundingClientRect();
      UL.burst(innerWidth / 2, Math.max(120, r.top + 140), ['💗', '✨', '🎀', '💌', '💖']);
      window.scrollTo({ top: 0, behavior: UL.reduceMotion() ? 'auto' : 'smooth' });
    } catch (err) {
      UL.toast('Could not save your enquiry: ' + err.message, 'error');
      btn.disabled = false; btn.textContent = 'Send my enquiry 💌';
    }
  };

  const afterAuth = (next) => { location.hash = next === 'checkout' ? '#/checkout' : '#/account'; };

  UL.forms.login = (form) => {
    const f = Object.fromEntries(new FormData(form));
    const errors = {};
    if (!UL.v.email(f.email)) errors.email = 'Enter a valid email address.';
    if (!f.password) errors.password = 'Enter your password.';
    if (!UL.showErrors(form, errors)) return;
    UL.auth.signIn(f.email.trim());
    UL.toast('Welcome back! (mock login)');
    afterAuth(form.dataset.next);
  };

  UL.forms.register = (form) => {
    const f = Object.fromEntries(new FormData(form));
    const errors = {};
    if (String(f.name || '').trim().length < 2) errors.name = 'Please enter your name.';
    if (!UL.v.email(f.email)) errors.email = 'Enter a valid email address.';
    if (!UL.v.phone(f.phone)) errors.phone = 'Enter a valid 10-digit Indian mobile number.';
    if (String(f.password || '').length < 8) errors.password = 'Use at least 8 characters.';
    if (f.confirm !== f.password) errors.confirm = 'Passwords don’t match.';
    if (!UL.showErrors(form, errors)) return;
    // The role is never read from the form — in the real app it is always assigned
    // server-side ("customer"). Only name + email are kept here; the password is discarded.
    UL.auth.signIn(f.email.trim(), f.name.trim());
    UL.toast('Account created! (mock — nothing was sent to a server)');
    afterAuth(form.dataset.next);
  };

  UL.forms.forgot = (form) => {
    const f = Object.fromEntries(new FormData(form));
    if (!UL.showErrors(form, UL.v.email(f.email) ? {} : { email: 'Enter a valid email address.' })) return;
    form.innerHTML = `<div class="success"><span class="big" aria-hidden="true">📬</span><h2>Check your inbox</h2><p class="muted">If an account exists for that email, a reset link would be sent.<br><strong>Preview:</strong> no email was actually sent.</p><a class="btn btn-primary" href="#/login">Back to log in</a></div>`;
  };

  UL.forms.track = (form) => {
    const f = Object.fromEntries(new FormData(form));
    const errors = {};
    if (!/^[A-Za-z]{2,4}-?\d{3,8}$/.test(String(f.orderNumber || '').trim())) errors.orderNumber = 'Order numbers look like UL-10234.';
    if (!UL.v.email(f.contact) && !UL.v.phone(f.contact)) errors.contact = 'Enter the phone number or email you ordered with.';
    if (!UL.showErrors(form, errors)) return;
    document.getElementById('track-root').insertAdjacentHTML('beforeend', P.state({ emoji: '🔌', title: 'Tracking isn’t connected yet', text: 'This preview has no order database, so there’s nothing to look up. When the real backend is live, status and courier tracking will show here.' }));
    form.querySelector('[type=submit]').disabled = true;
  };

  /* ---------- CHECKOUT SUBMIT (PREVIEW) ---------- */
  UL.forms.checkout = (form) => {
    const f = Object.fromEntries(new FormData(form));
    const errors = {};
    if (String(f.fullName || '').trim().length < 2) errors.fullName = 'Please enter the recipient’s name.';
    if (!UL.v.phone(f.phone)) errors.phone = 'Enter a valid 10-digit Indian mobile number.';
    if (!UL.v.email(f.email)) errors.email = 'Enter a valid email address.';
    if (String(f.line1 || '').trim().length < 5) errors.line1 = 'Enter the street address.';
    if (String(f.city || '').trim().length < 2) errors.city = 'Enter the city.';
    if (!UL.STATES.includes(f.state)) errors.state = 'Select the state or UT.';
    if (!UL.v.pin(f.pin)) errors.pin = 'Enter a valid 6-digit PIN code.';
    const ack = form.querySelector('#f-ack');
    const ackErr = form.querySelector('#f-ack-err');
    ackErr.textContent = '';
    form.querySelector('[data-field=ack]').classList.toggle('invalid', !ack.checked);
    const ok = UL.showErrors(form, errors);
    if (!ack.checked) ackErr.textContent = 'Please tick to confirm you’ve read the policy.';
    if (!ok || !ack.checked) { if (ok) ack.focus(); return; }
    const lines = UL.cart.lines();
    if (lines.some((l) => l.issue === 'unavailable')) { UL.toast('Please remove unavailable items from your cart first.', 'error'); return; }

    // What the real app would POST: product IDs + quantities ONLY. Prices and totals are
    // never sent — the server looks them up and recalculates everything.
    const payload = {
      items: lines.map((l) => ({ productId: l.productId, quantity: l.qty, variant: l.variant })),
      shippingAddress: { fullName: f.fullName.trim(), phone: f.phone.trim(), email: f.email.trim(), line1: f.line1.trim(), line2: (f.line2 || '').trim(), city: f.city.trim(), state: f.state, pin: f.pin.trim() },
      giftNote: (f.giftNote || '').trim(),
      policyAcknowledged: { version: UL.config.policyVersion, at: new Date().toISOString() },
    };
    UL.modal.open(`<h2 style="font-size:1.5rem">Preview complete 💗</h2>
      <p>Your details look valid — but <strong>no order was created and nothing was charged</strong>, because the backend and Razorpay aren’t connected in this preview.</p>
      <p class="hint">In the real app this is what the browser would send to the server. Note there are <strong>no prices or totals</strong> — the server recalculates them from the database:</p>
      <pre tabindex="0">${e(JSON.stringify(payload, null, 2))}</pre>
      <div class="state-actions"><button class="btn btn-primary" type="button" data-action="modal-close" autofocus>Got it</button></div>`, 'Checkout preview');
  };

  UL.forms.product = async (form) => {
    const f = Object.fromEntries(new FormData(form));
    f.featured = form.elements.featured.checked; f.isNew = form.elements.isNew.checked; f.customizable = form.elements.customizable.checked;
    const existing = form.dataset.id ? UL.productById(form.dataset.id) : null;
    const { errors, value } = UL.validateProduct(f, existing);
    const file = form.elements.image.files[0];
    if (file) {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) errors.image = 'Please choose a JPG, PNG or WebP image.';
      else if (file.size > 5 * 1024 * 1024) errors.image = 'That image is over 5 MB — please choose a smaller one.';
    }
    const alt = String(f.imageAlt || '').trim();
    if (alt.length > 200) errors.imageAlt = 'Keep the description under 200 characters.';
    if (!UL.showErrors(form, errors)) return;

    const btn = form.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      if (file) value.images = [{ url: await UL.readImage(file), alt: alt || value.name }];
      else if (form.elements.removeImage && form.elements.removeImage.checked) value.images = [];
      else if (existing && existing.images && existing.images[0]) value.images = [{ ...existing.images[0], alt: alt || existing.images[0].alt || value.name }];
    } catch (err) {
      btn.disabled = false;
      UL.showErrors(form, { image: 'That file could not be read as an image. Try a different one.' });
      return;
    }
    const saved = UL.admin.saveProduct(value, existing && existing._id);
    UL.modal.close();
    UL.toast(existing ? `Saved “${saved.name}”.` : `Added “${saved.name}” as ${saved.status}.`);
    UL.router.refresh();
  };

  UL.forms['enq-update'] = (form) => {
    const f = Object.fromEntries(new FormData(form));
    const errors = {};
    let paise = null;
    if (String(f.price || '').trim() !== '') {
      paise = UL.rupeesToPaise(f.price);
      if (paise == null || paise <= 0) errors.price = 'Enter a valid amount, e.g. 1499 or 1499.50.';
    }
    if (!UL.showErrors(form, errors)) return;
    UL.enquiries.update(form.dataset.id, { status: f.status, proposedPricePaise: paise, deliveryEstimate: (f.deliveryEstimate || '').trim(), internalNotes: (f.internalNotes || '').trim() });
    UL.toast('Enquiry updated.');
  };
})();

/*
 * Admin dashboard — PREVIEW ONLY.
 *
 * What is real here: the product form, validation, stock edits, enquiry
 * management and the catalogue export all work, but they read and write the
 * visitor's own browser storage. There is NO authentication: anyone can open
 * this page. The real admin lives at /admin behind server-side authorisation
 * for the single owner account, and talks to MongoDB.
 */
(function () {
  const UL = window.UL;
  const e = UL.esc;
  const V = UL.views;
  const P = UL.parts;

  const ENQ_STATUSES = [['new', 'New'], ['in-discussion', 'In discussion'], ['quoted', 'Quoted'], ['accepted', 'Accepted'], ['declined', 'Declined'], ['converted', 'Converted to order'], ['closed', 'Closed']];
  const filt = { q: '', status: '', cat: '', low: false };

  const layout = (active, inner, title) => {
    const nav = [['', 'Overview'], ['products', 'Products'], ['orders', 'Orders'], ['enquiries', 'Enquiries'], ['settings', 'Settings']];
    return `<div class="container"><div class="admin">
      <nav class="admin-nav" aria-label="Admin">${nav.map(([k, l]) => `<a href="#/admin${k ? '/' + k : ''}" ${k === active ? 'aria-current="page"' : ''}>${l}</a>`).join('')}</nav>
      <section aria-labelledby="admin-h">
        <div class="mock-banner" role="note"><span aria-hidden="true">⚠️</span><span><strong>Admin preview.</strong> No real login protects this page and data is saved only in your browser. The real dashboard will be owner-only and server-protected.</span></div>
        <h1 id="admin-h">${title} <span class="preview-pill">PREVIEW</span></h1>
        ${inner}
      </section></div></div>`;
  };

  const gate = () => ({
    title: 'Owner login (preview) — Unbox Love',
    html: `<div class="container auth-wrap"><h1>Owner dashboard</h1>
      <div class="mock-banner" role="note"><span aria-hidden="true">⚠️</span><span><strong>Preview only.</strong> There are no real credentials here. In the live site the owner logs in with a private account created by a one-time server setup — there is no public admin sign-up and customers can never reach this area.</span></div>
      <div class="form-card center"><p>Explore the dashboard layout with sample data.</p><button class="btn btn-primary" type="button" data-action="admin-enter">Enter admin preview</button></div></div>`,
  });

  const guard = (fn) => (ctx) => (UL.auth.adminPreview() ? fn(ctx) : gate());

  /* ---------- overview ---------- */
  V.admin = guard(() => {
    const ps = UL.db.products;
    const pub = ps.filter((p) => p.status === 'published');
    const low = pub.filter((p) => p.stock > 0 && p.stock <= UL.config.lowStockThreshold);
    const out = pub.filter((p) => p.stock <= 0);
    const enq = UL.enquiries.list();
    const newEnq = enq.filter((x) => x.status === 'new');
    return {
      title: 'Admin overview — Unbox Love',
      html: layout('', `
        <div class="stats">
          <div class="stat na"><b>—</b><span>Total orders<br>(not connected)</span></div>
          <div class="stat na"><b>—</b><span>Verified paid sales<br>(needs Razorpay)</span></div>
          <div class="stat na"><b>—</b><span>Pending orders<br>(not connected)</span></div>
          <div class="stat"><b>${low.length}</b><span>Low-stock products (≤ ${UL.config.lowStockThreshold})</span></div>
          <div class="stat"><b>${out.length}</b><span>Sold out</span></div>
          <div class="stat"><b>${newEnq.length}</b><span>New enquiries (this browser)</span></div>
          <div class="stat"><b>${pub.length}/${ps.length}</b><span>Published / all products</span></div>
        </div>
        <p class="hint">Order and sales figures show “—” on purpose: there are no real orders in this preview, and we never show sample numbers as if they were real.</p>
        <h2 style="font-size:1.3rem">Low stock</h2>
        ${low.length ? `<ul>${low.map((p) => `<li><a href="#/admin/products">${e(p.name)}</a> — ${p.stock} left</li>`).join('')}</ul>` : '<p class="muted">Nothing running low. 🎉</p>'}
        <h2 style="font-size:1.3rem">Recent enquiries</h2>
        ${enq.length ? `<ul>${enq.slice(0, 5).map((x) => `<li><strong>${e(x.ref)}</strong> — ${e(x.name)} · ${e(x.occasion)} · <span class="pill draft">${e(x.status)}</span></li>`).join('')}</ul><a class="btn btn-ghost btn-sm" href="#/admin/enquiries">Open enquiries</a>` : P.state({ emoji: '💌', title: 'No enquiries yet', text: 'Submit one from the customise page to see it here.', actions: '<a class="btn btn-ghost btn-sm" href="#/customize">Try the form</a>' })}`, 'Overview'),
    };
  });

  /* ---------- products ---------- */
  function tableHTML() {
    const q = filt.q.trim().toLowerCase();
    let list = UL.db.products.filter((p) => {
      if (filt.status && p.status !== filt.status) return false;
      if (filt.cat && p.categorySlug !== filt.cat) return false;
      if (filt.low && !(p.stock <= UL.config.lowStockThreshold)) return false;
      if (q && !(p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q))) return false;
      return true;
    });
    if (!list.length) return P.state({ emoji: '🔍', title: 'No products match', text: 'Try clearing a filter or searching by name or SKU.' });
    return `<div class="table-wrap"><table class="t"><caption class="sr">Products</caption><thead><tr><th scope="col"></th><th scope="col">Product</th><th scope="col">Category</th><th scope="col">Price</th><th scope="col">Stock</th><th scope="col">Status</th><th scope="col"></th></tr></thead><tbody>
      ${list.map((p) => `<tr>
        <td><span class="thumb">${UL.artFor(p)}</span></td>
        <td><strong>${e(p.name)}</strong><br><small class="muted">${e(p.sku)}${p.isSample ? ' · sample' : ''}</small></td>
        <td>${e(UL.catBySlug(p.categorySlug).name)}</td>
        <td>${UL.formatINR(p.pricePaise)}</td>
        <td><label class="sr" for="stock-${e(p._id)}">Stock for ${e(p.name)}</label><input id="stock-${e(p._id)}" type="number" min="0" max="9999" step="1" value="${p.stock}" data-stock="${e(p._id)}"> ${p.stock <= 0 ? '<span class="pill out">Sold out</span>' : p.stock <= UL.config.lowStockThreshold ? '<span class="pill low">Low</span>' : ''}</td>
        <td><label class="sr" for="status-${e(p._id)}">Status for ${e(p.name)}</label><select id="status-${e(p._id)}" data-status="${e(p._id)}">${['draft', 'published', 'archived'].map((s) => `<option value="${s}" ${p.status === s ? 'selected' : ''}>${s[0].toUpperCase() + s.slice(1)}</option>`).join('')}</select></td>
        <td style="white-space:nowrap"><button class="btn btn-soft btn-sm" type="button" data-action="admin-edit-product" data-id="${e(p._id)}">${UL.icon('edit')} Edit</button></td>
      </tr>`).join('')}</tbody></table></div>
      <p class="hint">Products are never hard-deleted: archive them instead so past orders keep their history.</p>`;
  }

  V.adminProducts = guard(() => ({
    title: 'Products — Admin preview',
    html: layout('products', `
      <div class="admin-tools">
        <div class="search" style="flex:1 1 240px"><label class="sr" for="adm-q">Search products</label>${UL.icon('search')}<input id="adm-q" type="search" placeholder="Search name or SKU" value="${e(filt.q)}"></div>
        <label class="sr" for="adm-status">Status filter</label>
        <select class="select" id="adm-status"><option value="">All statuses</option>${['published', 'draft', 'archived'].map((s) => `<option value="${s}" ${filt.status === s ? 'selected' : ''}>${s[0].toUpperCase() + s.slice(1)}</option>`).join('')}</select>
        <label class="sr" for="adm-cat">Category filter</label>
        <select class="select" id="adm-cat"><option value="">All categories</option>${UL.db.categories.map((c) => `<option value="${e(c.slug)}" ${filt.cat === c.slug ? 'selected' : ''}>${e(c.name)}</option>`).join('')}</select>
        <label class="check" style="margin:0"><input type="checkbox" id="adm-low" ${filt.low ? 'checked' : ''}><span>Low stock only</span></label>
        <button class="btn btn-primary btn-sm" type="button" data-action="admin-new-product">${UL.icon('plus')} Add product</button>
      </div>
      <div id="adm-table">${tableHTML()}</div>`, 'Products'),
    mount(root) {
      const t = root.querySelector('#adm-table');
      const redraw = () => { t.innerHTML = tableHTML(); };
      root.querySelector('#adm-q').addEventListener('input', UL.debounce((ev) => { filt.q = ev.target.value; redraw(); }, 200));
      root.querySelector('#adm-status').addEventListener('change', (ev) => { filt.status = ev.target.value; redraw(); });
      root.querySelector('#adm-cat').addEventListener('change', (ev) => { filt.cat = ev.target.value; redraw(); });
      root.querySelector('#adm-low').addEventListener('change', (ev) => { filt.low = ev.target.checked; redraw(); });
      t.addEventListener('change', (ev) => {
        const s = ev.target.closest('[data-stock]');
        const st = ev.target.closest('[data-status]');
        if (s) {
          const raw = s.value.trim();
          if (!/^\d+$/.test(raw) || Number(raw) > 9999) { UL.toast('Stock must be a whole number from 0 to 9999.', 'error'); redraw(); return; }
          UL.admin.patchProduct(s.dataset.stock, { stock: Number(raw) });
          UL.toast(Number(raw) === 0 ? 'Stock set to 0 — shown as sold out.' : 'Stock updated.');
          redraw();
        } else if (st) {
          UL.admin.patchProduct(st.dataset.status, { status: st.value });
          UL.toast(`Status changed to ${st.value}.`);
          redraw();
        }
      });
    },
  }));

  UL.adminProductModal = (id) => {
    const p = id ? UL.productById(id) : null;
    const v = p || { name: '', slug: '', sku: '', categorySlug: '', description: '', pricePaise: '', comparePricePaise: null, stock: 1, status: 'draft', featured: false, isNew: true, customizable: false };
    const rupees = (n) => (n || n === 0 ? String(n / 100) : '');
    const curImg = p && p.images && p.images[0];
    UL.modal.open(`<h2 style="font-size:1.5rem">${p ? 'Edit product' : 'Add product'}</h2>
      <form data-form="product" data-id="${p ? e(p._id) : ''}" novalidate>
        <div class="form-grid">
          <div class="full">${UL.field({ name: 'name', label: 'Product name', required: true, value: v.name })}</div>
          ${UL.field({ name: 'slug', label: 'URL slug', value: v.slug, hint: 'Auto-filled from the name.' })}
          ${UL.field({ name: 'sku', label: 'SKU / product code', required: true, value: v.sku })}
          <div class="full">${UL.field({ name: 'categorySlug', label: 'Category', required: true, value: v.categorySlug, options: [['', 'Select…'], ...UL.db.categories.map((c) => [c.slug, c.name])] })}</div>
          <div class="full">${UL.field({ name: 'description', label: 'Description', required: true, rows: 4, value: v.description })}</div>
          ${UL.field({ name: 'price', label: 'Selling price (₹)', required: true, value: rupees(v.pricePaise), attrs: 'inputmode="decimal"', hint: 'Stored as integer paise.' })}
          ${UL.field({ name: 'comparePrice', label: 'Comparison price (₹, optional)', value: rupees(v.comparePricePaise), attrs: 'inputmode="decimal"', hint: 'Only if a genuine reference price exists.' })}
          ${UL.field({ name: 'stock', label: 'Stock quantity', required: true, value: v.stock, attrs: 'inputmode="numeric"' })}
          ${UL.field({ name: 'status', label: 'Status', required: true, value: v.status, options: [['draft', 'Draft'], ['published', 'Published'], ['archived', 'Archived']] })}
        </div>
        <div class="form-grid">
          <div class="full">${UL.field({ name: 'image', label: 'Product image', type: 'file', attrs: 'accept="image/jpeg,image/png,image/webp"', hint: 'JPG, PNG or WebP, up to 5 MB. Preview only: the photo is resized and kept in this browser, not uploaded anywhere. Real uploads (Cloudinary) arrive with the backend.' })}</div>
          ${curImg ? `<div class="full"><div class="thumb-row"><span class="thumb-sm">${UL.artFor(p)}</span><label class="check" style="margin:0"><input type="checkbox" name="removeImage"><span>Remove current photo</span></label></div></div>` : ''}
          <div class="full">${UL.field({ name: 'imageAlt', label: 'Image description (alt text)', value: curImg ? curImg.alt || '' : '', hint: 'Describes the photo for screen readers. Defaults to the product name.' })}</div>
        </div>
        <label class="check"><input type="checkbox" name="featured" ${v.featured ? 'checked' : ''}><span>Featured on the homepage</span></label>
        <label class="check" style="margin-top:0"><input type="checkbox" name="isNew" ${v.isNew ? 'checked' : ''}><span>Show “New” badge</span></label>
        <label class="check" style="margin-top:0"><input type="checkbox" name="customizable" ${v.customizable ? 'checked' : ''}><span>Offer “Ask for customisation”</span></label>
        <div class="state-actions" style="justify-content:flex-end"><button class="btn btn-ghost" type="button" data-action="modal-close">Cancel</button><button class="btn btn-primary" type="submit">${p ? 'Save changes' : 'Add product'}</button></div>
      </form>`, p ? 'Edit product' : 'Add product', true);

    const form = document.querySelector('#modal-root form');
    const nameI = form.elements.name, slugI = form.elements.slug;
    let touched = !!(p && p.slug);
    slugI.addEventListener('input', () => { touched = true; });
    nameI.addEventListener('input', () => { if (!touched) slugI.value = UL.slugify(nameI.value); });
  };


  /* ---------- orders ---------- */
  V.adminOrders = guard(() => ({
    title: 'Orders — Admin preview',
    html: layout('orders', `
      ${P.state({ emoji: '📦', title: 'Orders appear here once payments are live', text: 'This preview has no order database or Razorpay connection, so there are no orders — and none are faked.' })}
      <h2 style="font-size:1.2rem">Planned status model</h2>
      <p class="muted">Payment and fulfilment are tracked separately, and each order keeps a snapshot of item names and prices.</p>
      <p><strong>Payment:</strong></p><div class="status-flow">${['Pending', 'Paid', 'Failed', 'Refund pending', 'Refunded'].map((s) => `<span class="pill">${s}</span>`).join('')}</div>
      <p><strong>Fulfilment:</strong></p><div class="status-flow">${['Awaiting payment', 'Confirmed', 'Processing', 'Dispatched', 'Delivered', 'Cancelled'].map((s) => `<span class="pill">${s}</span>`).join('')}</div>`, 'Orders'),
  }));

  /* ---------- enquiries ---------- */
  V.adminEnquiries = guard(() => {
    const list = UL.enquiries.list();
    return {
      title: 'Enquiries — Admin preview',
      html: layout('enquiries', list.length ? list.map((x) => `
        <article class="enq" id="${e(x._id)}">
          <div class="enq-head"><h2 style="font-size:1.15rem;margin:0">${e(x.ref)} · ${e(x.name)}</h2><span class="muted">${UL.fmtDate(x.createdAt)}</span></div>
          <dl><dt>Contact</dt><dd>${e(x.phone)} · ${e(x.email)}</dd><dt>Interested in</dt><dd>${e(x.product || 'Not specified')}</dd><dt>Occasion</dt><dd>${e(x.occasion)} — needed by ${e(x.deliveryDate)}</dd><dt>Budget</dt><dd>${e(x.budget || '—')}</dd><dt>Ideas</dt><dd>${e(x.notes)}</dd><dt>Reference image</dt><dd>${x.imageName ? e(x.imageName) + ' <em class="muted">(file not stored in preview)</em>' : '—'}</dd><dt>Consent</dt><dd>${x.consent ? 'Agreed to be contacted' : '—'}</dd></dl>
          <form data-form="enq-update" data-id="${e(x._id)}" novalidate>
            <div class="form-grid">
              ${UL.field({ name: 'status', label: 'Status', value: x.status, options: ENQ_STATUSES, id: 'enq-status-' + x._id })}
              ${UL.field({ name: 'price', label: 'Proposed price (₹)', value: x.proposedPricePaise ? String(x.proposedPricePaise / 100) : '', id: 'enq-price-' + x._id, attrs: 'inputmode="decimal"' })}
              <div class="full">${UL.field({ name: 'deliveryEstimate', label: 'Delivery estimate', value: x.deliveryEstimate, id: 'enq-deliveryEstimate-' + x._id })}</div>
              <div class="full">${UL.field({ name: 'internalNotes', label: 'Internal notes (never shown to the customer)', rows: 3, value: x.internalNotes, id: 'enq-internalNotes-' + x._id })}</div>
            </div>
            <button class="btn btn-primary btn-sm" type="submit">Save</button>
          </form>
        </article>`).join('') : P.state({ emoji: '💌', title: 'No enquiries yet', text: 'Send one from the customise page and it will appear here.', actions: '<a class="btn btn-primary btn-sm" href="#/customize">Open the form</a>' }), 'Enquiries'),
    };
  });


  /* ---------- settings ---------- */
  V.adminSettings = guard(() => {
    const c = UL.config;
    const simErr = UL.api.simulateError();
    return {
      title: 'Settings — Admin preview',
      html: layout('settings', `
        <h2 style="font-size:1.2rem">Store configuration <small class="muted">(edit js/config.js)</small></h2>
        <ul>
          <li>Shipping: ${UL.formatINR(c.shipping.flatPaise)} flat, free over ${UL.formatINR(c.shipping.freeAbovePaise)} — <em>sample rule</em></li>
          <li>Low-stock threshold: ${c.lowStockThreshold}</li>
          <li>Policy version: <code>${e(c.policyVersion)}</code></li>
          <li>WhatsApp number: ${c.contact.whatsappNumber ? '+' + e(c.contact.whatsappNumber) : '<em>not set</em>'}</li>
        </ul>
        <h2 style="font-size:1.2rem">Preview tools</h2>
        <div class="admin-tools">
          <button class="btn btn-soft btn-sm" type="button" data-action="toggle-sim-error">${simErr ? '✅ Simulated API error is ON — turn off' : 'Simulate an API error in the shop'}</button>
          <button class="btn btn-soft btn-sm" type="button" data-action="export-json">Export catalogue as JSON</button>
          <button class="btn btn-ghost btn-sm" type="button" data-action="confirm-ask" data-do="reset-catalogue" data-msg="Reset the catalogue to the original sample data? Your products, edits and cart will be cleared.">Reset sample data</button>
          <button class="btn btn-ghost btn-sm" type="button" data-action="confirm-ask" data-do="clear-enquiries" data-msg="Delete all enquiries saved in this browser?">Clear enquiries</button>
          <button class="btn btn-ghost btn-sm" type="button" data-action="admin-exit">Exit admin preview</button>
        </div>
        <p class="hint">“Export catalogue” downloads a JSON file in the same shape the MongoDB seed script will use (money in paise).</p>`, 'Settings'),
    };
  });
})();

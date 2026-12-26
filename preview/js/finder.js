/* A shopper's choices stay in the route. No account or recommendation service needed. */
(function () {
  const UL = window.UL;
  const e = UL.esc;
  const recipients = [
    ['any', 'Anyone'], ['friend', 'Friend', /\b(friends?|besties?|bff|friendship)\b/],
    ['partner', 'Partner', /\b(partner|couples?|boyfriend|girlfriend|husband|wife|romantic|valentine)\b/],
    ['sibling', 'Sibling', /\b(siblings?|brother|sister|bhai|rakhi)\b/],
    ['parent', 'Parent', /\b(parents?|mother|father|mom|mum|dad|mummy|papa)\b/],
  ];
  const moments = [
    ['any', 'Just because'], ['birthday', 'Birthday', /\b(birthdays?|bday)\b/],
    ['anniversary', 'Anniversary', /\banniversar(y|ies)\b/],
    ['celebration', 'Celebration', /\b(celebrations?|congrats|congratulations|graduation|wedding|festive|diwali|navratri)\b/],
    ['diwali', 'Diwali', /\bdiwali\b/], ['navratri', 'Navratri', /\b(navratri|dandiya|garba)\b/],
  ];
  const kinds = [
    ['flowers', 'Flowers', /\b(bouquets?|tulips?|roses?|flowers?)\b/],
    ['hampers', 'Hampers', /\bhampers?\b/],
    ['jewellery', 'Jewellery', /\b(je?well?ery|jewelry|earrings?|jhumkas?|bracelets?|necklaces?|bangles?|pendants?|rings?)\b/],
    ['handmade', 'Handmade', /\b(hand ?made|hand ?crafted|crochet|crocheted)\b/],
    ['candles', 'Candles', /\bcandles?\b/],
    ['keychains', 'Keychains', /\bkey ?(chains?|rings?)\b/],
  ];
  const pick = (choices, id) => choices.find(row => row[0] === id) || choices[0];
  const words = value => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ');

  function choices(query) {
    const selected = String(query.likes || '').split(',');
    const cap = String(query.max || '').trim();
    return {
      who: pick(recipients, query.who), when: pick(moments, query.when),
      likes: kinds.filter(([id]) => selected.includes(id)),
      cap, limit: cap ? UL.rupeesToPaise(cap) : Infinity,
    };
  }

  function rank(products, prefs) {
    const { who, when, likes, limit } = prefs;
    if (!(limit > 0)) return [];
    const results = [];
    for (const product of products) {
      const price = product.pricePaise;
      if (!UL.isPurchasable(product) || !Number.isSafeInteger(price) || price < 0 || price > limit) continue;
      const category = words([product.categorySlug, product.categoryName].join(' '));
      const title = words(product.name);
      const type = category + ' ' + title;
      const occasion = words([...(product.occasions || []), type].join(' '));
      const recipient = occasion + ' ' + words(product.description);
      const reasons = [];
      // Gift styles are alternatives. Reward one match, so a gift in two styles
      // cannot displace a gift tagged for the requested occasion and recipient.
      const kind = likes.find(([id, , pattern]) => {
        if (id === 'flowers' && /\b(candles?|holders?|earrings?|keychains?)\b/.test(type) &&
            !/\bbouquets?\b/.test(type)) return false;
        return pattern.test(id === 'jewellery' ? type.replace(/\bkey rings?\b/g, '') : type);
      });
      let score = 0;
      if (kind) { score += 4; reasons.push(kind[1]); }
      if (when[2]?.test(occasion)) { score += 2; reasons.push(when[1]); }
      if (who[2]?.test(recipient)) { score++; reasons.push('For a ' + who[1].toLowerCase()); }
      results.push({ product, reasons, score });
    }
    // Preserve catalogue order for equally good matches.
    return results.sort((a, b) => b.score - a.score);
  }

  function group(label, name, rows, checked, multi = false) {
    return `<fieldset><legend>${label}</legend><div class="gf-options">${rows.map(([id, text]) =>
      `<label><input type="${multi ? 'checkbox' : 'radio'}" name="${name}" value="${id}" ${checked.includes(id) ? 'checked' : ''}>
        <span>${text}</span></label>`).join('')}</div></fieldset>`;
  }

  function form(prefs) {
    return `<div class="container gf-form">
      <header class="center"><p class="eyebrow">${UL.icon('sparkle')} Gift finder</p>
        <h1>Find a gift they’ll love</h1>
        <p class="muted">Tell us a little about them. We’ll pick from gifts in stock.</p>
      </header>
      <form id="gift-finder" novalidate>
        ${group('Who is it for?', 'who', recipients, [prefs.who[0]])}
        ${group('What’s the occasion?', 'when', moments, [prefs.when[0]])}
        ${group('What do they like? <small>Pick any, or leave open</small>', 'likes', kinds, prefs.likes.map(row => row[0]), true)}
        <fieldset><legend>How much per gift? <small>Before delivery</small></legend>
          <div class="gf-options">
            <label class="gf-max"><span aria-hidden="true">₹</span>
              <input name="max" type="text" inputmode="decimal" aria-label="Maximum price in rupees" aria-describedby="gf-error"
                placeholder="No limit" value="${e(prefs.cap)}" autocomplete="off"></label>
            ${[300, 500, 1000].map(n => `<button type="button" data-cap="${n}">Up to ${UL.formatINR(n * 100)}</button>`).join('')}
          </div>
          <p role="alert" id="gf-error"></p>
        </fieldset>
        <div class="finder-row">
          <button type="button" class="link-btn" id="gf-reset">Start over</button>
          <button type="submit" class="btn btn-primary">${UL.icon('sparkle')} Find gifts</button>
        </div>
      </form>
    </div>`;
  }

  function mount(root) {
    const form = root.querySelector('#gift-finder');
    const input = form.elements.namedItem('max');
    const error = form.querySelector('#gf-error');
    const buttons = form.querySelectorAll('[data-cap]');
    function update() {
      input.removeAttribute('aria-invalid');
      error.textContent = '';
      for (const btn of buttons) btn.setAttribute('aria-pressed', String(input.value === btn.dataset.cap));
    }
    input.addEventListener('input', update);
    for (const btn of buttons) btn.onclick = () => {
      input.value = input.value === btn.dataset.cap ? '' : btn.dataset.cap;
      update();
    };
    update();
    form.querySelector('#gf-reset').onclick = () => {
      for (const el of form.querySelectorAll('input[type=radio], input[type=checkbox]')) el.checked = el.value === 'any';
      input.value = '';
      update();
      form.querySelector('input').focus();
    };
    form.onsubmit = ev => {
      ev.preventDefault();
      const data = new FormData(form);
      const max = input.value.trim();
      if (max && !(UL.rupeesToPaise(max) > 0)) {
        input.setAttribute('aria-invalid', 'true');
        error.textContent = 'Enter a positive amount with up to 7 digits and 2 decimal places, or leave it blank.';
        input.focus();
        return;
      }
      const params = new URLSearchParams({ who: data.get('who'), when: data.get('when'), likes: data.getAll('likes').join(','), max });
      const edit = '#/finder?' + params;
      history.replaceState(history.state, '', edit);
      location.hash = edit + '&show=ideas';
    };
  }

  function results(prefs) {
    const { who, when, likes, limit, cap } = prefs;
    const edit = '#/finder?' + new URLSearchParams({ who: who[0], when: when[0], likes: likes.map(row => row[0]).join(','), max: cap });
    const budget = cap ? 'Up to ' + UL.formatINR(limit) : 'Any price';
    const summary = [who[1], when[1], ...likes.map(row => row[1]), budget].join(' · ');
    const failed = UL.catalogue.refreshError || !UL.catalogue.loaded;
    const ranked = failed ? [] : rank(UL.db.products, prefs);
    // Keep style matches together. If none exist, fall back to the other signals.
    const noStyle = likes.length && !ranked.some(r => r.score >= 4);
    const threshold = likes.length && !noStyle ? 4 : 1;
    const picks = ranked.filter(r => r.score >= threshold);
    const other = ranked.filter(r => r.score < threshold);
    const requested = likes.length || when[2] || who[2];
    function cards(list, heading) {
      if (!list.length) return '';
      return `<section class="gf-picks"><h2>${heading}</h2><div class="grid-products">${list.slice(0, 8).map(({ product, reasons }, i) =>
        `<div class="gf-pick">${reasons.length ? `<p class="gf-reason">${e(reasons.join(' · '))}</p>` : ''}${UL.parts.productCard(product, i)}</div>`
      ).join('')}</div></section>`;
    }
    let body;
    if (failed) {
      body = `<p role="status">We couldn’t check availability. Your choices are saved here.</p>
        <button class="btn btn-primary" type="button" id="gf-retry">Try again</button>`;
    } else if (!ranked.length) {
      body = `<h2>${cap ? 'No gifts within this budget right now' : 'No gifts in stock right now'}</h2>
        <p>${cap ? 'Try a different maximum price or check back later.' : 'Please check back soon.'}</p>`;
    } else {
      body = (noStyle ? '<p>No gifts in your chosen styles are available within this budget. Here are some alternatives.</p>'
        : requested && !picks.length ? '<p>We didn’t find a match for your choices. Here are some alternatives.</p>' : '') +
        cards(picks, noStyle ? 'Other possible matches' : 'Closest matches') +
        cards(other, picks.length || requested ? (cap ? 'More ideas in your budget' : 'Other gifts in stock') : 'Gifts in stock');
    }
    return `<div class="container gf-results">
      <p class="eyebrow">${UL.icon('sparkle')} Gift finder</p>
      <div class="finder-row"><h1>Your gift ideas</h1><a class="btn btn-ghost btn-sm" href="${e(edit)}">Edit choices</a></div>
      <p class="muted">${e(summary)}</p>${body}
      <p class="gf-browse"><a href="#/finder">Start over</a> · <a href="#/shop">Shop all gifts</a></p>
    </div>`;
  }

  function view({ query }) {
    const prefs = choices(query);
    if (query.show !== 'ideas' || !(prefs.limit > 0)) {
      return { title: 'Gift finder — Unbox Love', html: form(prefs), mount };
    }
    return {
      title: 'Your gift ideas — Unbox Love', html: results(prefs),
      mount(root) {
        const retry = root.querySelector('#gf-retry');
        if (retry) retry.onclick = async () => {
          retry.disabled = true;
          const hash = location.hash;
          await UL.catalogue.load();
          if (retry.isConnected && location.hash === hash) await UL.router.refresh();
        };
      },
    };
  }

  UL.finder = { choices, rank, view };
})();

"""
Browser tests for the storefront <-> backend integration (see server.ts for exactly what is real and what is faked).
Run via tests/frontend/run.sh. Prints one line per check and a final "frontend e2e: N passed, M failed".
Razorpay's hosted Checkout cannot run here: its script is replaced by a tiny stand-in that hands the REAL storefront code a
correctly signed result (or a cancel / bad signature). Everything after that (verify call, order state) is the real handler code.
Anything that needs the real Razorpay dashboard/popup is a MANUAL test (docs/FRONTEND.md).
"""
import json, os, re, sys, time, glob
from playwright.sync_api import sync_playwright

BASE = os.environ.get('BASE', 'http://localhost:4173')
URL = BASE + '/preview/index.html?nosplash=1'
PW = 'Correct-Horse-Battery-9'
RUN = str(int(time.time()))[-6:]
passed, failed = 0, []

def check(name, cond, detail=''):
    global passed
    if cond: passed += 1; print('PASS', name)
    else: failed.append(name); print('FAIL', name, detail)

FAKE_RZP = """
window.__rzp = window.__rzp || { opened: 0 };
window.Razorpay = function (o) { this.o = o; };
window.Razorpay.prototype.open = async function () {
  const o = this.o, st = window.__rzp;
  st.opened++; st.lastKey = o.key; st.lastRzpOrder = o.order_id;
  if ((st.mode || 'success') === 'dismiss') return o.modal.ondismiss();
  const orderId = document.querySelector('[data-action=pay-order]').dataset.id;
  const r = await (await fetch('/__test/razorpay-pay', { method: 'POST', body: JSON.stringify({ orderId }) })).json();
  if (st.mode === 'badsig') r.razorpay_signature = '0'.repeat(64);
  o.handler(r);
};
"""

def new_page(ctx, reqlog=None):
    p = ctx.new_page()
    p.set_default_timeout(8000)
    p.route('https://checkout.razorpay.com/**', lambda r: r.fulfill(status=200, content_type='text/javascript', body=FAKE_RZP))
    p.route(re.compile(r'^https?://(?!localhost)(?!127\.0\.0\.1)(?![a-z]+\.localhost)(?!checkout\.razorpay).*'), lambda r: r.abort())  # no other outside network
    if reqlog is not None:
        p.on('request', lambda r: reqlog.append((r.method, r.url)))
    return p

def go(p, hash_=''):
    p.goto(URL + hash_)
    p.wait_for_selector('#app h1, #app .state, #app section', timeout=8000)
    p.wait_for_function('window.UL && UL.catalogue && UL.catalogue.loaded !== undefined')
    p.wait_for_timeout(250)

def api(p, method, path, body=None, headers=None, csrf=True):
    return p.evaluate("""async ([m, path, body, headers, csrf]) => {
      const h = Object.assign({ 'content-type': 'application/json' }, headers || {});
      if (csrf) { const me = await (await fetch('/api/auth/me')).json(); if (me.csrfToken) h['x-csrf-token'] = me.csrfToken; }
      const r = await fetch(path, { method: m, headers: h, body: body ? JSON.stringify(body) : undefined });
      let j = null; try { j = await r.json(); } catch (e) {}
      return { status: r.status, body: j };
    }""", [method, path, body, headers, csrf])

def login_ui(p, email, pw=PW, nxt=''):
    go(p, '#/login' + (('?next=' + nxt) if nxt else ''))
    p.fill('#f-email', email); p.fill('#f-password', pw)
    p.click('form[data-form=login] button[type=submit]')

def complete_otp(p, email):
    p.wait_for_selector('#f-code')
    check('pending form has no session', p.evaluate('UL.auth.user()') is None and
          not any('ul_session' in c['name'] for c in p.context.cookies()))
    check('resend starts disabled', p.is_disabled('[data-action=otp-resend]'))
    message = p.context.request.post(BASE + '/__test/inbox', headers={'x-test-mailbox': 'local'}).json()
    assert message.get('to') == email and re.fullmatch(r'[0-9]{6}', message.get('code', ''))
    p.fill('#f-code', message['code'])
    with p.expect_response('**/api/auth/verification/confirm') as confirmation:
        p.click('form[data-form=verifyOtp] button[type=submit]')
    check('the real OTP handler accepts the fixture email code', confirmation.value.status == 200)
    p.wait_for_function('UL.auth.user()?.emailVerified === true')

def user_name(p): return p.evaluate("UL.auth.user() && UL.auth.user().name")

def cart_lines(p): return p.evaluate("UL.cart.lines().map(l => ({id: l.productId, qty: l.qty, name: l.product.name, unit: l.unitPaise}))")

with sync_playwright() as pw:
    br = pw.chromium.launch()
    seeds = None
    ctx = br.new_context(viewport={'width': 1280, 'height': 900})
    probe = ctx.new_page(); seeds = json.loads(probe.request.get(BASE + '/__test/seeds').text()); probe.close()
    KEY, HAMPER, SOLD = seeds[0], seeds[1], seeds[2]
    def post(path, body): return json.loads(ctx.request.post(BASE + path, data=json.dumps(body), headers={'content-type': 'application/json'}).text())

    # ============ 1. registration (real POST /api/auth/register) ============
    reqs = []
    p = new_page(ctx, reqs)
    errs = []; p.on('pageerror', lambda e: errs.append(str(e)))
    go(p, '#/register')
    check('register page has no mock banner / mobile field', 'Preview only' not in p.inner_text('#app') and p.locator('#f-phone').count() == 0)
    email = f'new{RUN}@example.com'
    p.fill('#f-name', 'Nina Newcustomer'); p.fill('#f-email', email); p.fill('#f-password', 'short'); p.fill('#f-confirm', 'short')
    p.click('form[data-form=register] button[type=submit]')
    check('register: client rejects short password (10+ rule)', 'at least 10' in p.inner_text('[data-field=password]'))
    p.fill('#f-password', PW); p.fill('#f-confirm', PW)
    with p.expect_response('**/api/auth/register') as ri:
        p.click('form[data-form=register] button[type=submit]')
    check('register: real POST /api/auth/register -> 202', ri.value.status == 202, ri.value.status)
    complete_otp(p, email)
    p.wait_for_function("UL.auth.user() !== null"); p.wait_for_timeout(300)
    check('register: logged in as the real user', user_name(p) == 'Nina Newcustomer')
    check('register: lands on account page showing real email', email in p.inner_text('#app'), p.inner_text('#app')[:200])
    check('register: no MOCK SESSION label', 'MOCK SESSION' not in p.inner_text('#app'))

    # cookie + storage hygiene
    cks = [c for c in ctx.cookies() if 'ul_session' in c['name']]
    check('session cookie is HttpOnly + SameSite=Lax + __Host- prefixed', len(cks) == 1 and cks[0]['httpOnly'] and cks[0]['sameSite'] == 'Lax' and cks[0]['name'].startswith('__Host-'))
    check('session cookie not readable from JavaScript', 'ul_session' not in p.evaluate('document.cookie'))
    store = p.evaluate("JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)])")
    check('no password / session / csrf token in web storage', PW not in store and cks[0]['value'] not in store and 'csrf' not in store.lower(), store[:200])

    # ============ 2. duplicate email ============
    p2 = new_page(ctx); br2 = br.new_context(); p2.close()
    c2 = br.new_context(); q = new_page(c2)
    go(q, '#/register'); q.fill('#f-name', 'Nina Again'); q.fill('#f-email', email.upper()); q.fill('#f-password', PW); q.fill('#f-confirm', PW)
    with q.expect_response('**/api/auth/register') as ri:
        q.click('form[data-form=register] button[type=submit]')
    check('duplicate registration has the same pending response', ri.value.status == 202, ri.value.status)
    q.wait_for_selector('#f-code')
    check('duplicate email: no enumeration or session', 'already exist' not in q.inner_text('#app') and q.evaluate('UL.auth.user()') is None)
    c2.close()

    # ============ 3. session persistence after refresh ============
    p.reload(); p.wait_for_function('UL.catalogue.loaded !== undefined'); p.wait_for_timeout(400)
    check('refresh keeps the session (cookie -> /api/auth/me)', user_name(p) == 'Nina Newcustomer')
    go(p, '#/account')
    check('account page shows the real user after refresh', 'Nina Newcustomer' in p.inner_text('#app') and email in p.inner_text('#app'))
    p.reload(); p.wait_for_timeout(600)
    check('no web-storage copy of the user after refresh', 'Nina' not in p.evaluate("JSON.stringify(Object.entries(localStorage))"))

    # ============ 4. logout ============
    with p.expect_response('**/api/auth/logout') as ri:
        p.click('[data-action=logout]')
    check('logout: POST /api/auth/logout 200 (with CSRF header)', ri.value.status == 200, ri.value.status)
    p.wait_for_timeout(300)
    check('logout: UI signed out', p.evaluate('UL.auth.user()') is None)
    me = api(p, 'GET', '/api/auth/me', csrf=False)
    check('logout: session invalid server-side (/me 401)', me['status'] == 401)
    p.reload(); p.wait_for_timeout(500)
    check('logout: stays signed out after refresh', p.evaluate('UL.auth.user()') is None)

    # ============ 5. invalid credentials ============
    login_ui(p, 'alice@example.com', 'Wrong-Password-123')
    p.wait_for_function("document.querySelector('[data-form-error]').textContent.length > 0")
    check('invalid credentials: generic 401 message, not logged in', 'Incorrect email or password' in p.inner_text('[data-form-error]') and p.evaluate('UL.auth.user()') is None)
    login_ui(p, 'nobody@example.com', 'Wrong-Password-123')
    p.wait_for_function("document.querySelector('[data-form-error]').textContent.length > 0")
    check('unknown email gives the same message', 'Incorrect email or password' in p.inner_text('[data-form-error]'))

    # ============ 6. unauthenticated restrictions ============
    for path in ['/api/cart', '/api/orders']:
        check(f'anonymous GET {path} -> 401', api(p, 'GET', path, csrf=False)['status'] == 401)
    check('anonymous add-to-cart API -> 401', api(p, 'POST', '/api/cart/items', {'productId': KEY['id'], 'quantity': 1}, csrf=False)['status'] == 401)
    check('anonymous checkout API -> 401', api(p, 'POST', '/api/checkout', {}, csrf=False)['status'] == 401)
    go(p, '#/account'); check('anonymous account page asks to log in', 'Log in to see your account' in p.inner_text('#app'))
    go(p, '#/cart'); check('anonymous cart page asks to log in (no local cart)', 'Log in to see your box' in p.inner_text('#app'))
    go(p, '#/checkout'); check('anonymous checkout asks to log in', 'Log in to check out' in p.inner_text('#app'))
    go(p, '#/shop'); p.wait_for_selector('[data-action=add]')
    p.click(f'[data-action=add][data-id="{KEY["id"]}"]'); p.wait_for_timeout(500)
    check('anonymous add-to-cart redirects to login (no fake local add)', '#/login' in p.url and p.evaluate("UL.cart.count()") == 0)
    check('nothing cart-like in localStorage', 'ul_cart_v1' not in p.evaluate("JSON.stringify(Object.keys(localStorage))"))

    # ============ 7. real catalogue / real product ids ============
    go(p, '#/shop'); p.wait_for_selector('.card')
    names = p.locator('.card-title').all_inner_texts()
    check('shop lists the real API products (not the sample seed)', 'Test Pearl Keychain' in names and 'Pearl Strawberry Keychain Pair' not in ' '.join(names), names)
    ids = p.evaluate("UL.db.products.map(p => p._id)")
    check('storefront product ids are the backend ids (24-hex)', all(re.fullmatch(r'[0-9a-f]{24}', i) for i in ids) and KEY['id'] in ids, ids)
    check('no "sample" labels on products', 'SAMPLE' not in p.inner_text('#app').upper().replace('SAMPLED', ''))

    # ============ 8. login (real) -> cart add / quantity / remove / persistence ============
    login_ui(p, 'alice@example.com')
    p.wait_for_function("UL.auth.user() !== null"); p.wait_for_timeout(400)
    check('login: real POST /api/auth/login, user is Alice', 'alice' in (user_name(p) or '').lower(), user_name(p))
    go(p, '#/shop'); p.wait_for_selector('[data-action=add]')
    with p.expect_response('**/api/cart/items') as ri:
        p.click(f'[data-action=add][data-id="{KEY["id"]}"]')
    check('add to cart: POST /api/cart/items 200 with productId+quantity', ri.value.status == 200 and json.loads(ri.value.request.post_data) == {'productId': KEY['id'], 'quantity': 1}, ri.value.request.post_data)
    p.wait_for_timeout(300)
    go(p, '#/cart')
    check('cart shows server price & totals (shipping fee from server = ₹50)', '₹299' in p.inner_text('.cart-lines') and '₹349' in p.inner_text('.summary'), p.inner_text('.summary'))
    with p.expect_response('**/api/cart/items/*') as ri:
        p.click('[data-action=qty-inc]')
    check('quantity +: PATCH /api/cart/items/:id {quantity:2}', ri.value.request.method == 'PATCH' and json.loads(ri.value.request.post_data) == {'quantity': 2} and ri.value.status == 200)
    p.wait_for_timeout(300)
    check('quantity update recalculated by server (2 x 299 + 50 = 648)', '₹648' in p.inner_text('.summary'), p.inner_text('.summary'))
    # stock limit: hamper has 2 in stock
    go(p, '#/shop'); p.wait_for_selector('[data-action=add]')
    p.click(f'[data-action=add][data-id="{HAMPER["id"]}"]'); p.wait_for_timeout(400)
    p.click(f'[data-action=add][data-id="{HAMPER["id"]}"]'); p.wait_for_timeout(400)
    r = api(p, 'POST', '/api/cart/items', {'productId': HAMPER['id'], 'quantity': 1})
    check('over-stock add refused by server (409 insufficient_stock)', r['status'] == 409 and r['body']['error']['code'] == 'insufficient_stock', r)
    r = api(p, 'PATCH', f'/api/cart/items/{KEY["id"]}', {'quantity': 0.5}); check('invalid quantity refused (400)', r['status'] == 400, r)
    r = api(p, 'PATCH', f'/api/cart/items/{KEY["id"]}', {'quantity': 11}); check('quantity above the per-line cap refused', r['status'] in (400, 409), r)
    r = api(p, 'POST', '/api/cart/items', {'productId': SOLD['id'], 'quantity': 1}); check('sold-out product refused by server', r['status'] == 409, r)
    r = api(p, 'POST', '/api/cart/items', {'productId': 'p_001', 'quantity': 1}); check('old mock product ids are rejected', r['status'] in (400, 404), r)
    go(p, '#/shop'); p.wait_for_selector('.card')
    check('sold-out product shows no Add button in UI', p.locator(f'[data-action=add][data-id="{SOLD["id"]}"]').count() == 0)

    # remove hamper via UI, then refresh
    go(p, '#/cart'); p.wait_for_selector('.line')
    with p.expect_response('**/api/cart/items/*') as ri:
        p.click(f'[data-action=remove][data-key="{HAMPER["id"]}"]')
    check('remove: DELETE /api/cart/items/:id', ri.value.request.method == 'DELETE' and ri.value.status == 200)
    p.wait_for_timeout(300)
    p.reload(); p.wait_for_function('UL.catalogue.loaded !== undefined'); p.wait_for_timeout(500)
    lines = cart_lines(p)
    check('cart persists after refresh (1 line, qty 2, real id)', len(lines) == 1 and lines[0]['id'] == KEY['id'] and lines[0]['qty'] == 2, lines)
    # a completely separate browser (no shared storage) sees the same cart => it is server-side
    c3 = br.new_context(); p3 = new_page(c3); login_ui(p3, 'alice@example.com'); p3.wait_for_function("UL.auth.user() !== null"); p3.wait_for_timeout(400)
    check('cart persists server-side (fresh browser profile, same account)', [(l['id'], l['qty']) for l in cart_lines(p3)] == [(KEY['id'], 2)], cart_lines(p3))
    c3.close()

    # ============ 9. CSRF + Origin ============
    r = api(p, 'POST', '/api/cart/items', {'productId': KEY['id'], 'quantity': 1}, csrf=False)
    check('CSRF: write without X-CSRF-Token refused (403)', r['status'] == 403 and r['body']['error']['code'] == 'csrf_failed', r)
    r = api(p, 'POST', '/api/cart/items', {'productId': KEY['id'], 'quantity': 1}, headers={'x-csrf-token': 'A' * 43}, csrf=False)
    check('CSRF: write with a wrong token refused (403)', r['status'] == 403, r)
    tok = p.evaluate("fetch('/api/auth/me').then(r => r.json()).then(j => j.csrfToken)")
    rr = ctx.request.post(BASE + '/api/cart/items', data=json.dumps({'productId': KEY['id'], 'quantity': 1}), headers={'content-type': 'application/json', 'x-csrf-token': tok, 'origin': 'http://evil.example'})
    check('Origin: cross-origin write with a valid token refused (403)', rr.status == 403, rr.status)
    rr = ctx.request.post(BASE + '/api/auth/logout', headers={'origin': 'http://evil.example'})
    check('Origin: cross-origin logout refused', rr.status == 403, rr.status)
    rr = ctx.request.post(BASE + '/api/checkout', data='{}', headers={'content-type': 'application/json', 'origin': BASE})
    check('checkout without CSRF token refused', rr.status == 403, rr.status)
    check('cart unchanged by the refused writes', cart_lines(p)[0]['qty'] == 2)

    # ============ 10. checkout (real POST /api/checkout) ============
    go(p, '#/checkout'); p.wait_for_selector('form[data-form=checkout]')
    check('checkout page has no preview banner / email-only mock fields', 'Preview only' not in p.inner_text('#app') and p.locator('#f-giftNote').count() == 0)
    p.click('form[data-form=checkout] button[type=submit]')
    check('checkout: client-side validation blocks empty form', 'valid' in p.inner_text('#app').lower() and p.evaluate('location.hash').startswith('#/checkout'))
    p.fill('#f-fullName', 'Alice Fixture'); p.fill('#f-phone', '12345'); p.fill('#f-line1', '12 Rose Garden Lane'); p.fill('#f-city', 'Pune'); p.select_option('#f-state', 'Maharashtra'); p.fill('#f-pin', '411001')
    p.check('#f-ack'); p.click('form[data-form=checkout] button[type=submit]')
    check('checkout: bad mobile number rejected', '10-digit' in p.inner_text('[data-field=phone]'))
    p.fill('#f-phone', '98765 43210')
    with p.expect_response('**/api/checkout') as ri:
        p.click('form[data-form=checkout] button[type=submit]')
    body = json.loads(ri.value.request.post_data)
    check('checkout: payload has only backend fields, no prices/totals', set(body) == {'idempotencyKey', 'name', 'phone', 'address'} and body['phone'] == '9876543210' and set(body['address']) == {'line1', 'line2', 'city', 'state', 'pincode'}, body)
    check('checkout: 201 with order + Razorpay test order', ri.value.status == 201 and ri.value.json()['payment']['keyId'].startswith('rzp_test_'), ri.value.status)
    order = ri.value.json()['order']
    p.wait_for_function("location.hash.startsWith('#/order/')"); p.wait_for_selector('.summary')
    check('checkout leaves order page: awaiting payment, server total ₹648', 'Awaiting payment' in p.inner_text('#app') and '₹648' in p.inner_text('.summary'), p.inner_text('.summary'))
    check('checkout emptied the cart', p.evaluate('UL.cart.count()') == 0)
    check('stock was reserved server-side for the order', json.loads(ctx.request.post(BASE + '/__test/stock', data=json.dumps({'productId': KEY['id']})).text())['stock'] == 6)

    # ============ 11. Razorpay TEST-mode payment: cancelled, bad signature, success ============
    def pay(mode):
        p.evaluate(f"window.__rzp = Object.assign(window.__rzp || {{ opened: 0 }}, {{ mode: '{mode}' }})")
        p.click('[data-action=pay-order]'); p.wait_for_timeout(1200)
    pay('dismiss')
    st = api(p, 'GET', f'/api/orders/{order["id"]}')['body']['order']
    check('cancelled payment: order still awaiting payment, still payable', st['status'] == 'pending_payment' and st['paymentStatus'] == 'pending' and st['canPay'])
    check('cancelled payment: customer told so', 'cancelled' in p.inner_text('#toasts').lower())
    pay('badsig')
    st = api(p, 'GET', f'/api/orders/{order["id"]}')['body']['order']
    check('forged/invalid signature: server refuses, order NOT paid', st['paymentStatus'] != 'paid' and st['status'] == 'pending_payment', st)
    check('forged signature: customer told it could not be confirmed', 'confirm' in p.inner_text('#toasts').lower())
    check('Razorpay opened with the TEST key and the server-created Razorpay order', p.evaluate('window.__rzp.lastKey').startswith('rzp_test_') and p.evaluate('window.__rzp.lastRzpOrder').startswith('order_'), p.evaluate('window.__rzp'))
    # live key refusal (frontend guard)
    ctx.request.post(BASE + '/__test/key', data=json.dumps({'live': True}))
    before = p.evaluate('window.__rzp.opened'); p.click('[data-action=pay-order]'); p.wait_for_timeout(700)
    check('a live Razorpay key is refused by the storefront (SDK not opened)', p.evaluate('window.__rzp.opened') == before and 'test mode' in p.inner_text('#toasts').lower())
    ctx.request.post(BASE + '/__test/key', data=json.dumps({'live': False}))
    pay('success')
    p.wait_for_timeout(600)
    st = api(p, 'GET', f'/api/orders/{order["id"]}')['body']['order']
    check('successful test payment: server verified signature, order paid + confirmed', st['paymentStatus'] == 'paid' and st['status'] == 'confirmed', st)
    check('paid order page shows Paid and no Pay button', 'Paid' in p.inner_text('#app') and p.locator('[data-action=pay-order]').count() == 0)

    # ============ 12. webhook processing + duplicate ============
    api(p, 'POST', '/api/cart/items', {'productId': KEY['id'], 'quantity': 1})
    o2 = api(p, 'POST', '/api/checkout', {'idempotencyKey': 'e2e-webhook-order-' + RUN + 'abcd', 'name': 'Alice Fixture', 'phone': '9876543210', 'address': {'line1': '12 Rose Garden Lane', 'line2': '', 'city': 'Pune', 'state': 'Maharashtra', 'pincode': '411001'}})
    o2id = o2['body']['order']['id']
    replay = api(p, 'POST', '/api/checkout', {'idempotencyKey': 'e2e-webhook-order-' + RUN + 'abcd', 'name': 'Alice Fixture', 'phone': '9876543210', 'address': {'line1': '12 Rose Garden Lane', 'line2': '', 'city': 'Pune', 'state': 'Maharashtra', 'pincode': '411001'}})
    check('checkout replay with the same idempotency key returns the same order (200)', replay['status'] == 200 and replay['body']['order']['id'] == o2id, replay['status'])
    hook = lambda eid: json.loads(ctx.request.post(BASE + '/__test/webhook', data=json.dumps({'orderId': o2id, 'eventId': eid})).text())
    h1 = hook('evt_e2e_' + RUN)
    st = api(p, 'GET', f'/api/orders/{o2id}')['body']['order']
    check('webhook payment.captured (signed) marks the order paid', h1['status'] == 200 and st['paymentStatus'] == 'paid', (h1, st['paymentStatus']))
    stock1 = json.loads(ctx.request.post(BASE + '/__test/stock', data=json.dumps({'productId': KEY['id']})).text())['stock']
    h2 = hook('evt_e2e_' + RUN)
    st2 = api(p, 'GET', f'/api/orders/{o2id}')['body']['order']
    stock2 = json.loads(ctx.request.post(BASE + '/__test/stock', data=json.dumps({'productId': KEY['id']})).text())['stock']
    check('duplicate webhook delivery is harmless (no double effect)', h2['status'] in (200, 409) and st2['history'] == st['history'] and stock1 == stock2, (h2, stock1, stock2))
    api(p, 'POST', '/api/cart/items', {'productId': KEY['id'], 'quantity': 1})
    o3 = api(p, 'POST', '/api/checkout', {'idempotencyKey': 'e2e-forged-hook-' + RUN + 'abcdef', 'name': 'Alice Fixture', 'phone': '9876543210', 'address': {'line1': '12 Rose Garden Lane', 'line2': '', 'city': 'Pune', 'state': 'Maharashtra', 'pincode': '411001'}})['body']['order']
    fh = json.loads(ctx.request.post(BASE + '/__test/webhook', data=json.dumps({'orderId': o3['id'], 'eventId': 'evt_forged_' + RUN, 'forge': True})).text())
    st3 = api(p, 'GET', f'/api/orders/{o3["id"]}')['body']['order']
    check('webhook with a wrong signature is refused and does not mark the order paid', fh['status'] in (400, 401, 403) and st3['paymentStatus'] != 'paid', (fh, st3['paymentStatus']))

    # ============ 13. order history + tracking ============
    go(p, '#/account'); p.wait_for_selector('.cart-lines')
    check('account shows real order history (3 orders with order numbers)', p.locator('.cart-lines a.line').count() == 3 and 'UL-TEST' in p.inner_text('.cart-lines'), p.inner_text('#app')[:300])
    num = order['orderNumber']
    go(p, '#/track'); p.fill('#f-orderNumber', num.lower()); p.click('form[data-form=track] button[type=submit]'); p.wait_for_selector('#track-result a')
    check('track: finds own order by number', num in p.inner_text('#track-result') and 'Paid' in p.inner_text('#track-result'))
    p.fill('#f-orderNumber', 'UL-NOSUCH99'); p.click('form[data-form=track] button[type=submit]'); p.wait_for_timeout(600)
    check('track: unknown number shows not-found message', 'No order with that number' in p.inner_text('#track-result'))
    go(p, f'#/order/{order["id"]}'); p.wait_for_selector('.summary')
    check('order detail shows items, address, history', 'Test Pearl Keychain' in p.inner_text('#app') and 'Pune' in p.inner_text('#app') and 'Confirmed' in p.inner_text('#app'))

    # ============ 14. customer-specific order access ============
    c4 = br.new_context(); b = new_page(c4); login_ui(b, 'bob@example.com'); b.wait_for_function("UL.auth.user() !== null"); b.wait_for_timeout(400)
    r = api(b, 'GET', f'/api/orders/{order["id"]}'); check("another customer cannot read Alice's order (404, no leak)", r['status'] == 404, r)
    lst = api(b, 'GET', '/api/orders')['body']
    check("another customer's order list excludes Alice's orders", lst['items'] == [] and lst['pagination']['total'] == 0, lst)
    go(b, f'#/order/{order["id"]}'); check('order page for a foreign order shows not found', 'couldn’t find that order' in b.inner_text('#app'))
    go(b, '#/track'); b.fill('#f-orderNumber', num); b.click('form[data-form=track] button[type=submit]'); b.wait_for_timeout(600)
    check("tracking another customer's number finds nothing", 'No order with that number' in b.inner_text('#track-result'))
    r = api(b, 'POST', f'/api/orders/{order["id"]}/payment', {}); check("another customer cannot open payment for Alice's order", r['status'] == 404, r)
    c4.close()

    # ============ 15. customise / enquiry form ============
    reqs = []; e = new_page(ctx, reqs); go(e, '#/customize')
    e.click('form[data-form=enquiry] button[type=submit]')
    check('enquiry: validation errors on empty submit', 'Please tell us your name' in e.inner_text('#app') and e.locator('#enq-text').count() == 0)
    e.fill('#f-name', 'Asha'); e.fill('#f-phone', '9876543210'); e.fill('#f-email', 'asha@example.com'); e.select_option('#f-occasion', index=1)
    e.fill('#f-deliveryDate', '2099-01-01'); e.fill('#f-notes', 'Pink and pearls please, for my sister.'); e.check('#f-consent')
    n0 = len(reqs); e.click('form[data-form=enquiry] button[type=submit]'); e.wait_for_selector('#enq-text')
    check('enquiry: honest result — says it was NOT sent, offers a copyable message', 'has not been sent' in e.inner_text('#enq-root') and 'Pink and pearls' in e.input_value('#enq-text'))
    check('enquiry: submitting makes no API write and stores nothing locally', not [r for r in reqs[n0:] if '/api/' in r[1] and r[0] != 'GET'] and 'enquir' not in e.evaluate("JSON.stringify(Object.keys(localStorage))").lower())
    e.close()

    # ============ 15b. signing in directly on an alternate (deployment-style) host ============
    ALT = BASE.replace('localhost', '127.0.0.1')          # allowed: stands in for the deployment's own Vercel host
    OTHER = BASE.replace('localhost', 'other.localhost')  # NOT allowed: stands in for any unrelated origin
    c5 = br.new_context(); a = new_page(c5); a.goto(ALT + '/preview/index.html?nosplash=1#/register'); a.wait_for_selector('#f-name')
    a.fill('#f-name', 'Dee Deployment'); a.fill('#f-email', f'dee{RUN}@example.com'); a.fill('#f-password', PW); a.fill('#f-confirm', PW)
    with a.expect_response('**/api/auth/register') as ri: a.click('form[data-form=register] button[type=submit]')
    check('alternate allowed host: registration works (no "could not be verified")', ri.value.status == 202, ri.value.status)
    complete_otp(a, f'dee{RUN}@example.com')
    a.wait_for_function('UL.auth.user() !== null'); a.reload(); a.wait_for_function('UL.catalogue.loaded !== undefined'); a.wait_for_timeout(400)
    check('alternate allowed host: session survives refresh', 'Dee' in (a.evaluate('UL.auth.user() && UL.auth.user().name') or ''))
    a.evaluate("location.hash = '#/account'"); a.wait_for_selector('[data-action=logout]'); a.click('[data-action=logout]'); a.wait_for_timeout(400)
    check('alternate allowed host: logout works (CSRF + origin)', a.evaluate('UL.auth.user()') is None and api(a, 'GET', '/api/auth/me', csrf=False)['status'] == 401)
    a.goto(ALT + '/preview/index.html?nosplash=1#/login'); a.wait_for_selector('#f-email'); a.fill('#f-email', f'dee{RUN}@example.com'); a.fill('#f-password', PW)
    with a.expect_response('**/api/auth/login') as ri: a.click('form[data-form=login] button[type=submit]')
    check('alternate allowed host: login works', ri.value.status == 200, ri.value.status)
    c5.close()
    c6 = br.new_context(); o = new_page(c6); o.goto(OTHER + '/preview/index.html?nosplash=1#/login'); o.wait_for_selector('#f-email')
    o.fill('#f-email', 'alice@example.com'); o.fill('#f-password', PW)
    with o.expect_response('**/api/auth/login') as ri: o.click('form[data-form=login] button[type=submit]')
    check('unrelated origin: login refused 403 and the user sees the verification message', ri.value.status == 403 and 'could not be verified' in o.inner_text('[data-form-error]') and o.evaluate('UL.auth.user()') is None, ri.value.status)
    c6.close()

    # ============ 16. forgot password + static scan for mock leftovers ============
    f = new_page(ctx); go(f, '#/forgot-password'); check('forgot-password: no fake "email sent" form', f.locator('form').count() == 0 and "isn’t available" in f.inner_text('#app')); f.close()
    PREVIEW = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'preview')
    PUBLIC = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'public', 'preview')
    # EVERY .js / .html under preview/ (recursively, nested directories included) and under the synced public/preview/ copy
    files = [fn for root in (PREVIEW, PUBLIC) for fn in glob.glob(os.path.join(root, '**', '*'), recursive=True) if fn.endswith(('.js', '.html', '.mjs'))]
    srcs = {fn: open(fn, encoding='utf-8').read() for fn in files}
    check('static scan covers nested JS (found %d files incl. js/*.js)' % len(files), len(files) >= 20 and any(fn.endswith('store.js') for fn in files), len(files))
    blob = '\n'.join(srcs.values())
    bad = [t for t in ['MOCK SESSION', 'mock login', 'Preview complete', 'ul_user_v1', 'ul_cart_v1', 'ul_products_v1', 'ul_enquiries_v1', 'signIn(f.email.trim())', 'not connected in preview', 'Preview only', 'isSample', 'setAdminPreview', 'apiDelayMs',
                         'UL.seed', 'MOCK CATALOGUE', 'catalogue.js', 'UL-SMP', 'cat_hampers', 'cat_keychains', 'cat_decor', 'cat_bouquets', 'cat_jewellery', 'SAMPLE PRICE', 'views-admin'] if t in blob]
    check('static scan: no mock-auth / mock-checkout / mock-catalogue / local-cart leftovers in ANY storefront file', not bad, bad)
    ids = sorted(set(re.findall(r"""['"`]p_\d{3}['"`]""", blob)))
    check('static scan: no sample product ids (p_001 ...) anywhere', not ids, ids)
    check('static scan: no hard-coded rupee prices / paise amounts for products in storefront code', not re.search(r"(?:pricePaise|comparePricePaise)\s*:\s*\d", blob))
    check('no sample-catalogue file exists under preview/ or public/preview/', not [f for f in files if re.search(r'(^|[\\/])data[\\/]|catalogue\.js$', f.replace(PREVIEW, '').replace(PUBLIC, ''))], [f for f in files if 'data' in f])
    nonlocal_js = [f for f in files if f.endswith('.js')]
    check('static scan: every JS file was scanned (js dir listing matches)', sorted(os.path.basename(f) for f in nonlocal_js if f.startswith(PREVIEW)) == sorted(os.path.basename(f) for f in glob.glob(os.path.join(PREVIEW, '**', '*.js'), recursive=True)))
    # runtime: the sample catalogue is not loaded, not served, and cannot feed the storefront
    chk = new_page(ctx); go(chk, '#/shop')
    check('runtime: UL.seed does not exist and the sample file is not served', chk.evaluate('typeof UL.seed') == 'undefined' and chk.evaluate("fetch('/preview/js/data/catalogue.js').then(r => r.status)") == 404)
    check('runtime: every product the storefront holds has a real 24-hex id and a server price', chk.evaluate("UL.db.products.length > 0 && UL.db.products.every(p => /^[0-9a-f]{24}$/.test(p._id) && Number.isInteger(p.pricePaise))"))
    served = chk.evaluate("[...document.scripts].map(s => s.getAttribute('src'))")
    check('runtime: index.html loads no catalogue/data script', not [x for x in served if x and ('data/' in x or 'catalogue' in x)], served)
    chk.close()
    check('static scan: the only localStorage key defined is the favourites list', sorted(set(re.findall(r"(\w+): 'ul_\w+'", blob))) == ['wish'], sorted(set(re.findall(r"(\w+): 'ul_\w+'", blob))))
    check('static scan: no localStorage/sessionStorage writes of auth data', not re.search(r"(localStorage|sessionStorage|LS)\.(set|setItem)\([^)]*(token|password|csrf|session)", blob, re.I))
    check('no uncaught page errors during the run', not errs, errs)
    br.close()

print(f'\nfrontend e2e: {passed} passed, {len(failed)} failed')
if failed: print('FAILED:', *failed, sep='\n  ')
sys.exit(1 if failed else 0)

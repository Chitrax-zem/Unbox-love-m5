"""Checkout regression checks. All requests, including order submissions, stay offline."""
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

PREVIEW = Path(__file__).resolve().parents[2] / "preview"


def check(browser, width, height):
    context = browser.new_context(viewport=dict(width=width, height=height), reduced_motion="reduce")
    page = context.new_page()
    page.set_default_timeout(12000)
    errors, posts = [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    user = dict(id="fixture", role="customer", emailVerified=True, name="Test Customer")
    line = dict(productId="1" * 24, quantity=1, stock=5, unitPricePaise=129900,
                lineTotalPaise=129900, name="Garden Hamper", slug="garden", issue=None)
    cart = dict(lines=[], subtotalPaise=0, shippingPaise=0, totalPaise=0, canCheckout=False)
    offline = True
    payments, verifications = [], []
    book, requests = [], []
    order = dict(id='fixture', orderNumber='UL-TEST1234', status='pending_payment', paymentStatus='pending',
                 subtotalPaise=259800, shippingPaise=0, totalPaise=259800, items=[line],
                 customer=dict(name=user['name'], phone='9876543210'), createdAt='2026-12-19T11:00:00Z',
                 address=dict(line1='4 Garden Road', city='Lucknow', state='Uttar Pradesh', pincode='226001'),
                 canResumePayment=True, canPay=True)

    def fixture(route):
        nonlocal offline
        req = route.request
        url = urlsplit(req.url)
        if url.hostname != 'local.test':
            return route.abort()
        if not url.path.startswith('/api/'):
            return route.fulfill(path=PREVIEW / url.path.lstrip('/'))
        if url.path == '/api/account/addresses':
            requests.append(req.method)
            if len(requests) == 1:
                return route.fulfill(status=503, json={'error': {'message': 'Use manual entry for now.'}})
            if req.method == 'POST':
                assert req.headers.get('x-csrf-token') == 'fixture-csrf'
                data = req.post_data_json
                if data['action'] == 'save':
                    book.append(data['entry'])
                elif data['action'] == 'remove':
                    book.remove(data['entry'])
            return route.fulfill(json={'customerId': user['id'], 'entries': book})
        if url.path == '/api/cart' and offline:
            return route.fulfill(status=503, json={"error": {"message": "Temporarily unavailable"}})
        if req.method == "PATCH" and url.path == '/api/cart/items/' + line['productId']:
            line.update(quantity=req.post_data_json['quantity'])
            line.update(lineTotalPaise=line['quantity'] * line['unitPricePaise'])
            cart.update(subtotalPaise=line['lineTotalPaise'], totalPaise=line['lineTotalPaise'] + cart['shippingPaise'])
            return route.fulfill(json=cart)
        if url.path == '/api/checkout/coupon' and req.method == 'POST':
            data = req.post_data_json
            assert data['reviewedQuote']['totalPaise'] == cart['totalPaise']
            if data['code'] == 'BAD':
                return route.fulfill(status=409, json={"error": {"message": "Expired code"}})
            free = data['code'] == 'FREE'
            return route.fulfill(json=dict(items=data['reviewedQuote']['items'], couponCode=data['code'],
                productOffPaise=0 if free else 10000, shippingOffPaise=5000 if free else 0,
                shippingPaise=0 if free else 5000, totalPaise=cart['totalPaise'] - (5000 if free else 10000)))
        if url.path == '/api/checkout' and req.method == 'POST':
            posts.append(req.post_data_json)
            if len(posts) == 1:
                return route.abort()
            if len(posts) == 2:
                offline = True
                cart.update(shippingPaise=0, totalPaise=cart['subtotalPaise'])
                return route.fulfill(status=409, json={"error": {"code": "checkout_quote_changed", "message": "Changed"}})
            if len(posts) == 3:
                return route.fulfill(status=422, json={"error": {
                    "code": "invalid_input", "problems": [{"field": "address.city", "reason": "needs correction"}]}})
            assert 'gift' in posts[-1]
            order.update(gift=posts[-1]['gift'])
            cart.update(lines=[], subtotalPaise=0, totalPaise=0, canCheckout=False)
            return route.fulfill(status=201, json={"order": {"id": "fixture"}})
        if url.path == '/api/orders/fixture/payment' and req.method == 'POST':
            payments.append(req.url)
            key = 'rzp_live_fixture' if len(payments) == 1 else 'rzp_test_fixture'
            return route.fulfill(json=dict(order=order, payment=dict(
                keyId=key, amountPaise=259800, currency='INR', razorpayOrderId='order_fixture')))
        if url.path == '/api/payments/verify' and req.method == 'POST':
            verifications.append(req.post_data_json)
            if len(verifications) == 1:
                return route.abort()
            if len(verifications) == 3:
                order.update(status='expired', paymentStatus='paid', canResumePayment=False, canPay=False,
                             refund={'status': 'pending'})
                return route.fulfill(status=409, json={'error': {'code': 'paid_after_expiry', 'message': 'Expired'}})
            order.update(status='confirmed', paymentStatus='paid', canResumePayment=False, canPay=False)
            return route.fulfill(json=dict(order=order))
        if req.method != 'GET':
            errors.append(req.method + ' ' + url.path)
            return route.abort()
        if url.path == '/api/orders/fixture':
            return route.fulfill(json=dict(order=order))
        data = {'/api/auth/me': {'user': user, 'csrfToken': 'fixture-csrf'}, '/api/favourites': {'ids': []}, '/api/cart': cart}
        route.fulfill(json=data.get(url.path, {'items': []}))

    page.route("**/*", fixture)
    page.goto("https://local.test/index.html?nosplash#/cart")
    expect(page.locator('#app')).not_to_contain_text("Your box is empty")
    page.wait_for_selector('#app [data-action=retry-cart]')
    offline = False
    page.click('#app [data-action=retry-cart]')
    expect(page.locator('#app .state')).to_contain_text("Your box is empty")
    expect(page.locator('#app a[href="#/favourites"]')).to_be_visible()
    line.update(issue='unavailable')
    cart.update(lines=[line])
    page.reload()
    expect(page.locator('#app .price-rows')).to_contain_text("Totals exclude")
    expect(page.locator('#app .price-rows')).not_to_contain_text("Free")
    expect(page.locator('#app .summary button')).to_be_disabled()
    line.update(issue=None)
    cart.update(subtotalPaise=129900, shippingPaise=5000, totalPaise=134900, canCheckout=True)
    page.reload()
    expect(page.locator('#app .total')).to_contain_text('1,349')
    page.click('#cart-btn')
    expect(page.locator('.drawer-foot .total')).to_contain_text('1,349')
    expect(page.locator('.drawer-foot .sum-row').nth(1)).to_contain_text('₹50')
    page.click('.drawer a[href="#/checkout"]')
    submit = page.locator('[data-form=checkout] [type=submit]')
    assert not requests
    code = page.locator('#checkout-code')
    apply = page.locator('[data-apply-code]')
    code.fill('BAD')
    code.press('Enter')
    expect(page.locator('#coupon-note')).to_contain_text('Expired')
    expect(submit).to_contain_text('1,349')
    code.fill('SAVE')
    apply.click()
    expect(submit).to_contain_text('1,249')
    expect(page.locator('[data-coupon-row]')).to_contain_text('SAVE')
    expect(page.locator('.checkout-layout summary strong')).to_contain_text('1,249')
    apply.click()
    expect(submit).to_contain_text('1,349')
    assert not posts
    page.click('[data-address-toggle]')
    expect(page.locator('[data-book-note]')).to_contain_text('manual entry')
    page.fill('#f-phone', '5555')
    page.fill('#f-pin', '022601')
    page.fill('#f-line1', '4 Lane <A>')
    page.fill('#f-line2', 'x' * 121)
    submit.click()
    for field in ['phone', 'pin', 'line1', 'line2', 'city', 'state', 'ack']:
        expect(page.locator('#f-' + field)).to_have_attribute("aria-invalid", "true")
    assert not posts
    page.fill('#f-city', '12345')
    page.fill('#f-pin', '2260011')
    submit.click()
    expect(page.locator('#f-city')).to_have_attribute("aria-invalid", "true")
    expect(page.locator('#f-pin')).to_have_attribute("aria-invalid", "true")
    expect(page.locator('[data-delivery-review]')).to_be_hidden()
    for field, value in [('phone', '+91 98765-43210'), ('pin', '226 001'), ('line1', '4 Garden Road'),
                         ('line2', 'Near the park'), ('city', 'Lucknow')]:
        page.fill('#f-' + field, value)
    page.select_option('#f-state', 'Uttar Pradesh')
    review = page.locator('[data-delivery-review]')
    expect(review).to_contain_text('Lucknow, Uttar Pradesh 226001')
    page.click('[data-save-address]')
    expect(page.locator('[data-save-note]')).to_have_text('Saved to your account.')
    assert len(book) == 1 and book[0]['phone'] == '9876543210'
    assert not posts
    page.reload()
    expect(page.locator('#f-line1')).to_have_value('')
    page.check('#f-ack')
    page.click('[data-address-toggle]')
    expect(page.locator('.saved-recipient')).to_contain_text('Garden Road')
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.click('[data-use]')
    expect(page.locator('#f-ack')).not_to_be_checked()
    expect(page.locator('#f-line2')).to_have_value('Near the park')
    expect(review).to_contain_text('Lucknow, Uttar Pradesh 226001')
    page.click('[data-address-toggle]')
    page.once("dialog", lambda dialog: dialog.accept())
    page.click('[data-remove]')
    expect(page.locator('[data-book-note]')).to_contain_text('Removed')
    assert not book and requests == ['GET', 'POST', 'GET', 'GET', 'POST']
    page.click('[data-address-toggle]')
    page.click('[data-edit-address]')
    expect(page.locator('#f-line1')).to_be_focused()
    page.click('[data-review-box]')
    expect(page.locator('.mini-line')).to_contain_text('₹1,299 × 1')
    expect(page.locator('.review-total')).to_contain_text('₹50')
    page.click('[data-return-delivery]')
    expect(page.locator('#f-ack')).to_be_focused()
    expect(page.locator('#f-ack')).not_to_be_checked()
    assert not posts
    gift_toggle = page.locator('[name=sendGift]')
    gift_note = page.locator('#f-giftMessage')
    hide = page.locator('[name=hidePrices]')
    card = page.locator('.ul-note-card')
    expect(card).to_have_count(0)
    gift_toggle.check()
    submit.click()
    expect(page.locator('#f-giftTo')).to_be_focused()
    page.fill('#f-giftTo', 'Asha')
    page.fill('#f-giftFrom', 'Di')
    gift_note.fill('<b>Rose</b>')
    expect(card.locator('b')).to_have_count(0)
    submit.click()
    expect(gift_note).to_be_focused()
    gift_note.fill('x' * 240)
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    gift_note.fill('Happy birthday!\nढेर सारा प्यार 💕')
    page.select_option('#f-giftWrap', 'kraft')
    hide.uncheck()
    page.check('[name=surprise]')
    expect(hide).to_be_checked()
    expect(hide).to_be_disabled()
    expect(card).to_contain_text('Happy birthday!')
    expect(card).not_to_contain_text('₹')
    assert card.evaluate("e => e.getBoundingClientRect().bottom <= e.closest('.ul-gift').getBoundingClientRect().bottom")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    if os.getenv('CARD_SCREEN_DIR'):
        page.locator('.ul-gift').screenshot(path=Path(os.environ['CARD_SCREEN_DIR']) / f'card-{width}.png')
    gift_toggle.uncheck()
    expect(card).to_have_count(0)
    gift_toggle.check()
    page.check('#f-ack')
    expect(page.locator('#app [aria-invalid=true]')).to_have_count(0)
    page.click('#cart-btn')
    page.click('.drawer [data-action=qty-inc]')
    expect(submit).to_contain_text('2,648')
    page.keyboard.press('Escape')
    expect(card).to_contain_text('Happy birthday!')
    expect(hide).to_be_disabled()
    expect(page.locator('#f-giftWrap')).to_have_value('kraft')
    assert page.evaluate("!JSON.stringify([sessionStorage, localStorage]).includes('Happy birthday')")
    gift_toggle.uncheck()
    expect(page.locator('#f-ack')).not_to_be_checked()
    expect(page.locator('#f-line1')).to_have_value('4 Garden Road')
    expect(review).to_contain_text('Near the park')
    expect(page.locator('.mini-line')).to_contain_text('₹1,299 × 2')
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.check('#f-ack')
    code.fill('FREE')
    apply.click()
    expect(submit).to_contain_text('2,598')
    expect(page.locator('#f-ack')).not_to_be_checked()
    expect(page.locator('.checkout-layout [data-shipping]')).to_contain_text('Free')
    page.check('#f-ack')
    other = page.context.new_page()
    other.route("**/*", fixture)
    other.goto("https://local.test/index.html?nosplash#/checkout")
    other.evaluate("""() => new Promise(acquired => {
      navigator.locks.request('ul_checkout_fixture', () => new Promise(release => {
        window.releaseCheckout = release;
        acquired();
      }));
    })""")
    submit.click()
    expect(page.locator('[data-form-error]')).to_contain_text('another tab')
    assert not posts
    other.close()
    page.wait_for_function("async () => !(await navigator.locks.query()).held.some(l => l.name === 'ul_checkout_fixture')")
    submit.evaluate("b => { b.form.requestSubmit(); b.form.requestSubmit(); }")
    expect(page.locator("[data-form-error]")).to_contain_text("We couldn’t confirm your order")
    expect(page.locator('[data-check-orders]')).to_be_visible()
    assert len(posts) == 1 and posts[0]['phone'] == '9876543210'
    assert 'gift' not in posts[0]
    assert posts[0]['address']['pincode'] == '226001'
    assert posts[0]['reviewedQuote']['totalPaise'] == 259800
    page.reload()
    expect(page.locator('[data-check-orders]')).to_be_visible()
    expect(page.locator('#f-ack')).not_to_be_checked()
    expect(page.locator('#f-line1')).to_have_value('')
    for field, value in [('phone', '(+91) ९८७६५ ४३२१०'), ('pin', '२२६-००१'), ('line1', '4   Garden Road'),
                         ('line2', 'Near the park'), ('city', 'Lucknow')]:
        page.fill('#f-' + field, value)
    page.select_option('#f-state', 'Uttar Pradesh')
    code.fill('FREE')
    apply.click()
    expect(submit).to_contain_text('2,598')
    page.check('#f-ack')
    expect(review).to_contain_text('226001')
    submit.click()
    retry = page.locator('#app [data-action=retry-cart]')
    expect(retry).to_be_visible()
    expect(submit).to_be_disabled()
    offline = False
    retry.click()
    expect(submit).to_contain_text('2,598')
    assert posts[0] == posts[1]
    assert posts[0]['couponCode'] == 'FREE' and posts[0]['reviewedQuote']['totalPaise'] == 259800
    expect(code).to_have_value('')
    expect(page.locator('.review-change')).to_be_visible()
    expect(page.locator('.price-rows')).to_contain_text('Free')
    expect(page.locator('.review-total')).to_contain_text('free delivery')
    expect(page.locator('#f-ack')).not_to_be_checked()
    expect(page.locator('#f-line2')).to_have_value('Near the park')
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert page.evaluate("!JSON.stringify([sessionStorage, localStorage]).includes('4 Garden Road')")
    submit.click()
    expect(page.locator('#f-ack')).to_be_focused()
    assert len(posts) == 2
    gift_toggle.check()
    page.fill('#f-giftTo', ' Asha ')
    page.fill('#f-giftFrom', 'Di')
    gift_note.fill('Happy birthday!\nढेर सारा प्यार 💕')
    page.select_option('#f-giftWrap', 'ribbon')
    page.check('[name=surprise]')
    page.check('#f-ack')
    submit.click()
    expect(page.locator('#f-city')).to_be_focused()
    expect(page.locator('#f-city-err')).to_contain_text('needs correction')
    assert posts[2]['gift'] == dict(recipient='Asha', sender='Di', message='Happy birthday!\nढेर सारा प्यार 💕',
                                    wrap='ribbon', surprise=True, hidePrices=True)
    expect(hide).to_be_disabled()
    assert posts[2]['reviewedQuote']['shippingPaise'] == 0
    assert posts[2]['idempotencyKey'] != posts[1]['idempotencyKey']
    page.fill('#f-city', 'Lucknow City')
    submit.click()
    page.wait_for_url('**#/order/fixture')
    expect(card).to_contain_text('Dear Asha')
    expect(card).to_contain_text('From Di')
    expect(card).to_contain_text('ढेर सारा प्यार')
    expect(page.locator('.ul-gift')).to_contain_text('Ribbon wrap')
    assert posts[3]['gift'] == posts[2]['gift']
    page.wait_for_function('UL.cart.count() === 0')
    assert page.evaluate("!sessionStorage.getItem('ul_checkout_attempt_fixture')")
    expect(page.locator('.order-receipt')).to_contain_text('Payment pending')
    expect(page.locator('.order-receipt')).to_contain_text('2,598')
    pay = page.locator('[data-action=pay-order]')
    feedback = page.locator('[data-payment-feedback]')
    pay.click()
    expect(feedback).to_contain_text('test mode')
    assert not verifications
    # Provider script is blocked by the offline fixture. The button must recover.
    pay.click()
    expect(feedback).to_contain_text('Couldn’t open Razorpay')
    expect(pay).to_be_enabled()
    page.evaluate("""() => {
      window.Razorpay = class {
        constructor(options) { this.options = options; }
        open() { window.paymentWindow = this.options; }
      };
    }""")
    pay.evaluate("btn => { btn.click(); btn.click(); }")
    page.wait_for_function("!!window.paymentWindow")
    assert len(payments) == 3
    page.evaluate("paymentWindow.modal.ondismiss()")
    expect(feedback).to_contain_text('cancelled')
    assert not verifications
    for attempt in range(2):
        page.evaluate("window.paymentWindow = null")
        pay.click()
        page.wait_for_function("!!window.paymentWindow")
        page.evaluate("""() => {
          const r = {razorpay_order_id:'order_fixture', razorpay_payment_id:'pay_fixture', razorpay_signature:'fixture'};
          paymentWindow.handler(r);
          paymentWindow.handler(r);
          paymentWindow.modal.ondismiss();
        }""")
        if attempt == 0:
            expect(feedback).to_contain_text('don’t pay again')
            expect(pay).to_have_count(0)
            page.click('.summary [data-action=refresh-order]')
            expect(pay).to_be_visible()
        else:
            expect(page.locator('.order-detail .summary .hint')).to_have_text('Paid')
            expect(page.locator('.order-receipt')).to_contain_text('Order confirmed')
            expect(pay).to_have_count(0)
    assert len(payments) == 5 and len(verifications) == 2
    # A separate fixture scenario starts with an open hold and loses stock before verification.
    order.update(status='pending_payment', paymentStatus='pending', canResumePayment=True, canPay=True)
    page.click('.order-tools [data-action=refresh-order]')
    page.evaluate("window.paymentWindow = null")
    pay.click()
    page.wait_for_function("!!window.paymentWindow")
    page.evaluate('''paymentWindow.handler({razorpay_order_id:'order_fixture',
        razorpay_payment_id:'pay_late', razorpay_signature:'fixture'})''')
    expect(page.locator('.order-progress')).to_contain_text('Refund pending')
    expect(page.locator('.order-progress')).to_contain_text('don’t pay again')
    expect(page.locator('.order-receipt, .receipt-confetti, [data-action=pay-order]')).to_have_count(0)
    assert len(payments) == 6 and len(verifications) == 3
    assert len(posts) == 4 and not errors, errors
    context.close()
    print(f"PASS checkout {width}x{height}", flush=True)


if __name__ == '__main__':
    with sync_playwright() as pw:
        chromium = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        for size in [(320, 568), (390, 844), (1280, 800)]:
            check(chromium, *size)
        chromium.close()

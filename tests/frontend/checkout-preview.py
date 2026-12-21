"""Checkout regression checks. All requests, including order submissions, stay offline."""
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

PREVIEW = Path(__file__).resolve().parents[2] / "preview"


def check(browser, width, height):
    page = browser.new_page(viewport=dict(width=width, height=height), reduced_motion="reduce")
    page.set_default_timeout(5000)
    errors, posts = [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    user = dict(id="fixture", role="customer", emailVerified=True, name="Test Customer")
    line = dict(productId="1" * 24, quantity=1, stock=5, unitPricePaise=129900,
                lineTotalPaise=129900, name="Garden Hamper", slug="garden", issue=None)
    cart = dict(lines=[], subtotalPaise=0, shippingPaise=0, totalPaise=0, canCheckout=False)
    offline = True

    def fixture(route):
        nonlocal offline
        req = route.request
        url = urlsplit(req.url)
        if url.hostname != 'local.test':
            return route.abort()
        if not url.path.startswith('/api/'):
            return route.fulfill(path=PREVIEW / url.path.lstrip('/'))
        if url.path == '/api/cart' and offline:
            return route.fulfill(status=503, json={"error": {"message": "Temporarily unavailable"}})
        if req.method == "PATCH" and url.path == '/api/cart/items/' + line['productId']:
            line.update(quantity=req.post_data_json['quantity'])
            line.update(lineTotalPaise=line['quantity'] * line['unitPricePaise'])
            cart.update(subtotalPaise=line['lineTotalPaise'], totalPaise=line['lineTotalPaise'] + cart['shippingPaise'])
            return route.fulfill(json=cart)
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
            cart.update(lines=[], subtotalPaise=0, totalPaise=0, canCheckout=False)
            return route.fulfill(status=201, json={"order": {"id": "fixture"}})
        if req.method != 'GET':
            errors.append(req.method + ' ' + url.path)
            return route.abort()
        if url.path.startswith('/api/orders/'):
            return route.fulfill(status=404, json={"error": {"message": "Fixture only"}})
        data = {'/api/auth/me': {'user': user}, '/api/favourites': {'ids': []}, '/api/cart': cart}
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
    page.fill('#f-phone', '5555')
    page.fill('#f-pin', '022601')
    page.fill('#f-line1', '4 Lane <A>')
    page.fill('#f-line2', 'x' * 121)
    submit.click()
    for field in ['phone', 'pin', 'line1', 'line2', 'city', 'state', 'ack']:
        expect(page.locator('#f-' + field)).to_have_attribute("aria-invalid", "true")
    assert not posts
    for field, value in [('phone', '+91 98765-43210'), ('pin', '226 001'), ('line1', '4 Garden Road'),
                         ('line2', 'Near the park'), ('city', 'Lucknow')]:
        page.fill('#f-' + field, value)
    page.select_option('#f-state', 'Uttar Pradesh')
    page.check('#f-ack')
    expect(page.locator('#app [aria-invalid=true]')).to_have_count(0)
    page.click('#cart-btn')
    page.click('.drawer [data-action=qty-inc]')
    expect(submit).to_contain_text('2,648')
    page.keyboard.press('Escape')
    expect(page.locator('#f-ack')).not_to_be_checked()
    expect(page.locator('#f-line1')).to_have_value('4 Garden Road')
    page.check('#f-ack')
    submit.evaluate("b => { b.form.requestSubmit(); b.form.requestSubmit(); }")
    expect(page.locator('[data-check-orders]')).to_be_visible()
    assert len(posts) == 1 and posts[0]['phone'] == '9876543210'
    assert posts[0]['address']['pincode'] == '226001'
    assert posts[0]['reviewedQuote']['totalPaise'] == 264800
    submit.click()
    retry = page.locator('#app [data-action=retry-cart]')
    expect(retry).to_be_visible()
    expect(submit).to_be_disabled()
    offline = False
    retry.click()
    expect(submit).to_contain_text('2,598')
    assert posts[0] == posts[1]
    expect(page.locator('.review-change')).to_be_visible()
    expect(page.locator('.price-rows')).to_contain_text('Free')
    expect(page.locator('#f-ack')).not_to_be_checked()
    expect(page.locator('#f-line2')).to_have_value('Near the park')
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert page.evaluate("!JSON.stringify([sessionStorage, localStorage]).includes('4 Garden Road')")
    submit.click()
    expect(page.locator('#f-ack')).to_be_focused()
    assert len(posts) == 2
    page.check('#f-ack')
    submit.click()
    expect(page.locator('#f-city')).to_be_focused()
    expect(page.locator('#f-city-err')).to_contain_text('needs correction')
    assert posts[2]['reviewedQuote']['shippingPaise'] == 0
    assert posts[2]['idempotencyKey'] != posts[1]['idempotencyKey']
    page.fill('#f-city', 'Lucknow City')
    submit.click()
    page.wait_for_url('**#/order/fixture')
    page.wait_for_function('UL.cart.count() === 0')
    assert len(posts) == 4 and not errors, errors
    page.close()
    print(f"PASS checkout {width}x{height}", flush=True)


if __name__ == '__main__':
    with sync_playwright() as pw:
        chromium = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        for size in [(320, 568), (1280, 800)]:
            check(chromium, *size)
        chromium.close()

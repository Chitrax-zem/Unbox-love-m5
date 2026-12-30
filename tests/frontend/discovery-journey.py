"""Offline discovery journeys. No accounts, orders, or external requests."""
import os
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[2] / 'preview'
BASE = 'https://local.test/index.html#/'


def check(browser, width, height):
    page = browser.new_page(viewport=dict(width=width, height=height), reduced_motion='reduce',
                            is_mobile=width < 900, has_touch=width < 900)
    page.set_default_timeout(4500)
    errors, saved, lines, writes = [], [], [], []
    page.on('pageerror', lambda e: errors.append(str(e)))
    cat = dict(name='Candles', slug='candles', order=1)
    gifts = [dict(id=str(i), slug=f'gift{i}', name=name, pricePaise=price,
                  availability='out_of_stock' if i == 1 else 'in_stock',
                  category=cat, description='Gift candle', images=[])
             for i, (name, price) in enumerate([('Tulip Candle', 50000),
                                                ('Rose Candle', 30000), ('Blue Candle', 50100)])]
    gifts[0]['images'] = [dict(url='https://local.test/mark.svg?' + n) for n in ('one', 'two')]
    pending = []
    fail_search = True
    fail_photo = False

    def serve(route):
        nonlocal fail_search
        req = route.request
        url = urlsplit(req.url)
        path = url.path
        if url.hostname != 'local.test':
            return route.abort()
        if not path.startswith('/api/'):
            if fail_photo and url.query.startswith('two'):
                return route.abort()
            return route.fulfill(path=ROOT / path.lstrip('/'))
        if req.method != 'GET':
            writes.append((req.method, path))
            assert req.post_data_json['productId'] == '0'
            if path == '/api/favourites':
                saved.append('0')
            elif path == '/api/cart/items':
                if width == 390:
                    pending.append(route)
                    return
                lines.append(dict(productId='0', name=gifts[0]['name'], slug='gift0',
                                  quantity=1, stock=5, unitPricePaise=50000, lineTotalPaise=50000))
        if path == '/api/products':
            params = parse_qs(url.query)
            query = params.get('q', [''])[0].lower()
            if query == 'tulip' and fail_search:
                fail_search = False
                return route.abort()
            return route.fulfill(json=dict(items=[g for g in gifts if query in g['name'].lower()
                                                   and ('inStock' not in params or g['id'] != '1')]))
        if path.startswith('/api/products/'):
            gift = next((g for g in gifts if path.endswith('/' + g['slug'])), None)
            return route.fulfill(status=200 if gift else 404, json=dict(product=gift))
        data = {'/api/auth/me': dict(user=dict(id='fixture', role='customer', emailVerified=True), csrfToken='fixture-token'),
                '/api/favourites': dict(ids=saved), '/api/categories': dict(items=[cat]),
                '/api/cart': dict(lines=lines), '/api/cart/items': dict(lines=lines)}
        return route.fulfill(json=data.get(path, dict(items=[])))

    def fits():
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), width

    page.route('**/*', serve)
    page.goto(BASE + 'shop')
    titles = page.locator('.card-title')
    expect(titles).to_have_count(3)
    angle = page.locator('.angle-toggle')
    expect(angle).to_have_count(1)
    expect(page.locator('.other-angle')).to_have_count(0)
    if width >= 900:
        page.locator('.card-media').first.hover()
        expect(page.locator('.other-angle')).to_have_css('opacity', '1')
        page.mouse.move(0, 0)
        expect(page.locator('.other-angle')).to_have_css('opacity', '0')
    angle.tap() if width < 900 else angle.click()
    expect(angle).to_have_attribute('aria-pressed', 'true')
    expect(page.locator('.other-angle')).to_have_css('opacity', '1')
    expect(page.locator('.other-angle')).to_have_attribute('src', 'https://local.test/mark.svg?two')
    angle.press('Enter')
    expect(page.locator('.other-angle')).to_have_css('opacity', '0')
    assert not writes
    page.check('#shop-stock')
    expect(titles).to_have_count(2)
    page.fill('#shop-search', 'Tulip')
    page.press('#shop-search', 'Enter')
    page.click('[data-retry]')
    expect(titles).to_have_text(['Tulip Candle'])
    expect(page.locator('#shop-stock')).to_be_checked()
    page.click('.card .wish')
    expect(page.locator('.card .wish')).to_have_attribute('aria-pressed', 'true')
    if width == 390:
        page.evaluate('''() => {
          const badge = document.querySelector('#cart-count');
          const button = document.querySelector('.card [data-action=add]');
          button.addEventListener('click', () => {
            const start = performance.now();
            requestAnimationFrame(() => {
              window.feedback = [badge.textContent, performance.now() - start];
            });
          }, { once: true });
        }''')
    page.click('.card [data-action=add]')
    if width == 390:
        button = page.locator('.card [data-action=add]')
        page.wait_for_function('window.feedback !== undefined')
        badge, delay = page.evaluate('window.feedback')
        assert badge == '1…', badge
        print('First frame pending badge (ms)', round(delay), flush=True)
        page.click('#cart-btn')
        expect(page.locator('.drawer-body')).to_contain_text('Tulip Candle')
        expect(page.locator('.drawer a[href="#/checkout"]')).to_have_count(0)
        pending.pop().fulfill(status=409, json={'error': {'code': 'cart_full', 'message': 'Box full'}})
        expect(page.locator('#cart-count')).to_be_empty()
        expect(page.locator('.drawer-body')).to_contain_text('Your box is empty')
        expect(page.locator('#toasts')).to_contain_text('Box full')
        page.keyboard.press('Escape')
        expect(button).to_be_enabled()
        page.evaluate('window.addStart = performance.now()')
        button.click()
        expect(button).to_have_text('Still saving…')
        page.wait_for_function("performance.now() - window.addStart >= 2000")
        expect(button).to_be_disabled()
        expect(page.locator('#cart-count')).to_have_text('1…')
        assert page.evaluate('UL.cart.count()') == 0
        page.click('.quick-trigger')
        page.click('.quick-look [data-action=add]')
        expect(page.locator('#toasts')).to_contain_text('Already adding')
        page.keyboard.press('Escape')
        assert len(pending) == 1
        lines.append(dict(productId='0', name=gifts[0]['name'], slug='gift0',
                          quantity=1, stock=5, unitPricePaise=50000, lineTotalPaise=50000))
        pending[0].fulfill(json=dict(lines=lines))
        expect(button).to_be_enabled()
        timings = page.evaluate('''() => ['cart-queue', 'cart-add'].map(name =>
            performance.getEntriesByName(name, 'measure').map(entry => entry.duration))''')
        assert all(len(values) == 1 for values in timings)
        assert timings[1][0] - timings[0][0] >= 1450, timings
        print('Confirmed after (ms)', round(timings[1][0]), flush=True)
    expect(page.locator('#cart-count')).to_have_text('1')
    page.reload()
    expect(page.locator('.card .wish')).to_have_attribute('aria-pressed', 'true')
    expect(page.locator('#cart-count')).to_have_text('1')
    assert writes == [('POST', '/api/favourites')] + [('POST', '/api/cart/items')] * (2 if width == 390 else 1)
    page.click('.card-title a')
    page.click('[data-photo="1"]')
    page.click('.gallery .pdp-media')
    expect(page.locator('.viewer-title')).to_have_text('Photo 2 of 2')
    page.click('.viewer-zoom')
    expect(page.locator('.photo-stage.zoomed')).to_be_visible()
    page.click('[data-step="-1"]')
    expect(page.locator('.viewer-zoom')).to_have_attribute('aria-pressed', 'false')
    fits()
    page.keyboard.press('Escape')
    expect(page.locator('.gallery .pdp-media')).to_be_focused()
    page.goto(BASE + 'product/gift1')
    expect(page.locator('.buy-row button')).to_be_disabled()
    page.goto(BASE + 'finder')
    page.click('[data-cap="500"]')
    page.click('#gift-finder [type=submit]')
    expect(page.locator('.gf-results .card-title')).to_have_text(['Tulip Candle'])
    fits()
    page.goto(BASE + 'product/missing')
    expect(page.locator('#pdp-root')).to_contain_text('couldn’t find')
    print('PASS discovery', width, flush=True)
    # A decoded image can be reused without issuing another request.
    gifts[0]['images'][1]['url'] += '-viewer'
    fail_photo = True
    page.goto(BASE + 'product/gift0')
    page.reload()
    page.click('.gallery .pdp-media')
    page.click('[data-step="1"]')
    expect(page.locator('.photo-stage')).to_contain_text('Photo unavailable')
    fail_photo = False
    page.click('[data-retry-photo]', timeout=1500)
    expect(page.locator('.full-photo')).to_have_attribute('src', gifts[0]['images'][1]['url'])
    expect(page.locator('.viewer-zoom')).to_be_enabled()
    page.keyboard.press('Escape')
    for bad in ('product/%E0%A4', 'policy/%ZZ', 'order/%'):
        page.goto(BASE + bad)
        expect(page.locator('#app')).to_contain_text('This page wandered off', timeout=1800)
        page.click('#app a[href="#/shop"]')
        expect(titles).to_have_count(3)
    gifts[0]['images'][1]['url'] += '-card'
    fail_photo = True
    page.reload()
    angle.click()
    expect(angle).to_have_count(0)
    expect(page.locator('.card-media .photo').first).to_have_attribute('src', 'https://local.test/mark.svg?one')
    assert not errors, errors
    print('PASS recovery', width, flush=True)
    page.close()


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        for size in [(320, 568), (390, 844), (844, 390), (1280, 800)]:
            check(browser, *size)
        browser.close()

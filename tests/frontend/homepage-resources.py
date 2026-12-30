"""Offline homepage resource, lazy route, rating stability and photo fallback checks."""
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[2] / 'preview'
PHOTO = 'https://res.cloudinary.com/demo/image/upload/v123/items/rose.jpg'
ID = 'a' * 24


def check(browser, width):
    page = browser.new_page(viewport=dict(width=width, height=800), reduced_motion='reduce')
    page.set_default_timeout(6000)
    requests, ratings, errors, scripts = [], [], [], []
    page.on('pageerror', lambda e: errors.append(str(e)))
    cat = dict(slug='candles', name='Candles')
    product = dict(id=ID, name='Rose Candle', slug='rose', category=cat, pricePaise=49900,
                   availability='in_stock', featured=True, isNew=True, images=[dict(url=PHOTO)])

    def serve(route):
        url = urlsplit(route.request.url)
        path = url.path
        requests.append(path)
        assert route.request.method == 'GET'
        if url.hostname == 'res.cloudinary.com':
            if route.request.url == PHOTO:
                return route.fulfill(path=ROOT / 'mark.svg')
            return route.abort()
        if url.hostname != 'local.test':
            return route.abort()
        if path == '/js/views-store.js':
            scripts.append(route)
            return
        if path == '/api/reviews':
            ratings.append(route)
            return
        if path == '/api/auth/me':
            return route.fulfill(status=401, json={})
        if path.startswith('/api/'):
            data = {'/api/products': [product], '/api/categories': [cat]}
            return route.fulfill(json={'items': data.get(path, [])})
        if path == '/js/forms.js' and requests.count(path) == 1:
            return route.abort()
        route.fulfill(path=ROOT / path.lstrip('/'))

    page.route('**/*', serve)
    with page.expect_response('**/gift-box.webp'):
        page.goto('https://local.test/index.html#/', wait_until='commit')
    page.wait_for_function('window.UL?.auth && !document.querySelector("#hero-title")')
    assert scripts
    scripts[0].fulfill(path=ROOT / 'js/views-store.js')
    page.wait_for_selector('#cats-h')
    page.evaluate('() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))')
    page.wait_for_function("document.querySelector('.brand-box')?.naturalWidth === 880")
    assert requests.count('/gift-box.webp') == 1
    assert not ratings and not set(requests).intersection(['/js/forms.js', '/js/views-forms.js', '/js/reviews.js'])
    score = page.locator('[data-rating]').first
    with page.expect_request('**/api/reviews?*'):
        score.scroll_into_view_if_needed()
    page.wait_for_function("document.querySelector('.card img.photo')?.naturalWidth > 0")
    assert any('c_lfill' in path for path in requests)
    price = page.locator('.price-row').first
    top = price.bounding_box()['y']
    ratings[0].fulfill(json={'stats': [{'_id': ID, 'average': 4.5, 'count': 7}]})
    expect(score).to_contain_text('7 reviews')
    assert abs(price.bounding_box()['y'] - top) < 1
    assert len(ratings) == 1
    page.goto('https://local.test/index.html#/login')
    page.click('[data-action=reload-route]')
    page.wait_for_selector('form[data-form=login]')
    page.goto('https://local.test/index.html#/customize')
    page.wait_for_selector('form[data-form=enquiry]')
    assert requests.count('/js/forms.js') == 2
    assert requests.count('/js/views-forms.js') == 1
    assert not errors, errors
    print('PASS resources', width)
    page.close()


def slow_catalogue(browser, entry):
    page = browser.new_page(viewport=dict(width=390, height=844), reduced_motion='reduce')
    held, requests, errors = [], [], []
    page.on('pageerror', lambda e: errors.append(str(e)))

    def serve(route):
        url = urlsplit(route.request.url)
        assert url.hostname == 'local.test' and route.request.method == 'GET'
        requests.append(url.path)
        if url.path == '/api/products':
            held.append(route)
            return
        if url.path == '/api/auth/me':
            return route.fulfill(status=401, json={})
        if url.path.startswith('/api/'):
            return route.fulfill(json={'items': []})
        route.fulfill(path=ROOT / url.path.lstrip('/'))

    page.route('**/*', serve)
    page.goto('https://local.test/index.html#/' + entry)
    if entry == 'shop':
        # Navigate away while the first view is still waiting on products.
        page.click('#burger')
        page.click('#mobile-nav a[href="#/contact"]')
    if entry == 'login':
        page.fill('#f-email', 'reader@example.test', timeout=5000)
    else:
        expect(page.locator('.info-list')).to_be_visible()
    assert len(held) == 1 and '/gift-box.webp' not in requests
    held[0].fulfill(json={'items': []})
    page.wait_for_function('window.UL.catalogue.loaded')
    if entry == 'login':
        expect(page.locator('#f-email')).to_have_value('reader@example.test')
    else:
        expect(page.locator('.info-list')).to_be_visible()
    assert not errors and requests.count('/api/products') == 1, (errors, requests)
    print('PASS slow catalogue', entry)
    page.close()


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        for width in (320, 390, 1280):
            check(browser, width)
        for entry in ('login', 'contact', 'shop'):
            slow_catalogue(browser, entry)
        browser.close()

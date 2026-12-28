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
    requests, ratings, errors = [], [], []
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
    page.goto('https://local.test/index.html#/')
    page.wait_for_selector('#cats-h')
    page.evaluate('() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))')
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


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        for width in (320, 390, 1280):
            check(browser, width)
        browser.close()

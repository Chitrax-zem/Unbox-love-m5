"""Exercise the shipping policy without any external requests."""
import os
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[2] / 'preview'


def check(browser, width):
    page = browser.new_page(viewport={'width': width, 'height': 800})
    page.set_default_timeout(5000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))

    def serve(route):
        url = urlsplit(route.request.url)
        if url.hostname != 'local.test':
            return route.abort()
        if url.path == '/api/shipping':
            if fee == 'offline':
                return route.abort()
            return route.fulfill(json={'feePaise': fee, 'freeFromPaise': 59900})
        if url.path == '/api/auth/me':
            return route.fulfill(status=401, json={})
        if url.path.startswith('/api/'):
            return route.fulfill(json={'items': []})
        route.fulfill(path=ROOT / url.path.lstrip('/'))

    page.route('**/*', serve)
    for fee, label in [(25000, '₹250 per order. Free delivery on item subtotals of ₹599'), (5050, '₹50.50 per order'), (0, 'shipping is free'), (None, 'Check your cart'),
                       ('offline', 'Check your cart')]:
        page.goto(f'https://local.test/index.html?nosplash=1&fee={fee}#/policy/shipping')
        expect(page.locator('[data-standard-fee]')).to_contain_text(label)
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.goto('https://local.test/index.html#/policy/refunds')
    for label in ['within 7 days after delivery', 'within 48 hours', 'do not accept change-of-mind returns']:
        expect(page.locator('#app')).to_contain_text(label)
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    email = 'unboxloveofficial.in@gmail.com'
    for route in ['shipping', 'refunds', 'privacy', 'terms', 'contact']:
        slug = route if route == 'contact' else 'policy/' + route
        page.goto('https://local.test/index.html#/' + slug)
        app = page.locator('#app')
        expect(app.locator('a[href="mailto:' + email + '"]').first).to_have_text(email)
        if route != 'contact':
            expect(app.locator('.policy-meta')).to_contain_text('Version 1.0')
        assert 'draft' not in app.inner_text().lower()
        assert 'Pending store approval' not in app.inner_text()
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), route
    assert not errors, errors
    page.close()
    print('PASS shipping policy', width)


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        for width in (320, 390, 1280):
            check(browser, width)
        browser.close()

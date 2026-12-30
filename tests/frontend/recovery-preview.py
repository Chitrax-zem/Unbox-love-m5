"""Offline customer recovery and category labels at three widths."""
import os
from playwright.sync_api import sync_playwright
from urllib.parse import urlsplit
from pathlib import Path

def intercept(route):
    r = route.request
    u = urlsplit(r.url)
    if u.hostname != 'local.test':
        return route.abort()
    if r.method == 'POST':
        assert u.path == '/api/auth/recovery'
        return route.fulfill(status=200 if 'code' in r.post_data_json else 202, json={'message': 'Test reply'})
    if u.path == '/api/auth/me':
        return route.fulfill(status=401, json={})
    if u.path == '/api/categories':
        return route.fulfill(json={'items': [{'slug': 'cloudinary-test', 'name': 'Cloudinary Test'}, {'slug': 'jwellery', 'name': 'Jwellery'}]})
    if u.path.startswith('/api/'):
        return route.fulfill(json={'items': []})
    route.fulfill(path=Path(__file__).resolve().parents[2] / 'preview' / u.path.lstrip('/'))
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    for w in [320, 390, 1280]:
        p = b.new_page(viewport={'width': w, 'height': 800})
        p.set_default_timeout(3500)
        errors = []
        p.on('pageerror', lambda e: errors.append(str(e)))
        p.route('**/*', intercept)
        p.goto('https://local.test/index.html#/forgot-password')
        p.fill('#f-email', 'buyer@example.org')
        p.click('[type=submit]')
        p.click('[data-restart]')
        p.click('[type=submit]')
        p.fill('#f-code', 'F' * 20)
        p.fill('#f-password', 'new-only-test')
        p.fill('#f-repeat', 'wrong')
        p.click('[type=submit]')
        assert 'match' in p.inner_text('[data-form-error]')
        p.fill('#f-repeat', 'new-only-test')
        p.click('[type=submit]')
        p.wait_for_selector('#f-code', state='detached')
        assert not p.locator('[type=submit]').is_visible()
        assert p.evaluate('document.documentElement.scrollWidth <= innerWidth')
        p.goto('https://local.test/index.html#/shop?cat=jewellery')
        p.wait_for_selector('#shop-title')
        assert 'Cloudinary Test' not in p.inner_text('body')
        assert p.inner_text('#shop-title') == 'Jewellery', p.inner_text('#shop-title')
        assert not errors, errors
        print('PASS', w)
        p.close()
    b.close()

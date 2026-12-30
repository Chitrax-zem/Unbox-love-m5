"""Playwright checks against a local, intercepted catalogue only."""
import os
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright

PREVIEW = Path(__file__).resolve().parents[2] / 'preview'


def check(browser, width, height):
    mobile = width < 900
    page = browser.new_page(viewport=dict(width=width, height=height), is_mobile=mobile,
                            has_touch=mobile, reduced_motion='reduce')
    page.set_default_timeout(10000)
    errors, writes = [], []
    page.on('pageerror', lambda error: errors.append(str(error)))
    category = dict(slug='gifts', name='Gifts', order=1)
    items = [dict(id=str(i), slug=f'gift-{i}', name=name, pricePaise=price, category=category,
                  description='For a friend', images=[], occasions=['birthday'] if i == 3 else [],
                  availability='sold_out' if i == 2 else 'in_stock')
             for i, (name, price) in enumerate([('Pearl Keychain', 27900), ('Birthday Hamper', 50100),
                                               ('Sold Rose Bouquet', 10000), ('Tulip Bouquet', 50000)])]
    offline = False

    def fixture(route):
        request = route.request
        url = urlsplit(request.url)
        path = url.path
        if request.method != 'GET':
            writes.append(path)
            return route.abort()
        if not path.startswith('/api/'):
            return route.fulfill(path=PREVIEW / path.lstrip('/'))
        if path == '/api/products':
            if offline:
                return route.fulfill(status=503, json={'error': {'message': 'Unavailable'}})
            more = parse_qs(url.query).get('page') == ['2']
            return route.fulfill(json={'items': items[2:] if more else items[:2], 'pagination': {'totalPages': 2}})
        if path.startswith('/api/products/'):
            return route.fulfill(json={'product': items[int(path[-1])]})
        data = {'/api/categories': {'items': [category]}, '/api/favourites': {'ids': []},
                '/api/auth/me': {'user': None}, '/api/cart': {'lines': [], 'subtotalPaise': 0,
                'totalPaise': 0, 'shippingPaise': 0, 'canCheckout': False}}
        route.fulfill(json=data.get(path, {}))

    def fits():
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), width

    page.route('**/*', fixture)
    page.goto('https://local.test/index.html?nosplash#/')
    page.locator('.hero-cta .finder-link').click()
    cap = page.get_by_label('Maximum price in rupees')
    expect(cap).to_be_visible()
    fits()
    page.locator('[value="friend"]').check()
    page.locator('[value="birthday"]').check()
    page.locator('[value="flowers"]').check()
    page.locator('[value="hampers"]').check()
    cap.fill('0')
    submit = page.get_by_role('button', name='Find gifts')
    submit.click()
    expect(page.locator('#gf-error')).to_contain_text('positive')
    page.locator('[data-cap="500"]').click()
    expect(cap).to_have_value('500')
    fits()
    submit.click()
    cards = page.locator('.gf-results .card-title')
    expect(cards).to_have_text(['Tulip Bouquet', 'Pearl Keychain'])
    expect(page.locator('.gf-reason').first).to_contain_text('Birthday')
    fits()
    page.locator('.gf-pick .quick-trigger').first.click()
    expect(page.locator('.quick-look')).to_be_visible()
    page.keyboard.press('Escape')
    cards.first.locator('a').click()
    expect(page.locator('.pdp')).to_be_visible()
    page.go_back()
    expect(cards).to_have_text(['Tulip Bouquet', 'Pearl Keychain'])
    items[3]['availability'] = 'sold_out'
    page.reload()
    expect(cards).to_have_text(['Pearl Keychain'])
    expect(page.locator('.gf-results')).to_contain_text('chosen styles')
    page.get_by_text('Edit choices').click()
    expect(cap).to_have_value('500')
    expect(page.locator('[value="flowers"]')).to_be_checked()
    cap.fill('278.99')
    submit.click()
    expect(page.locator('.gf-results')).to_contain_text('No gifts within')
    expect(cards).to_have_count(0)
    page.go_back()
    expect(cap).to_have_value('278.99')
    page.locator('#gf-reset').click()
    expect(cap).to_have_value('')
    expect(page.locator('input[name=likes]:checked')).to_have_count(0)
    submit.click()
    expect(cards).to_have_count(2)
    offline = True
    page.reload()
    retry = page.locator('#gf-retry')
    expect(retry).to_be_visible()
    expect(cards).to_have_count(0)
    offline = False
    retry.click()
    expect(cards).to_have_count(2)
    page.get_by_text('Edit choices').click()
    page.locator('[value="birthday"]').check()
    page.locator('[value="keychains"]').check()
    page.locator('[value="hampers"]').check()
    submit.click()
    expect(cards).to_have_text(['Birthday Hamper', 'Pearl Keychain'])
    images = page.locator('.gf-results .card-shot')
    assert abs(images.first.bounding_box()['y'] - images.last.bounding_box()['y']) < 1
    fits()
    page.locator('.gf-browse a[href="#/shop"]').click()
    page.locator('.shop-head .finder-link').click()
    expect(cap).to_be_visible()
    assert not errors and not writes, (errors, writes)
    page.close()
    print('PASS', width, height, flush=True)


if __name__ == '__main__':
    with sync_playwright() as pw:
        chromium = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        for size in [(320, 568), (390, 844), (1280, 800)]:
            check(chromium, *size)
        chromium.close()

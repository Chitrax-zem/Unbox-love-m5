"""Custom gift requests with delayed, failed and retried responses, entirely offline."""
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[2] / 'preview'


def check(browser, width, builder=False):
    page = browser.new_page(viewport={'width': width, 'height': 800}, reduced_motion='reduce')
    page.set_default_timeout(5000)
    pending, errors = [], []
    page.on('pageerror', lambda error: errors.append(str(error)))

    cat = dict(slug='gifts', name='Gifts')
    hidden = dict(slug='cloudinary-test', name='Hidden')
    products = [dict(id=str(i), slug=f'gift-{i}', category=hidden if i == 6 else cat,
                     name=name, pricePaise=25000 + 100 * i, customizable=i == 0,
                     availability='sold_out' if i == 5 else 'in_stock', images=[])
                for i, name in enumerate(['Rose & Lily', 'Tulips', 'Candle', 'Chocolates',
                                          'Keychain', 'Sold out', 'Hidden'])]

    products[0]['images'] = [dict(url='https://local.test/broken.jpg')]

    def serve(route):
        url = urlsplit(route.request.url)
        if url.hostname != 'local.test':
            return route.abort()
        if url.path == '/broken.jpg':
            return route.abort()
        if route.request.method == 'POST':
            assert url.path == '/api/enquiries'
            pending.append(route)
            return
        assert route.request.method == 'GET'
        if builder and url.path == '/api/categories':
            return route.fulfill(json={'items': [cat, hidden]})
        if builder and url.path == '/api/products':
            return route.fulfill(json={'items': products})
        if url.path == '/api/auth/me':
            return route.fulfill(status=401, json={})
        if url.path.startswith('/api/'):
            return route.fulfill(json={'items': []})
        route.fulfill(path=ROOT / url.path.lstrip('/'))

    page.add_init_script('''Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: async link => { window.hampLink = link; } }
    })''')
    page.route('**/*', serve)
    page.goto('https://local.test/index.html#/customize')
    if builder:
        search = page.locator('.hamper-shelf input')
        expect(page.locator('.hamper-choice')).to_have_count(4)
        expect(page.locator('[data-pick="0"] .hamper-photo svg')).to_be_visible()
        page.fill('#f-notes', 'Please use blue wrapping')
        for i in range(4):
            page.click(f'[data-pick="{i}"]')
        expect(page.locator('.hamper-price')).to_contain_text('₹1,006')
        expect(page.locator('.parcel-items span')).to_have_count(4)
        page.click('[data-next]')
        expect(page.locator('.hamper-choice')).to_have_count(1)
        expect(page.locator('[data-pick="4"]')).to_be_disabled()
        page.click('[data-remove="1"]')
        expect(page.locator('[data-pick="4"]')).to_be_enabled()
        search.fill('Missing')
        expect(page.locator('.hamper-choices')).to_contain_text('No matching gifts')
        search.fill('keychain')
        page.click('[data-pick="4"]')
        expect(page.locator('.hamper-price')).to_contain_text('₹1,009')
        expect(page.locator('#f-notes')).to_have_value('Please use blue wrapping')
        page.check('[name=hamper-paper][value=ribbon]')
        expect(page.locator('.wrap-model')).to_have_attribute('data-wrap', 'ribbon')
        if width < 850:
            page.click('.hamper-jump')
            expect(page.locator('.hamper-desk')).to_be_focused()
        page.click('[data-review]')
        expect(page.locator('#f-name')).to_be_focused()
        expect(page.locator('[data-hamper-summary]')).to_contain_text('Rose & Lily')
        expect(page.locator('[data-hamper-summary]')).not_to_contain_text('Tulips')
        assert not pending
    else:
        expect(page.locator('.hamper-studio')).to_have_count(0)
    page.fill('#f-name', 'Test Buyer')
    page.fill('#f-email', 'buyer@example.org')
    page.fill('#f-phone', '9000000000')
    page.select_option('#f-occasion', 'Other')
    page.fill('#f-deliveryDate', page.get_attribute('#f-deliveryDate', 'min'))
    notes = page.locator('#f-notes')
    notes.fill('Please use blue wrapping')
    submit = page.locator('form[data-form=enquiry] [type=submit]')
    consent = page.locator('#f-consent')
    submit.click()
    expect(consent).to_be_focused()
    assert not pending
    consent.check()
    if builder:
        page.click('.hamper-share [data-action=copy-gift]')
        link = page.evaluate('window.hampLink')
        assert link == 'https://local.test/index.html#/customize?box=gift-0%2Cgift-2%2Cgift-3%2Cgift-4&wrap=ribbon'
        assert not pending
        notes.fill('X' * 1000)
        submit.click()
        expect(page.locator('#f-notes-err')).to_contain_text('Shorten')
        assert not pending
        notes.fill('Please use blue wrapping')
    for attempt in range(2):
        with page.expect_request('**/api/enquiries'):
            submit.click()
        expect(submit).to_be_disabled()
        expect(notes).to_be_disabled(timeout=1000)
        expect(consent).to_be_disabled()
        if builder:
            expect(page.locator('[data-pick="4"]')).to_be_disabled()
            body = pending[attempt].request.post_data_json
            assert 'hamper-paper' not in body
            assert body['notes'] == ('Hamper ideas\n• Rose & Lily\n• Candle\n• Chocolates\n• Keychain\n'
                                     'Wrapping request — Ribbon wrap\n\nPlease use blue wrapping')
        page.evaluate("document.querySelector('[data-form=enquiry]').requestSubmit()")
        assert len(pending) == attempt + 1
        if not attempt:
            pending[0].abort()
            expect(submit).to_be_enabled()
            expect(notes).to_be_editable()
            expect(notes).to_have_value('Please use blue wrapping')
            expect(consent).to_be_checked()
            expect(page.locator('[data-form-error]')).to_be_visible()
    assert pending[0].request.post_data_json == pending[1].request.post_data_json
    reference = 'ULG-' + 'A' * 24
    pending[1].fulfill(status=201, json={'reference': reference})
    expect(page.locator('#enquiry-reference')).to_have_text(reference)
    expect(page.locator('#enq-root h2')).to_be_focused()
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    assert not errors, errors
    if builder:
        page.goto(link)
        expect(page.locator('.hamper-price')).to_contain_text('₹1,009')
        expect(page.locator('.wrap-model')).to_have_attribute('data-wrap', 'ribbon')
        expect(page.locator('#f-notes')).to_have_value('')
        expect(page.locator('#f-name')).to_have_value('')
        expect(page.locator('#f-consent')).not_to_be_checked()
        page.goto('https://local.test/index.html#/customize?box=gift-0,gift-0,gift-5,gift-6&wrap=bogus')
        expect(page.locator('.hamper-arrival')).to_contain_text('Some choices are unavailable')
        expect(page.locator('.hamper-price')).to_contain_text('1 of 4 gifts')
        expect(page.locator('.wrap-model')).to_have_attribute('data-wrap', 'standard')
        page.goto('https://local.test/index.html#/customize?box=missing&wrap=ribbon')
        expect(page.locator('.hamper-arrival')).to_contain_text('This hamper is unavailable')
        expect(page.locator('.hamper-share')).to_be_hidden()
        assert len(pending) == 2
    assert not errors, errors
    print('PASS hamper enquiry' if builder else 'PASS enquiry', width)
    page.close()


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        for width in (320, 390, 1280):
            check(browser, width)
            check(browser, width, True)
        browser.close()

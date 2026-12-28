"""Custom gift requests with delayed, failed and retried responses, entirely offline."""
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[2] / 'preview'


def check(browser, width):
    page = browser.new_page(viewport={'width': width, 'height': 800}, reduced_motion='reduce')
    page.set_default_timeout(5000)
    pending, errors = [], []
    page.on('pageerror', lambda error: errors.append(str(error)))

    def serve(route):
        url = urlsplit(route.request.url)
        if url.hostname != 'local.test':
            return route.abort()
        if route.request.method == 'POST':
            assert url.path == '/api/enquiries'
            pending.append(route)
            return
        if url.path == '/api/auth/me':
            return route.fulfill(status=401, json={})
        if url.path.startswith('/api/'):
            return route.fulfill(json={'items': []})
        route.fulfill(path=ROOT / url.path.lstrip('/'))

    page.route('**/*', serve)
    page.goto('https://local.test/index.html#/customize')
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
    for attempt in range(2):
        with page.expect_request('**/api/enquiries'):
            submit.click()
        expect(submit).to_be_disabled()
        expect(notes).to_be_disabled(timeout=1000)
        expect(consent).to_be_disabled()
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
    print('PASS enquiry', width)
    page.close()


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        for width in (320, 390, 1280):
            check(browser, width)
        browser.close()

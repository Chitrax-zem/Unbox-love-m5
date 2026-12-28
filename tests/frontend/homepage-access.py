"""Offline checks for homepage session overlap, keyboard controls and motion preferences."""
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[2] / 'preview'


def check(browser, width):
    page = browser.new_page(viewport=dict(width=width, height=800), reduced_motion='no-preference')
    page.set_default_timeout(5000)
    reads, held, errors = [], [], []
    page.on('pageerror', lambda e: errors.append(str(e)))

    def serve(route):
        u = urlsplit(route.request.url)
        if u.hostname != 'local.test':
            return route.abort()
        assert route.request.method == 'GET'
        if u.path == '/js/views-store.js' and not held:
            held.append(route)
            return
        if u.path == '/api/auth/me':
            reads.append(u.path)
            return route.fulfill(status=401, json={})
        if u.path.startswith('/api/'):
            return route.fulfill(json={'items': []})
        route.fulfill(path=ROOT / u.path.lstrip('/'))

    page.route('**/*', serve)
    with page.expect_response('**/api/auth/me'):
        page.goto('https://local.test/index.html#/', wait_until='commit')
    page.wait_for_function('window.UL?.auth && !document.querySelector("#hero-title")')
    assert held
    held[0].fulfill(path=ROOT / 'js/views-store.js')
    page.wait_for_selector('#cats-h')
    page.wait_for_function("document.querySelector('.hero-art img')?.naturalWidth === 880")
    expect(page.locator('.hero-art img')).to_have_attribute('alt', '')
    expect(page.locator('.insta a')).to_have_attribute('href', 'https://www.instagram.com/_unboxlove26/')
    for label in ['temporary artwork', 'placeholder tiles', 'in the admin']:
        expect(page.locator('#app')).not_to_contain_text(label)
    assert reads == ['/api/auth/me']
    # Keep the pointer away from the independent pause-on-hover region.
    page.mouse.move(100, 400)
    page.keyboard.press('Tab')
    expect(page.locator('.skip')).to_be_focused()
    page.keyboard.press('Tab')
    toggle = page.locator('.announce-toggle')
    expect(toggle).to_be_focused()
    track = page.locator('#announce-track')
    page.keyboard.press('Space')
    expect(track).to_have_css('animation-play-state', 'paused')
    expect(toggle).to_have_accessible_name('Resume announcements')
    page.keyboard.press('Enter')
    expect(track).to_have_css('animation-play-state', 'running')
    page.emulate_media(reduced_motion='reduce')
    expect(toggle).to_be_hidden()
    expect(track).to_have_css('animation-name', 'none')
    expect(track).to_have_attribute('tabindex', '0')
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.route('**/gift-box.webp', lambda route: route.abort())
    page.reload()
    page.wait_for_selector('.hero-art .frame svg')
    assert page.locator('.hero-cta a').count() == 3
    assert not errors, errors
    print('PASS homepage', width)
    page.close()


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        for width in (320, 390, 1280):
            check(browser, width)
        browser.close()

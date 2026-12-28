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
    page.wait_for_function("document.querySelector('.hero-art .brand-box')?.naturalWidth === 880")
    expect(page.locator('.hero-art .brand-box')).to_have_attribute('alt', '')
    expect(page.locator('.hero-art .pip')).to_have_attribute('alt', '')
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
    page.click('[data-surprise]')
    expect(page.locator('.pick-result h2')).to_have_text('No picks available right now')
    page.reload()
    page.wait_for_selector('.hero-art .frame svg')
    assert page.locator('.hero-cta a').count() == 3
    assert not errors, errors
    print('PASS homepage', width)
    page.close()


def check_surprises(browser, width):
    page = browser.new_page(viewport=dict(width=width, height=800), reduced_motion='reduce')
    page.set_default_timeout(5000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    category = dict(slug='gifts', name='Gifts')
    hidden = dict(slug='cloudinary-test', name='Test')
    gifts = [dict(id=str(i), slug=f'pick-{i}', category=hidden if i == 3 else category,
                  name=name, pricePaise=price, availability=stock, images=[], isNew=True, featured=i != 1)
             for i, (name, price, stock) in enumerate([
                 ('Roses', 50000, 'in_stock'), ('Daisies', 75000, 'in_stock'),
                 ('Sold', 10000, 'sold_out'), ('Hidden', 10000, 'in_stock')])]

    def serve(route):
        u = urlsplit(route.request.url)
        if route.request.method != 'GET':
            errors.append(route.request.method)
            return route.abort()
        if u.hostname != 'local.test':
            return route.abort()
        if u.path == '/api/auth/me':
            return route.fulfill(status=401, json={})
        if u.path == '/api/categories':
            return route.fulfill(json={'items': [category, hidden]})
        if u.path == '/api/products':
            return route.fulfill(json={'items': gifts})
        if u.path == '/api/products/pick-0':
            return route.fulfill(json={'product': gifts[0]})
        if u.path.startswith('/api/'):
            return route.fulfill(json={'items': []})
        route.fulfill(path=ROOT / u.path.lstrip('/'))

    page.route('**/*', serve)
    page.add_init_script("""Object.defineProperty(navigator, 'clipboard', {
      value: {writeText: async value => { window.testCopy = value; }}
    })""")
    page.goto('https://local.test/index.html?nosplash#/')
    expect(page.locator('[aria-labelledby="feat-h"] .card-title')).to_have_text(['Roses'])
    expect(page.locator('[aria-labelledby="new-h"] .card-title')).to_have_text(['Daisies'])
    trigger = page.locator('[data-surprise]')
    trigger.click()
    budget = page.locator('.gift-pick select')
    expect(budget).to_be_focused()
    pick = page.locator('.pick-result h2')
    first = pick.inner_text()
    expect(page.locator('.pick-photo')).to_have_css('animation-name', 'none')
    page.click('[data-another]')
    assert {first, pick.inner_text()} == {'Roses', 'Daisies'}
    page.click('[data-another]')
    expect(pick).to_have_text(first)
    budget.select_option('500')
    expect(pick).to_have_text('Roses')
    expect(page.locator('[data-another]')).to_be_hidden()
    assert page.locator('.modal').evaluate('el => el.scrollWidth <= el.clientWidth')
    budget.select_option('300')
    expect(pick).to_have_text('No picks in this budget')
    expect(page.locator('.pick-result a')).to_have_attribute('href', '#/customize')
    page.keyboard.press('Escape')
    expect(trigger).to_be_focused()

    page.click('[data-postcard]')
    expect(page.locator('#note-heading')).to_be_focused()
    page.fill('.stationery input', 'Rose <A>')
    expect(page.locator('.note-to')).to_have_text('Dear Rose <A>,')
    page.get_by_role('button', name='Birthday', exact=True).click()
    words = page.locator('.note-words')
    previous = words.inner_text()
    page.click('[data-next-note]')
    expect(words).not_to_have_text(previous)
    message = 'Dear Rose <A>,\n' + words.inner_text()
    gifts[1]['featured'] = True
    page.evaluate('UL.router.refreshAvailability(true)')
    expect(page.locator('[aria-labelledby="new-h"]')).to_have_count(0)
    page.click('[data-copy]')
    expect(page.locator('.note-desk [role=status]')).to_contain_text('Copied!')
    assert page.evaluate('window.testCopy') == message
    assert 'Rose <A>' not in page.evaluate('JSON.stringify([localStorage,sessionStorage])')
    page.evaluate('() => { navigator.clipboard.writeText = async () => { throw Error() } }')
    page.click('[data-copy]')
    assert words.inner_text() in page.evaluate('getSelection().toString()')
    page.get_by_role('button', name='Write my own').click()
    expect(page.locator('[data-save-card]')).to_be_disabled()
    draft = 'तुम्हारे लिए ♡ <em>With love</em> ' + 'W' * 105
    page.fill('.write-note textarea', draft)
    expect(words).to_have_text(draft)
    expect(words.locator('em')).to_have_count(0)
    for paper in ['honey', 'rose', 'lilac', 'mint']:
        page.click(f'button[data-paper="{paper}"]')
        expect(page.locator('.note-paper')).to_have_attribute('data-paper', paper)
    page.fill('.stationery input', 'W' * 40)
    with page.expect_download() as saved:
        page.click('[data-save-card]')
    card = saved.value
    assert card.suggested_filename == 'Unbox-Love-card.png'
    header = card.path().read_bytes()[:24]
    assert header.startswith(b'\x89PNG') and int.from_bytes(header[16:20], 'big') == 1080
    assert int.from_bytes(header[20:24], 'big') >= 1350
    assert draft not in page.evaluate('JSON.stringify([localStorage,sessionStorage])')
    for size in ('100%', '200%'):
        page.evaluate('size => document.documentElement.style.fontSize = size', size)
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        tag = page.locator('[data-postcard]').bounding_box()
        surprise = trigger.bounding_box()
        assert tag['x'] + tag['width'] <= surprise['x'] or tag['y'] + tag['height'] <= surprise['y'], (width, size)
    page.evaluate("document.documentElement.style.fontSize = ''")
    trigger.click()
    budget.select_option('500')
    page.click('.pick-result a')
    page.wait_for_url('**#/product/pick-0')
    expect(page.locator('.gift-pick')).to_have_count(0)
    expect(page.locator('#app h1')).to_have_text('Roses')
    assert not errors, errors
    if width == 390:
        # Seasonal stationery and greetings must keep the original dotted blush hero.
        baseline = None
        for stamp, theme in [('2027-01-01T18:30:00Z', ''), ('2027-01-01T18:29:00Z', 'lilac'),
                             ('2027-02-13T20:00:00Z', 'rose'), ('2027-08-11T12:00:00Z', 'honey'),
                             ('2027-10-25T12:00:00Z', 'honey'), ('2027-12-24T12:00:00Z', 'mint')]:
            page.clock.set_fixed_time(stamp)
            page.goto('https://local.test/index.html?nosplash#/')
            expect(page.locator('.hero')).to_have_attribute('data-season', theme)
            background = page.locator('.hero').evaluate("""el => [
                getComputedStyle(el).backgroundImage, getComputedStyle(el, '::before').backgroundImage
            ]""")
            if not theme:
                baseline = background
                assert 'rgb(255, 240, 238)' in baseline[0] and 'rgb(251, 221, 229)' in baseline[0]
                assert 'radial-gradient' in baseline[1]
            assert background == baseline, (stamp, theme, background)
            page.goto('https://local.test/index.html?nosplash#/customize')
            page.wait_for_selector('#enq-root')
    assert not errors, errors
    print('PASS gift picker and note card', width)
    page.close()


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        for width in (320, 390, 1280):
            check(browser, width)
            check_surprises(browser, width)
        browser.close()

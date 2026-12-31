"""Offline homepage effects and IST boundary checks. Set HERO_SHOTS to save screenshots."""
from datetime import datetime
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[2] / 'preview'


def serve(route):
    url = urlsplit(route.request.url)
    if url.hostname != 'local.test':
        return route.abort()
    if url.path == '/api/auth/me':
        return route.fulfill(status=401, json={})
    if url.path.startswith('/api/'):
        return route.fulfill(json={'items': []})
    route.fulfill(path=ROOT / url.path.lstrip('/'))


def check(browser, width, height):
    mobile = width < 861
    page = browser.new_page(viewport=dict(width=width, height=height), has_touch=mobile, is_mobile=mobile)
    page.set_default_timeout(4000)
    errors = []
    page.on('pageerror', lambda err: errors.append(str(err)))
    page.route('**/*', serve)
    page.clock.install(time=datetime.fromisoformat('2026-12-29T20:59:59+05:30'))
    page.clock.pause_at(datetime.fromisoformat('2026-12-29T21:00:00+05:30'))
    page.goto('https://local.test/index.html?nosplash#/')
    loc = page.locator
    expect(loc('[data-postcard]')).to_be_enabled()
    word, clock = loc('.hero-word'), loc('.hero-clock')
    frame, helper = loc('.hero-art .frame'), loc('.hero-helper button')
    expect(clock).to_have_text('New Year in 2d 03:00:00')
    assert helper.is_visible() == (not mobile)
    expect(loc('.hero .hero-kicker')).to_have_count(0)
    bubble = loc('.hero-helper span')
    greeting = 'Hi! Tap the gift box 🎀'
    expect(bubble).to_have_text(greeting)
    assert bubble.is_visible() == (not mobile)
    if os.getenv('HERO_SHOTS'):
        name = str(width) if mobile else 'desktop'
        box = loc('.hero').bounding_box()
        page.screenshot(path=Path(os.environ['HERO_SHOTS']) / f'pip-greeting-{name}.png',
                        full_page=True, clip=dict(x=0, y=0, width=width, height=box['y'] + box['height']))
    expect(loc(".hero-motion")).to_have_count(0)
    expect(loc(".hero-petals span").first).to_have_css("animation-play-state", "running")
    if not mobile:
        assert helper.bounding_box()["height"] >= 120
        surprise = loc("[data-surprise]").bounding_box()
        assert helper.bounding_box()["y"] > surprise["y"] + surprise["height"]
    def check_clearance():
        assert not loc('.hero').evaluate('''hero => {
            const controls = [...hero.querySelectorAll('.hero-grid a, .hero-grid button')];
            const parts = hero.querySelectorAll('.hero-helper button, .hero-helper .pip, .hero-helper span');
            return [...parts].some(part => [...part.getClientRects()].some(a =>
                controls.some(control => [...control.getClientRects()].some(b =>
                    a.width && a.height && a.left < b.right && b.left < a.right &&
                    a.top < b.bottom && b.top < a.bottom))));
        }'''), f'Pip overlaps a hero action at {width}px'
    check_clearance()
    title = loc('#hero-title')
    initial = title.bounding_box()['height']
    for value in ('smiles', 'surprises', 'hugs', 'love') * 2:
        page.clock.fast_forward(2400)
        expect(word).to_have_text(value)
        expect(title).to_have_accessible_name('A little box, a lot of love.')
        assert title.bounding_box()['height'] == initial, (width, value)
    expect(bubble).to_have_text(greeting)
    check_clearance()
    page.clock.resume()
    if mobile:
        frame.tap()
        assert not frame.evaluate('el => el.style.transform')
    else:
        frame.hover()
        assert 'perspective' in frame.evaluate('el => el.style.transform')
        expect(loc('.hero-heart').first).to_be_attached()
        expect(loc('.hero-heart')).to_have_count(0)
        frame.press('Enter')
    expect(loc('.hero-heart')).to_have_count(26)
    expect(bubble).to_have_text('Yay, so much love! 💝')
    check_clearance()
    page.clock.fast_forward(4600)
    expect(bubble).to_have_text(greeting)
    check_clearance()
    if not mobile:
        helper.press('Enter')
        expect(loc('.hero-helper span')).to_have_text('Hi, I’m Pip!')
        helper.evaluate('el => { for (const a of el.getAnimations()) { a.pause(); a.currentTime = 325; } }')
        check_clearance()
        helper.evaluate('el => el.getAnimations().forEach(a => a.play())')
        for message in ('A little note makes it yours ♡', 'Sending you a bunny hug!'):
            helper.press('Enter')
            expect(bubble).to_have_text(message)
            check_clearance()
        page.clock.fast_forward(4600)
        expect(bubble).to_have_text(greeting)
        check_clearance()
    expect(loc('.hero-heart')).to_have_count(0)
    page.evaluate("""() => {
      window.bursts = 0;
      new MutationObserver(batch => {
        for (const m of batch) for (const n of m.addedNodes)
          if (n.className === 'hero-heart') window.bursts++;
      }).observe(document.querySelector('.hero'), {childList:true});
    }""")
    def activate(selector):
        if mobile:
            loc(selector).tap()
        else:
            loc(selector).press('Enter')
    activate('[data-surprise]')
    expect(loc('.gift-pick')).to_be_visible()
    page.keyboard.press('Escape')
    activate('[data-postcard]')
    expect(loc('#note-heading')).to_be_focused()
    assert page.evaluate('bursts') == 0
    page.emulate_media(reduced_motion='reduce')
    expect(loc('.hero-helper .pip')).to_have_css('animation-name', 'none')
    expect(frame).to_be_disabled()
    expect(loc('.hero-heart')).to_have_count(0)
    page.clock.set_fixed_time(datetime.fromisoformat('2027-01-01T00:00:00+05:30'))
    expect(clock).to_have_text('Happy New Year')
    page.evaluate('window.oldHero = document.querySelector(".hero")')
    activate('.finder-link')
    expect(loc('.hero')).to_have_count(0)
    assert page.evaluate("""() => {
      const note = oldHero.querySelector('.hero-helper span');
      note.textContent = '';
      oldHero.querySelector('.hero-helper button').click();
      return note.textContent === '';
    }""")
    page.clock.set_fixed_time(datetime.fromisoformat('2027-01-02T00:00:00+05:30'))
    page.evaluate("location.hash = '#/'")
    expect(frame).to_be_visible()
    expect(clock).to_have_count(0)
    expect(word).to_have_text('love')
    assert not errors, errors
    print('PASS hero effects', width)
    page.close()


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        for size in [(1440, 900), (390, 1000), (320, 720)]:
            check(browser, *size)
        browser.close()

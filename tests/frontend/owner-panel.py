"""Run with Python Playwright, Chromium and the project's npm development dependencies."""
from pathlib import Path
import os
import subprocess
import tempfile
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[2]


def check(browser, bundle, width, height):
    p = browser.new_page(viewport=dict(width=width, height=height), reduced_motion='reduce')
    p.set_default_timeout(4000)
    errors, writes = [], []
    p.on('pageerror', lambda e: errors.append(str(e)))

    def route(r):
        req = r.request
        assert req.url.startswith('https://owner.test/')
        path = req.url.split('owner.test')[1]
        if req.method != 'GET':
            assert req.method == 'PATCH' and req.headers['x-csrf-token'] == 'test-only'
            writes.append((path, req.post_data_json))
            if len(writes) == 1:
                return r.fulfill(status=409, json={'error': {'code':'stock_changed', 'message':'Stock changed'}})
            return r.fulfill(json={})
        if path == '/bundle.js':
            return r.fulfill(path=bundle)
        if path == '/admin.css':
            return r.fulfill(path=ROOT / 'src/app/admin/admin.css')
        assert path.startswith('/admin')
        r.fulfill(content_type='text/html', body='<!doctype html><link rel="stylesheet" href="/admin.css"><div id="root"></div><script src="/bundle.js"></script>')

    p.route('**/*', route)

    def fits():
        assert p.evaluate('document.documentElement.scrollWidth <= innerWidth'), p.url
        if width <= 760:
            assert p.evaluate('Array.from(document.querySelectorAll(".adm-tablewrap, .adm-nav")).every(e=>e.scrollWidth<=e.clientWidth+1)'), p.url
        if os.getenv('OWNER_SHOTS'):
            p.screenshot(path=f"{os.environ['OWNER_SHOTS']}/{width}-{p.url.split('?')[0].split('/')[-1]}.png", full_page=True)

    def visit(suffix):
        p.goto('https://owner.test/admin' + suffix)
        p.wait_for_selector('h1')
        fits()

    visit('/orders?denied')
    expect(p.locator('h1')).to_have_text('Access denied')
    expect(p.locator('.adm-table')).to_have_count(0)
    visit('')
    expect(p.locator('.adm-stat--bad')).to_contain_text('2')
    p.click('.adm-stat--warn')
    expect(p.locator('select[name=stock]')).to_have_value('low')
    expect(p.locator('select[name=status]')).to_have_value('active')
    fits()
    p.fill('#stock-one', '-2')
    p.locator('.adm-stockform button').first.click()
    expect(p.locator('#stock-err-one')).to_be_visible()
    p.fill('#stock-one', '0')
    p.locator('.adm-stockform button').first.click()
    expect(p.locator('dialog[open]')).to_contain_text('sold out')
    p.keyboard.press('Escape')
    expect(p.locator('dialog[open]')).to_have_count(0)
    assert not writes
    for n in [5, 7]:
        p.fill('#stock-one', str(n))
        p.locator('.adm-stockform button').first.click()
        p.get_by_role('button', name='Save stock').click()
        if n == 5:
            expect(p.locator('#stock-one')).to_be_disabled()
            p.get_by_text('Reload stock').click()
            expect(p.locator('#stock-one')).to_have_value('2')
    p.wait_for_function('window.refreshed')
    assert writes == [('/api/admin/inventory/one', {'stock':n,'expectedStock':2}) for n in (5,7)]
    visit('/products?q=rose&category=c&status=draft&stock=low&page=2')
    expect(p.locator('.adm-quick a').nth(1)).to_have_attribute('href','/admin/products?q=rose&category=c&status=draft&stock=out')
    visit('/orders?failed')
    expect(p.locator('[role=alert]')).to_contain_text('Payment issues')
    p.click('a[href="/admin/orders/one"]')
    expect(p.locator('select[name=status] option')).to_have_count(3)
    fits()
    expect(p.get_by_text('Review change')).to_be_disabled()
    p.select_option('select[name=status]', 'cancelled')
    p.get_by_text('Review change').click()
    expect(p.locator('dialog[open]')).to_contain_text('refund')
    p.get_by_text('Go back').click()
    assert len(writes) == 2
    p.select_option('select[name=status]', 'processing')
    p.fill('[name=note]', 'Packed')
    p.get_by_text('Review change').click()
    expect(p.locator('dialog[open]')).to_contain_text('UL-ABCD1234')
    p.get_by_text('Save status').click()
    p.wait_for_function('window.refreshed')
    assert len(writes) == 3 and writes[-1] == ('/api/admin/orders/one', {'status':'processing','note':'Packed'})
    assert not errors, errors
    p.close()
    print(f'PASS owner dashboard {width}x{height}', flush=True)


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as d, sync_playwright() as pw:
        bundle = Path(d) / 'owner.js'
        subprocess.run(['node', 'tests/frontend/owner-panel.cjs', str(bundle)], cwd=ROOT, check=True)
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        for dims in [(320,568), (390,844), (820,1024), (1280,800)]:
            check(browser, bundle, *dims)
        browser.close()

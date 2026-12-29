"""Run with Python Playwright, Chromium and the project's npm development dependencies."""
from pathlib import Path
import os
import subprocess
import tempfile
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[2]


def check(browser, bundle, width, height):
    p = browser.new_page(viewport=dict(width=width, height=height), reduced_motion='reduce')
    p.set_default_timeout(12000)
    errors, writes, uploads = [], [], []
    p.on('pageerror', lambda e: errors.append(str(e)))

    def route(r):
        req = r.request
        assert req.url.startswith('https://owner.test/')
        path = req.url.split('owner.test')[1]
        if path.startswith('/api/admin/stock-watch?ids='):
            return r.fulfill(json={'items': [dict(id=k,stock=2,watching=n,log=[]) for k,n in [('one',6),('two',0)]]})
        if path.startswith('/api/admin/enquiries?'):
            return r.fulfill(json={'items':[dict(name='Asha',reference='ULG-'+'A'*24,version=0,occasion='Birthday',
                notes='Pink and pearls',phone='9876543210',email='asha@example.org',deliveryDate='2099-01-01',
                created='2026-01-01T00:00:00Z')] if not gift_updates else [],'more':False})
        if path == '/api/admin/enquiries':
            assert req.headers['x-csrf-token'] == 'test-only'
            assert req.post_data_json == dict(reference='ULG-'+'A'*24,version=0,status='Contacted')
            gift_updates.append(1)
            return r.fulfill(json={'updated':True})
        if path.startswith('/api/admin/support?'):
            return r.fulfill(json={'items':[dict(number='UL-ABCD1234',orderId='one',version=1,topic='Refund',
                entries=[dict(by='Customer',label='Refund',message='Please review',at='2026-01-01T00:00:00Z')])], 'more':False})
        if path == '/api/admin/support':
            assert req.headers['x-csrf-token'] == 'test-only'
            assert req.post_data_json == dict(orderId='one',version=1,message='Checking this',status='Reviewing')
            return r.fulfill(json={})
        if path == '/api/admin/reviews':
            assert req.method == 'POST' and req.headers['x-csrf-token'] == 'test-only'
            assert req.post_data_json == dict(key='fixture',state='pending',revision=2,next='approved')
            return r.fulfill(json={'ok':True})
        if path == '/api/admin/coupons':
            assert req.method == 'POST' and req.headers['x-csrf-token'] == 'test-only'
            writes.append((path, req.post_data_json))
            return r.fulfill(json={'code': req.post_data_json['code']})
        if path == '/api/admin/uploads':
            assert req.method == 'POST' and req.headers['x-csrf-token'] == 'test-only'
            uploads.append(path)
            img = f'mock-{len(uploads)}'
            return r.fulfill(json={'image': {'url': 'https://owner.test/admin/' + img, 'publicId': img}})
        if path.startswith('/admin/mock-'):
            return r.fulfill(content_type='image/svg+xml', body='<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"/>')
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
        r.fulfill(content_type='text/html', body='<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/admin.css"><div id="root"></div><script src="/bundle.js"></script>')

    p.route('**/*', route)

    def fits():
        assert p.evaluate('document.documentElement.scrollWidth <= innerWidth'), p.url
        if width <= 760:
            assert p.evaluate('Array.from(document.querySelectorAll(".adm-tablewrap, .adm-nav")).every(e=>e.scrollWidth<=e.clientWidth+1)'), p.url
        if os.getenv('OWNER_SHOTS'):
            p.screenshot(path=f"{os.environ['OWNER_SHOTS']}/{width}-{p.url.split('?')[0].split('/')[-1]}.png", full_page=True)

    def visit(suffix):
        p.goto('https://owner.test/admin' + suffix)
        assert not errors, errors
        p.wait_for_selector('h1')
        fits()

    visit('/orders?denied')
    expect(p.locator('h1')).to_have_text('Access denied')
    expect(p.locator('.adm-table')).to_have_count(0)
    if width == 390:
        visit('?denied')
        assert not p.evaluate('!!(window.salesQuery || window.queueQuery || window.signupQuery || window.stockQuery)')
        visit('?partial')
        expect(p.locator('.adm-signups')).to_contain_text('unavailable')
        expect(p.locator('.adm-queue strong')).to_have_count(0)
        expect(p.locator('.adm-sales dd').first).to_have_text('₹4,398')
        visit('?nosales')
        expect(p.locator('.adm-sales')).to_contain_text('unavailable')
        visit('?empty')
        expect(p.locator('.adm-sales dd').first).to_have_text('₹0')
        expect(p.locator('.adm-trend')).to_contain_text('No product sales')
        expect(p.locator('.adm-leaders')).to_contain_text('No paid items')
        expect(p.locator('.adm-signups strong')).to_have_text('0')
        expect(p.locator('.adm-comparison')).to_contain_text('unchanged')
        expect(p.locator('.adm-comparison')).to_contain_text('—')
        visit('?days=999')
        expect(p.locator('#paid-sales')).to_contain_text('30 days')
        p.get_by_text('90 days', exact=True).click()
        expect(p.locator('#paid-sales')).to_contain_text('90 days')
        expect(p.locator('.adm-bars button')).to_have_count(13)
        fits()
    visit('')
    readiness = p.get_by_text('Store readiness · Preview only', exact=True)
    readiness.click()
    expect(p.get_by_text('₹49 per order. Free from ₹599 before discounts.', exact=False)).to_be_visible()
    expect(p.get_by_text('test key ID (missing)', exact=False)).to_be_visible()
    expect(p.get_by_text('Expiry secret missing.', exact=False)).to_be_visible()
    expect(p.get_by_text('Disabled. Paid orders will not trigger email updates.', exact=False)).to_be_visible()
    expect(p.get_by_text('Preview database selected.', exact=False)).to_be_visible()
    fits()
    readiness.click()
    expect(p.locator('.adm-sales dd')).to_have_text(['₹4,398', '2', '4', '₹50'])
    expect(p.locator('.adm-calendar strong')).to_have_text(['₹2,199', '₹4,398', '₹4,398'])
    expect(p.locator('.adm-bars button')).to_have_count(30)
    expect(p.locator('.adm-signups')).to_contain_text('3 more')
    assert p.locator('.adm-signups strong').evaluate("el => el.clientHeight <= Math.ceil(parseFloat(getComputedStyle(el).lineHeight))")
    expect(p.locator('.adm-leaders')).to_contain_text('4 units')
    expect(p.locator('.adm-stock-watch')).to_contain_text('2 left')
    expect(p.locator('.adm-queue a[href*="pending_payment"] strong')).to_have_text('4')
    expect(p.locator('.adm-queue a[href*="confirmed"] strong')).to_have_text('13')
    expect(p.locator('.adm-queue a[href*="processing"] strong')).to_have_text('0')
    assert p.evaluate('window.signupQuery[0].$match.role') == 'customer'
    assert p.evaluate('window.stockQuery.status.$ne') == 'archived'
    match = p.evaluate('window.salesQuery[0].$match')
    assert match['paymentStatus'] == 'paid' and 'cancelled' not in match['status']['$in']
    assert match['refundRequired'] == {'$ne': True} and 'refunded' in match['refundStatus']['$nin']
    expect(p.locator('.adm-comparison')).to_contain_text('₹2,199')
    expect(p.locator('.adm-comparison')).to_contain_text('up ₹898')
    reports = p.locator('.adm-reports')
    expect(reports).to_contain_text('Quiet hamper')
    expect(reports).to_contain_text('₹2,224')
    expect(reports).to_contain_text('2 cancelled')
    assert p.evaluate('window.quietQuery[2].$lookup.foreignField') == 'items.productId'
    reports.locator('summary').click()
    reports.get_by_role('button', name='Daily').click()
    expect(reports.locator('[role=region] strong')).to_have_count(30)
    with p.expect_download() as export:
        reports.get_by_role('button', name='Download CSV').click()
    rows = Path(export.value.path()).read_text().splitlines()
    assert len(rows) == 31 and rows[-1].endswith(',1,2,2199.00,25.00,2224.00,2224.00,2,1,1,125.00')
    reports.get_by_role('button', name='Monthly').click()
    assert p.evaluate('document.documentElement.scrollWidth <= innerWidth')

    p.get_by_text('7 days', exact=True).click()
    expect(p.locator('.adm-sales [aria-current]')).to_have_text('7 days')
    expect(p.locator('.adm-comparison')).to_contain_text('down ₹502')
    assert p.evaluate("""() => {
        const now = window.salesQuery[0].$match.createdAt.$lte
        const facet = window.salesQuery.find(stage => stage.$facet).$facet
        const start = facet.daily[0].$match.createdAt.$gte
        const previous = facet.previous[0].$match.createdAt
        const week = 7 * 86400000
        return (start.getTime() + 19800000) % 86400000 === 0 &&
            start - previous.$gte === week && now - previous.$lte === week &&
            facet.leaders.some(stage => stage.$limit === 5)
    }""")
    expect(p.locator('.adm-bars button')).to_have_count(7)
    p.locator('.adm-switch button').last.click()
    expect(p.locator('.adm-axis > span').first).to_have_text('1')
    p.get_by_role('button', name='Previous interval').click()
    expect(p.locator('.adm-cursor output')).to_contain_text('0 paid orders')
    p.locator('.adm-bars button').nth(4).click()
    expect(p.locator('.adm-cursor output')).to_contain_text('₹2,199')
    fits()
    p.get_by_text('Restock approvals').click()
    expect(p.locator('select[name=restockStatus]')).to_have_value('pending_approval')
    expect(p.get_by_role('link', name='Cancelled', exact=True)).to_have_attribute('href', '/admin/orders?restockStatus=pending_approval&status=cancelled')
    fits()
    visit('')
    p.get_by_text('View restock list (8)').click()
    expect(p.locator('select[name=stock]')).to_have_value('restock')
    expect(p.locator('select[name=status]')).to_have_value('active')
    expect(p.locator('.adm-gap').first).to_have_text('+2 to clear alert')
    fits()
    visit('')
    expect(p.locator('.adm-stat--bad')).to_contain_text('2')
    p.click('.adm-stat--warn')
    expect(p.locator('select[name=stock]')).to_have_value('low')
    expect(p.locator('select[name=status]')).to_have_value('active')
    fits()
    values = p.locator('[aria-label="Retail stock value"]')
    expect(values).to_contain_text('Published · ₹4,396')
    expect(values).to_contain_text('Drafts · ₹75')
    assert p.evaluate('window.valueQuery[0].$match.status.$in') == ['published','draft']
    p.get_by_text('Restock plan', exact=False).click()
    expect(p.get_by_text('2 available · 6 watching · Suggested +4')).to_be_visible()
    with p.expect_download() as restock:
        p.get_by_role('button',name='Download restock CSV').click()
    plan = Path(restock.value.path()).read_text().splitlines()
    assert len(plan)==3 and plan[1].endswith(',2,6,4,1099.00') and plan[2].endswith(',2,0,2,1099.00')
    fits()
    stepper = p.locator('.adm-stepper').first
    stepper.locator('button').last.click()
    expect(p.locator('#stock-one')).to_have_value('3')
    stepper.locator('button').first.click()
    expect(p.locator('#stock-one')).to_have_value('2')
    p.fill('#stock-one', '-2')
    p.locator('.adm-stockform [type=submit]').first.click()
    expect(p.locator('#stock-err-one')).to_be_visible()
    p.get_by_text('Reset', exact=True).first.click()
    expect(p.locator('#stock-one')).to_have_value('2')
    p.get_by_text('Mark sold out', exact=True).first.click()
    expect(p.locator('#stock-one')).to_have_value('0')
    assert not writes
    expect(stepper.locator('button').first).to_be_disabled()
    expect(p.locator('.adm-stock-change')).to_contain_text('Sold out')
    p.locator('.adm-stockform [type=submit]').first.click()
    expect(p.locator('dialog[open]')).to_contain_text('sold out')
    p.keyboard.press('Escape')
    expect(p.locator('dialog[open]')).to_have_count(0)
    assert not writes
    for n in [5, 7]:
        p.fill('#stock-one', str(n))
        p.locator('.adm-stockform [type=submit]').first.click()
        p.get_by_role('button', name='Save stock').click()
        if n == 5:
            expect(p.locator('#stock-one')).to_be_disabled()
            p.get_by_text('Reload stock').click()
            expect(p.locator('#stock-one')).to_have_value('2')
    p.wait_for_function('window.refreshed')
    assert writes == [('/api/admin/inventory/one', {'stock':n,'expectedStock':2}) for n in (5,7)]
    visit('/products?q=rose&category=c&status=draft&stock=low&page=2')
    expect(p.locator('.adm-quick a').nth(1)).to_have_attribute('href','/admin/products?q=rose&category=c&status=draft&stock=out')
    expect(p.locator('.adm-price-link').first).to_have_attribute('href', '/admin/products/one#price-h')
    expect(p.locator('.adm-photo-link').first).to_have_attribute('href', '/admin/products/one#img-h')
    expect(p.locator('td[data-label="Stock"] a').first).to_have_attribute('href', '/admin/inventory?q=ROSE-01')
    visit('/products/new')
    expect(p.locator('#price-h')).to_have_text('Price & stock')
    p.set_input_files('#img-input', [dict(name=f'p{i}.png',mimeType='image/png',buffer=b'fixture') for i in range(9)])
    photos = p.locator('.adm-image')
    expect(photos).to_have_count(8)
    expect(p.locator('#img-input')).to_be_disabled()
    assert len(uploads) == 8
    photos.nth(2).locator('input').fill('Third image')
    photos.nth(2).get_by_text('Move earlier').click()
    photos.nth(1).get_by_text('Make cover').click()
    expect(photos.first.locator('input')).to_have_value('Third image')
    photos.first.get_by_text('Remove').click()
    expect(photos).to_have_count(7)
    p.get_by_text('Undo last removal').click()
    expect(photos.first.locator('img')).to_have_attribute('src', 'https://owner.test/admin/mock-3')
    expect(photos).to_have_count(8)
    fits()
    gift_updates = []
    visit('/orders?q=abcd1234')
    p.get_by_text('Custom gift enquiries', exact=True).click()
    p.get_by_text('Birthday · Asha', exact=False).click()
    expect(p.get_by_text('Pink and pearls',exact=True)).to_be_visible()
    fits()
    p.get_by_text('Move to Contacted',exact=True).click()
    expect(p.get_by_text('Moved to Contacted.',exact=False)).to_be_visible()
    assert len(gift_updates)==1
    p.get_by_text('Custom gift enquiries', exact=True).click()
    p.get_by_text('Customer support', exact=True).click()
    p.get_by_text('UL-ABCD1234 · Refund', exact=True).click()
    p.get_by_label('Customer-visible reply').fill('Checking this')
    fits()
    p.get_by_text('Save reply').click()
    expect(p.get_by_text('Reply saved.', exact=False)).to_be_visible()
    p.get_by_text('Customer support', exact=True).click()
    assert p.evaluate('window.orderSearch') == 'UL-ABCD1234'
    expect(p.get_by_role('link', name='Paid · In preparation')).to_have_attribute('href', '/admin/orders?status=processing&paymentStatus=paid')
    p.click('.adm-lookup summary')
    def search(term):
        p.fill('.adm-lookup input', term)
        p.click('.adm-lookup button')
        expect(p.locator('.adm-lookup [role=status]')).not_to_be_empty()

    search('+91 98765 43210')
    assert p.evaluate('window.lookupQuery') == {'customer.phone':'9876543210'}
    search('example+1@test.com')
    assert p.evaluate('window.lookupQuery')['customer.email']['$regex'] == r'^example\+1@test\.com$'
    search('Exa.')
    assert p.evaluate('window.lookupQuery')['customer.name']['$regex'] == r'^Exa\.'
    assert p.url.endswith('/orders?q=abcd1234')
    expect(p.locator('.adm-lookup a')).to_have_attribute('href','/admin/orders/one')
    fits()
    if width == 390:
        for flag, message in [('empty', 'No matching orders'), ('lookupfail', 'unavailable'), ('many', '10 newest')]:
            visit('/orders?' + flag)
            p.click('.adm-lookup summary')
            search('Example')
            expect(p.locator('.adm-lookup [role=status]')).to_contain_text(message)
            if flag == 'many':
                expect(p.locator('.adm-lookup a')).to_have_count(10)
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
    expect(p.get_by_text('Print gift card')).to_have_count(0)
    visit('/orders/one?packing')
    packing = p.locator('[aria-label="Gift packing"]')
    expect(packing).to_contain_text('Kraft paper wrap')
    expect(packing).to_contain_text('plain outer packaging')
    expect(packing).to_contain_text('Keep prices')
    fits()
    # Capture only the document handed to the browser's native print dialog.
    p.evaluate("""() => {
      const append = document.body.appendChild.bind(document.body);
      document.body.appendChild = node => {
        const result = append(node);
        if (node.matches?.('iframe.adm-print-frame')) node.contentWindow.print = () => {
          window.card = node.contentDocument.body.innerText;
          node.contentWindow.dispatchEvent(new Event('afterprint'));
        };
        return result;
      };
    }""")
    p.get_by_text('Print gift card').click()
    printed = p.evaluate('window.card')
    assert all(part in printed for part in ['Dear Asha', 'From Di', 'ढेर सारा प्यार'])
    assert all(part not in printed for part in ['₹', 'UL-ABCD1234', '@', '0000000000', 'Keep prices', 'Kraft'])
    expect(p.locator('.adm-print-frame')).to_have_count(0)
    p.get_by_text('Print packing slip').click()
    slip = p.evaluate('window.card')
    assert all(part in slip for part in ['UL-ABCD1234', '2 ×', 'Kraft', 'plain outer packaging'])
    assert all(part not in slip for part in ['₹', '@', '0000000000', 'ढेर सारा प्यार'])
    p.select_option('select[name=status]', 'shipped')
    expect(p.get_by_text('Review change')).to_be_disabled()
    p.get_by_label('I understand the customer').check()
    p.get_by_text('Review change').click()
    expect(p.locator('.adm-form [role=alert]')).to_contain_text('Check every item')
    expect(p.locator('dialog[open]')).to_have_count(0)
    checks = p.locator('.adm-form fieldset input[type=checkbox]')
    expect(checks).to_have_count(4)
    for box in checks.all():
        box.check()
    expect(p.locator('.adm-form fieldset [role=status]')).to_contain_text('4 of 4')
    p.select_option('select[name=carrier]', 'Delhivery')
    p.fill('[name=waybill]', '123')
    p.get_by_text('Review change').click()
    expect(p.locator('.adm-form [role=alert]')).to_contain_text('tracking number')
    assert len(writes) == 3
    p.fill('[name=waybill]', '1234567890')
    fits()
    p.get_by_text('Review change').click()
    expect(p.locator('dialog[open]')).to_contain_text('Delhivery · 1234567890')
    p.get_by_text('Save status').click()
    p.wait_for_function('window.refreshed')
    assert len(writes) == 4 and writes[-1] == ('/api/admin/orders/one', {
        'status': 'shipped', 'note': '', 'shipment': {'carrier': 'Delhivery', 'waybill': '1234567890'}})
    assert not errors, errors
    visit('/orders/one?transit')
    expect(p.get_by_text('8 days since dispatch', exact=False)).to_be_visible()
    expect(p.get_by_role('link', name='Open courier tracking')).to_have_attribute('href', 'https://www.delhivery.com/tracking')
    p.select_option('select[name=status]', 'delivered')
    expect(p.get_by_text('Review change')).to_be_disabled()
    p.get_by_label('I confirmed delivery').check()
    p.get_by_text('Review change').click()
    expect(p.locator('dialog[open]')).to_contain_text('delivered')
    p.locator('dialog[open]').get_by_role('button', name='Cancel', exact=True).click()
    assert len(writes) == 4
    fits()
    visit('/coupons')
    expect(p.locator('article')).to_contain_text('₹2,700')
    p.get_by_text('Pause', exact=True).click()
    expect(p.locator('.adm-offers [role=status]')).to_contain_text('paused')
    assert writes[-1][1] == dict(action='toggle', code='SAMPLE', active=False)
    p.fill('[name=code]', 'DEMO-10')
    p.select_option('.adm-offers select', 'fixed')
    p.fill('[name=amount]', '25.50')
    p.fill('[name=minimum]', '499')
    p.fill('[name=through]', '2099-01-01')
    p.check('.adm-offers [type=checkbox]')
    p.get_by_text('Create coupon', exact=True).click()
    expect(p.locator('.adm-offers [role=status]')).to_contain_text('created')
    assert writes[-1][1] == dict(action='create', code='DEMO-10', kind='fixed', value=2550, minimumPaise=49900,
                                 firstOnly=True, limit=1, through='2099-01-01')
    fits()
    assert not errors, errors
    visit('/reviews')
    p.get_by_role('link',name='Pending',exact=True).click()
    expect(p.locator('[aria-label="Review status"] [aria-current]')).to_have_text('Pending')
    expect(p.get_by_role('link',name='Next',exact=True)).to_have_attribute('href','/admin/reviews?state=pending&page=1')
    p.get_by_role('button',name='Approve',exact=True).click()
    expect(p.get_by_text('Hamper review approved.')).to_be_visible()
    fits()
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

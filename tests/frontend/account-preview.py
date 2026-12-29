"""Offline account, session, address and support journeys. All requests are intercepted."""
import os
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright

PREVIEW = Path(__file__).resolve().parents[2] / "preview"


def check(browser, width, height):
    context = browser.new_context(viewport=dict(width=width, height=height), reduced_motion='reduce')
    if width == 320:
        context.add_init_script("delete window.BroadcastChannel")
    page = context.new_page()
    page.set_default_timeout(5000)
    errors, lookups, writes = [], [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    customer = dict(id="customer", name="Test Customer", role="customer", emailVerified=True,
                email="shopper@example.test")
    user = None
    logout_attempts = 0
    session_outage = False
    addresses = []
    gifts = [dict(id=str(i), name=name, slug=f'gift-{i}', pricePaise=price, images=[],
                  availability=stock, category=dict(name="Gifts", slug="gifts"))
             for i, (name, price, stock) in enumerate([
                 ("Pink Tulip Bouquet", 89000, "sold_out"), ("Garden Hamper", 129900, "in_stock"),
                 ("Pearl Bracelet", 55000, "in_stock")])]
    ids = ["0", "1", "2"]
    created = '2026-12-18T09:45:00Z'

    def order(i, status):
        item = dict(name="Pastel Rose Gift Hamper", quantity=2, unitPricePaise=129900,
                    lineTotalPaise=259800, image=None)
        stages = ['pending_payment', 'confirmed', 'processing', 'shipped', 'delivered']
        events = (stages[:stages.index(status) + 1] if status in stages
                  else ['pending_payment', 'confirmed', 'cancelled'] if status == 'cancelled'
                  else ['pending_payment', 'expired'])
        return dict(id=str(i), orderNumber=f'UL-TEST{i:04d}', status=status, items=[item],
                    paymentStatus="pending" if status in ['pending_payment', 'expired'] else "paid",
                    customer=dict(name=customer['name'], phone='9876543210'),
                    address=dict(line1="4 Garden Road", city="Lucknow", state="Uttar Pradesh", pincode="226001"),
                    subtotalPaise=259800, totalPaise=264800, shippingPaise=5000, createdAt=created,
                    history=[dict(status=s, at=f'2026-12-{18 + j}T09:45:00Z') for j, s in enumerate(events)],
                    canResumePayment=status == 'pending_payment', canPay=status == 'pending_payment',
                    refund=dict(status='pending' if status == 'cancelled' else 'not_required'))

    orders = [order(i, status) for i, status in enumerate(
        ['shipped', 'pending_payment', 'cancelled', 'expired', 'processing', 'confirmed'] + ['delivered'] * 5)]
    orders[0]['shipment'] = dict(carrier='Delhivery', waybill='1234567890', url='https://www.delhivery.com/tracking')
    orders[4]['shipment'] = dict(carrier='Other', waybill='ABC12345', url='https://example.test/')
    fail_history = True
    fail_saved = False

    ticket = None
    def fixture(route):
        nonlocal ticket, user, logout_attempts
        req = route.request
        url = urlsplit(req.url)
        if url.hostname != 'local.test':
            return route.abort()
        path = url.path
        if not path.startswith('/api/'):
            return route.fulfill(path=PREVIEW / path.lstrip('/'))
        if path == '/api/auth/register':
            return route.fulfill(status=202, json=dict(otpRequired=True, challenge='a' * 96))
        if path in ['/api/auth/verification/confirm', '/api/auth/login']:
            user = customer
            return route.fulfill(json=dict(user=user, verified=True))
        if path == '/api/auth/logout':
            assert req.method == 'POST' and req.headers.get('x-csrf-token') == 'fixture-token'
            logout_attempts += 1
            if logout_attempts == 1:
                return route.fulfill(status=503, json={})
            if logout_attempts == 2:
                return route.fulfill(status=200, body='<html>Unavailable</html>')
            user = None
            return route.fulfill(json={'ok': True})
        if path == '/api/account/addresses':
            if req.method == 'POST':
                body = req.post_data_json
                assert body['action'] in ['save', 'remove']
                if body['action'] == 'save':
                    addresses.append(body['entry'])
                else:
                    addresses.remove(body['entry'])
            return route.fulfill(json=dict(customerId=customer['id'], entries=addresses))
        if path == '/api/support':
            if req.method == 'POST':
                if req.post_data_json['topic'] == 'Cancellation':
                    assert req.post_data_json == dict(orderId='0', topic='Cancellation',
                        message='Please review my cancellation', version=2)
                    ticket['entries'].append(dict(by='Customer', label='Cancellation',
                        message=req.post_data_json['message'], at=created))
                    ticket.update(version=3, topic='Cancellation', status='Open')
                    return route.fulfill(json=dict(ticket=ticket))
                assert req.post_data_json == dict(orderId='0',topic='Delivery',message='Parcel missing',version=0)
                ticket = dict(version=1,topic='Delivery',status='Open',entries=[
                    dict(by='Customer',label='Delivery',message='<b>Parcel missing</b>',at=created)])
            return route.fulfill(json=dict(ticket=ticket))
        if req.method != 'GET':
            writes.append((req.method, path))
            if req.method == 'DELETE' and path.startswith('/api/favourites/'):
                ids.remove(path.split('/')[-1])
                return route.fulfill(json=dict(ids=ids))
            return route.abort()
        if path == '/api/orders':
            params = parse_qs(url.query)
            if fail_history:
                return route.fulfill(status=503, json=dict(error=dict(message='Please retry')))
            limit = int(params['limit'][0])
            n = int(params.get('page', ['1'])[0])
            rows = orders
            if 'orderNumber' in params:
                lookups.append(params)
                rows = [o for o in orders if o['orderNumber'] == params['orderNumber'][0]]
            return route.fulfill(json=dict(items=rows[(n-1)*limit:n*limit],
                pagination=dict(page=n, limit=limit, total=len(rows), totalPages=(len(rows)+limit-1)//limit)))
        if path.startswith('/api/orders/'):
            return route.fulfill(json=dict(order=orders[int(path.split('/')[-1])]))
        if path == '/api/favourites' and fail_saved:
            return route.fulfill(status=503, json=dict(error=dict(message="Unavailable")))
        if path == '/api/auth/me' and session_outage:
            if width == 320:
                return route.fulfill(status=200, body='<html>Unavailable</html>')
            if width == 390:
                return route.fulfill(json=dict(user=customer))
            return route.fulfill(status=503, json={'error': {'message': {}, 'problems': {}}})
        if path == '/api/auth/me' and not user:
            return route.fulfill(status=401, json={})
        data = {'/api/auth/me': dict(user=user, csrfToken='fixture-token'), '/api/favourites': dict(ids=ids),
                '/api/cart': dict(lines=[dict(productId='2', name='Pearl Bracelet', slug='gift-2',
                    quantity=1, stock=3, unitPricePaise=55000, lineTotalPaise=55000)],
                    subtotalPaise=55000, shippingPaise=0, totalPaise=55000, canCheckout=True), '/api/products': dict(items=gifts),
                '/api/categories': dict(items=[])}.get(path, {})
        route.fulfill(json=data)

    def fits():
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), page.url

    def go(route):
        page.evaluate('route => location.hash = route', route)

    page.route('**/*', fixture)
    page.goto("https://local.test/index.html?nosplash#/register?next=account")
    submit = page.locator('#app form [type=submit]')
    page.fill('#f-name', customer['name'])
    page.fill('#f-email', customer['email'])
    page.fill('#f-password', 'example only 123')
    page.fill('#f-confirm', 'example only 123')
    submit.click()
    expect(page.locator('#f-code')).to_be_focused()
    assert user is None
    page.fill('#f-code', '123456')
    submit.click()
    expect(page.locator('#my-orders')).to_contain_text('Couldn’t load your orders')
    expect(page.locator('#order-count')).to_have_text('—')
    fail_history = False
    page.click('#my-orders button')
    expect(page.locator('#order-count')).to_have_text('11')
    expect(page.locator('.verified-email')).to_have_text('Email verified')
    expect(page.locator('.order-row')).to_have_count(10)
    expect(page.locator('.order-row').first).to_contain_text('Tracking available')
    expect(page.locator('.order-row').nth(2)).to_contain_text('Refund pending')
    fits()
    page.click('.order-pages a')
    expect(page.locator('.order-row')).to_have_count(1)
    page.click('.order-row')
    expect(page.locator('.order-progress [aria-current=step]')).to_contain_text('Delivered')
    page.click('.crumbs a')
    expect(page.locator('.order-pages')).to_contain_text('Page 2 of 2')
    page.click('.order-pages a')
    page.click('.order-row')
    expect(page.locator('.order-progress li')).to_have_count(4)
    expect(page.locator('.order-progress')).to_contain_text('courier details')
    expect(page.locator('.shipment-card a')).to_have_attribute('href', 'https://www.delhivery.com/tracking')
    expect(page.locator('.shipment-card strong')).to_have_text('1234567890')
    page.click('[data-tracking]')
    expect(page.locator('.shipment-card')).to_contain_text('1234567890')
    expect(page.locator('.order-progress')).not_to_contain_text('Delivered')
    fits()
    page.click('[data-open-support]')
    page.select_option('[data-support] select','Delivery')
    page.fill('[data-support] textarea','Parcel missing')
    page.click('[data-support] [type=submit]')
    expect(page.locator('[data-thread]')).to_contain_text('<b>Parcel missing</b>')
    expect(page.locator('[data-thread] b')).to_have_count(0)
    fits()
    page.click('[data-action=refresh-order]')
    page.click('[data-open-support]')
    expect(page.locator('[data-thread]')).to_contain_text('Delivery · Open')
    expect(page.locator('[data-support] option', has_text='Cancellation')).to_have_count(0)
    ticket['entries'].append(dict(by='Store', label='Delivery', message='Checking with courier', at=created))
    ticket.update(version=2, status='Resolved')
    page.click('[data-reload]')
    expect(page.locator('[data-thread]')).to_contain_text('Checking with courier')
    expect(page.locator('[data-thread]')).to_contain_text('Delivery · Resolved')
    orders[0] = order(0, 'delivered')
    orders[0]['history'][-1]['at'] = page.evaluate('new Date(Date.now() - 86400000).toISOString()')
    page.click('[data-action=refresh-order]')
    expect(page.locator('.order-progress [aria-current=step]')).to_contain_text('Delivered')
    expect(page.locator('.shipment-card')).to_have_count(0)
    page.click('[data-open-support]')
    page.select_option('[data-support] select', 'Cancellation')
    page.fill('[data-support] textarea', 'Please review my cancellation')
    page.click('[data-support] [type=submit]')
    expect(page.locator('[data-thread]')).to_contain_text('Cancellation · Open')
    expect(page.locator('.order-progress [aria-current=step]')).to_contain_text('Delivered')
    orders[0]['history'][-1]['at'] = page.evaluate('new Date(Date.now() - 8 * 86400000).toISOString()')
    orders[0]['shipment'] = dict(carrier='Other', waybill='A' * 40, url='javascript:alert(1)')
    page.click('[data-action=refresh-order]')
    expect(page.locator('.shipment-card strong')).to_have_text('A' * 40)
    expect(page.locator('.shipment-card a')).to_have_count(0)
    fits()
    page.click('[data-open-support]')
    expect(page.locator('[data-support] option', has_text='Cancellation')).to_have_count(0)
    go('#/order/5')
    expect(page.locator('.order-receipt')).to_contain_text('Order confirmed')
    expect(page.locator('.receipt-confetti')).to_have_count(0)
    page.emulate_media(reduced_motion='no-preference')
    go('#/order/1')
    expect(page.locator('[data-action=pay-order]')).to_be_visible()
    expect(page.locator('.order-progress')).not_to_contain_text("Confirmed")
    expect(page.locator('.receipt-confetti')).to_have_count(0)
    go('#/order/5')
    expect(page.locator('.receipt-confetti i')).to_have_count(18)
    go('#/order/2')
    expect(page.locator('.order-progress [aria-current=step]')).to_contain_text('Cancelled')
    expect(page.locator('.order-progress')).to_contain_text('check your refund status')
    expect(page.locator('#app')).to_contain_text('Refund pending')
    expect(page.locator('[data-action=pay-order]')).to_have_count(0)
    expect(page.locator('.receipt-confetti')).to_have_count(0)
    go('#/order/5')
    expect(page.locator('.order-receipt')).to_contain_text('Order confirmed')
    expect(page.locator('.receipt-confetti')).to_have_count(0)
    page.emulate_media(reduced_motion='reduce')
    go('#/order/3')
    expect(page.locator('.order-progress [aria-current=step]')).to_contain_text('Expired')
    expect(page.locator('.order-progress')).not_to_contain_text('Shipped')
    expect(page.locator('[data-action=pay-order]')).to_have_count(0)
    paid_at = '2026-12-20T11:30:00Z'
    orders[3].update(paymentStatus='paid', paidAt=paid_at, refund=dict(status='pending'))
    orders[3]['history'].append(dict(status='expired', at=paid_at))
    page.click('[data-action=refresh-order]')
    expect(page.locator('.order-progress [aria-current=step]')).to_contain_text('Payment received after expiry')
    expect(page.locator('.order-progress')).to_contain_text('Refund pending')
    expect(page.locator('#app')).not_to_contain_text('not paid in time')
    expect(page.locator('[data-action=pay-order], .receipt-confetti, .order-receipt')).to_have_count(0)
    fits()
    orders[3]['refund'] = dict(status='recorded', recordedAt=paid_at)
    page.click('[data-action=refresh-order]')
    expect(page.locator('.order-progress')).to_contain_text('Refund recorded')
    expect(page.locator('#app')).not_to_contain_text('Refund pending')
    expect(page.locator('[data-action=pay-order]')).to_have_count(0)
    go('#/order/4')
    expect(page.locator('.order-progress [aria-current=step]')).to_contain_text('Being prepared')
    expect(page.locator('.shipment-card')).to_have_count(0)
    orders[0] = order(0, 'shipped')
    orders[0]['shipment'] = dict(carrier='DTDC', waybill='ABCD1234', url='https://www.delhivery.com/tracking')
    go('#/track')
    for value, result in [(' test0010 ', 'UL-TEST0010'), ('ul-nosuch99', 'No order with that number')]:
        page.fill('#f-orderNumber', value)
        expect(page.locator('#track-result')).to_be_empty()
        page.click('#track-root button[type=submit]')
        expect(page.locator('#track-result')).to_contain_text(result)
    page.fill('#f-orderNumber', 'TEST0000')
    page.click('#track-root button[type=submit]')
    expect(page.locator('#track-result .shipment-card strong')).to_have_text('ABCD1234')
    expect(page.locator('#track-result .shipment-card a')).to_have_count(0)
    expect(page.locator('#track-result [aria-current=step]')).to_contain_text('Shipped')
    page.click('#track-result details summary')
    expect(page.locator('#track-result details')).to_contain_text('UL-TEST0000')
    fits()
    assert len(lookups) == 3 and all(q['limit'] == ['1'] for q in lookups)
    page.fill('#f-orderNumber', 'TEST0003')
    page.click('#track-root button[type=submit]')
    expect(page.locator('#track-result')).to_contain_text('Refund recorded')
    expect(page.locator('#track-result')).to_contain_text('don’t pay again')
    expect(page.locator('#track-result')).not_to_contain_text('not paid in time')
    page.fill('#f-orderNumber', 'UL-!')
    page.click('#track-root button[type=submit]')
    expect(page.locator('#f-orderNumber-err')).to_be_visible()
    assert len(lookups) == 4
    fits()
    fail_saved = True
    page.click('.customer-nav a[href="#/favourites"]')
    page.wait_for_selector('[data-action=retry-favourites]')
    fail_saved = False
    page.click('[data-action=retry-favourites]')
    expect(page.locator('#saved-gifts .card')).to_have_count(3)
    page.select_option('#saved-sort', 'stock')
    expect(page.locator('.card-title').first).to_have_text('Garden Hamper')
    page.select_option('#saved-sort', 'asc')
    expect(page.locator('.card-title').first).to_have_text('Pearl Bracelet')
    page.locator('#saved-gifts .wish').first.click()
    expect(page.locator('#saved-gifts .card')).to_have_count(2)
    expect(page.locator('#saved-sort')).to_have_value('asc')
    expect(page.locator('.wish').first).to_be_focused()
    fits()
    orders.clear()
    page.click('.customer-nav a[href="#/account"]')
    expect(page.locator('#my-orders')).to_contain_text('No orders yet')
    expect(page.locator('.account-counts a').first).to_contain_text('2')
    assert page.evaluate("!JSON.stringify([sessionStorage,localStorage]).includes('Garden Road')")
    go('#/checkout')
    for key, value in [('phone', '9876543210'), ('line1', '4 Garden Road'), ('city', 'Lucknow'), ('pin', '226001')]:
        page.fill('#f-' + key, value)
    page.select_option('#f-state', label='Uttar Pradesh')
    page.click('[data-save-address]')
    expect(page.locator('[data-save-note]')).to_contain_text('Saved to your account')
    page.reload()
    expect(page.locator('#f-line1')).to_have_value('')
    page.click('[data-address-toggle]')
    page.click('[data-use]')
    expect(page.locator('#f-line1')).to_have_value('4 Garden Road')
    page.click('[data-address-toggle]')
    page.once('dialog', lambda dialog: dialog.accept())
    page.click('[data-remove]')
    expect(page.locator('[data-book-note]')).to_contain_text('Removed')
    assert not addresses
    go('#/account')
    other = context.new_page()
    other.route('**/*', fixture)
    other.on("pageerror", lambda error: errors.append(str(error)))
    other.goto("https://local.test/index.html?nosplash#/account")
    expect(other.locator('.verified-email')).to_have_text('Email verified')
    other.evaluate("window.accountView = true")
    for _ in range(2):
        page.click('[data-action=logout]')
        expect(page.locator('#app')).to_contain_text('may still be signed in')
        expect(page.locator('#app')).not_to_contain_text(customer['email'])
        expect(page.locator('#cart-count')).to_be_empty()
        fits()
        page.click('[data-action=refresh-session]')
        expect(page.locator('.account-counts a').first).to_contain_text('2')
        assert other.evaluate("window.accountView")
    page.click('[data-action=logout]')
    expect(other.locator('#app')).to_contain_text('Log in to see your account')
    expect(other.locator('#app')).not_to_contain_text(customer['email'])
    expect(other.locator('#cart-count')).to_be_empty()
    other.close()
    page.wait_for_url('**#/')
    assert logout_attempts == 3 and user is None
    expect(page.locator('#cart-count')).to_be_empty()
    go('#/account')
    expect(page.locator('#app')).to_contain_text('Log in to see your account')
    page.reload()
    expect(page.locator('#app')).to_contain_text('Log in to see your account')
    go('#/login?next=account')
    page.fill('#f-email', customer['email'])
    page.fill('#f-password', 'example only 123')
    submit.click()
    expect(page.locator('.verified-email')).to_have_text('Email verified')
    assert page.evaluate("! /Garden Road|example only|fixture-token/.test(JSON.stringify([sessionStorage,localStorage]))")
    session_outage = True
    page.reload()
    expect(page.locator('#app')).to_contain_text('Could not check your account')
    expect(page.locator('#app')).not_to_contain_text(customer['email'])
    expect(page.locator('#app')).not_to_contain_text('[object Object]')
    assert not page.evaluate('UL.net.hasCsrf()')
    fits()
    session_outage = False
    page.click('[data-action=refresh-session]')
    expect(page.locator('.verified-email')).to_have_text('Email verified')
    assert page.evaluate('UL.net.hasCsrf()')
    user = None
    if width == 390:
        # Simulate a cached page returning after its session expired.
        page.evaluate("window.dispatchEvent(new PageTransitionEvent('pageshow', {persisted: true}))")
    else:
        page.reload()
    expect(page.locator('#app')).to_contain_text('Log in to see your account')
    go('#/contact')
    expect(page.get_by_role('link', name='Open my orders')).to_have_attribute('href', '#/account')
    fits()
    assert writes == [('DELETE', '/api/favourites/2')] and not errors, (writes, errors)
    context.close()
    print(f'PASS customer account {width}x{height}', flush=True)


if __name__ == '__main__':
    with sync_playwright() as pw:
        chromium = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        for size in [(320, 568), (390, 844), (1280, 800)]:
            check(chromium, *size)
        chromium.close()

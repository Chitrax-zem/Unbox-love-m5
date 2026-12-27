"""Offline public rating and photo submission checks."""
import os
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

preview = Path(__file__).resolve().parents[2] / 'preview'
cat = dict(name='Gifts',slug='gifts')
item = dict(id='a'*24,slug='gift',name='Rose Gift',description='Gift',category=cat,
            images=[],pricePaise=25000,availability='in_stock')
stats = [dict(_id=item['id'],average=4.5,count=2)]
rows = [dict(stars=5,comment='<b>Lovely</b>'),dict(stars=4,comment='Great')]
posts = []


def fixture(route):
    req = route.request
    path = urlsplit(req.url).path
    if not path.startswith('/api/'):
        return route.fulfill(path=preview / path.lstrip('/'))
    if req.method == 'POST':
        assert path == '/api/reviews' and req.headers['x-csrf-token'] == 'fixture'
        posts.append(req.post_data_json)
        return route.fulfill(status=201,json={'ok':True})
    data = {'/api/products':{'items':[item]}, '/api/categories':{'items':[cat]},
            '/api/products/gift':{'product':item}, '/api/reviews':dict(stats=stats,rows=rows),
            '/api/auth/me':dict(user=dict(id='fixture',role='customer',emailVerified=True),csrfToken='fixture'),
            '/api/favourites':{'ids':[]}, '/api/cart':dict(lines=[],subtotalPaise=0,totalPaise=0,shippingPaise=0)}
    route.fulfill(json=data.get(path,{}))


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    expect.set_options(timeout=20000)
    for width in [320,1280]:
        page = browser.new_page(viewport=dict(width=width,height=800),reduced_motion='reduce')
        page.route('**/*',fixture)
        page.goto('https://local.test/index.html?nosplash#/shop')
        expect(page.locator('[data-rating]').first).to_contain_text('4.5 / 5')
        page.locator('.card-title a').first.click()
        expect(page.locator('.review-list p').first).to_have_text('<b>Lovely</b>')
        assert not page.locator('.review-list b').count()
        page.click('#reviews summary')
        page.check('#reviews input[value="5"]')
        page.fill('#reviews textarea','Beautiful gift')
        page.set_input_files('#reviews input[type=file]',dict(name='test.png',mimeType='image/png',
                            buffer=page.screenshot(clip=dict(x=0,y=0,width=40,height=40))))
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        page.click('#reviews form button')
        expect(page.locator('#reviews form')).to_contain_text('waiting for approval')
        assert posts[-1]['photo'].startswith('data:image/jpeg;base64,') and posts[-1]['stars']==5
        assert len(rows)==page.locator('.review-list article').count()
        print('PASS reviews',width,flush=True)
        page.close()
    browser.close()

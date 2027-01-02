"""Check the real root handler and storefront in Chromium with all APIs stubbed."""
import json
import os
import subprocess
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
SITE = 'unbox-love-production'


def render(context, site=SITE):
    js = """
    (async () => {
      const cfg = require('./next.config.ts').default;
      process.env.UL_PRODUCTION_STOREFRONT = cfg.env.UL_PRODUCTION_STOREFRONT;
      const res = await require('./src/app/route.ts').GET();
      console.log(JSON.stringify([res.status, res.headers.get('location'),
        res.headers.get('x-robots-tag'), await cfg.redirects(), await res.text()]));
    })();
    """
    env = dict(PATH=os.environ['PATH'], NETLIFY='true', CONTEXT=context, SITE_NAME=site,
               NODE_ENV='production', SITE_ID='04542e10-2a8e-4a3c-8279-413d53e1d66d')
    return json.loads(subprocess.check_output(['node', '--import', 'tsx', '-e', js],
                                              cwd=ROOT, env=env))


def check(browser, width, body):
    page = browser.new_page(viewport={'width': width, 'height': 850})
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))

    def serve(route):
        url = urlsplit(route.request.url)
        if url.hostname != 'local.test':
            return route.abort()
        if url.path == '/':
            return route.fulfill(content_type='text/html', body=body)
        if url.path.startswith('/api/'):
            return route.fulfill(status=401 if url.path == '/api/auth/me' else 200,
                                 json={'items': []})
        asset = ROOT / 'public' / url.path.lstrip('/')
        if not asset.is_file():
            errors.append(url.path)
            return route.abort()
        route.fulfill(path=asset)

    page.route('**/*', serve)
    home = 'https://local.test/' + ('' if body else 'preview/index.html')
    page.goto(home + '?nosplash=1#/')
    expect(page.locator('#hero-title')).to_be_visible()
    expect(page.locator('meta[name=robots]')).to_have_attribute('content', 'noindex, nofollow')
    if body:
        expect(page.locator('#preview-note')).to_have_count(0)
    else:
        expect(page.locator('#preview-note')).to_be_visible()
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.locator('.hero a[href="#/shop"]').first.click(timeout=4000)
    expect(page.locator('#hero-title')).to_have_count(0)
    page.goto(home + '?nosplash=1#/contact')
    expect(page.locator('#app a[href="mailto:unboxloveofficial@gmail.com"]').first).to_be_visible()
    assert not errors, errors
    page.close()
    print('PASS', 'production' if body else 'preview', width)


if __name__ == '__main__':
    for context, site in [('deploy-preview', SITE), ('production', 'unbox-love-preview')]:
        assert render(context, site) == [307, '/preview/index.html', 'noindex, nofollow', [], '']
    status, location, robots, redirects, html = render('production')
    assert (status, location, robots) == (200, None, 'noindex, nofollow')
    assert redirects == [{'source': '/preview/index.html', 'destination': '/', 'permanent': False}]
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        for width in (320, 390, 1280):
            check(browser, width, html)
            check(browser, width, None)
        browser.close()

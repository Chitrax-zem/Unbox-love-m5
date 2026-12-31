"""
Layout, accessibility and static-content checks for the storefront, run against the test server (tests/frontend/server.ts)
because the storefront now needs a backend. Ported from the former tests/check.py: every check that still describes real
behaviour was kept; checks of the removed mock behaviour (localStorage cart/login, sample-admin screens, "preview complete"
checkout modal, sample-price labels, simulated-error toggle) were retired. The real flows are covered by tests/frontend/e2e.py.
"""
import os, sys, pathlib
from playwright.sync_api import sync_playwright

BASE = os.environ.get('BASE', 'http://localhost:4173') + '/preview/index.html?nosplash=1'
ROOT = pathlib.Path(__file__).resolve().parent.parent.parent
SHOTS = ROOT / 'screenshots'; SHOTS.mkdir(exist_ok=True)
PW = 'Correct-Horse-Battery-9'
results = []

AUDIT_JS = """() => {
  const issues = [];
  const visible = (el) => !el.closest('[aria-hidden="true"]') && !el.hidden;
  const nameOf = (el) => (el.getAttribute('aria-label') || el.textContent || el.title || '').trim()
    || (el.querySelector('img[alt]') || {}).alt || '';
  document.querySelectorAll('button, a[href]').forEach((el) => {
    if (visible(el) && !nameOf(el)) issues.push('no accessible name: ' + el.outerHTML.slice(0, 90));
  });
  document.querySelectorAll('input:not([type=hidden]), select, textarea').forEach((el) => {
    if (!visible(el)) return;
    const lab = el.id && document.querySelector('label[for="' + el.id + '"]');
    if (!lab && !el.closest('label') && !el.getAttribute('aria-label')) issues.push('no label: ' + (el.name || el.id));
  });
  const seen = {};
  document.querySelectorAll('[id]').forEach((el) => { seen[el.id] = (seen[el.id] || 0) + 1; });
  Object.entries(seen).forEach(([k, n]) => { if (n > 1) issues.push('duplicate id: ' + k); });
  document.querySelectorAll('img').forEach((i) => { if (!i.hasAttribute('alt')) issues.push('img without alt'); });
  const h1 = document.querySelectorAll('#app h1, #app [role=heading][aria-level="1"]').length;
  if (h1 !== 1) issues.push('expected 1 h1, found ' + h1);
  if (!document.documentElement.lang) issues.push('missing html lang');
  if (!document.title.trim()) issues.push('missing title');
  return issues;
}"""

def check(name, cond, detail=''):
    results.append((name, bool(cond), detail)); print(('PASS ' if cond else 'FAIL ') + name + (f'  [{detail}]' if detail and not cond else ''))

def go(page, h):
    page.goto(BASE + h)
    page.wait_for_function('window.UL && UL.catalogue && UL.catalogue.loaded !== undefined')
    page.wait_for_selector('#app h1, #app .state, #app [role=heading]')
    page.wait_for_function("!document.querySelector('#app .skel') && !document.querySelector('#app [aria-busy=true]')", timeout=6000)
    page.wait_for_timeout(200)

def audit(page, name):
    issues = page.evaluate(AUDIT_JS); check('a11y: ' + name, not issues, '; '.join(issues[:4]))

def login(page, email='alice@example.com'):
    go(page, '#/login'); page.fill('#f-email', email); page.fill('#f-password', PW); page.click('form[data-form=login] button[type=submit]')
    page.wait_for_function('UL.auth.user() !== null'); page.wait_for_timeout(300)

with sync_playwright() as p:
    browser = p.chromium.launch()
    ctx = browser.new_context(viewport={'width': 1366, 'height': 900}); page = ctx.new_page()
    errors = []
    # Expected, not defects: the anonymous GET /api/auth/me is a 401 (the browser logs every 4xx), and outside hosts
    # (web fonts) are unreachable in the sandbox. Any OTHER failing response is recorded below with its URL.
    page.on('response', lambda r: errors.append(f'{r.status} {r.url}') if r.status >= 400 and not (r.status == 401 and r.url.endswith('/api/auth/me')) and not r.url.endswith('/does-not-exist') else None)
    page.on('pageerror', lambda e: errors.append('pageerror: ' + str(e)))

    go(page, '#/')
    check('home: hero headline renders', 'a lot of love' in page.inner_text('h1'))
    check('home: category tiles come from the API', page.locator('.cat-tile').count() >= 1)
    check('home: honest empty state for reviews (no fake testimonials)', 'Real reviews are on their way' in page.inner_text('body'))
    check('home: preview notice describes payment availability', 'Testing preview.' in page.inner_text('#preview-note') and 'Online payment availability' in page.inner_text('#preview-note') and 'not connected' not in page.inner_text('body'))
    go(page, '#/shop'); page.wait_for_selector('#results .card')
    check('shop: sold-out item is disabled and sorted last', page.locator('#results .card').last.locator('button[disabled]', has_text='Sold out').count() == 1)
    page.fill('#shop-search', 'zzzz-nothing'); page.wait_for_selector('#results .state')
    check('shop: empty state for no matches', 'No gifts match' in page.inner_text('#results'))
    page.fill('#shop-search', 'keychain'); page.wait_for_selector('#results .card')
    check('shop: server-side search finds the keychain', page.locator('#results .card').count() == 1)
    go(page, '#/product/test-pearl-keychain'); page.wait_for_selector('.pdp h1')
    check('pdp: policy note shown near the purchase action', 'Before you buy' in page.inner_text('.pdp'))
    check('pdp: no sample/placeholder price labels', 'placeholder' not in page.inner_text('.pdp').lower())
    go(page, '#/product/does-not-exist'); page.wait_for_selector('.state')
    check('pdp: unknown product -> friendly not-found', 'couldn’t find that gift' in page.inner_text('.state'))
    go(page, '#/nope'); check('router: unknown route -> not found', 'wandered off' in page.inner_text('body'))

    # API failure => honest error state with retry, then recovery
    page.route('**/api/products?*', lambda r: r.abort())
    go(page, '#/shop'); page.wait_for_selector('#results [role=alert]')
    check('shop: error state with retry when the API is unreachable (no silent fallback to fake products)', page.locator('[data-retry]').count() == 1 and page.locator('#results .card').count() == 0)
    page.unroute('**/api/products?*')
    page.click('[data-retry]'); page.wait_for_selector('#results .card')
    check('shop: recovers after the API is back', page.locator('#results .card').count() > 0)

    # policy wording
    go(page, '#/policy/refunds'); body = page.inner_text('body')
    check('policy: refunds draft + legal remedies preserved', 'Draft for owner' in body and 'applicable Indian consumer' in body and 'Unless the law says otherwise' in body)
    check('policy: lists damaged/defective/wrong/misdescribed/late remedies', all(w in body for w in ['damaged or defective', 'not the item you ordered', 'materially different', 'delayed']))
    check('policy: grievance contact placeholder + legal review flag', 'grievance' in body.lower() and 'legal adviser' in body)
    go(page, '#/policy/shipping'); check('policy: shipping page says owner to confirm, no invented fees', 'Owner to confirm' in page.inner_text('body') and '₹69' not in page.inner_text('body'))

    # a11y across routes, logged out then logged in
    anon = ['#/', '#/shop', '#/product/test-pearl-keychain', '#/cart', '#/checkout', '#/customize', '#/login', '#/register', '#/forgot-password', '#/account', '#/track',
            '#/about', '#/contact', '#/policy/shipping', '#/policy/refunds', '#/policy/privacy', '#/policy/terms', '#/does-not-exist']
    for r in anon: go(page, r); audit(page, r + ' (signed out)')
    login(page)
    go(page, '#/shop'); page.click('[data-action=add]'); page.wait_for_timeout(500)
    for r in ['#/cart', '#/checkout', '#/account', '#/track']: go(page, r); audit(page, r + ' (signed in)')
    go(page, '#/'); page.click('#cart-btn'); page.wait_for_selector('.drawer'); audit(page, 'cart drawer open')
    check('a11y: focus moves into the cart drawer', page.evaluate("!!document.activeElement.closest('.drawer')"))
    page.keyboard.press('Escape')
    check('a11y: focus returns to the cart button after closing', page.evaluate("document.activeElement.id") == 'cart-btn')
    go(page, '#/'); page.reload(); page.wait_for_selector('h1'); page.keyboard.press('Tab')
    check('a11y: skip link is the first tab stop', page.evaluate("document.activeElement.className") == 'skip')
    page.keyboard.press('Enter')
    check('a11y: skip link moves focus to main content without breaking the router', page.evaluate("document.activeElement.id") == 'app' and page.evaluate('location.hash') == '#/')
    ctx2 = browser.new_context(viewport={'width': 1366, 'height': 900}, reduced_motion='reduce'); pg = ctx2.new_page()
    pg.goto(BASE + '#/'); pg.wait_for_selector('h1'); pg.screenshot(path=str(SHOTS / '01-home-desktop-full.png'), full_page=True)
    pg.goto(BASE + '#/shop'); pg.wait_for_selector('#results .card'); pg.screenshot(path=str(SHOTS / '02-shop-desktop.png'), full_page=True); ctx2.close()
    check('no console/page errors on desktop run', not errors, '; '.join(errors[:5])); ctx.close()

    sctx = browser.new_context(viewport={'width': 1366, 'height': 900}); sp = sctx.new_page()
    sp.goto(BASE.replace('?nosplash=1', ''))
    check('splash: brand splash appears on first visit', sp.locator('#splash').count() == 1)
    sp.wait_for_selector('#splash', state='detached', timeout=6000); sp.reload()
    check('splash: not shown again in the same session', sp.locator('#splash').count() == 0); sctx.close()

    mctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True); m = mctx.new_page()
    merrors = []; m.on('response', lambda r: merrors.append(f'{r.status} {r.url}') if r.status >= 400 and not (r.status == 401 and r.url.endswith('/api/auth/me')) else None); m.on('pageerror', lambda e: merrors.append(str(e)))
    for r in ['#/', '#/shop', '#/product/test-pearl-keychain', '#/cart', '#/customize', '#/login']:
        go(m, r); sw = m.evaluate('document.documentElement.scrollWidth'); check(f'mobile: no horizontal overflow at {r}', sw <= 392, f'scrollWidth={sw}')
    go(m, '#/')
    check('mobile: desktop nav hidden, burger visible', not m.locator('.nav').is_visible() and m.locator('#burger').is_visible())
    check('mobile: logo wordmark stays on one line', m.eval_on_selector('.logo-name', 'e => e.getBoundingClientRect().height') < 34)
    check('mobile: hero headline is above the fold (<760px)', m.eval_on_selector('h1', 'e => e.getBoundingClientRect().top') < 760)
    m.click('#burger'); check('mobile: menu opens', m.locator('#mobile-nav.open').count() == 1 and m.get_attribute('#burger', 'aria-expanded') == 'true')
    m.screenshot(path=str(SHOTS / '08-mobile-menu.png')); m.click("#mobile-nav a[href='#/shop']"); m.wait_for_selector('#results .card')
    check('mobile: menu closes after navigation', m.locator('#mobile-nav.open').count() == 0)
    go(m, '#/customize')
    tap = m.evaluate("[...document.querySelectorAll('.qty button, .btn, .chip, .icon-btn')].filter(e => e.offsetParent && e.getBoundingClientRect().height < 32).length")
    check('mobile: tap targets on the customise page are at least 32px tall', tap == 0, str(tap))
    check('no console/page errors on mobile run', not merrors, '; '.join(merrors[:5])); mctx.close()

    for width, height in [(320, 640), (768, 1024), (1024, 768)]:
        wctx = browser.new_context(viewport={'width': width, 'height': height}); w = wctx.new_page(); werrors = []; w.on('pageerror', lambda e: werrors.append(str(e)))
        login(w); too_wide = []
        for r in ['#/', '#/shop', '#/product/test-pearl-keychain', '#/cart', '#/checkout', '#/customize', '#/register', '#/account', '#/track', '#/policy/refunds']:
            go(w, r); sw = w.evaluate('document.documentElement.scrollWidth')
            if sw > width + 2: too_wide.append(f'{r}={sw}')
        check(f'{width}px wide: no horizontal page overflow on 10 routes', not too_wide, ', '.join(too_wide))
        check(f'{width}px wide: no JS errors', not werrors, '; '.join(werrors[:3]))
        go(w, '#/'); small = w.evaluate("[...document.querySelectorAll('.header-actions .icon-btn')].filter(e => e.offsetParent).map(e => { const r = e.getBoundingClientRect(); return Math.round(Math.min(r.width, r.height)); }).filter(n => n < 32)")
        check(f'{width}px wide: header buttons are at least 32px (tappable)', not small, str(small)); wctx.close()
    browser.close()

failed = [r for r in results if not r[1]]
print(f"\nlayout/a11y: {len(results) - len(failed)}/{len(results)} checks passed")
sys.exit(1 if failed else 0)

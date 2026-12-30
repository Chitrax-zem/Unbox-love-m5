"""Offline storefront checks. Requires Playwright with Chromium."""
import json
import os
import subprocess
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import sync_playwright

PREVIEW = Path(__file__).resolve().parents[2] / "preview"


def check(browser, width, height):
    mobile = width < 900
    p = browser.new_page(viewport={"width": width, "height": height}, is_mobile=mobile,
                         has_touch=mobile, reduced_motion="reduce")
    errors, posts = [], []
    p.on("pageerror", lambda err: errors.append(str(err)))
    p.set_default_timeout(5500)
    cat = dict(name="Flowers", slug="flowers", order=1)
    photos = [dict(url=f"https://local.test/image/{i}", alt=f"Photo {i}") for i in range(1, 7)]
    items = [dict(id=str(i), slug=f"gift-{i}", name=name, description="Wrapped by hand.",
                  category=cat, pricePaise=39900, images=photos if i == 0 else [],
                  availability="sold_out" if i == 2 else "low_stock", stockLeft=2)
             for i, name in enumerate(["Pink Tulip Bouquet", "Pearl Tulip", "Sold Tulip", "Rose Box"])]
    cart = dict(lines=[], subtotalPaise=0, totalPaise=0, shippingPaise=0, canCheckout=False)
    fail_detail = False
    fail_more = True
    saved = []

    def fixture(route):
        nonlocal fail_more
        request = route.request
        path = urlsplit(request.url).path
        query = parse_qs(urlsplit(request.url).query)
        if path == "/api/products" and query.get("q") == ["tuilp"]:
            return route.fulfill(json={"items": [], "pagination": {"totalPages": 0}})
        if path == "/api/products" and "maxPrice" in query:
            if query["maxPrice"] == ["30000"]:
                return route.fulfill(json={"items": [], "pagination": {"totalPages": 0}})
            if query.get("inStock") == ["true"] and query["maxPrice"] == ["50000"]:
                more = query.get("page") == ["2"]
                if more and fail_more:
                    fail_more = False
                    return route.fulfill(status=503, json={"error": {"message": "Offline"}})
                return route.fulfill(json={"items": [items[1], items[3]] if more else items[:2],
                                           "pagination": {"totalPages": 2}})
        if path == "/gifts/gift-0":
            return route.fulfill(content_type="text/html; charset=utf-8", body=gift_html)
        if path.startswith("/preview/"):
            return route.fulfill(path=PREVIEW / path.removeprefix("/preview/"))
        if path == "/image/broken":
            return route.fulfill(status=404, body="")
        if path == "/api/products/gift-3" and fail_detail:
            return route.fulfill(status=503, json={"error": {"message": "Try again later"}})
        if path.startswith("/image/"):
            return route.fulfill(content_type="image/svg+xml", body=(
                '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 320">'
                f'<text x="140" y="170" font-size="40">{path[-1]}</text></svg>'))
        if not path.startswith("/api/"):
            return route.fulfill(path=PREVIEW / path.lstrip("/"))
        if path == "/api/favourites" and request.method == "POST":
            saved.append(request.post_data_json["productId"])
            return route.fulfill(json={"ids": saved})
        if request.method == "POST":
            posts.append(request.post_data_json)
            if len(posts) == 1:
                return route.fulfill(status=503, json={"error": {"message": "Save failed"}})
            line = dict(productId="0", quantity=2, name=items[0]["name"], slug="gift-0",
                        stock=2, unitPricePaise=39900, lineTotalPaise=79800)
            cart.update(lines=[line], subtotalPaise=79800, totalPaise=79800, canCheckout=True)
        if path.startswith("/api/products/"):
            return route.fulfill(json={"product": items[int(path[-1])]})
        user = dict(id="fixture", role="customer", name="Shopper", emailVerified=True)
        data = {"/api/auth/me": {"user": user}, "/api/categories": {"items": [cat]},
                "/api/favourites": {"ids": saved}, "/api/products": {"items": items}}.get(path, cart)
        route.fulfill(json=data)

    def fits(label):
        assert p.evaluate("document.documentElement.scrollWidth <= innerWidth"), (width, label)
        if os.getenv("SCREEN_DIR"):
            p.screenshot(path=Path(os.environ["SCREEN_DIR"]) / f"{label}{width}.png")

    # Render the same document a link preview sees, then exercise the hash router.
    gift_html = subprocess.check_output([
        "node", "--import", "tsx", "-e",
        """const {renderGift} = require('./src/lib/catalogue/sharing.ts');
        const fs = require('node:fs');
        process.stdout.write(renderGift(fs.readFileSync('preview/index.html', 'utf8'),
          JSON.parse(fs.readFileSync(0, 'utf8')), 'https://local.test'));"""
    ], cwd=PREVIEW.parent, input=json.dumps(items[0]), text=True)
    p.route("**/*", fixture)
    p.goto("https://local.test/index.html?nosplash#/favourites")
    p.wait_for_selector(".gift-starters")
    assert "Sold Tulip" not in p.inner_text(".gift-starters")
    fits("empty favourites")
    p.goto("https://local.test/index.html?nosplash#/cart")
    p.wait_for_selector(".gift-starters")
    assert p.locator(".gift-starters a").count() == 3
    fits("empty box")
    p.goto("https://local.test/index.html?nosplash#/shop")
    p.wait_for_selector(".card-title")
    p.select_option("#shop-budget", "custom")
    p.fill(".price-range [name=low]", "600")
    p.fill(".price-range [name=high]", "450")
    p.click(".price-range [type=submit]")
    p.wait_for_selector(".price-range [role=alert]")
    assert "min=" not in p.url
    p.fill(".price-range [name=low]", "350")
    with p.expect_request(lambda r: "minPrice=35000" in r.url and "maxPrice=45000" in r.url):
        p.click(".price-range [type=submit]")
    p.reload()
    p.wait_for_selector(".card-title")
    assert p.input_value(".price-range [name=high]") == "450"
    assert p.input_value(".price-range [name=low]") == "350"
    fits("price range")
    p.fill("#shop-search", "tuilp")
    p.wait_for_selector("#gift-options [role=option]")
    p.press("#shop-search", "Enter")
    p.wait_for_selector("#results .gift-starters")
    assert "Pink Tulip" in p.inner_text("#results .gift-starters")
    p.click(".filter-reset")
    assert not p.is_visible(".price-range")
    p.wait_for_selector(".card-title")
    trigger = p.locator(".quick-trigger").first
    original = p.url
    trigger.click()
    p.wait_for_selector(".quick-info")
    assert p.url == original
    assert "Pearl Tulip" in p.inner_text(".quick-related")
    assert "Sold Tulip" not in p.inner_text(".quick-related")
    p.click(".quick-steps button:last-child")
    assert "2 / 6" in p.inner_text(".quick-steps")
    assert p.evaluate("document.querySelector('.modal').scrollWidth <= document.querySelector('.modal').clientWidth")
    fits("quick view")
    p.keyboard.press("Escape")
    assert trigger.evaluate("button => button === document.activeElement")
    assert p.is_visible("#shop-history .recent-list")
    p.locator(".quick-trigger").nth(2).click()
    p.wait_for_selector(".quick-info .out")
    assert not p.is_visible('.quick-look [data-action="add"]')
    p.click(".modal-x")
    fail_detail = True
    p.locator(".quick-trigger").nth(3).click()
    p.wait_for_selector('.quick-look button:text("Retry")')
    assert not p.is_visible('.quick-look [data-action="add"]')
    fail_detail = False
    p.click('.quick-look button:text("Retry")')
    p.wait_for_selector('.quick-look [data-action="add"]')
    p.click(".modal-x")
    p.click("#shop-history [data-action=clear-recent]")
    assert not posts
    p.select_option("#shop-budget", "300")
    p.wait_for_selector("[data-filter-clear]")
    p.fill("#shop-search", "tulip")
    assert not p.is_visible("#gift-options")
    p.fill("#shop-search", "one two three four five six")
    p.press("#shop-search", "Enter")
    p.click("[data-edit-search]")
    assert p.locator("#shop-search:focus").count() == 1
    p.fill("#shop-search", "")
    p.select_option("#shop-budget", "500")
    p.check("#shop-stock")
    p.wait_for_selector("[data-more-gifts]")
    p.reload()
    p.wait_for_selector("[data-more-gifts]")
    assert p.input_value("#shop-budget") == "500" and p.is_checked("#shop-stock")
    p.click("[data-more-gifts]")
    p.wait_for_selector('button:text("Retry loading more")')
    assert p.locator("#results .card").count() == 2
    p.click("[data-more-gifts]")
    p.wait_for_selector("#results .card:nth-child(3)")
    assert p.locator("#results .card-title").all_text_contents() == ["Pink Tulip Bouquet", "Pearl Tulip", "Rose Box"]
    assert not p.is_visible("[data-more-gifts]")
    fits("shop pages")
    page_url = p.url
    last_gift = p.locator("#results .quick-trigger").last
    last_gift.scroll_into_view_if_needed()
    before_y = p.evaluate("window.scrollY")
    last_gift.click()
    p.wait_for_selector(".quick-info")
    assert "Rose Box" in p.inner_text(".quick-info h2")
    p.keyboard.press("Escape")
    assert p.url == page_url and p.locator("#results .card").count() == 3
    assert last_gift.evaluate("button => button === document.activeElement")
    assert abs(p.evaluate("window.scrollY") - before_y) <= 2
    assert p.input_value("#shop-budget") == "500" and p.is_checked("#shop-stock")
    p.click("#shop-history [data-action=clear-recent]")
    p.click(".filter-reset")
    p.wait_for_selector("#results .card:nth-child(4)")
    p.fill("#shop-search", "Tulip")
    options = p.locator("#gift-options [role=option]")
    assert options.count() == 2
    fits("suggest")
    p.press("#shop-search", "Escape")
    assert not p.is_visible("#gift-options")
    p.fill("#shop-search", "pink")
    if mobile:
        options.first.tap()
    else:
        p.press("#shop-search", "ArrowDown")
        p.press("#shop-search", "Enter")
    p.wait_for_selector(".gallery")
    assert p.locator("#related .card-title").all_text_contents() == ["Pearl Tulip", "Rose Box"]
    assert p.title() == "Pink Tulip Bouquet — Unbox Love"
    meta = p.locator('meta[name="description"]')
    assert "Wrapped by hand." in meta.get_attribute("content")
    share = urlsplit(p.locator(".gift-share a").get_attribute("href"))
    clean = "https://local.test/gifts/gift-0"
    assert share.netloc == "wa.me" and parse_qs(share.query)["text"] == ["Pink Tulip Bouquet — Unbox Love\n" + clean]
    p.evaluate("Object.defineProperty(navigator, 'clipboard', {value: {writeText: async url => { window.copied = url }}})")
    p.click('[data-action="copy-gift"]')
    assert p.evaluate("window.copied") == clean
    p.evaluate("() => { navigator.clipboard.writeText = async () => { throw new Error('Denied') } }")
    p.press('[data-action="copy-gift"]', "Enter")
    field = p.get_by_label("Gift link")
    assert field.is_visible() and field.input_value() == clean and field.evaluate("e => e === document.activeElement && e.selectionEnd === e.value.length")
    fits("gallery")
    assert p.get_by_role("button", name="Show photo 1 of 6").count() == 1
    p.click(".gift-heading .wish")
    p.wait_for_selector('.gift-heading .wish[aria-pressed="true"]')
    assert saved == ["0"]
    p.click('[data-photo="1"]')
    image = p.locator(".pdp-media img")
    assert image.get_attribute("alt") == "Photo 2"
    if mobile:
        p.locator(".pdp-media").evaluate("""el => {
          const start = new Touch({identifier: 0, target: el, clientX: 160, clientY: 50});
          const end = new Touch({identifier: 0, target: el, clientX: 55, clientY: 50});
          el.dispatchEvent(new TouchEvent('touchstart', {touches: [start]}));
          el.dispatchEvent(new TouchEvent('touchend', {changedTouches: [end]}));
        }""")
    else:
        p.keyboard.press("ArrowRight")
    assert image.get_attribute("alt") == "Photo 3"
    p.click(".pdp-media")
    assert p.locator(".full-photo").get_attribute("alt") == "Photo 3"
    fits("viewer")
    assert p.locator(".viewer-zoom").evaluate("""el => {
      const rect = el.getBoundingClientRect();
      return document.elementFromPoint(rect.left + rect.width / 2, rect.bottom - 4) === el;
    }""")
    p.click(".viewer-zoom")
    assert p.locator(".photo-stage").evaluate("""el =>
      el.scrollWidth > el.clientWidth && el.scrollHeight > el.clientHeight""")
    p.click('[data-step="1"]')
    assert p.inner_text(".viewer-title") == "Photo 4 of 6"
    assert not p.is_visible(".photo-stage.zoomed")
    assert image.get_attribute("alt") == "Photo 4"
    p.keyboard.press("ArrowLeft")
    assert p.inner_text(".viewer-title") == "Photo 3 of 6"
    p.keyboard.press("Escape")
    assert not p.is_visible(".full-photo")
    assert p.locator(".pdp-media").evaluate("el => el === document.activeElement")
    assert image.get_attribute("alt") == "Photo 3"
    p.click('[data-action="pdp-inc"]')
    assert "798" in p.inner_text("#box-status")
    fits("quantity")
    add = p.locator('[data-from="pdp"]')
    add.click()
    p.wait_for_selector(".toast-error")
    assert add.is_enabled() and not p.is_visible(".toast-added")
    add.click()
    p.wait_for_selector(".toast-added")
    assert add.is_disabled() and "2 in your box" in p.inner_text("#box-status")
    assert not p.is_visible(".toast-error") and not p.is_visible("#pdp-qty")
    assert p.is_visible(".full-box")
    assert p.inner_text("[data-pdp] .stock") == "All available units in your box"
    assert posts == [{"productId": "0", "quantity": 2}] * 2
    fits("added")
    p.click(".toast-added a")
    p.wait_for_selector(".cart-lines")
    assert p.locator(".cart-lines output").inner_text() == "2"
    p.goto("https://local.test/index.html?nosplash#/product/gift-1")
    p.wait_for_selector(".recent-list")
    assert "Pink Tulip" in p.inner_text(".recent-list")
    assert not p.is_visible(".gallery")
    p.reload()
    p.wait_for_selector(".recent-list")
    assert p.locator(".recent-list a").count() == 1
    p.goto("https://local.test/index.html?nosplash#/")
    p.wait_for_selector("#hero-title")
    p.wait_for_function("!document.querySelector('meta[name=description]').content.includes('Wrapped by hand.')")
    p.wait_for_selector(".recent-list")
    assert p.locator(".recent-list a").count() == 2
    p.click('[data-action="clear-recent"]')
    assert not p.is_visible(".recent-list")

    # Hold back the catalogue. A fresh product response must stand on its own.
    p.evaluate("""() => {
      const original = window.fetch;
      window.fetch = async (path, opts) => {
        if (path === '/api/categories') {
          await new Promise(resolve => { window.finishCatalogue = resolve; });
          window.fetch = original;
        }
        return original(path, opts);
      };
      UL.catalogue.loadedAt = 0;
      location.hash = '#/product/gift-2';
    }""")
    p.wait_for_function("!!window.finishCatalogue")
    p.wait_for_selector("[data-pdp] .stock.out")
    assert not p.is_visible('[data-from="pdp"]') and not p.is_visible("#related .card-title")
    p.evaluate("window.finishCatalogue()")
    p.wait_for_selector("#related .card-title")

    # A cached listing cannot supply purchase controls if the detail request fails.
    fail_detail = True
    p.goto("https://local.test/index.html?nosplash#/product/gift-3")
    p.wait_for_selector('#pdp-root [data-action="reload-route"]')
    assert not p.is_visible('[data-from="pdp"]')
    fail_detail = False
    items[3]["images"] = [{"url": "https://local.test/image/broken"}]
    p.click('#pdp-root [data-action="reload-route"]')
    p.wait_for_selector(".missing-photo")
    assert add.is_enabled()
    p.click(".pdp-media")
    p.wait_for_selector(".photo-stage [role=status]")
    assert p.is_disabled(".viewer-zoom") and not p.is_visible("[data-step]")
    p.goto("https://local.test/gifts/gift-0")
    p.wait_for_selector(".gift-share")
    assert p.url == clean and p.locator('meta[property="og:url"]').get_attribute("content") == clean
    assert p.inner_text(".gift-heading h1") == items[0]["name"]
    p.reload()
    p.wait_for_selector(".gift-share")
    p.click('.crumbs a[href="#/shop"]')
    p.wait_for_selector(".card-title")
    assert p.url == "https://local.test/preview/index.html#/shop"
    assert not p.locator("[data-gift-meta]").count()
    p.go_back()
    p.wait_for_selector(".gift-share")
    assert p.url == clean and p.inner_text(".gift-heading h1") == items[0]["name"]
    p.go_forward()
    p.wait_for_selector(".card-title")
    assert p.url == "https://local.test/preview/index.html#/shop"
    p.locator(".quick-trigger").nth(1).click()
    p.click('.quick-look [data-action="add"]')
    p.wait_for_selector('.quick-look', state='detached')
    assert posts[-1] == {"productId": "1", "quantity": 1}
    assert not errors, errors
    print("PASS", width, height, flush=True)
    p.close()


if __name__ == "__main__":
    with sync_playwright() as pw:
        chromium = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
        for size in [(390, 844), (320, 568), (1280, 800)]:
            check(chromium, *size)
        chromium.close()

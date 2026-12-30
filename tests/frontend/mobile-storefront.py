"""Run with Python and Playwright Chromium. Set CHROMIUM_PATH for a custom binary."""
import os
from pathlib import Path
from time import sleep
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

PREVIEW = Path(__file__).resolve().parents[2] / "preview"


def check(browser, width, height):
    mobile = width <= 860
    page = browser.new_page(viewport={"width": width, "height": height},
                            is_mobile=mobile, has_touch=mobile, reduced_motion="reduce")
    page.set_default_timeout(6000)
    errors, writes = [], []
    page.on("pageerror", lambda e: errors.append(str(e)))
    names = ["Gift Hampers", "Handmade Gifts", "Crochet Gifts", "Crochet-Collection",
             "Jewellery", "Candles", "Keychains", "Bouquets", "Cloudinary Test"]
    categories = [dict(name=n, slug=n.lower().replace(" ", "-"), order=i,
                       description="Find your gift.") for i, n in enumerate(names)]
    gifts = ["Pastel Pink Surprise Hamper", "Evil-Eye Tulip Bouquet", "Crochet Flower Candle Holder",
             "Pearl strawberry keychain with pearl detailing and golden-tone clasp", "Gift"]
    items = [dict(name=n, slug=f"gift{i}", id=str(i), category=categories[i], pricePaise=129900,
                  comparePricePaise=159900, availability="low_stock", stockLeft=3, isNew=True,
                  featured=True, images=[]) for i, n in enumerate(gifts)]
    lines = [dict(productId=x["id"], quantity=1, stock=3, unitPricePaise=x["pricePaise"],
                  lineTotalPaise=x["pricePaise"], name=x["name"], slug=x["slug"]) for x in items]

    def fixture(route):
        request = route.request
        url = urlsplit(request.url)
        if url.hostname != "local.test":
            return route.abort()
        if request.method != "GET":
            writes.append((request.method, url.path))
        if not url.path.startswith("/api/"):
            return route.fulfill(path=PREVIEW / url.path.lstrip("/"))
        if request.method == "PATCH":
            sleep(.15)
            line = lines[int(url.path.split("/")[-1])]
            line["quantity"] = request.post_data_json["quantity"]
            line["lineTotalPaise"] = line["unitPricePaise"] * line["quantity"]
        if request.method == "DELETE":
            assert url.path == "/api/cart/items/" + lines[0]["productId"]
            if len(writes) == 4:
                return route.fulfill(status=503, json={"error": {"message": "Please try again."}})
            lines.pop(0)
        total = sum(line["lineTotalPaise"] for line in lines)
        cart = dict(lines=lines, subtotalPaise=total, shippingPaise=0, totalPaise=total, canCheckout=True)
        user = dict(id="fixture", role="customer", emailVerified=True, name="Test Customer")
        data = {"/api/auth/me": {"user": user, "csrfToken": "fixture-token"}, "/api/categories": {"items": categories},
                "/api/favourites": {"ids": []}, "/api/products": {"items": items},
                "/api/products/gift0": {"product": items[0]}}.get(url.path, cart)
        route.fulfill(json=data)

    def fits():
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), width

    page.route("**/*", fixture)
    page.goto("https://local.test/index.html?nosplash#/shop")
    page.wait_for_selector(".card-title")
    fits()
    y = page.locator(".card").first.bounding_box()["y"]
    # Text-only scaling must preserve names, actions and keyboard access.
    for scale in (150, 200):
        style = page.add_style_tag(content=f"html {{ font-size: {scale}% !important }}")
        fits()
        assert page.get_by_role("link", name="Unbox Love", exact=False).first.is_visible()
        assert page.evaluate("""() => {
            const name = document.querySelector('.logo-name').getBoundingClientRect();
            const actions = document.querySelector('.header-actions').getBoundingClientRect();
            return name.right <= actions.left + 1 && actions.right <= innerWidth + 1;
        }"""), (width, scale, "brand overlaps controls")
        if width <= 390:
            assert page.locator(".card").first.bounding_box()["width"] > width / 2
            assert page.locator(".toolbar select").first.bounding_box()["width"] > width / 2
        if mobile:
            assert page.evaluate("""() => [...document.querySelectorAll('footer a, .header-actions .icon-btn')]
                .every(a => !a.offsetWidth || (a.offsetHeight >= 44 && a.offsetWidth >= 44))""")
            page.locator("#burger").focus()
            page.keyboard.press("Enter")
            nav = page.locator("#mobile-nav")
            assert nav.bounding_box()["height"] >= 150
            page.keyboard.press("Tab")
            assert nav.locator("a:focus").count() == 1
            page.keyboard.press("Escape")
            assert page.locator("#burger:focus").count() == 1
            assert nav.is_hidden()
        style.evaluate("el => el.remove()")
        page.evaluate("window.scrollTo(0, 0)")
    if mobile:
        if height > width:
            assert y < height
        page.tap("#burger")
        nav = page.locator("#mobile-nav")
        assert nav.evaluate("e => e.getBoundingClientRect().bottom <= innerHeight + 1")
        page.locator("#account-link-m").scroll_into_view_if_needed()
        page.keyboard.press("Escape")
        assert page.evaluate("document.activeElement.id") == "burger"
        page.tap("#burger")
        assert nav.locator('a[href="#/shop"]').get_attribute("aria-current") == "page"
        page.tap('#mobile-nav a[href="#/shop?budget=500&inStock=true"]')
        page.wait_for_selector("#shop-stock:checked")
        assert page.input_value("#shop-budget") == "500"
        assert not nav.is_visible()
        page.tap("#burger")
        page.tap('#mobile-nav a[href="#/shop"]')
        page.wait_for_selector("#shop-stock:not(:checked)")
        assert not nav.is_visible()
        page.select_option("[data-select=cat]", "candles")
        page.select_option("[data-select=occ]", index=1)
        page.select_option("#shop-sort", "newest")
        assert all(q in page.url for q in ("cat=candles", "occ=", "sort=newest"))
        if width <= 380:
            page.tap("#burger")
        page.tap('a[href="#/shop?focus=1"]:visible')
    else:
        assert page.locator("[data-select=cat]").is_hidden()
        page.click('[data-filter=cat][data-val=candles]')
        page.click('a[href="#/shop?focus=1"]:visible')
    assert page.evaluate("document.activeElement.id") == "shop-search"
    page.fill("#shop-search", "Tulip")
    page.press("#shop-search", "Enter")
    assert "q=Tulip" in page.url and "cat=candles" in page.url
    page.click(".filter-reset")
    assert page.url.endswith("#/shop")
    page.wait_for_selector(".card-title")
    page.focus("#cart-btn")
    page.keyboard.press("Enter")
    assert page.locator('#app[inert]').count() == 1
    page.keyboard.press("Shift+Tab")
    assert page.locator('.drawer :focus').count() == 1
    page.keyboard.press("Tab")
    assert page.locator('.drawer-head button:focus').count() == 1
    page.keyboard.press("Escape")
    assert page.locator('#cart-btn:focus').count() == 1
    assert page.locator('#app[inert]').count() == 0
    page.evaluate("""UL.modal.open('<button disabled>Disabled</button><button id="last-test">Last</button>')""")
    page.keyboard.press("Shift+Tab")
    assert page.locator('#last-test:focus').count() == 1
    page.keyboard.press("Tab")
    assert page.locator('.modal-x:focus').count() == 1
    page.keyboard.press("Escape")
    assert page.locator('#cart-btn:focus').count() == 1
    page.click("#cart-btn")
    page.click('.drawer a[href="#/cart"]')
    page.wait_for_selector(".cart-layout")
    fits()
    page.click("#cart-btn")
    inc = page.locator('.drawer [data-action="qty-inc"][data-key="4"]')
    inc.scroll_into_view_if_needed()
    assert inc.bounding_box()["width"] >= 44
    scroll = page.locator(".drawer-body")
    pos = scroll.evaluate("e => e.scrollTop")
    inc.evaluate("b => { b.focus(); b.click(); b.click(); b.click(); }")
    page.wait_for_function('UL.cart.qtyOf("4") === 3')
    assert inc.is_disabled()
    assert abs(scroll.evaluate("e => e.scrollTop") - pos) < 2
    assert page.locator(".cart-layout output").last.text_content() == "3"
    page.click('.drawer a[href="#/checkout"]')
    page.wait_for_selector("#f-pin")
    fits()
    details = page.locator(".checkout-layout details")
    assert details.evaluate("e => e.open") == (width > 1020)
    if mobile:
        page.tap("summary")
    last_line = details.locator(".mini-line").last.inner_text()
    assert "Gift" in last_line and "₹1,299 × 3" in last_line and "₹3,897" in last_line, last_line
    assert "9,093" in details.inner_text()
    assert page.locator("#f-state").bounding_box()["width"] < width
    page.check('[name=sendGift]')
    for style in ("standard", "ribbon", "kraft"):
        page.select_option('#f-giftWrap', style)
        assert page.locator('.wrap-sample .wrap-model').get_attribute('data-wrap') == style
        fits()
    page.uncheck('[name=sendGift]')
    assert page.locator('.wrap-sample').is_hidden()
    page.click("[data-return-delivery]")
    assert page.locator("#f-phone:focus").count() == 1
    page.click('form[data-form="checkout"] button[type="submit"]')
    page.wait_for_selector("#f-phone:focus")
    page.goto("https://local.test/index.html?nosplash#/cart")
    clear = page.locator('[data-action="clear-cart"]')
    clear.click()
    dialog = page.get_by_role("dialog", name="Empty your gift box?")
    assert "all 7 items" in dialog.inner_text()
    assert dialog.locator("[autofocus]:focus").count() == 1
    assert dialog.evaluate("e => e.scrollWidth <= e.clientWidth")
    if width == 320:
        zoom = page.add_style_tag(content="html {font-size:200% !important}")
        assert dialog.evaluate("e => e.scrollWidth <= e.clientWidth")
        zoom.evaluate("el => el.remove()")
    page.keyboard.press("Escape")
    assert clear.evaluate("el => el === document.activeElement")
    clear.click()
    dialog.get_by_text("Keep my gifts").click()
    assert dialog.count() == 0 and len(writes) == 2
    clear.click()
    assert dialog.locator("[data-empty-confirm]").evaluate("""button => {
        button.click();
        const clear = document.querySelector('[data-action="clear-cart"]');
        return clear.disabled && clear.textContent.includes('Emptying');
    }""")
    page.wait_for_selector(".toast:has-text('Please try again.')")
    assert len(lines) == 4
    clear.click()
    assert "all 6 items" in dialog.inner_text()
    dialog.locator("[data-empty-confirm]").click()
    page.wait_for_selector("#app .state:has-text('Your box is empty')")
    assert not lines
    page.wait_for_selector('#app .state a[href="#/shop"]:focus')
    fits()
    page.click('#app .state a[href="#/favourites"]')
    page.click('#app .state a[href="#/finder"]')
    page.wait_for_selector("#gift-finder")
    fits()
    if width <= 390:
        page.add_style_tag(content="html {font-size: 200% !important}")
        for destination, ready in [("", "#cats-h"), ("customize", "form[data-form=enquiry]"),
                                   ("contact", ".info-list"), ("policy/refunds", ".policy-meta")]:
            page.goto("https://local.test/index.html?nosplash#/" + destination)
            page.wait_for_selector(ready)
            fits()
    assert writes == [("PATCH", "/api/cart/items/4")] * 2 + [
        ("DELETE", f"/api/cart/items/{i}") for i in (0, 1, 1, 2, 3, 4)], writes
    assert not errors, errors
    print(f"PASS {width}x{height}, first product at {y:.0f}px", flush=True)
    page.close()


if __name__ == "__main__":
    with sync_playwright() as pw:
        chromium = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
        for size in [(390, 844), (320, 568), (844, 390), (1280, 800)]:
            check(chromium, *size)
        chromium.close()

"""
Smoke + flow checks for the Unbox Love preview (headless Chromium via Playwright).

Run:  python3 tests/check.py
Needs: python3 + `pip install playwright` + a Chromium build (`playwright install chromium`).
Writes screenshots to ./screenshots/ and exits non-zero if any check fails.

These tests exercise the PREVIEW (mock data, localStorage). They are not a
substitute for the Vitest/Playwright suites planned for the real Next.js app.
"""
import pathlib
import re
import struct
import sys
import zlib
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
BASE = (ROOT / "preview" / "index.html").as_uri() + "?nosplash"
SHOTS = ROOT / "screenshots"
SHOTS.mkdir(exist_ok=True)

results = []


def make_png(w, h, rgb=(246, 193, 204)):
    """Tiny valid PNG generated in code, so no image files are needed."""
    raw = b"".join(b"\x00" + bytes(rgb) * w for _ in range(h))

    def chunk(kind, data):
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)

    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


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


def audit(page, name):
    issues = page.evaluate(AUDIT_JS)
    check("a11y: " + name, not issues, "; ".join(issues[:4]))


def settle(page):
    page.wait_for_function("!document.querySelector('#app .skel') && !document.querySelector('#app [aria-busy=true]')", timeout=5000)


def check(name, cond, detail=""):
    results.append((name, bool(cond), detail))
    print(("PASS " if cond else "FAIL ") + name + (f"  [{detail}]" if detail and not cond else ""))


def go(page, hash_):
    page.goto(BASE + hash_)
    page.evaluate("window.scrollTo(0,0)")


def wait_cards(page, n=None):
    page.wait_for_selector("#results .card", timeout=5000)
    if n is not None:
        page.wait_for_function(f"document.querySelectorAll('#results .card').length === {n}", timeout=5000)


def card_names(page):
    return page.eval_on_selector_all("#results .card-title", "els => els.map(e => e.textContent.trim())")


with sync_playwright() as p:
    browser = p.chromium.launch()

    # ------------------------------------------------------------------ desktop
    ctx = browser.new_context(viewport={"width": 1366, "height": 900})
    page = ctx.new_page()
    errors = []
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))

    # 1. Home
    go(page, "#/")
    page.wait_for_selector("h1")
    check("home: hero headline renders", "a lot of love" in page.inner_text("h1"))
    check("home: 5 category tiles", page.locator(".cat-tile").count() == 5, str(page.locator(".cat-tile").count()))
    check("home: featured + new grids render cards", page.locator(".grid-products .card").count() >= 6)
    check("home: honest empty state for reviews (no fake testimonials)", "Real reviews are on their way" in page.inner_text("body"))
    check("home: preview notice visible", page.locator("#preview-note").is_visible())
    check("home: no price/discount claims (no compare prices)", page.locator(".compare").count() == 0)

    # 2. Shop list / search / filters
    go(page, "#/shop")
    wait_cards(page, 12)
    check("shop: 12 published products (draft hidden)", len(card_names(page)) == 12, str(len(card_names(page))))
    check("shop: draft product not listed", "Lavender Bow Hair Clip" not in card_names(page))
    page.fill("#shop-search", "strawberry")
    wait_cards(page, 2)
    check("shop: search 'strawberry' -> 2 results", len(card_names(page)) == 2, str(card_names(page)))
    page.fill("#shop-search", "zzzzqq")
    page.wait_for_selector("#results .state")
    check("shop: empty state for no matches", "No gifts match" in page.inner_text("#results"))
    page.click("[data-filter-clear]")
    wait_cards(page, 12)
    page.click("[data-filter=cat][data-val=jewellery]")
    wait_cards(page, 2)
    check("shop: category filter Jewellery -> 2", len(card_names(page)) == 2, str(card_names(page)))
    check("shop: url reflects filter", "cat=jewellery" in page.evaluate("location.hash"))
    page.click("[data-filter=cat][data-val='']")
    wait_cards(page, 12)
    page.select_option("#shop-sort", "price-asc")
    page.wait_for_function("document.querySelector('#results .card-title') && document.querySelector('#results .card-title').textContent.includes('Single Strawberry') || document.querySelector('#results .price')")
    first_price = page.locator("#results .price").first.inner_text()
    check("shop: sort price low->high starts with cheapest", first_price.replace("₹", "").replace(",", "") == "179", first_price)
    sold_card = page.locator("#results .card", has_text="Bestie Surprise Box")
    check("shop: sold-out item disabled", sold_card.locator("button[disabled]", has_text="Sold out").count() == 1)
    check("shop: sold-out items sorted last", card_names(page)[-1] == "Bestie Surprise Box", card_names(page)[-1])

    # 3. Cart interactions
    page.locator("#results .card", has_text="Festive Jhumka Earrings").locator("[data-action=add]").click()
    page.wait_for_function("document.getElementById('cart-count').textContent === '1'")
    check("cart: add from card updates badge", page.inner_text("#cart-count") == "1")
    page.locator("#results .card", has_text="Pearl Strawberry Keychain").locator("a", has_text="Choose options").click()
    page.wait_for_selector(".pdp h1")
    check("pdp: variant product shows 'Choose options' on card, opens detail", "Pearl Strawberry" in page.inner_text(".pdp h1"))

    go(page, "#/product/evil-eye-tulip-bouquet")
    page.wait_for_selector(".pdp h1")
    page.click("input[name=variant-0][value=Blush]", force=True)
    page.click("[data-action=pdp-inc]")
    check("pdp: quantity stepper", page.inner_text("#pdp-qty") == "2")
    page.click("[data-action=add][data-from=pdp]")
    page.wait_for_function("document.getElementById('cart-count').textContent === '3'")
    check("pdp: add 2 with variant -> badge 3", page.inner_text("#cart-count") == "3")
    check("pdp: policy note shown near purchase action", "Before you buy" in page.inner_text(".pdp"))
    check("pdp: WhatsApp honestly disabled until owner supplies number", page.locator("text=WhatsApp — not set up yet").count() == 1)
    page.screenshot(path=str(SHOTS / "03-product-desktop.png"))

    page.click("#cart-btn")
    page.wait_for_selector(".drawer")
    check("drawer: opens with 2 lines", page.locator(".drawer .line").count() == 2, str(page.locator(".drawer .line").count()))
    page.keyboard.press("Escape")
    check("drawer: Escape closes", page.locator(".drawer").count() == 0)

    go(page, "#/cart")
    page.wait_for_selector(".cart-layout")
    summary = page.inner_text(".summary")
    # 34900 + 2 * 54900 = 144700 -> ₹1,447, free shipping (>= 99900)
    check("cart: subtotal computed from catalogue (₹1,447)", "₹1,447" in summary, summary.replace("\n", " ")[:120])
    check("cart: free shipping above threshold", "Free" in summary)
    page.locator(".line", has_text="Festive Jhumka").locator("[data-action=qty-inc]").click()
    page.wait_for_function("document.querySelector('.summary').innerText.includes('1,796')")
    check("cart: qty + updates subtotal (₹1,796)", "₹1,796" in page.inner_text(".summary"))
    page.locator(".line", has_text="Festive Jhumka").locator("[data-action=remove]").click()
    page.wait_for_function("document.querySelectorAll('.line').length === 1")
    check("cart: remove line", page.locator(".line").count() == 1)
    page.screenshot(path=str(SHOTS / "04-cart-desktop.png"))

    # stock clamp: candle holder has stock 2
    go(page, "#/product/single-blossom-candle-holder")
    page.wait_for_selector(".pdp h1")
    page.click("[data-action=add][data-from=pdp]")
    page.click("[data-action=add][data-from=pdp]")
    page.click("[data-action=add][data-from=pdp]")
    page.wait_for_selector(".toast-error")
    check("stock: cannot exceed available inventory", "all 2 available" in page.inner_text("#toasts"), page.inner_text("#toasts"))
    qty_in_cart = page.evaluate("UL.cart.items.filter(i=>i.productId==='p_004').reduce((n,i)=>n+i.qty,0)")
    check("stock: cart holds exactly 2", qty_in_cart == 2, str(qty_in_cart))

    # tampering: cart prices are never stored, so a tampered localStorage price is ignored
    page.evaluate("""(() => { const c = JSON.parse(localStorage.ul_cart_v1); c[0].price = 1; c[0].pricePaise = 1; localStorage.ul_cart_v1 = JSON.stringify(c); UL.cart.items = c; })()""")
    tot = page.evaluate("UL.cart.totals().subtotalPaise")
    # 2 x bouquet (₹549) + 2 x candle holder (₹229) = 155600 paise, whatever the cart says
    check("cart: tampered client price is ignored (recomputed from catalogue)", tot == 2 * 54900 + 2 * 22900, str(tot))

    # 4. Checkout gating + mock register + validation
    go(page, "#/checkout")
    page.wait_for_selector(".state")
    check("checkout: requires login", "Log in to check out" in page.inner_text(".state"))
    go(page, "#/register?next=checkout")
    page.click("[type=submit]")
    check("register: validation errors shown", page.locator(".field-error:not(:empty)").count() >= 4)
    page.fill("#f-name", "Test Person")
    page.fill("#f-email", "test@example.com")
    page.fill("#f-phone", "9876543210")
    page.fill("#f-password", "password1")
    page.fill("#f-confirm", "different1")
    page.click("[type=submit]")
    check("register: mismatched passwords rejected", "match" in page.inner_text("[data-field=confirm]"))
    page.fill("#f-confirm", "password1")
    page.click("[type=submit]")
    page.wait_for_selector("form[data-form=checkout]")
    check("register: lands on checkout", True)
    user = page.evaluate("JSON.parse(localStorage.ul_user_v1)")
    check("register: role is customer and no password stored", user.get("role") == "customer" and "password" not in user, str(user))

    page.click("form[data-form=checkout] [type=submit]")
    check("checkout: empty form rejected", page.locator("form[data-form=checkout] .field-error:not(:empty)").count() >= 5)
    check("checkout: policy checkbox unticked + required", "tick to confirm" in page.inner_text("#f-ack-err"))
    page.fill("#f-phone", "9876543210")
    page.fill("#f-line1", "12 Rose Street")
    page.fill("#f-city", "Lucknow")
    page.select_option("#f-state", "Uttar Pradesh")
    page.fill("#f-pin", "012345")
    page.click("form[data-form=checkout] [type=submit]")
    check("checkout: invalid PIN rejected", "6-digit" in page.inner_text("[data-field=pin]"))
    page.fill("#f-pin", "226001")
    page.click("form[data-form=checkout] [type=submit]")
    check("checkout: still blocked without policy acknowledgement", page.locator(".modal").count() == 0)
    page.check("#f-ack")
    page.click("form[data-form=checkout] [type=submit]")
    page.wait_for_selector(".modal")
    modal_txt = page.inner_text(".modal")
    check("checkout: preview modal says no order/payment", "no order was created" in modal_txt)
    check("checkout: payload has no prices", not re.search(r"price|total|amount", page.inner_text(".modal pre"), re.I))
    check("checkout: policy version recorded", "draft-0" in page.inner_text(".modal pre"))
    page.keyboard.press("Escape")

    # 5. Customise enquiry
    go(page, "#/customize?product=blush-tulip-bouquet")
    page.wait_for_selector("form[data-form=enquiry]")
    check("customise: product pre-selected from link", page.input_value("#f-product") == "Blush Tulip Bouquet")
    page.click("form[data-form=enquiry] [type=submit]")
    check("customise: empty form rejected", page.locator(".field-error:not(:empty)").count() >= 4)
    page.fill("#f-name", "Aanya")
    page.fill("#f-phone", "9123456780")
    page.fill("#f-email", "aanya@example.com")
    page.select_option("#f-occasion", "Birthday")
    page.fill("#f-deliveryDate", "2099-01-01")
    page.fill("#f-notes", "Pink and gold theme with her name on a tag please")
    page.click("form[data-form=enquiry] [type=submit]")
    check("customise: consent required", "tick" in page.inner_text("#f-consent-err"))
    page.check("#f-consent")
    page.click("form[data-form=enquiry] [type=submit]")
    page.wait_for_selector(".success")
    ref = re.search(r"ENQ-[A-Z0-9]{5}", page.inner_text(".success"))
    check("customise: success shows reference", bool(ref))
    check("customise: saved locally", page.evaluate("JSON.parse(localStorage.ul_enquiries_v1).length") == 1)
    page.screenshot(path=str(SHOTS / "05-customise-desktop.png"))

    # 6. Admin preview
    go(page, "#/admin")
    page.wait_for_selector(".state, .form-card, .admin")
    check("admin: gate explains preview (no real login)", "no real credentials" in page.inner_text("body").lower())
    page.click("[data-action=admin-enter]")
    page.wait_for_selector(".admin")
    check("admin: overview shows — for orders (no fake analytics)", page.locator(".stat.na").count() == 3)
    check("admin: new enquiry counted", page.locator(".stat", has_text="New enquiries").locator("b").inner_text() == "1")

    go(page, "#/admin/products")
    page.wait_for_selector("#adm-table table")
    check("admin: lists all 13 products incl. draft", page.locator("#adm-table tbody tr").count() == 13)
    page.fill("#adm-q", "UL-SMP-013")
    page.wait_for_function("document.querySelectorAll('#adm-table tbody tr').length === 1")
    check("admin: search by SKU", True)
    page.fill("#adm-q", "")
    page.wait_for_function("document.querySelectorAll('#adm-table tbody tr').length === 13")  # debounce settled
    page.select_option("#adm-status", "draft")
    page.wait_for_function("document.querySelectorAll('#adm-table tbody tr').length === 1")
    check("admin: status filter (draft)", True)
    page.select_option("#adm-status", "")
    page.check("#adm-low")
    page.wait_for_function("document.querySelectorAll('#adm-table tbody tr').length < 13")
    low_rows = page.locator("#adm-table tbody tr").count()
    check("admin: low-stock filter", 1 <= low_rows <= 5, str(low_rows))
    page.uncheck("#adm-low")
    page.wait_for_function("document.querySelectorAll('#adm-table tbody tr').length === 13")

    # Add product validation
    page.click("[data-action=admin-new-product]")
    page.wait_for_selector(".modal form")
    page.fill("#f-name", "Rose Gold Charm Bracelet")
    check("admin: slug auto-generated", page.input_value("#f-slug") == "rose-gold-charm-bracelet")
    page.fill("#f-sku", "UL-SMP-001")
    page.select_option("#f-categorySlug", "jewellery")
    page.fill("#f-description", "A dainty charm bracelet for gifting.")
    page.fill("#f-price", "-5")
    page.fill("#f-stock", "-2")
    page.click(".modal form [type=submit]")
    errs = page.inner_text(".modal form")
    check("admin: rejects negative price", "above ₹0" in errs)
    check("admin: rejects invalid stock", "whole number" in errs)
    check("admin: rejects duplicate SKU", "already in use" in errs)
    page.fill("#f-sku", "UL-NEW-001")
    page.fill("#f-price", "449.50")
    page.fill("#f-stock", "5")
    page.select_option("#f-status", "published")
    page.click(".modal form [type=submit]")
    page.wait_for_function("document.querySelectorAll('.modal').length === 0")
    new_paise = page.evaluate("UL.db.products.find(p=>p.sku==='UL-NEW-001').pricePaise")
    check("admin: price stored as integer paise (449.50 -> 44950)", new_paise == 44950, str(new_paise))
    check("admin: new product listed", page.locator("#adm-table tbody tr").count() == 14)
    # stock to zero -> sold out in shop
    page.fill("#stock-" + page.evaluate("UL.db.products.find(p=>p.sku==='UL-NEW-001')._id"), "0")
    page.keyboard.press("Tab")
    page.wait_for_selector("#adm-table .pill.out")
    page.screenshot(path=str(SHOTS / "06-admin-products-desktop.png"))
    go(page, "#/shop")
    wait_cards(page, 13)
    check("admin->shop: published product appears", "Rose Gold Charm Bracelet" in card_names(page))
    check("admin->shop: stock 0 auto sold-out", page.locator("#results .card", has_text="Rose Gold Charm").locator("button[disabled]").count() == 1)

    # --- admin: product image upload (validation, resize, display, remove)
    new_id = page.evaluate("UL.db.products.find(p=>p.sku==='UL-NEW-001')._id")
    go(page, "#/admin/products")
    page.wait_for_selector("#adm-table table")
    page.click(f"[data-action=admin-edit-product][data-id='{new_id}']")
    page.wait_for_selector(".modal form")
    check("admin image: form has image + alt fields", page.locator("#f-image").count() == 1 and page.locator("#f-imageAlt").count() == 1)
    page.set_input_files("#f-image", files=[{"name": "notes.txt", "mimeType": "text/plain", "buffer": b"hello"}])
    page.click(".modal form [type=submit]")
    check("admin image: wrong file type rejected", "JPG, PNG or WebP" in page.inner_text(".modal [data-field=image]"))
    page.set_input_files("#f-image", files=[{"name": "big.png", "mimeType": "image/png", "buffer": b"0" * (5 * 1024 * 1024 + 1)}])
    page.click(".modal form [type=submit]")
    check("admin image: oversize file rejected", "over 5 MB" in page.inner_text(".modal [data-field=image]"))
    page.set_input_files("#f-image", files=[{"name": "pink.png", "mimeType": "image/png", "buffer": make_png(1600, 1200)}])
    page.fill("#f-imageAlt", "Pink test photo")
    page.click(".modal form [type=submit]")
    page.wait_for_function("document.querySelectorAll('.modal').length === 0")
    img = page.evaluate("UL.db.products.find(p=>p.sku==='UL-NEW-001').images[0]")
    check("admin image: saved as JPEG data URL with alt text", img["url"].startswith("data:image/jpeg") and img["alt"] == "Pink test photo")
    dims = page.evaluate("new Promise(r=>{const i=new Image();i.onload=()=>r([i.naturalWidth,i.naturalHeight]);i.src=UL.db.products.find(p=>p.sku==='UL-NEW-001').images[0].url})")
    check("admin image: resized to <= 900px (1600x1200 -> %s)" % dims, max(dims) <= 900 and dims[0] > dims[1], str(dims))
    go(page, "#/shop")
    wait_cards(page, 13)
    card = page.locator("#results .card", has_text="Rose Gold Charm")
    check("shop: uploaded photo replaces temporary artwork", card.locator("img.photo").count() == 1 and card.locator("img.photo").get_attribute("alt") == "Pink test photo")
    go(page, "#/product/rose-gold-charm-bracelet")
    page.wait_for_selector(".pdp h1")
    check("pdp: uploaded photo shown", page.locator(".pdp-media img.photo").count() == 1)
    go(page, "#/admin/products")
    page.wait_for_selector("#adm-table table")
    page.click(f"[data-action=admin-edit-product][data-id='{new_id}']")
    page.wait_for_selector(".modal form")
    page.wait_for_timeout(700)  # let the modal's pop-in animation finish before the screenshot
    page.locator("#f-image").scroll_into_view_if_needed()
    page.screenshot(path=str(SHOTS / "10-admin-product-form-desktop.png"))
    audit(page, "admin product modal")
    page.check("input[name=removeImage]")
    page.click(".modal form [type=submit]")
    page.wait_for_function("document.querySelectorAll('.modal').length === 0")
    check("admin image: remove photo falls back to artwork", page.evaluate("UL.db.products.find(p=>p.sku==='UL-NEW-001').images.length") == 0)

    go(page, "#/admin/enquiries")
    page.wait_for_selector(".enq")
    page.select_option(".enq select[name=status]", "quoted")
    page.fill(".enq input[name=price]", "abc")
    page.click(".enq [type=submit]")
    check("admin: enquiry price validated", "valid amount" in page.inner_text(".enq"))
    page.fill(".enq input[name=price]", "1499")
    page.fill(".enq textarea[name=internalNotes]", "Customer likes pink + gold")
    page.click(".enq [type=submit]")
    saved = page.evaluate("JSON.parse(localStorage.ul_enquiries_v1)[0]")
    check("admin: enquiry status/price/notes saved", saved["status"] == "quoted" and saved["proposedPricePaise"] == 149900 and "pink" in saved["internalNotes"], str(saved))

    go(page, "#/admin/orders")
    page.wait_for_selector(".state")
    check("admin: orders honestly empty", "none are faked" in page.inner_text(".state"))

    # 7. Error state
    go(page, "#/admin/settings")
    page.wait_for_selector("[data-action=toggle-sim-error]")
    page.click("[data-action=toggle-sim-error]")
    go(page, "#/shop")
    page.wait_for_selector("#results [role=alert]")
    check("shop: error state with retry", page.locator("[data-retry]").count() == 1)
    page.screenshot(path=str(SHOTS / "07-error-state-desktop.png"))
    go(page, "#/admin/settings")
    page.click("[data-action=toggle-sim-error]")
    go(page, "#/shop")
    wait_cards(page)
    check("shop: recovers after error cleared", page.locator("#results .card").count() > 0)

    # Reset + 404 + policy pages
    go(page, "#/admin/settings")
    page.click("[data-action=confirm-ask][data-do=reset-catalogue]")
    page.click("[data-action=confirm-do]")
    page.wait_for_function("UL.db.products.length === 13")
    check("admin: reset sample data (with confirmation)", True)
    go(page, "#/product/does-not-exist")
    page.wait_for_selector(".state")
    check("pdp: unknown product -> friendly not-found", "couldn’t find that gift" in page.inner_text(".state"))
    go(page, "#/policy/refunds")
    check("policy: refunds page is marked draft and preserves legal remedies", "Draft for owner" in page.inner_text("body") and "applicable Indian consumer" in page.inner_text("body"))
    go(page, "#/nope")
    check("router: unknown route -> not found", "wandered off" in page.inner_text("body"))

    # --- sample-data labelling, policy wording
    go(page, "#/shop")
    wait_cards(page)
    check("labels: cards say SAMPLE PRICE & STOCK", page.locator("#results .sample-tag", has_text="SAMPLE PRICE & STOCK").count() >= 10)
    go(page, "#/product/blush-tulip-bouquet")
    page.wait_for_selector(".pdp h1")
    check("labels: PDP says price/stock are placeholders", "not real inventory" in page.inner_text(".pdp"))
    go(page, "#/policy/refunds")
    body = page.inner_text("body")
    check("policy: change-of-mind limit is conditional on the law", "Unless the law says otherwise" in body)
    check("policy: lists damaged/defective/wrong/misdescribed/late remedies", all(w in body for w in ["damaged or defective", "not the item you ordered", "materially different", "delayed"]))
    check("policy: grievance contact placeholder + legal review flag", "grievance" in body.lower() and "legal adviser" in body)
    go(page, "#/policy/shipping")
    check("policy: shipping page marks fees as sample / owner to confirm", "Owner to confirm" in page.inner_text("body"))

    # --- accessibility audit across routes (mock login + admin preview are on; cart has an item)
    page.evaluate("UL.cart.add('p_009')")
    for route in ["#/", "#/shop", "#/product/blush-tulip-bouquet", "#/cart", "#/checkout", "#/customize", "#/login", "#/register",
                  "#/forgot-password", "#/account", "#/track", "#/about", "#/contact", "#/policy/shipping", "#/policy/refunds",
                  "#/policy/privacy", "#/policy/terms", "#/admin", "#/admin/products", "#/admin/orders", "#/admin/enquiries",
                  "#/admin/settings", "#/does-not-exist"]:
        go(page, route)
        settle(page)
        audit(page, route)
    go(page, "#/")
    page.click("#cart-btn")
    page.wait_for_selector(".drawer")
    audit(page, "cart drawer open")
    focus_in_drawer = page.evaluate("!!document.activeElement.closest('.drawer')")
    check("a11y: focus moves into the cart drawer", focus_in_drawer)
    page.keyboard.press("Escape")
    check("a11y: focus returns to the cart button after closing", page.evaluate("document.activeElement.id") == "cart-btn")
    go(page, "#/")
    page.reload()  # hash-only navigation keeps focus; reload so Tab starts at the top of the document
    page.wait_for_selector("h1")
    page.keyboard.press("Tab")
    check("a11y: skip link is the first tab stop", page.evaluate("document.activeElement.className") == "skip")
    page.keyboard.press("Enter")
    check("a11y: skip link moves focus to main content without breaking the router",
          page.evaluate("document.activeElement.id") == "app" and page.evaluate("location.hash") == "#/")

    # Full-page desktop screenshots with reduced motion so reveal sections are visible
    ctx2 = browser.new_context(viewport={"width": 1366, "height": 900}, reduced_motion="reduce")
    pg = ctx2.new_page()
    pg.goto(BASE + "#/")
    pg.wait_for_selector("h1")
    pg.screenshot(path=str(SHOTS / "01-home-desktop-full.png"), full_page=True)
    pg.goto(BASE + "#/shop")
    pg.wait_for_selector("#results .card")
    pg.screenshot(path=str(SHOTS / "02-shop-desktop.png"), full_page=True)
    ctx2.close()

    check("no console/page errors on desktop run", not errors, "; ".join(errors[:5]))
    ctx.close()

    # --- splash: shows once, then disappears (fresh context so sessionStorage is empty)
    sctx = browser.new_context(viewport={"width": 1366, "height": 900})
    sp = sctx.new_page()
    sp.goto((ROOT / "preview" / "index.html").as_uri())
    check("splash: brand splash appears on first visit", sp.locator("#splash").count() == 1)
    sp.wait_for_selector("#splash", state="detached", timeout=6000)
    check("splash: removed after animation", sp.locator("#splash").count() == 0)
    sp.reload()
    check("splash: not shown again in the same session", sp.locator("#splash").count() == 0)
    sctx.close()

    # ------------------------------------------------------------------ mobile
    mctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    m = mctx.new_page()
    merrors = []
    m.on("console", lambda x: merrors.append(x.text) if x.type == "error" else None)
    m.on("pageerror", lambda e: merrors.append(str(e)))
    for route in ["#/", "#/shop", "#/product/blush-tulip-bouquet", "#/cart", "#/customize", "#/login", "#/admin"]:
        m.goto(BASE + route)
        m.wait_for_timeout(700)
        sw = m.evaluate("document.documentElement.scrollWidth")
        check(f"mobile: no horizontal overflow at {route}", sw <= 392, f"scrollWidth={sw}")
    m.goto(BASE + "#/")
    m.wait_for_selector("h1")
    check("mobile: desktop nav hidden, burger visible", not m.locator(".nav").is_visible() and m.locator("#burger").is_visible())
    logo_h = m.eval_on_selector(".logo-name", "e => e.getBoundingClientRect().height")
    check("mobile: logo wordmark stays on one line", logo_h < 34, str(logo_h))
    h1_top = m.eval_on_selector("h1", "e => e.getBoundingClientRect().top")
    check("mobile: hero headline is above the fold (<760px)", h1_top < 760, str(h1_top))
    m.click("#burger")
    check("mobile: menu opens", m.locator("#mobile-nav.open").count() == 1 and m.get_attribute("#burger", "aria-expanded") == "true")
    m.screenshot(path=str(SHOTS / "08-mobile-menu.png"))
    m.click("#mobile-nav a[href='#/shop']")
    m.wait_for_selector("#results .card")
    check("mobile: menu closes after navigation", m.locator("#mobile-nav.open").count() == 0)
    m.goto(BASE + "#/")
    m.wait_for_selector("h1")
    m.screenshot(path=str(SHOTS / "09-home-mobile.png"))
    m.evaluate("UL.cart.add('p_009'); UL.cart.add('p_003')")
    for name, route, sel in [("shop", "#/shop", "#results .card"), ("product", "#/product/evil-eye-tulip-bouquet", ".pdp h1"),
                             ("cart", "#/cart", ".cart-layout"), ("customise", "#/customize", "form")]:
        m.goto(BASE + route)
        m.wait_for_selector(sel)
        m.wait_for_timeout(600)
        m.screenshot(path=str(SHOTS / f"11-mobile-{name}.png"))
    tap_ok = m.evaluate("""[...document.querySelectorAll('.qty button, .btn, .chip, .icon-btn')].filter(e => e.offsetParent && e.getBoundingClientRect().height < 32).length""")
    check("mobile: tap targets on the customise page are at least 32px tall", tap_ok == 0, str(tap_ok))
    check("no console/page errors on mobile run", not merrors, "; ".join(merrors[:5]))
    mctx.close()

    # ------------------------------------------------------------------ other widths (overflow + h1 present)
    for width, height in [(320, 640), (768, 1024), (1024, 768)]:
        wctx = browser.new_context(viewport={"width": width, "height": height})
        w = wctx.new_page()
        werrors = []
        w.on("pageerror", lambda e: werrors.append(str(e)))
        w.goto(BASE + "#/")
        w.evaluate("UL.cart.add('p_009'); UL.auth.signIn('t@example.com','Tess'); UL.auth.setAdminPreview(true)")
        too_wide = []
        for route in ["#/", "#/shop", "#/product/evil-eye-tulip-bouquet", "#/cart", "#/checkout", "#/customize", "#/register",
                      "#/account", "#/policy/refunds", "#/admin", "#/admin/products", "#/admin/enquiries", "#/admin/settings"]:
            w.goto(BASE + route)
            w.wait_for_selector("h1, [role=heading]")
            w.wait_for_function("!document.querySelector('#app .skel')", timeout=5000)
            sw = w.evaluate("document.documentElement.scrollWidth")
            if sw > width + 2:
                too_wide.append(f"{route}={sw}")
        check(f"{width}px wide: no horizontal page overflow on 13 routes", not too_wide, ", ".join(too_wide))
        check(f"{width}px wide: no JS errors", not werrors, "; ".join(werrors[:3]))
        w.goto(BASE + "#/")
        w.wait_for_selector("h1")
        small = w.evaluate("""[...document.querySelectorAll('.header-actions .icon-btn')].filter(e => e.offsetParent).map(e => { const r = e.getBoundingClientRect(); return Math.round(Math.min(r.width, r.height)); }).filter(s => s < 32)""")
        check(f"{width}px wide: header buttons are at least 32px (tappable)", not small, str(small))
        w.screenshot(path=str(SHOTS / f"12-width-{width}-home.png"))
        wctx.close()
    browser.close()

failed = [r for r in results if not r[1]]
print(f"\n{len(results) - len(failed)}/{len(results)} checks passed")
sys.exit(1 if failed else 0)

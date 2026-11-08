# Unbox Love — storefront preview + Next.js migration (Milestone 1)

A working, animated **front-end preview** of the Unbox Love gifting store: pink / cream / rose-maroon branding, product catalogue, search and filters, product pages, an interactive cart, a customisation enquiry form, login and register screens, and an owner dashboard layout.

> **This is a preview, not the real shop.** There is no server, no database, no payment and no real login. Everything is stored only in the visitor's own browser (`localStorage`). Products, prices and stock are **samples**. Nothing here is a real order, a real payment or a real account. The real application is being built in milestones (see `docs/ROADMAP.md`). **Milestone 1 (Next.js scaffold + database connection code) is written but only partly verified — read `docs/MILESTONE-1.md` for exactly what has and has not been run.** No payment, real login or real order exists yet.

Built with plain HTML, CSS and JavaScript. **No npm, no installs, no external requests** — it runs offline.

---

## Next.js app (Milestone 1)

The original preview is kept **unchanged** in `preview/` and is the single source of truth. `npm run sync:preview` copies it to the git-ignored `public/preview/`, and Next.js serves it at `/preview/index.html`; `/` redirects there. Real React routes replace pieces of it in later milestones.

```bash
cp .env.example .env.local        # then fill in MONGODB_URI (never commit .env.local)
npm install
npm run dev                       # http://localhost:3000
curl localhost:3000/api/health    # 200 only if MongoDB answers, else 503
npm test                          # preview sync check + unit tests + type-check
npm run test:preview              # full preview suite (141 browser checks)
curl "localhost:3000/api/products"  # public catalogue API (empty until products exist) — see docs/API.md
npm run db:indexes                # once per database: catalogue + auth indexes (see docs/AUTH.md)
npm run owner:provision           # one-time private owner setup (docs/AUTH.md; secret only in your shell)
npm run test:integration          # MongoDB tests; only runs when TEST_MONGODB_URI points at a throwaway test DB
```

Authentication (register/login/logout/me, owner-only authorization): see `docs/AUTH.md`. Needs `AUTH_SECRET` and `APP_ORIGIN` in `.env.local`.

Without `npm install` (registry blocked), `tests/unit-offline.sh` runs the framework-free unit tests and a strict type-check using globally installed tools.

---

## Run it (preview only, no install)

```bash
# Option 1 — just open the file
open preview/index.html            # or double-click it

# Option 2 — a local web server (recommended)
python3 -m http.server 8080 --directory preview
# then visit http://localhost:8080
```

Add `?nosplash` to the address to skip the short brand splash screen.

## Run the checks

Needs `node`, `python3`, Playwright for Python and a Chromium build (already present in this workspace).

```bash
./tests/run.sh
```

This runs: JavaScript syntax checks → colour-contrast check → an HTTP smoke test → 141 browser checks at desktop, tablet and phone sizes. Screenshots are written to `screenshots/`. The last run's output is saved in `docs/test-results.txt`.

---

## Project layout

Rendering, data, cart logic and form handling are in separate files so a real backend can replace the mock parts one at a time.

| Layer | File | What it does |
|---|---|---|
| **Data** | `preview/js/data/catalogue.js` | **The only place product, category and occasion data lives.** Replace this file's contents (or load it from the database later). Money is stored in integer paise. |
| **Config** | `preview/js/config.js` | Brand name/tagline, logo path, WhatsApp/email/phone, shipping rules, policy version. |
| **Data access (mock API)** | `preview/js/store.js` | `UL.api.*` async calls (list/get products, create enquiry), mock auth, admin product operations, product validation. Each is shaped like the future API route. |
| **Cart logic** | `preview/js/cart.js` | Add / quantity / remove / totals / wishlist. Pure rules, no DOM. Stores only product id + quantity; prices are always re-read from the catalogue. |
| **Form handling** | `preview/js/forms.js` | Validation and submit handlers for every form (enquiry, login, register, forgot password, order tracking, checkout, admin product, admin enquiry). |
| **UI rendering** | `views-store.js`, `views-forms.js`, `views-admin.js` | Home, shop, product, cart, checkout · customise, auth, account, policies · admin pages. They only produce markup. |
| **UI helpers** | `ui.js`, `art.js` | Formatting, toasts, modal, form fields, animations, and the temporary SVG product artwork. |
| **Shell** | `app.js`, `index.html`, `css/styles.css` | Hash router, header/footer, cart drawer, event wiring, styles. |

## Replace the sample content

- **Products, prices, stock, descriptions** → edit `preview/js/data/catalogue.js` (or use the Admin preview and *Settings → Export catalogue as JSON*).
- **Logo and real photos** → see `preview/assets/README.md`. Set `brand.logoSrc` and add `images: [{ url, alt }]` to a product; the temporary artwork is replaced automatically.
- **Contact details** → `preview/js/config.js`. WhatsApp and email stay "not set yet" until the owner supplies them; nothing is invented.
- **Shipping charges / free-shipping threshold** → `config.js` (currently sample values).

## What I based the catalogue on

The product *types* come from the public Instagram grid: crochet flower candle holders, pearl strawberry keychains, evil-eye crochet tulip bouquets, Dandiya festive jewellery, and gift hampers. **Every name, description, price and stock number is an invented placeholder** and is labelled "SAMPLE" in the interface. Some items (jhumka earrings, the bow hair clip, the named hampers) are generic examples that are not known to be in the real range. No customer reviews, discounts or business claims have been made up — the reviews section says honestly that real reviews will appear later.

---

## Verified working (automated, headless Chromium)

All of these are covered by `tests/check.py` unless noted.

**Storefront**
- Home page renders every section (announcement bar, hero, categories, featured, new arrivals, occasions, story, reviews placeholder, Instagram, FAQ, footer).
- Navigation, active-link highlighting, mobile menu opens/closes and closes after navigating.
- Search (debounced, multi-word), category filter, occasion filter, five sort orders, URL reflects filters, "clear filters", empty state, simulated-error state with working retry, loading skeletons.
- Sold-out items are disabled and sorted last; drafts never appear in the shop.
- Product page: variants, quantity stepper, add to box, stock-limited quantity, "ask for customisation", honest disabled WhatsApp button, unknown product → friendly not-found page.
- Cart: add from card and product page, quantity +/− with stock cap, remove, empty box, subtotal / shipping / total recalculated from the catalogue (a tampered `localStorage` price is ignored), free-shipping progress, cart drawer (focus moves in, Escape closes, focus returns).
- Customisation enquiry: required fields, Indian mobile and email validation, future-date rule, image type/size check, consent checkbox, success screen with reference number, saved locally and visible in Admin → Enquiries.
- Checkout *preview*: login required, full address validation (6-digit PIN, state list), policy acknowledgement tickbox required, then shows the exact data the real app would send — **with no prices in it** — and states plainly that no order or payment happened.

**Accounts (mock)**
- Register and login forms validate; mismatched passwords are rejected; the stored session has role `customer` and **no password is kept**; forgot-password shows a clearly marked "no email was sent" message.

**Admin preview (mock)**
- Add/edit product form with name, slug (auto-generated), SKU, category, description, price, comparison price, stock, **image upload**, alt text, status (draft / published / archived), featured / new / customisable flags.
- Validation: negative or malformed price, invalid stock, duplicate SKU or slug, wrong image type, image over 5 MB. Prices are stored as integer paise (₹449.50 → 44950).
- Uploaded photos are resized to ≤ 900 px and then appear on cards and product pages; removing a photo falls back to the artwork.
- Searchable, filterable product table (name/SKU, status, category, low stock), inline stock and status changes, stock 0 → "Sold out" in the shop.
- Enquiry manager: status, proposed price (validated), delivery estimate, internal notes. Reset-sample-data and clear-enquiries ask for confirmation. Export catalogue as JSON.
- Orders and sales figures are shown as "—" on purpose rather than fake numbers.

**Policies**
- Shipping and Cancellation/Return/Refund pages, plus privacy and terms stubs. All are marked **draft for owner and legal review**. The refund wording limits change-of-mind returns "unless the law says otherwise", lists the cases always reviewed (damaged, defective, wrong, misdescribed, late), and leaves bracketed placeholders for the owner (response time, grievance contact).

**Quality checks**
- **Accessibility audit on 23 routes plus the open drawer and modal:** every button/link has an accessible name, every form control has a label, no duplicate ids, every image has alt text, exactly one level-1 heading per page, page language and title set. Skip link works. Focus order starts at the skip link.
- **Colour contrast:** 27 palette pairs checked against WCAG AA (found and fixed several: white on rose, rose body text, green stock text).
- **Responsive:** no sideways page scroll on 13 routes at 320, 768 and 1024 px and on 7 routes at 390 px; header buttons stay ≥ 32 px; logo stays on one line at 390 px; no JavaScript errors.
- **Reduced motion:** the stylesheet switches animations off when the visitor's system asks for it (used to take the full-page screenshots). There is no separate automated assertion for it.
- **Served over HTTP:** all assets load with status 200 and no console errors.

## Still mock / not connected

| Feature | State in the preview |
|---|---|
| Database | None. Catalogue edits, cart, wishlist, enquiries and the "login" live in this browser's `localStorage` and can be cleared or edited by the visitor. |
| Login / register / forgot password | UI only. No password is stored or checked, no email is sent, no real session. |
| Admin protection | **None.** Anyone can click "Enter admin preview". The real dashboard needs server-side owner-only authorisation. |
| Payments | No Razorpay. "Place order" never creates an order or charges anything. |
| Orders, order history, tracking | No orders exist. Account, order history and *Track order* say so. |
| Stock reservation / overselling protection | Browser-side only. Real concurrency-safe stock handling is backend work. |
| Image upload | Resized and stored as a data URL in the browser (can hit the storage limit — the app warns). Real storage will use Cloudinary. |
| Emails, WhatsApp, notifications | Not connected. WhatsApp buttons are disabled until a number is set in `config.js`. |
| Product photos and logo | Temporary SVG artwork and a placeholder ribbon-box mark. |
| Policies | Drafts, not legal advice; need owner and legal review before launch. |
| Customer reviews | Intentionally none. |

## Limitations (honest)

- Tested only in headless **Chromium** (Playwright). Not tested in Safari, Firefox, or on real phones/tablets.
- Accessibility was checked with automated rules, keyboard-focus tests and a contrast calculation — **not with a screen reader**, and not reviewed by an accessibility specialist.
- Contrast was computed for the palette pairs the stylesheet uses; text on photos or gradients was not measured pixel by pixel.
- Screenshots exist for 320, 390, 768 (home only), 1024 (home only) and 1366 px widths; not every page at every width has been looked at by eye.
- Product artwork is drawn in code and is not a photo of any real product.
- Because the preview opens from `file://` or `localhost`, data is stored per browser and per address; opening it from a different address starts with fresh sample data.

## Fixed during this testing pass

- Skip link used `#app`, which the hash router treated as a page and sent keyboard users to "not found" → now moves focus directly.
- Router focused `<main>` on first load, so Tab skipped the header and skip link → focus is only moved after in-app navigation.
- Admin product table pushed the whole page sideways on narrow screens (hidden labels escaped the scroll wrapper) → contained.
- Header icons shrank to ~8 px at 320 px wide → fixed sizes, tighter header, search icon hidden on very small phones (menu has "Shop").
- Mobile logo wrapped onto two lines; mobile hero artwork pushed the headline below the fold; mobile cart quantity control stretched full width.
- Several colours failed WCAG AA contrast (see above).
- Duplicate element ids when several enquiries are listed in admin.
- Admin product form had no image field → added with validation, resizing and removal.
- A flaw in my own test runner hid failures (`| tail` masked the exit code) → fixed with `pipefail`.

## Screenshots (`screenshots/`)

`01` home (desktop, full page) · `02` shop · `03` product · `04` cart · `05` customise · `06` admin products · `07` error state · `08` mobile menu · `09` home (mobile) · `10` admin product form · `11-mobile-*` shop, product, cart, customise · `12-width-*` home at 320 / 768 / 1024 px.

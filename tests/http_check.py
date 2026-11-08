"""
Serve the storefront over HTTP and load it in headless Chromium, in BOTH layouts:

  1. preview/            served at  /                  (the original standalone preview)
  2. public/preview/     served at  /preview/index.html  (exactly where Next.js serves the synced copy)

Confirms every script/style/asset returns 200, the shop renders products, and there are no
console errors. This verifies the static files only — it does NOT start Next.js.

Run:  python3 tests/http_check.py      (runs `node scripts/sync-preview.mjs` first)
"""
import pathlib
import socket
import subprocess
import sys
import time
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
LAYOUTS = [
    ("preview/ at /", ROOT / "preview", ""),
    ("public/preview/ at /preview/index.html", ROOT / "public", "preview/index.html"),
]
ROUTES = ["#/", "#/shop", "#/product/evil-eye-tulip-bouquet", "#/cart", "#/customize", "#/admin"]


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def run_layout(pw, label, directory, entry):
    port = free_port()
    server = subprocess.Popen([sys.executable, "-m", "http.server", str(port), "--bind", "127.0.0.1", "--directory", str(directory)],
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        time.sleep(1.0)
        base = f"http://127.0.0.1:{port}/"
        browser = pw.chromium.launch()
        page = browser.new_page(viewport={"width": 1280, "height": 800})
        bad, errors, seen = [], [], []
        page.on("response", lambda r: (seen.append(r.url), bad.append(f"{r.status} {r.url}") if r.status >= 400 else None))
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: errors.append(str(e)))
        for route in ROUTES:
            page.goto(base + entry + "?nosplash" + route)
            page.wait_for_selector("h1")
        page.goto(base + entry + "?nosplash#/shop")
        page.wait_for_selector("#results .card")
        cards = page.locator("#results .card").count()
        n = len([u for u in seen if u.startswith(base)])
        browser.close()
        results = [
            (f"{n} responses from the local server", True),
            ("all responses < 400" if not bad else "FAIL " + "; ".join(bad), not bad),
            ("no console or page errors" if not errors else "FAIL " + "; ".join(errors[:5]), not errors),
            (f"shop renders {cards} product cards" if cards >= 10 else f"FAIL only {cards} product cards", cards >= 10),
        ]
        print(f"[{label}]")
        for text, ok in results:
            print(("  PASS " if ok else "  FAIL ") + text)
        return all(ok for _, ok in results)
    finally:
        server.terminate()


subprocess.run(["node", str(ROOT / "scripts" / "sync-preview.mjs")], check=True, stdout=subprocess.DEVNULL)
with sync_playwright() as pw:
    ok = all([run_layout(pw, *layout) for layout in LAYOUTS])
sys.exit(0 if ok else 1)

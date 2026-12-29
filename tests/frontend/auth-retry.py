"""Offline retry behaviour with a controlled clock. No email, account or external requests."""
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

PREVIEW = Path(__file__).resolve().parents[2] / "preview"


def check(browser, width):
    page = browser.new_page(viewport={"width": width, "height": 800}, reduced_motion="reduce")
    page.set_default_timeout(4000)
    errors, requests = [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    pending = dict(otpRequired=True, challenge="a" * 96, resendAfterSec=30)
    responses = [
        ("register", 503, None), ("register", 429, "95"), ("register", 202, None),
        ("verification/resend", 429, "45"), ("verification/confirm", 429, "65"),
        ("verification/resend", 202, None), ("verification/confirm", 400, None),
        ("login", 503, "2"), ("login", 401, None), ("login", 429, "invalid")
    ]

    def intercept(route):
        req = route.request
        url = urlsplit(req.url)
        if url.hostname != "local.test":
            return route.abort()
        if req.method == "POST":
            endpoint, status, delay = responses[len(requests)]
            assert url.path == "/api/auth/" + endpoint
            requests.append(endpoint)
            headers = {"Retry-After": delay} if delay else {}
            data = pending if status == 202 else {"error": {"message": f"Error {status}"}}
            return route.fulfill(status=status, json=data, headers=headers)
        if url.path == "/api/auth/me":
            return route.fulfill(status=401, json={})
        if url.path.startswith("/api/"):
            return route.fulfill(json={"items": []})
        route.fulfill(path=PREVIEW / url.path.lstrip("/"))

    page.route("**/*", intercept)
    page.clock.install(time=1700000000)
    page.clock.pause_at(1700000060)
    page.goto("https://local.test/index.html?nosplash#/register?next=account")
    submit = page.locator("#app form [type=submit]")
    alert = page.locator("[data-form-error]")
    email = page.locator("#app [name=email]")
    password = page.locator("#app [name=password]")
    page.locator("#app [name=name]").fill("Test Customer")
    email.fill("customer@example.test")
    password.fill("example secret")
    page.locator("#app [name=confirm]").fill("example secret")
    submit.click()
    expect(submit).to_have_text("Try again in 30s")
    expect(alert).to_have_text("Error 503")
    expect(submit).to_be_disabled()
    password.press("Enter")
    page.locator("form[data-form=register]").evaluate("form => form.requestSubmit()")
    page.clock.fast_forward(29000)
    expect(submit).to_have_text("Try again in 1s")
    page.clock.fast_forward(1000)
    expect(submit).to_have_text("Create account")
    expect(alert).to_be_empty()
    expect(email).to_have_value("customer@example.test")
    assert len(requests) == 1
    submit.click()
    expect(submit).to_have_text("Try again in 1m 35s")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.clock.fast_forward(95000)
    expect(submit).to_be_enabled()
    assert len(requests) == 2
    submit.click()
    resend = page.locator("[data-action=otp-resend]")
    expect(resend).to_be_disabled()
    page.clock.fast_forward(30000)
    resend.click()
    expect(resend).to_have_text("Resend code in 45s")
    expect(submit).to_be_enabled()
    page.locator("#f-code").fill("123456")
    submit.click()
    expect(submit).to_have_text("Verify in 1m 5s")
    page.locator("form[data-form=verifyOtp]").evaluate("form => form.requestSubmit()")
    page.clock.fast_forward(45000)
    expect(submit).to_have_text("Verify in 20s")
    expect(resend).to_be_enabled()
    assert len(requests) == 5
    resend.click()
    expect(resend).to_have_text("Resend code in 30s")
    expect(submit).to_be_disabled()
    page.clock.fast_forward(20000)
    expect(submit).to_have_text("Verify and sign in")
    page.locator("#f-code").fill("123456")
    submit.click()
    expect(alert).to_have_text("Error 400")
    expect(submit).to_be_enabled()
    page.locator(".otp-options a").click()
    email.fill("customer@example.test")
    password.fill("example secret")
    submit.click()
    expect(submit).to_have_text("Try again in 2s")
    page.clock.fast_forward(2000)
    expect(submit).to_have_text("Log in")
    submit.click()
    expect(alert).to_have_text("Error 401")
    expect(submit).to_be_enabled()
    submit.click()
    expect(submit).to_have_text("Try again in 1m 0s")
    page.locator(".form-foot a[href*='register']").click()
    expect(submit).to_have_text("Create account")
    page.clock.fast_forward(61000)
    expect(submit).to_be_enabled()
    assert len(requests) == len(responses) and not errors, (requests, errors)
    page.close()
    print(f"PASS auth retry at {width}px", flush=True)


if __name__ == "__main__":
    with sync_playwright() as pw:
        chromium = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
        for size in (320, 390, 1280):
            check(chromium, size)
        chromium.close()

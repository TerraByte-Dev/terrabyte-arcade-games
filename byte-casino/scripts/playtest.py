"""Playtest the live byte-casino client and capture screenshots.
Server must already be running on :3000."""
from playwright.sync_api import sync_playwright
import time, os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
URL = "http://localhost:3000"


def shot(page, name):
    page.screenshot(path=os.path.join(ROOT, name))
    print("saved", name)


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)

    # --- desktop ---
    page = browser.new_page(viewport={"width": 1280, "height": 832})
    page.goto(URL)
    page.wait_for_load_state("networkidle")
    page.wait_for_timeout(800)  # ws hello + first state
    shot(page, "playtest-betting.png")

    # place a bet (100 + 25) and deal
    page.click(".chip.c100")
    page.click(".chip.c25")
    page.wait_for_timeout(200)
    page.click("#deal-btn")
    page.wait_for_timeout(1000)  # dealt → player phase
    shot(page, "playtest-desktop.png")

    # take an action if it's our turn, then capture a settle
    try:
        if page.is_visible("#action-row") and not page.locator("#action-row").get_attribute("hidden"):
            # stand to end the hand
            page.click('#action-row .act[data-move="stand"]')
    except Exception as e:
        print("action skip:", e)
    page.wait_for_timeout(2500)
    shot(page, "playtest-settle.png")

    # --- mobile ---
    m = browser.new_page(viewport={"width": 414, "height": 896})
    m.goto(URL)
    m.wait_for_load_state("networkidle")
    m.wait_for_timeout(900)
    try:
        m.click(".chip.c25")
        m.wait_for_timeout(150)
        m.click("#deal-btn")
        m.wait_for_timeout(1000)
    except Exception as e:
        print("mobile flow skip:", e)
    shot(m, "playtest-mobile.png")

    browser.close()
print("done")

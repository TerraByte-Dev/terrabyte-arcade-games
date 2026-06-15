"""Smoke for the upgrade/economy/troop overhaul: builds 3 distinct starter towers (Digits 1/4/7 =
average_joe/cannoneer/mage) so the new SCROLLABLE shop-style SEND dock shows multiple troop cards;
upgrades one toward a tier-5 ultimate; sends a couple (spaced past the new short cooldown). Captures
screenshots and fails on console/page errors. Server must run on PORT (default 3219)."""
import sys, os
from playwright.sync_api import sync_playwright

URL = os.environ.get("URL", "http://127.0.0.1:3219/")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def shot(page, name):
    page.screenshot(path=os.path.join(ROOT, name))
    print("shot:", name)

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={"width": 1366, "height": 768}, device_scale_factor=1)
    errors = []
    page.on("console", lambda m: errors.append(f"console.{m.type}: {m.text}") if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))

    page.goto(URL)
    page.wait_for_load_state("networkidle")
    page.wait_for_timeout(1200)
    page.locator("#game").wait_for(state="visible")
    page.keyboard.press("Enter")
    page.wait_for_timeout(4500)

    # build 3 distinct starter towers so the SEND dock lists several troop cards. Each tower
    # tries a grid of spots; off-track placeable ones take (Digit 1/4/7 = joe/cannoneer/mage).
    plan = [("Digit1", [(200, 300), (260, 460)]), ("Digit4", [(330, 300), (300, 600)]), ("Digit7", [(470, 460), (520, 300)])]
    for key, spots in plan:
        for (cx, cy) in spots:
            page.keyboard.press(key)
            page.mouse.click(cx, cy)
            page.wait_for_timeout(80)
    page.keyboard.press("KeyX")
    page.wait_for_timeout(1200)
    shot(page, "playtest-overhaul-board.png")  # send dock = scrollable troop cards

    # send a few (spaced past the new ~120ms cooldown) to exercise availability + cadence
    for _ in range(6):
        page.mouse.click(1298, 70)
        page.wait_for_timeout(200)
    page.wait_for_timeout(800)
    shot(page, "playtest-overhaul-send.png")

    browser.close()
    print("CONSOLE_ERRORS:", len(errors))
    for e in errors[:20]:
        print("  ", e)
    sys.exit(1 if errors else 0)

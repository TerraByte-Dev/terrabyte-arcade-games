"""Browser smoke for this feedback round: upright creeps (no path rotation), the
center-seam SEND QUEUE column, cost-tied send waits + anti-spam cooldown. Boots a
lone-human match vs the warm-up bot, places towers, then builds a queue with clicks
SPACED past the cooldown (rapid clicks are now dropped). Captures screenshots and
fails on any console/page error. Server must already be running on PORT (default 3219)."""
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

    # ready up → lone human vs the warm-up bot (3-2-1 countdown)
    page.keyboard.press("Enter")
    page.wait_for_timeout(4500)

    # place a spread of towers across MY lane (left)
    for gx in (200, 320, 480, 600):
        for gy in (200, 360, 520):
            page.keyboard.press("Digit1")
            page.mouse.click(gx, gy)
            page.wait_for_timeout(40)
    page.keyboard.press("KeyX")
    page.wait_for_timeout(1500)
    shot(page, "playtest-upright-creeps.png")  # creeps should march UPRIGHT (front-facing), not rotated to the path

    # build a visible SEND QUEUE: click the first SEND tile, SPACED past the cooldown so
    # they actually enqueue (rapid clicks are dropped by the anti-spam guard now).
    for _ in range(8):
        page.mouse.click(1298, 70)
        page.wait_for_timeout(330)
    page.wait_for_timeout(200)
    shot(page, "playtest-queue-center.png")  # the center-seam queue column (front at top → back below)

    # rapid burst: most of these should be dropped by the cooldown (visual sanity only)
    for _ in range(10):
        page.mouse.click(1298, 70)
        page.wait_for_timeout(30)
    page.wait_for_timeout(2500)
    shot(page, "playtest-aim.png")

    browser.close()
    print("CONSOLE_ERRORS:", len(errors))
    for e in errors[:20]:
        print("  ", e)
    sys.exit(1 if errors else 0)

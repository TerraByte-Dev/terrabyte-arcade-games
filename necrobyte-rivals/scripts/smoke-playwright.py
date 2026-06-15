"""Browser smoke for the feedback iteration: confirms the new render code (aim
barrels, varied projectiles, translucent HP rings, upgrade descriptions, send
queue) runs without console errors, and captures screenshots. Server must already
be running on PORT (default 3217)."""
import sys, os, time
from playwright.sync_api import sync_playwright

URL = os.environ.get("URL", "http://127.0.0.1:3217/")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def shot(page, name):
    p = os.path.join(ROOT, name)
    page.screenshot(path=p)
    print("shot:", name)

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={"width": 1366, "height": 768}, device_scale_factor=1)
    errors = []
    page.on("console", lambda m: errors.append(f"console.{m.type}: {m.text}") if m.type in ("error",) else None)
    page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))

    page.goto(URL)
    page.wait_for_load_state("networkidle")
    page.wait_for_timeout(1200)

    canvas = page.locator("#game")
    canvas.wait_for(state="visible")

    # ready up → lone human starts a match vs the warm-up bot (3-2-1 countdown)
    page.keyboard.press("Enter")
    page.wait_for_timeout(4500)  # countdown + start
    shot(page, "playtest-match.png")

    # place a spread of towers across MY lane (left). Arm via Digit1 (average_joe),
    # click a grid of candidate spots; off-track ones place, the rest just toast.
    cands = []
    for gx in (200, 320, 480, 600):
        for gy in (160, 300, 460, 620):
            cands.append((gx, gy))
    for (cx, cy) in cands:
        page.keyboard.press("Digit1")
        page.mouse.click(cx, cy)
        page.wait_for_timeout(40)
    page.keyboard.press("KeyX")  # cancel any leftover placing mode
    page.wait_for_timeout(800)

    # select a placed tower to open the upgrade overlay (now shows descriptions).
    # try each candidate until the overlay (best-effort) is up; screenshot the lot.
    for (cx, cy) in cands:
        page.mouse.click(cx, cy)
        page.wait_for_timeout(30)
        # heuristic: keep the last click that landed on a tower; we can't read state,
        # so just settle on a mid-lane tower and screenshot.
    page.mouse.click(320, 300)
    page.wait_for_timeout(500)
    shot(page, "playtest-upgrade-desc.png")

    # build a send queue: spam the first SEND tile (right rail). cost 12 each, 900 cash.
    for _ in range(7):
        page.mouse.click(1298, 60)
        page.wait_for_timeout(60)
    page.wait_for_timeout(300)
    shot(page, "playtest-queue.png")

    # let it run a bit more so towers are upgraded/firing for the aim-barrel shot
    page.wait_for_timeout(2500)
    shot(page, "playtest-aim.png")

    browser.close()
    print("CONSOLE_ERRORS:", len(errors))
    for e in errors[:20]:
        print("  ", e)
    sys.exit(1 if errors else 0)

"""Smoke the new multiplayer LOBBY: boots into the browser, hosts a game by clicking a map card,
ready-up vs CPU, and verifies the flow with screenshots. Fails on console/page errors. Server on
PORT (default 3219)."""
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
    page.wait_for_timeout(1400)
    page.locator("#game").wait_for(state="visible")
    shot(page, "playtest-lobby-browser.png")  # the social menu (map picker + active games)

    # host a game: click the first MAP card in the right "NEW GAME" column
    page.mouse.click(857, 196)
    page.wait_for_timeout(900)
    shot(page, "playtest-room-ready.png")  # in-room ready screen (map name + READY + LOBBY)

    # ready up → CPU backfills → match starts
    page.keyboard.press("Enter")
    page.wait_for_timeout(4800)
    shot(page, "playtest-room-match.png")

    browser.close()
    print("CONSOLE_ERRORS:", len(errors))
    for e in errors[:20]:
        print("  ", e)
    sys.exit(1 if errors else 0)

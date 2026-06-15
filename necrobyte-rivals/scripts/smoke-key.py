"""Capture the troop-key feedback: send-dock TYPE labels + the How-to TROOP KEY.
Server must be running on PORT (default 3217)."""
import os, sys
from playwright.sync_api import sync_playwright
URL = os.environ.get("URL", "http://127.0.0.1:3217/")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
with sync_playwright() as p:
    b = p.chromium.launch(headless=True)
    page = b.new_page(viewport={"width": 1366, "height": 768}, device_scale_factor=2)
    errs = []
    page.on("console", lambda m: errs.append(f"{m.type}: {m.text}") if m.type == "error" else None)
    page.on("pageerror", lambda e: errs.append(f"pageerror: {e}"))
    page.goto(URL); page.wait_for_load_state("networkidle"); page.wait_for_timeout(1000)
    page.keyboard.press("Enter"); page.wait_for_timeout(4500)
    # build a spread so several send tiles (with TYPE labels) unlock
    for gx in (200, 320, 480, 600):
        for gy in (160, 300, 460, 620):
            page.keyboard.press("Digit1"); page.mouse.click(gx, gy); page.wait_for_timeout(30)
    # also unlock a couple non-marksmen sends for label variety (cannoneer=2, cryomancer=5...)
    for dk, gx, gy in (("Digit2", 260, 360), ("Digit3", 380, 240), ("Digit5", 520, 540)):
        page.keyboard.press(dk); page.mouse.click(gx, gy); page.wait_for_timeout(40)
    page.keyboard.press("KeyX"); page.wait_for_timeout(500)
    # full frame (shows send dock right rail with TYPE labels)
    page.screenshot(path=os.path.join(ROOT, "playtest-send-key.png"))
    # open M menu -> How to Play, capture the TROOP KEY legend
    page.keyboard.press("KeyM"); page.wait_for_timeout(300)
    page.mouse.click(683, 373); page.wait_for_timeout(400)  # "How to Play"
    page.screenshot(path=os.path.join(ROOT, "playtest-howto-key.png"),
                    clip={"x": 470, "y": 210, "width": 430, "height": 350})
    b.close()
    print("CONSOLE_ERRORS:", len(errs))
    for e in errs[:15]:
        print("  ", e)
    sys.exit(0)

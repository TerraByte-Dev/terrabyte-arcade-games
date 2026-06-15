"""Focused capture: build a DEEP visible send queue and screenshot the center-seam
column immediately. Server must be running on PORT (default 3219)."""
import os
from playwright.sync_api import sync_playwright

URL = os.environ.get("URL", "http://127.0.0.1:3219/")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={"width": 1366, "height": 768}, device_scale_factor=1)
    page.goto(URL)
    page.wait_for_load_state("networkidle")
    page.wait_for_timeout(1000)
    page.keyboard.press("Enter")
    page.wait_for_timeout(4500)
    # place average_joe across a grid; off-track spots take (we just need ONE so we own conscript)
    for gx in (200, 320, 480, 600):
        for gy in (200, 360, 520):
            page.keyboard.press("Digit1")
            page.mouse.click(gx, gy)
            page.wait_for_timeout(40)
    page.keyboard.press("KeyX")
    page.wait_for_timeout(300)
    # spam the first SEND tile near the cooldown floor → enqueues faster than cheap sends drain.
    # screenshot IMMEDIATELY after the last click (no drain wait) so the queue is at its deepest.
    for _ in range(12):
        page.mouse.click(1298, 70)
        page.wait_for_timeout(290)
    page.screenshot(path=os.path.join(ROOT, "playtest-queue-center.png"))
    print("shot: playtest-queue-center.png")
    browser.close()

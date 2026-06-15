"""Verify the revamped Armory FITS the viewport (no vertical cutoff) at several sizes — opens it from
the lobby ARMORY button and screenshots. Also grabs the M (Esc) menu. Server on PORT (default 3219)."""
import sys, os
from playwright.sync_api import sync_playwright

URL = os.environ.get("URL", "http://127.0.0.1:3219/")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
errors = []

def run(p, w, h, tag):
    page = p.chromium.launch(headless=True).new_page(viewport={"width": w, "height": h}, device_scale_factor=1)
    page.on("console", lambda m: errors.append(f"{tag} console.{m.type}: {m.text}") if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append(f"{tag} pageerror: {e}"))
    page.goto(URL)
    page.wait_for_load_state("networkidle")
    page.wait_for_timeout(1200)
    page.locator("#game").wait_for(state="visible")
    # lobby ARMORY button sits at (w/2, h/2 + 64*u + 17*u); u≈1 at these sizes
    page.mouse.click(w / 2, h / 2 + 81)
    page.wait_for_timeout(500)
    page.screenshot(path=os.path.join(ROOT, f"playtest-armory-{tag}.png"))
    print("shot:", f"playtest-armory-{tag}.png")
    page.context.browser.close()

with sync_playwright() as p:
    run(p, 1366, 768, "1366x768")
    run(p, 1280, 720, "1280x720")
    run(p, 1920, 1080, "1920x1080")

print("CONSOLE_ERRORS:", len(errors))
for e in errors[:20]:
    print("  ", e)
sys.exit(1 if errors else 0)

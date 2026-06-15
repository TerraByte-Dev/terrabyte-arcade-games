import sys
from playwright.sync_api import sync_playwright

URL = "http://localhost:3000"
errors = []

def run(p):
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={"width": 1366, "height": 768})
    page.on("console", lambda m: errors.append(f"console.{m.type}: {m.text}") if m.type in ("error",) else None)
    page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
    page.goto(URL)
    page.wait_for_load_state("networkidle")
    # lobby ready when the create button is enabled
    page.wait_for_function("() => { const b = document.getElementById('new-table-btn'); return b && !b.disabled; }", timeout=15000)

    def make_and_shot(game, container, shot):
        page.click("#new-table-btn")
        page.wait_for_selector(f'.ct-game[data-game="{game}"]', timeout=5000)
        page.click(f'.ct-game[data-game="{game}"]')
        page.click("#ct-create")
        # wait for the game body class + the UI module to build a canvas inside its container
        page.wait_for_function(
            f"() => document.body.classList.contains('game-{game}') && document.querySelector('#{container} canvas')",
            timeout=10000,
        )
        page.wait_for_timeout(900)  # let first render + any animation settle
        page.screenshot(path=shot)
        info = page.evaluate(
            f"() => {{ const c = document.querySelector('#{container} canvas'); return {{ w: c && c.width, h: c && c.height, kids: document.getElementById('{container}').childElementCount }}; }}"
        )
        print(f"{game}: container kids={info['kids']} canvas={info['w']}x{info['h']}")
        # back to lobby
        page.click("#leave-table-btn")
        page.wait_for_function("() => document.body.classList.contains('in-lobby')", timeout=8000)

    make_and_shot("chess", "chess-wrap", "playtest-chess.png")
    make_and_shot("billiards", "billiards-wrap", "playtest-billiards.png")

    browser.close()

with sync_playwright() as p:
    run(p)

if errors:
    print("\n=== CONSOLE/PAGE ERRORS ===")
    for e in errors:
        print(e)
    sys.exit(1)
print("\nSMOKE OK — no console/page errors")

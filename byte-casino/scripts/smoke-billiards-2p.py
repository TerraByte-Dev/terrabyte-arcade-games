import sys
from playwright.sync_api import sync_playwright

# Two-client billiards smoke. Drives the T8 pull-back/release gesture (the old
# POWER/SPIN sliders are gone): press near the cue ball, drag BACK (away from the
# target), release -> the shot fires FROM the pointer THROUGH the cue ball.
URL = "http://localhost:3000"
errors = []

def attach(page, who):
    page.on("console", lambda m: errors.append(f"[{who}] console.error: {m.text}") if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append(f"[{who}] pageerror: {e}"))

def lobby_ready(page):
    page.wait_for_function("() => { const b=document.getElementById('new-table-btn'); return b && !b.disabled; }", timeout=15000)

def canvas_sig(page):
    # full image bytes — sensitive to any ball moving (length-only can collide)
    return page.eval_on_selector("#billiards-wrap canvas", "c => c.toDataURL()")

def pull_back_shot(page, box):
    # cue ball sits near table x=0.26 (left side). Press near it at mid-height, then
    # drag to the FAR LEFT EDGE at the SAME height and release: the shot direction is
    # pointer->cue (straight rightward into the rack apex) at MAX power (a hard break).
    cy = box["y"] + box["h"] * 0.5
    page.mouse.move(box["x"] + box["w"] * 0.28, cy)
    page.mouse.down()
    page.mouse.move(box["x"] + 4, cy, steps=12)  # pull all the way back-left = full power
    return box["x"] + box["w"] * 0.28, cy

def run(p):
    browser = p.chromium.launch(headless=True)
    A = browser.new_context().new_page(); A.set_viewport_size({"width":1280,"height":760}); attach(A,"A")
    B = browser.new_context().new_page(); B.set_viewport_size({"width":1280,"height":760}); attach(B,"B")
    A.goto(URL); A.wait_for_load_state("networkidle"); lobby_ready(A)
    B.goto(URL); B.wait_for_load_state("networkidle"); lobby_ready(B)

    # unique table name so B joins THIS table (empty tables now persist ~30min, so the
    # lobby may carry leftovers from earlier runs — match by name, don't grab the first card).
    import time as _t
    name = f"SMOKE{int(_t.time())%100000}"
    A.click("#new-table-btn"); A.click('.ct-game[data-game="billiards"]')
    A.fill("#ct-name", name); A.click("#ct-create")
    A.wait_for_function("()=>document.body.classList.contains('game-billiards')", timeout=8000)
    B.locator(".table-card", has_text=name).get_by_role("button").first.click(timeout=8000)
    B.wait_for_function("()=>document.body.classList.contains('game-billiards')", timeout=8000)
    A.wait_for_selector("#billiards-wrap canvas", timeout=8000)
    B.wait_for_selector("#billiards-wrap canvas", timeout=8000)
    # wait for the READY countdown to elapse and A (the breaker, seat 0) to be ON its
    # shot — only then is the rack racked + cue live, so a later canvas change = a real shot.
    A.wait_for_function("()=>{const t=document.querySelector('#billiards-wrap .bil-turn');return t&&t.classList.contains('is-you');}", timeout=15000)
    A.wait_for_timeout(400)  # let the resting rack paint

    sigA0, sigB0 = canvas_sig(A), canvas_sig(B)
    box = A.eval_on_selector("#billiards-wrap canvas", "el=>{const r=el.getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height}}")
    pull_back_shot(A, box)
    A.screenshot(path="playtest-billiards-pullback.png")  # mid-pull: aim line + plunger + power meter
    A.mouse.up()  # RELEASE -> fire
    A.wait_for_timeout(700)
    A.screenshot(path="playtest-billiards-roll.png")  # mid-animation: rolling balls
    A.wait_for_timeout(3000)  # animate + settle
    B.wait_for_timeout(500)
    sigA1, sigB1 = canvas_sig(A), canvas_sig(B)
    print(f"billiards A canvas changed after shoot: {sigA0 != sigA1}")
    print(f"billiards B canvas changed (shot broadcast): {sigB0 != sigB1}")
    assert sigA0 != sigA1, "A canvas did not change after the shot"
    assert sigB0 != sigB1, "B did not receive the shot broadcast"
    A.screenshot(path="playtest-billiards-2p.png")
    browser.close()

with sync_playwright() as p:
    run(p)

real = [e for e in errors if "Unexpected token '<'" not in e and "405" not in e and "Failed to load resource" not in e]
if real:
    print("\n=== REAL ERRORS ==="); [print(e) for e in dict.fromkeys(real)]
    sys.exit(1)
print("\nBILLIARDS 2P OK (ignoring pre-existing /api local-dev noise)")

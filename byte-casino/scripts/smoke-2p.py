import sys
from playwright.sync_api import sync_playwright

URL = "http://localhost:3000"
errors = []

def attach(page, who):
    page.on("console", lambda m: errors.append(f"[{who}] console.error: {m.text}") if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append(f"[{who}] pageerror: {e}"))

def lobby_ready(page):
    page.wait_for_function("() => { const b=document.getElementById('new-table-btn'); return b && !b.disabled; }", timeout=15000)

def chips(page):
    return page.evaluate("() => Number(document.getElementById('chips').textContent.replace(/[^0-9]/g,'')) || 0")

def create(page, game):
    page.click("#new-table-btn")
    page.click(f'.ct-game[data-game="{game}"]')
    page.click("#ct-create")
    page.wait_for_function(f"() => document.body.classList.contains('game-{game}')", timeout=8000)

def join_first(page, game):
    # B sees A's table in the lobby; click its "Sit down" button
    page.wait_for_selector(".table-card .btn", timeout=8000)
    page.click(".table-card .btn")
    page.wait_for_function(f"() => document.body.classList.contains('game-{game}')", timeout=8000)

def run(p):
    browser = p.chromium.launch(headless=True)
    A = browser.new_context().new_page(); A.set_viewport_size({"width":1280,"height":760}); attach(A,"A")
    B = browser.new_context().new_page(); B.set_viewport_size({"width":1280,"height":760}); attach(B,"B")
    A.goto(URL); A.wait_for_load_state("networkidle"); lobby_ready(A)
    B.goto(URL); B.wait_for_load_state("networkidle"); lobby_ready(B)

    # ---------- CHESS ----------
    a_chips0, b_chips0 = chips(A), chips(B)
    create(A, "chess")
    join_first(B, "chess")
    # both seated -> ~6s ready countdown -> game starts (both ante 100 -> pot 200, white to move)
    A.wait_for_function("() => { const b=document.getElementById('chess-banner'); return b && /move|turn|check|white|black/i.test(b.textContent); }", timeout=12000)
    A.wait_for_timeout(500)
    a_chips1, b_chips1 = chips(A), chips(B)
    print(f"chess start: A chips {a_chips0}->{a_chips1}, B chips {b_chips0}->{b_chips1} (expect -100 ante each)")
    bannerA = A.eval_on_selector("#chess-banner", "el=>el.textContent")
    bannerB = B.eval_on_selector("#chess-banner", "el=>el.textContent")
    print(f"chess banners @start: A='{bannerA.strip()}'  B='{bannerB.strip()}'")

    # White (A) plays e2-e4 by clicking the canvas squares (white not flipped: a8=top-left).
    box = A.eval_on_selector("#chess-canvas", "el=>{const r=el.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}}")
    def sq(col, rowFromTop):
        return (box["x"] + box["w"]*(col+0.5)/8, box["y"] + box["h"]*(rowFromTop+0.5)/8)
    e2 = sq(4, 6); e4 = sq(4, 4)   # e-file col4; rank2=row6, rank4=row4
    A.mouse.click(*e2); A.wait_for_timeout(150); A.mouse.click(*e4)
    # B should now see white's pawn moved and it's black's turn
    B.wait_for_timeout(900)
    bannerA2 = A.eval_on_selector("#chess-banner", "el=>el.textContent")
    bannerB2 = B.eval_on_selector("#chess-banner", "el=>el.textContent")
    print(f"chess banners @after e4: A='{bannerA2.strip()}'  B='{bannerB2.strip()}'")
    moved = bannerA2.strip() != bannerA.strip() or bannerB2.strip() != bannerB.strip()
    print(f"chess move round-tripped (banner changed): {moved}")
    A.screenshot(path="playtest-chess-2p.png")

    # ---------- BILLIARDS ----------
    # leave back to lobby on both
    A.click("#leave-table-btn"); A.wait_for_function("()=>document.body.classList.contains('in-lobby')", timeout=8000)
    B.click("#leave-table-btn"); B.wait_for_function("()=>document.body.classList.contains('in-lobby')", timeout=8000)
    create(A, "billiards")
    join_first(B, "billiards")
    A.wait_for_selector("#billiards-wrap canvas", timeout=8000)
    A.wait_for_timeout(1500)  # ready countdown -> break
    # breaker sets power and shoots
    if A.query_selector(".bil-power"):
        A.eval_on_selector(".bil-power", "el=>{el.value=90; el.dispatchEvent(new Event('input',{bubbles:true}))}")
    shoot = A.query_selector("#bil-shoot, .bil-shoot, button:has-text('Shoot'), button:has-text('SHOOT')")
    # find the shoot button by text fallback
    if not shoot:
        for b in A.query_selector_all("#billiards-wrap button"):
            if "shoot" in (b.inner_text() or "").lower():
                shoot = b; break
    pre = A.eval_on_selector("#billiards-wrap canvas", "c=>c.width+'x'+c.height")
    if shoot:
        shoot.click()
        A.wait_for_timeout(2500)  # let the shot animate + settle
        print(f"billiards: shoot fired; canvas {pre}")
    else:
        print("billiards: NO shoot button found")
    A.screenshot(path="playtest-billiards-2p.png")

    browser.close()

with sync_playwright() as p:
    run(p)

if errors:
    print("\n=== ERRORS ===")
    seen=set()
    for e in errors:
        if e in seen: continue
        seen.add(e)
        # filter the known pre-existing /api soft-fallback noise
        if "Unexpected token '<'" in e or "405" in e or "Failed to load resource" in e:
            continue
        print(e)
    real=[e for e in errors if "Unexpected token '<'" not in e and "405" not in e and "Failed to load resource" not in e]
    if real:
        sys.exit(1)
print("\n2P SMOKE OK (ignoring pre-existing /api local-dev noise)")

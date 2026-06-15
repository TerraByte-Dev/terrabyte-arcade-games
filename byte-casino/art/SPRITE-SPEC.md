# Byte Casino — Sprite Spec

The **forge-facing source of truth** for every sprite the game can load. Byte
Casino renders 100% procedurally today (a canvas blackjack felt + DOM chrome for
Uno/Craps/lobby); **every** element below has a hand-drawn fallback, so with zero
PNGs the game looks exactly as it does now. Drop a PNG into `art/sprites/<file>`
and the matching element upgrades on the next reload — **no code change, no
rebuild** (the dev server serves the folder live). No visual regression at any
point.

Sprites are **generated externally** (the Codex sprite forge / `gpt-image`) from
this spec and the catalog in **`ITEM-LIST.md`**, then dropped in **by filename**.

## Where this lives (for the forge)

- **Repo:** `TerraByte-Dev/terrabyte-arcade-games` (this repo, the `byte-casino/` folder).
  Every path below is relative to that folder.
- **Generate into:** `art/sprites/<file>` — the `file` column of the tables below
  (e.g. `art/sprites/card-back.png`, `art/sprites/dealer-idle.png`, the 52 faces go
  in `art/sprites/cards/`). That's the only place to drop files.
- **No code edits to add a Wired key:** the loader requests it lazily and blits it
  the moment it loads. (Wiring a *Catalogued* element is a tiny code change — noted
  inline per row.)

## Pipeline (how drop-in works on a no-build static server)

- The server (`server.js`) serves `art/sprites/` at **`/sprites/<file>`** (a small
  dedicated route with a path-traversal guard — it does **not** widen the
  `public/` root). The `Dockerfile` `COPY art ./art`s the folder, so dropped PNGs
  ship in the image; `.dockerignore` keeps only `playtest-*.png` out, so
  `art/sprites/**.png` are included.
- The in-code manifest + loader is **`public/sprites.js`** — it mirrors the tables
  below: `SPRITE_MANIFEST[key] = { file, w, h }`. Loading is **lazy**: an `Image`
  is requested the first time a key is actually drawn, so the 52 card faces cost
  nothing until they appear. A 404 (no PNG yet) simply leaves the key "not ready"
  → the primitive draws.
- **Canvas** (blackjack felt) repaints every frame, so a freshly-loaded sprite
  appears automatically. **DOM** views (Uno/Craps/lobby) repaint on server
  messages; the loader fires an `onReady` callback that re-renders the current view
  so art that lands at boot shows without waiting for the next message.
- **All sprites: transparent PNG (RGBA), trimmed to the bounding box.** Author at
  the native `w`×`h` listed; the renderer scales to fit (smooth filtering — author
  clean soft shapes, not hinted pixels).

## Global style notes — "Cozy Felt Den"

- **Fiction:** a warm, late-night friends' casino — green felt, brass/gold trim,
  soft lamplight. Tasteful and inviting, not a garish Vegas neon strip. No real
  money; the currency is **CYCLES**. Think a handsome home poker room rendered in
  soft vector/clay shapes with gentle shadows.
- **Palette** (match the CSS in `public/style.css` so art sits in the scene):
  felt green `#1c5440`→`#143a2e`→`#0c241c`, gold `#e7c66b` / dim gold `#b9974a`,
  ink/cream `#f4efe2`, panel `#0a1611`. **Chip denominations** (keep these so a
  stack reads at a glance): **5** red `#d24b4b`, **25** green `#3aa564`, **100**
  charcoal `#2b2f36`, **500** purple `#8156c9` (the 2.5k tray chip is gold — not a
  felt sprite). Card faces: cream `#f7f4ec` stock, red suits `#c0392b`, black suits
  `#1c2530`.
- **Readability first.** Cards, chips, and dice must read instantly at table scale.
  Card faces especially: big corner index (rank + suit) so the value is legible
  even when overlapped in a hand (cards overlap by ~26px).

---

## Wired today (drop the PNG → it appears)

Every row below is loaded by `public/sprites.js` right now; drop the PNG in and it
renders. Until then the listed primitive draws.

### Blackjack felt (canvas)

| key | file | size (px) | render → primitive fallback |
|---|---|---|---|
| `felt-bg` | `felt-bg.png` | 1280×800 | Full-bleed table backdrop drawn under everything → the page's radial-green CSS gradient shows through (canvas paints nothing). Author a felt table surface with a soft gold-arc betting line; keep the center/lower-center calm (cards + chips + name plates land there). |
| `card-back` | `card-back.png` | 140×196 | Every face-down card (player/dealer hole, deal-in slide) → procedural navy gradient with a gold dot-grid + gold border. Author rounded corners on transparent (corners are not clipped for you). |
| `card-<RANK><SUIT>` | `cards/card-<RANK><SUIT>.png` | 140×196 | A specific face, e.g. `cards/card-AS.png`, `cards/card-10H.png`, `cards/card-KD.png` → procedural cream card with a corner index + a big center suit glyph. **52 keys**, ranks `A 2 3 4 5 6 7 8 9 10 J Q K`, suits `S H D C`. Drop **any subset** — un-generated ranks keep drawing procedurally, so a full bespoke deck is optional. |
| `chip-5` `chip-25` `chip-100` `chip-500` | `chip-<n>.png` | 96×96 | The bet stack on the felt (engine stacks these by denomination, ≤8 high) → flat colored ellipses. Author a 3/4 casino chip (edge stripes, denom in the center) on the denomination color above. |
| `dealer` | `dealer-idle.png` | 300×340 | The reactive dealer, drawn **behind** the dealer's cards at top-center (cards + total badge draw on top, like a dealer standing at the table). → nothing (no dealer today). **Safe zone:** keep the head/face in the **top ~55%**; the lower body sits behind the dealer's hand and the "stands on soft 17" arc text. A friendly Byte croupier in a vest + bowtie. |
| `dealer-win` | `dealer-win.png` | 300×340 | Shown at settle when the **local player wins** the hand (a good-natured "nice hand" reaction) → falls back to `dealer`, then nothing. |
| `dealer-lose` | `dealer-lose.png` | 300×340 | Shown at settle when the **local player loses** (the house collects — a sly grin / tip of the visor) → falls back to `dealer`. |
| `dealer-blackjack` | `dealer-blackjack.png` | 300×340 | Shown when the **local player hits a natural blackjack** (celebratory / impressed) → falls back to `dealer`. |
| `dealer-<N>-<emotion>` | `dealer-<N>-<emotion>.png` | 360×420 | The craps dealer **roster** — 5 photoreal hostesses (`N` = 1-5), each with emotion states. A girl is picked per session (`crapsDealerGirl`, persisted) and her face reacts to the roll. The window is a 240×280 portrait (cover, anchored top) showing her **belly-up**. Falls back to her `-idle`, then a striped placeholder. **Emotions** (`<emotion>` ∈ idle, cheer, aww, point, wow, wink) — keep each girl identical girl-to-girl, change ONLY the expression/pose; same outfit, framing, lighting. The 5 idles (`dealer-1-idle`…`dealer-5-idle`) are forged; the other emotions per girl come from ITEM-LIST §dealer-emotions. |

### Craps (DOM)

| key | file | size (px) | render → primitive fallback |
|---|---|---|---|
| `die-1` … `die-6` | `die-<n>.png` | 96×96 | The two thrown dice (they tumble on a fresh roll) → Unicode pip glyphs `⚀⚁⚂⚃⚄⚅` on a cream rounded square. Author a single white casino die showing **n** pips, square, slight bevel/shadow, transparent corners. |

### Uno (DOM)

| key | file | size (px) | render → primitive fallback |
|---|---|---|---|
| `uno-back` | `uno-back.png` | 156×224 | The draw pile (`#uno-deck`) + every face-down card (opponents' hands) → a navy gradient tile / the word "UNO". Author the classic black card with a red oval + "UNO" wordmark, rounded corners on transparent. |

### Billiards (canvas)

The billiards table renders 100% procedurally (glossy canvas balls + a CSS-green
felt bed; rails and pockets are drawn by code). These keys are **wired in code
already** (`billiards-ui.js` `drawBall` checks `ball-cue` / `ball-<id>`, `paint`
checks `billiards-felt`) — drop the PNG and it appears, nothing else regresses.

| key | file | size (px) | render → primitive fallback |
|---|---|---|---|
| `ball-cue` | `ball-cue.png` | 128×128 | The cue ball (drawn at 2·`ballR`, so author **square**) → procedural ivory sphere with a glossy highlight. Author an **ivory/white** phenolic ball, top-down, strong specular highlight; an optional single small red dot is fine. **Transparent bg, trimmed square** (the ball is a circle in the square). |
| `ball-1` … `ball-15` | `ball-<n>.png` | 128×128 | The numbered object balls (drawn at 2·`ballR`, **square**) → procedural sphere (solids fill, stripes = white with a colored equatorial band) + center number. **15 keys.** Colors match `BALL_COLORS` in `billiards-ui.js`: **1** yellow `#f6c500`, **2** blue `#1b4fd6`, **3** red `#e2402b`, **4** purple `#5b2a86`, **5** orange `#e07b1f`, **6** green `#1f7a44`, **7** maroon `#7a2230`, **8** black `#141414`; **9-15** repeat 1-7's colors as **stripes** (9 yellow … 15 maroon). Solids 1-7 + the 8 = solid-colored ball with a **white circle** holding a **bold black number**; stripes 9-15 = white ball with a **colored equatorial band** + white circle + number. Top-down, glossy specular highlight that still reads as the ball rotates. Numbers are **plain digits — no emojis**. Drop **any subset** (un-generated balls keep drawing procedurally). |
| `billiards-felt` | `billiards-felt.png` | 800×400 | The cloth bed drawn across the table interior (2:1) → the CSS/`FELT` radial green. Author a **seamless top-down green billiard cloth** — just the nap/texture, **NO rails and NO pockets baked in** (code draws rails + pockets on top), even lighting, a subtle directional nap. 2:1 landscape. |

### Shared chrome + lobby tiles + table textures (DOM)

| key | file | size (px) | render → primitive fallback |
|---|---|---|---|
| `cycles-token` | `cycles-token.png` | 64×64 | The coin drawn before **every** Bytecoins balance (lobby + table bankroll pills) → the `◉` glyph in gold. A small brass/gold arcade token with a glowing center mark — the Byte Casino currency (now "Bytecoins"). |
| `lender-devil` | `lender-devil.png` | 1024×1024 | **The Greedy Byte** loan-shark mascot on the FREE MONEY "loan" tier (shown ~168px). A cute red imp with horns + tail, a sly greedy grin, a fat money bag of gold coins, a tiny pitchfork, a green casino visor + gold chain. **Transparent background (PNG avatar — no scene, no ground shadow).** |
| `icon-freemoney` | `icon-freemoney.png` | 1024×1024 | The **FREE MONEY** title + button icon (the user hates emojis). A glossy fanned bundle of green-and-gold banknotes with a few stacked gold coins + a small sparkle. Warm clay/vector toy style. **Transparent bg, no text on the bills.** |
| `icon-sudoku` | `icon-sudoku.png` | 1024×1024 | The **Sudoku** reward-card icon. A small tilted 9-cell (3×3) number grid on cream paper with a few gold digits + a short yellow pencil. Warm gold/cream, clay/vector. **Transparent bg.** |
| `icon-hall` | `icon-hall.png` | 1024×1024 | The **Hall of Debt** header icon. A glossy golden trophy cup overflowing with gold coins + a small dark-red ribbon. Warm clay/vector. **Transparent bg, no text.** |
| `tile-blackjack` | `tile-blackjack.png` | 256×256 | Lobby section icon + the create-table dialog button (replaces the `🂡` emoji via the `.gicon` span). A glossy blackjack motif (A♠ + felt). |
| `tile-uno` | `tile-uno.png` | 256×256 | Uno section + dialog icon (`🃏`). A fanned Uno spread. |
| `tile-craps` | `tile-craps.png` | 256×256 | Craps section + dialog icon (`🎲`). A pair of tumbling dice. |
| `tile-chess` | `tile-chess.png` | 256×256 | The "Coming soon" chess tile (`♟` in `.soon-icon`). A knight on a board. |
| `tile-billiards` | `tile-billiards.png` | 256×256 | The "Coming soon" Billiards tile (`🎱`). A racked 8-ball / cue motif. *(emoji fallback — not generated yet.)* |
| `craps-felt` | `craps-felt.png` | 820×520 | Textured felt behind the craps bet layout (`#craps-felt`) → the CSS radial green. The **bet lineup itself is CSS** (place boxes / COME / FIELD / PASS-line band / center prop box) — never sprite the zones. |

---

## Catalogued (optional — drop the PNG *and* do the one-line wire)

These render procedurally today and look fine; sprite-izing them is optional.

| key | file | size (px) | notes + how to wire |
|---|---|---|---|
| `cards/card-<RANK><SUIT>` | `cards/*.png` | 140×196 | **Wired in code already** for the canvas (drop any subset of the 52, they appear) — listed here as "optional content," not a code change. The procedural faces are clean, so a bespoke deck is a nice-to-have. |
| `uno-color-<COLOR>` / faces | `uno/uno-<…>.png` | 156×224 | Bespoke Uno number/action faces (today CSS-colored DOM with a glyph). Lower priority — the CSS cards already read well. Wire = blit in `unoCardEl`. |

---

## Never sprites (drawn procedurally — do NOT generate art)

The bet/turn timer ring, the status + results banners, the basic-strategy hint
bar, the bet chips **tray** buttons (the round dashed `.chip` controls — CSS, not
the felt stack), the spin-reward wheels (conic-gradient) + their pointer, the
sudoku grid, the M-menu + all dialogs/panels, the **entire craps bet menu** (the
`.cbet` buttons — pass/come/place/big/props/C&E/hardways/fire — plus their stake
pills, the traveling come-point badges, the fire-progress pips, and other
players' mini-chip dots), the seat name plates + total badges, the table-browser
cards, and the page background gradient. These are gameplay/UI feedback, not art.

> Keep this file in lockstep with `public/sprites.js` (the manifest) and
> `ITEM-LIST.md` (the prose catalog): a row moves from **Catalogued** to **Wired
> today** the moment its loader entry + render branch land.

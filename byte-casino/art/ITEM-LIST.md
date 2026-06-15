# Byte Casino — Art Catalog (generate checklist)

The prose companion to `SPRITE-SPEC.md` (the table/sizes) and `public/sprites.js`
(the manifest). This is the **generate-now checklist** with per-asset art
direction. Tick `[x]` as each PNG lands in `art/sprites/`. Style throughout =
**"Cozy Felt Den"** (see SPRITE-SPEC global notes): warm green felt, brass/gold
trim, soft lamplight, clean soft shapes, transparent PNG trimmed to the bbox.

Every asset has a procedural fallback, so generate in **any order** — drop one in
and it appears, nothing else regresses.

## Priority 1 — the hero of the felt (biggest visual lift)

- [x] **`card-back.png`** (140×196) — the shared card back. Navy/forest field, a
  centered gold byte/casino monogram, thin gold border, rounded corners on
  transparent. Used for every face-down card and the deal-in slide.
- [x] **`felt-bg.png`** (1280×800) — the full table surface behind everything.
  Deep felt green with a vignette + a soft gold dealer-arc betting line up top.
  Keep the center and lower-center quiet — cards, the chip stacks, and name plates
  render there.
- [x] **`chip-5/25/100/500.png`** (96×96 each) — 3/4 casino chips, edge dashes +
  a center denom. Colors locked to the readout: 5 = red `#d24b4b`, 25 = green
  `#3aa564`, 100 = charcoal `#2b2f36`, 500 = purple `#8156c9`.
- [x] **dealer set** (300×340 each) — `dealer-idle.png` (calm, dealing stance),
  `dealer-win.png` (player won — warm "nice hand"), `dealer-lose.png` (house
  collects — sly grin / visor tip), `dealer-blackjack.png` (player natural —
  delighted/impressed). A friendly **Byte croupier**: vest + bowtie, expressive
  face. **Head/face in the top ~55%** (the dealer's cards + total badge overlay the
  lower half). Consistent character + framing across all four so they swap cleanly.

## Priority 2 — dice + currency (quick wins on the other tables)

- [x] **`die-1.png` … `die-6.png`** (96×96 each) — one white casino die per face,
  **n** pips, square with a slight bevel + soft drop shadow, transparent corners.
  Keep all six visually identical except the pip count.
- [x] **`cycles-token.png`** (64×64) — the CYCLES coin shown before every balance.
  Brass/gold token, beveled rim, a glowing center mark (a stylized "©"/byte). Reads
  at 18px tall, so keep it bold and simple.
- [x] **`uno-back.png`** (156×224) — classic Uno back: black card, red center oval,
  white "UNO" wordmark at an angle, rounded corners on transparent.

## Priority 3 — a bespoke deck (optional, 52 files)

Only if you want hand-styled card faces instead of the (clean, readable)
procedural ones. Drop **any subset** — un-generated cards keep drawing
procedurally, so you can do just the face cards, just one suit, etc.

- [x] **`cards/card-<RANK><SUIT>.png`** (140×196 each) — ranks `A 2 3 4 5 6 7 8 9
  10 J Q K`, suits `S H D C` (52 total, e.g. `cards/card-AS.png`,
  `cards/card-10H.png`, `cards/card-QC.png`). Cream `#f7f4ec` stock, **big corner
  index** (rank + pip, top-left) so it's legible when hands overlap, classic center
  pips / court-card art. Red suits `#c0392b`, black `#1c2530`.

## Priority 4 — lobby tiles + table textures (now WIRED in code)

These are wired — drop the PNG and it appears (lobby section icons, create-table
dialog buttons, the chess soon-tile, and the craps felt).

- [x] **`tile-blackjack.png` / `tile-uno.png` / `tile-craps.png` / `tile-chess.png`**
  (256×256) — lobby game-section icons (replace the `🂡 🃏 🎲 ♟` emoji). Glossy,
  cohesive set: A♠ on felt / fanned Uno cards / tumbling dice / a knight.
- [x] **`craps-felt.png`** (820×520) — textured felt behind the craps bet layout
  (replaces the CSS radial green).

## Priority 5 — UI icons that REPLACE EMOJIS (forge these next)

The user hates emojis; these sprite slots are wired (`data-icon="<key>"`) and stay
**hidden until forged**, so the UI is emoji-free in the meantime. All are **PNG
avatars: fully transparent background, no scene, no ground shadow.** Style = the
warm clay/vector "Cozy Felt Den" toy look. Forge at **1024×1024** (they render small).
Copy the prompts straight into codex:

- [x] **`lender-devil.png`** — *"The Greedy Byte, a cute but devilish cartoon
  loan-shark mascot: a small chubby red imp with little black horns and a pointed
  tail, a sly greedy grin with a gold tooth, glowing yellow eyes, holding a fat money
  bag overflowing with gold coins and a tiny pitchfork, wearing a green casino visor
  and a thin gold chain. Soft rounded clay/vector toy style, warm rim light, centered
  full-body, fully transparent background, no ground shadow."* (placeholder forged
  already; regenerate via codex to match the set.)
- [x] **`icon-freemoney.png`** — *"A glossy clay/vector icon of free money: a fanned
  bundle of green-and-gold banknotes with a few stacked shiny gold coins and a small
  sparkle. Warm soft shading, bold rounded toy shapes, centered, fully transparent
  background, no text on the bills."*
- [x] **`icon-sudoku.png`** — *"A glossy clay/vector icon of a sudoku puzzle: a small
  tilted 9-cell (3×3) number grid on cream paper with a few gold digits filled in and
  a short yellow pencil resting across a corner. Warm gold-and-cream palette, soft
  shading, centered, fully transparent background."*
- [x] **`icon-hall.png`** — *"A glossy clay/vector icon of a golden trophy cup
  overflowing with gold coins, with a small dark-red ribbon on the base. Warm soft
  shading, bold rounded toy shapes, centered, fully transparent background, no text."*
- [x] **`tile-billiards.png`** (256-ish, square) — *"A glossy square app-tile icon of
  billiards: a shiny black 8-ball with a white circle and number 8, crossed wooden
  pool cues behind it, on a small patch of green felt. Warm soft shading, bold rounded
  clay/vector toy shapes, square, fully transparent background."* (the lobby "Billiards
  — Coming soon" tile; cohesive with the other `tile-*`.)
### §dealer-emotions — the 5-girl craps dealer roster (PHOTOREAL, emotion sets)

PHOTOREAL exception (NOT clay/vector). 5 hostesses are forged as **`dealer-1-idle.png` …
`dealer-5-idle.png`** (the base look of each girl — belly-up, black dealer vest + white shirt
+ slim bow tie, warm casino lighting, ultra-detailed, transparent bg, shown ~240×280 in the
window). The renderer picks one girl per session and swaps her face to match the roll.

**For EACH girl (1-5), make these 5 emotion variants from HER base** (image-to-image, or
"the SAME woman — identical face, hair, outfit, framing, lighting — change ONLY the
expression & pose"). Save as `dealer-<N>-<emotion>.png` so they swap cleanly:
- [x] **`-cheer`** *(player wins / point made)* — *"beaming, delighted celebration: a bright
  open smile, eyes lit up, a little fist-pump or clap, joyful 'you win!' energy."*
- [x] **`-aww`** *(seven-out / craps — you lost)* — *"a cute sympathetic pout: playful soft
  frown, a small shrug, teasing-but-kind 'aww, seven out' face."*
- [x] **`-point`** *(a point is set)* — *"focused and encouraging: a confident half-smile,
  gesturing/pointing toward the table as if calling 'mark it up!'."*
- [x] **`-wow`** *(a big / no-decision roll)* — *"wide-eyed surprised excitement: 'oooh!'
  raised eyebrows, a hand near her mouth, delighted-shocked."*
- [x] **`-wink`** *(charm)* — *"a flirty, charming wink: one eye closed, a sly playful grin,
  confident and cute."*

## Priority 6 — Uno polish + the next games (Chess + Billiards prep)

**Uno** plays fully procedurally today (clean coloured cards). The biggest lift = the
action-card symbols as crisp icon sprites (NOT yet wired — these are art-direction; ping
me to add the `data-icon` slots when you want them). Style = the clay/vector "Cozy Felt
Den", transparent, centered:
- [x] **`uno-skip.png`** — a bold "no entry" / circle-slash symbol.
- [x] **`uno-reverse.png`** — two curved arrows chasing each other in a loop.
- [x] **`uno-draw2.png`** — two overlapping mini cards with a small "+2".
- [x] **`uno-wild.png`** — a four-colour (R/Y/G/B) pinwheel / paint-splash disc.
- [x] **`uno-wild4.png`** — the four-colour disc with a small "+4".
  *(Opponent face-down hands are now CSS mini-cards — no sprite needed. The draw-pile
  back is the existing `uno-back.png`.)*

**Chess** (coming): once the board ships I'll wire slots, but generate-ahead if you like —
12 pieces, top-down or 3/4 view, two sets that read at ~64px on a board square:
- [ ] **`chess-w-{king,queen,rook,bishop,knight,pawn}.png`** + **`chess-b-*.png`** (12 total).
  Warm ivory vs dark-walnut clay/vector pieces, transparent, centered, subtle base shadow OK.

**Billiards** (now WIRED in code — `billiards-ui.js` blits these the moment they drop in;
glossy procedural balls + CSS-green felt are the fallback, so generate in any order). All
balls are **top-down, square (drawn at 2·ballR), transparent bg, trimmed**, with a strong
specular highlight that still reads as the ball rotates. Numbers are **plain digits — NO
emojis**. Colors are locked to `BALL_COLORS` in `billiards-ui.js`:

- [ ] **`ball-cue.png`** (128×128) — the **cue ball**: an ivory/white phenolic sphere, glossy
  specular highlight, optional single small red dot. Top-down, transparent bg.
- [ ] **`ball-1.png` … `ball-7.png`** + **`ball-8.png`** (128×128 each) — **solids**: a
  solid-colored glossy ball with a **white circle** holding a **bold black number**. Colors:
  **1** yellow `#f6c500`, **2** blue `#1b4fd6`, **3** red `#e2402b`, **4** purple `#5b2a86`,
  **5** orange `#e07b1f`, **6** green `#1f7a44`, **7** maroon `#7a2230`, **8** black `#141414`.
- [ ] **`ball-9.png` … `ball-15.png`** (128×128 each) — **stripes**: a **white** ball with a
  **colored equatorial band** + a white circle + bold number. Bands repeat 1-7's colors:
  **9** yellow, **10** blue, **11** red, **12** purple, **13** orange, **14** green, **15** maroon.
- [ ] **`billiards-felt.png`** (800×400) — a **seamless top-down green billiard cloth bed**:
  just the nap/texture, **NO rails and NO pockets baked in** (code draws those on top), even
  lighting, subtle directional nap, 2:1 landscape.

---

### Drop-in recipe (per asset)

1. Generate the PNG at the listed native size, transparent bg, trimmed.
2. Save it to `art/sprites/<file>` (card faces → `art/sprites/cards/`).
3. Reload the game (dev) — it appears. To ship: rebuild the container so the
   `art/` copy syncs into the image.
4. If it's a **Catalogued** asset, also do the one-line wire noted in SPRITE-SPEC.

> Keep this list, `SPRITE-SPEC.md`, and `public/sprites.js` in lockstep.

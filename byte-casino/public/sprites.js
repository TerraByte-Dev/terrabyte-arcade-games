/**
 * Byte Casino — drop-in sprite loader (the art pipeline).
 *
 * The game renders 100% procedurally (canvas felt + DOM chrome); every visible
 * element has a hand-drawn fallback. This module lets the owner *enrich* that by
 * dropping a PNG into `art/sprites/<file>` (served at `/sprites/<file>`): the
 * matching key flips to `hasSprite(key) === true` on the next load and the
 * renderer blits the image instead of its primitive. No code change to add art.
 *
 * Forge-facing source of truth for keys + sizes: `art/SPRITE-SPEC.md`
 * (catalog/prose: `art/ITEM-LIST.md`). Keep this manifest in lockstep with them.
 *
 * IMPORTANT: this file is ALSO imported by the Node tests, so the top level must
 * stay DOM-free. Everything that touches `Image`/`document` lives inside a
 * function and is guarded by `typeof Image === "undefined"` (the no-DOM case).
 * Loading is lazy: an Image is only requested the first time a key is drawn, so
 * the 52 card faces (most of which may never be generated) cost nothing until
 * they appear on the felt.
 */

/** key → { file (path under /sprites/), w, h (native px, for aspect) }. */
export const SPRITE_MANIFEST = {
  // ---- blackjack felt (canvas) ----
  "felt-bg": { file: "felt-bg.png", w: 1280, h: 800 }, // full-bleed table backdrop, drawn under everything
  "card-back": { file: "card-back.png", w: 140, h: 196 }, // the shared card back (face-down cards + dealer hole)

  // chips on the felt (the bet stack the engine builds from these denominations)
  "chip-5": { file: "chip-5.png", w: 96, h: 96 },
  "chip-25": { file: "chip-25.png", w: 96, h: 96 },
  "chip-100": { file: "chip-100.png", w: 96, h: 96 },
  "chip-500": { file: "chip-500.png", w: 96, h: 96 },
  "chip-1000": { file: "chip-1000.png", w: 96, h: 96 },
  "chip-5000": { file: "chip-5000.png", w: 96, h: 96 },
  "chip-25000": { file: "chip-25000.png", w: 96, h: 96 },
  "chip-100000": { file: "chip-100000.png", w: 96, h: 96 },

  // the dealer character (the "reactive dealer" feature) — drawn behind the
  // dealer's cards at top-center; reaction picked per the LOCAL player's result.
  dealer: { file: "dealer-idle.png", w: 300, h: 340 }, // idle / default + fallback for every reaction
  "dealer-win": { file: "dealer-win.png", w: 300, h: 340 }, // you won the hand
  "dealer-lose": { file: "dealer-lose.png", w: 300, h: 340 }, // you lost the hand
  "dealer-blackjack": { file: "dealer-blackjack.png", w: 300, h: 340 }, // you hit a natural blackjack
  // craps dealer roster — 5 photoreal hostesses × emotion states, generated below

  // ---- craps (DOM) ----
  "die-1": { file: "die-1.png", w: 96, h: 96 },
  "die-2": { file: "die-2.png", w: 96, h: 96 },
  "die-3": { file: "die-3.png", w: 96, h: 96 },
  "die-4": { file: "die-4.png", w: 96, h: 96 },
  "die-5": { file: "die-5.png", w: 96, h: 96 },
  "die-6": { file: "die-6.png", w: 96, h: 96 },

  // ---- uno (DOM) ----
  "uno-back": { file: "uno-back.png", w: 156, h: 224 }, // draw pile + face-down hands
  // Uno action-card icons (replace the Unicode symbols on the card faces)
  "uno-skip": { file: "uno-skip.png", w: 256, h: 256 },
  "uno-reverse": { file: "uno-reverse.png", w: 256, h: 256 },
  "uno-draw2": { file: "uno-draw2.png", w: 256, h: 256 },
  "uno-wild": { file: "uno-wild.png", w: 256, h: 256 },
  "uno-wild4": { file: "uno-wild4.png", w: 256, h: 256 },

  // ---- shared chrome (DOM) ----
  "cycles-token": { file: "cycles-token.png", w: 64, h: 64 }, // the ◉ next to every Bytecoins balance
  "lender-devil": { file: "lender-devil.png", w: 256, h: 256 }, // the Greedy Byte (FREE MONEY loan tier)
  // UI icon slots (data-icon = manifest key; the loader serves /sprites/<key>.png).
  // The user hates emojis — these replace them; the slot is hidden until forged.
  "icon-freemoney": { file: "icon-freemoney.png", w: 256, h: 256 }, // FREE MONEY title + button
  "icon-sudoku": { file: "icon-sudoku.png", w: 256, h: 256 }, // the Sudoku reward card
  "icon-hall": { file: "icon-hall.png", w: 256, h: 256 }, // the Hall of Debt header

  // ---- lobby tiles + table textures (DOM) ----
  "tile-blackjack": { file: "tile-blackjack.png", w: 256, h: 256 }, // lobby section icon (replaces 🂡)
  "tile-uno": { file: "tile-uno.png", w: 256, h: 256 }, // replaces 🃏
  "tile-craps": { file: "tile-craps.png", w: 256, h: 256 }, // replaces 🎲
  "tile-chess": { file: "tile-chess.png", w: 256, h: 256 }, // the "Coming soon" tile (replaces ♟)
  "tile-billiards": { file: "tile-billiards.png", w: 256, h: 256 }, // the Billiards "Coming soon" tile (replaces 🎱)
  "craps-felt": { file: "craps-felt.png", w: 820, h: 520 }, // textured felt behind the craps bet layout

  // ---- billiards (canvas) ----
  // The pool balls (square, blitted at 2*ballR by billiards-ui.js `drawBall`):
  // "ball-cue" = the cue ball; "ball-1".."ball-15" = the numbered object balls.
  // Each lights up the moment its PNG drops in (procedural glossy fallback exists).
  "ball-cue": { file: "ball-cue.png", w: 128, h: 128 }, // the white/ivory cue ball
  // numbered object balls generated just below this object (ball-1 .. ball-15)
  "billiards-felt": { file: "billiards-felt.png", w: 800, h: 400 }, // top-down cloth bed (rails/pockets drawn on top by code)
};

/** The 52 playing-card ranks/suits. Face keys are `card-<RANK><SUIT>`, e.g.
 *  `card-AS`, `card-10H`, `card-KD` (match the server's `card.r` + `card.s`). */
export const CARD_RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
export const CARD_SUITS = ["S", "H", "D", "C"];
for (const s of CARD_SUITS) {
  for (const r of CARD_RANKS) {
    SPRITE_MANIFEST[`card-${r}${s}`] = { file: `cards/card-${r}${s}.png`, w: 140, h: 196 };
  }
}

/** The craps dealer roster: 5 photoreal hostesses, each with emotion states. A girl is
 *  picked per session; the renderer shows `dealer-<N>-<emotion>` and falls back to her
 *  `-idle` (then a striped placeholder) until each emotion variant is forged. */
export const DEALER_GIRLS = 5;
export const DEALER_EMOTIONS = ["idle", "cheer", "aww", "point", "wow", "wink"];
for (let n = 1; n <= DEALER_GIRLS; n++) {
  for (const e of DEALER_EMOTIONS) {
    SPRITE_MANIFEST[`dealer-${n}-${e}`] = { file: `dealer-${n}-${e}.png`, w: 360, h: 420 };
  }
}

/** The 15 numbered pool balls: `ball-1` (solids 1-7), `ball-8` (the black eight),
 *  `ball-9`..`ball-15` (stripes). Key matches billiards-ui.js `drawBall` (`ball-<id>`);
 *  colors per its `BALL_COLORS`. Square, drawn at 2*ballR. Drop any subset. */
export const POOL_BALLS = 15;
for (let n = 1; n <= POOL_BALLS; n++) {
  SPRITE_MANIFEST[`ball-${n}`] = { file: `ball-${n}.png`, w: 128, h: 128 };
}

// ---------------------------------------------------------------------------
// loader (browser only — guarded so node test imports are inert)
// ---------------------------------------------------------------------------
const _img = new Map(); // key -> HTMLImageElement (once requested)
const _ready = new Set(); // keys whose PNG has finished loading
let _onReady = null; // fired after each successful load (re-render DOM views)

/** Lazily request a key's Image the first time it's needed. */
function ensure(key) {
  if (_img.has(key) || typeof Image === "undefined") return;
  const m = SPRITE_MANIFEST[key];
  if (!m) return;
  const im = new Image();
  im.addEventListener("load", () => {
    _ready.add(key);
    if (_onReady) _onReady(key);
  });
  // a 404 (no PNG yet) just leaves the key out of _ready → primitive fallback.
  im.src = `/sprites/${m.file}`;
  _img.set(key, im);
}

/** Register a callback fired whenever a sprite finishes loading (so DOM views,
 *  which only repaint on state messages, can repaint when art lands at boot). */
export function loadSprites(onReady) {
  if (onReady) _onReady = onReady;
}

/** True once `key`'s PNG has loaded (requests it lazily on first call). */
export function hasSprite(key) {
  ensure(key);
  return _ready.has(key);
}

/** The loaded HTMLImageElement for `key`, or undefined. */
export function sprite(key) {
  ensure(key);
  return _img.get(key);
}

/** `{ w, h }` native size for `key`, or null if unknown. */
export function spriteSize(key) {
  return SPRITE_MANIFEST[key] || null;
}

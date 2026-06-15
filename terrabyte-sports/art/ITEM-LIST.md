# Terrabyte Sports — Asset List (sprite source)

Running catalog of every sprite-able element in the game with a one-line
description, so we can batch-generate art in one pass (see `SPRITE-SPEC.md` for
the style + pipeline — drop PNGs into `art/sprites/` by filename, the loader
falls back to the current Phaser primitive). All sprites: transparent bg, soft
**Sunday Plastic** toy look (warm, rounded, no hard outlines), palette matched to
`main.ts`.

**Status legend:** ✅ **wired** = in `src/sprite-manifest.ts`, drop the PNG and it
appears · 🗂 **catalogued** = drawn procedurally for now; sprite-ize during the
overhaul (drop PNG → add a manifest row → branch the `main.ts` draw).

> The `size` columns below are the on-screen FOOTPRINT reference. The actual PNGs +
> manifest `w`/`h` are authored larger for crisp downscaling — see the **manifest-dims
> rule** in `SPRITE-SPEC.md`. All current art was forged with `gpt-image-2`
> (pipeline + prompts: `art/_gen/PROMPTS.md`).

## Actors — the Bytes

Little molded-plastic people. **Author neutral / near-white** — the engine tints
each by its team color (`#ff6b5e` · `#3fa9f5` · `#ffc542` · `#37d69e`). Anchor
**feet** (bottom-center). One sprite per role covers all four seats.

| key | file | size | status | description |
|---|---|---|---|---|
| `byte-batter` | `sprites/byte-batter.png` | 40×56 | ✅ | Side-on at the plate, loaded to swing. Body+head only — the bat is a separate procedural swing-arc drawn over it. |
| `byte-pitcher` | `sprites/byte-pitcher.png` | 40×56 | ✅ | On the mound mid-throw; the engine lunges its position on release. |
| `byte-fielder` | `sprites/byte-fielder.png` | 44×56 | ✅ | Outfielder with glove (build the glove into the sprite — the primitive's brown disc goes away). Slightly wider for the mitt. |
| `byte-fielder-dive` | `sprites/byte-fielder-dive.png` | 64×40 | ✅ | The outfielder mid-**dive**: a horizontal layout lunge, glove stretched out front, body airborne and parallel to the ground. Wider than tall; lunge pointing right (+x). Center-anchored. Shown only while diving (engine adds the streak/dust); falls back to the upright fielder + streak. |
| `byte-runner` | `sprites/byte-runner.png` | 40×56 | ✅ | Base-runner mid-stride; the engine bobs its Y while running. |

## Ball & equipment

| key | file | size | status | description |
|---|---|---|---|---|
| `baseball` | `sprites/baseball.png` | 16×16 | ✅ | White ball, two red seam arcs (`#d23b3b`). Engine rotates it for spin, grows it toward the plate, tints it **gold** on a home run. Anchor center. |
| `bat` | `sprites/bat.png` | 12×40 | 🗂 | Wooden bat (`#caa05a`-ish), light grip. Today a stroked line rotated along the swing; sprite-ize by rotating this image by the same angle. Anchor center (pivot at the grip end). |

## Field

The diamond is drawn in a 2.5D tilted projection (`field.ts`). `turf`/`dirt` render
as **masked tiles** clipped to the projected shapes; the markers blit at their
projected positions. Author `turf`/`dirt` **seamlessly tileable**.

| key | file | size | status | description |
|---|---|---|---|---|
| `turf` | `sprites/turf.png` | 128×128 | ✅ | Tileable outfield grass (`#5fbf60`), faint mow stripes. Masked to the outfield fan / grass band. |
| `dirt` | `sprites/dirt.png` | 128×128 | ✅ | Tileable infield clay (`#e0a06a`), subtle scuff. Masked to the diamond / batter's box. |
| `base` | `sprites/base.png` | 24×24 | ✅ | A base bag — white; engine tints it gold when a runner occupies it. |
| `home-plate` | `sprites/home-plate.png` | 64×20 | ✅ | The plate under the strike zone (was a white ellipse). |
| `mound` | `sprites/mound.png` | 120×36 | ✅ | Pitcher's-mound cap for the duel backdrop (was a clay ellipse). |
| `fence` | `sprites/fence.png` | 64×24 | ✅ | Outfield wall segment, mint cap (`#cfe8d8`). Blitted in chunks along the back arc. |

## Backdrop

| key | file | size | status | description |
|---|---|---|---|---|
| `stadium-backdrop` | `sprites/stadium-backdrop.png` | 960×220 | ✅ | A wide duel-view band behind the mound — low bleachers, a few Bytes in the stands, trees, soft sky — framing the strike zone. Sits above the sky gradient, below the action. |
| `menu-bg` | `sprites/menu-bg.png` | 1536×960 | ✅ | The **home-channel backdrop** — a soft, *defocused* sunny sandlot (full-colour, **NOT** tinted), authored already blurry/bokeh so it needs no runtime blur. Drawn scaled-to-cover behind the game-select menu with a light frost scrim over it (`drawHome`); home screen only. **Re-art = drop the same-named PNG.** |
| `duel-bg` | `sprites/duel-bg.png` | 1536×960 | ✅ | The **batting (duel) view backdrop** — a full-frame EMPTY behind-the-plate ballpark (no players), cover-to-frame at depth 1; the strike zone / pitcher / batter / ball draw on top. Replaced the flat turf-rect + dirt-ellipse "shapes." |

## Tennis (sport #2) — ✅ WIRED (gpt-image-2 art live)

Top-down Wii-Tennis (`drawTennisView`). Now fully arted (was primitive in M1).
Court lines, net, score HUD, serve meter, bounce reticle, aim crosshair, and the
racket swing-arc stay **procedural — do not generate them.**

| key | file | status | description |
|---|---|---|---|
| `byte-tennis` | `sprites/byte-tennis.png` | ✅ | The tennis Byte in a low ready stance, **no racket** (the swing-arc is a procedural overlay, like the bat). Authored neutral / near-white; engine tints per side. Anchor feet. |
| `tennis-ball` | `sprites/tennis-ball.png` | ✅ | Optic-yellow felt ball with the curved white seam. In colour, **no tint**. Engine adds the ground shadow + height read. Anchor center. |
| `tennis-court` | `sprites/tennis-court.png` | ✅ | Seamlessly **tileable** teal-green court surface (`#46a06e`, faint acrylic grain, no lines). Masked to the projected court quad; white lines draw over it procedurally. |
| `tennis-bg` | `sprites/tennis-bg.png` | ✅ | The tennis **arena backdrop** — full-frame painted stadium (open court center + stands wrapping top/left/right), cover-to-frame at depth 1. Replaced the flat green surround. |

> **Spectators in the stands** are procedural (`drawAvatarChip`, NOT generated art):
> connected watchers (slot −1) render as Byte "pfp" chips flanking the tennis
> scoreboard, from the room's `spectators` broadcast; each look comes from `avatarFromName`.

> Optional later: `byte-tennis-serve` (ball-toss serve pose). Not needed to look finished.

## Typography

Not a sprite, but part of the art system. The UI font is **Oswald** (a condensed,
athletic display face), **self-hosted** as woff2 in `public/fonts/oswald-{400,500,700}.woff2`
and `@font-face`-d in `index.html` (no CDN → works offline; Vite copies it to
`dist/fonts/`). It's the global `FONT` in `main.ts` with system-sans fallbacks, so
the whole UI swaps to it once loaded. To change the sporty feel, swap the woff2 +
the `@font-face`/`FONT` family name.

## Pitcher UI

Icons for the pitcher-only pitch panel (shown only to the pitching seat, hidden
from the batter). Fallback = a colored chip with the abbreviation, so these are
optional polish. Author small, crisp, readable at ~28 px.

| key | file | size | status | description |
|---|---|---|---|---|
| `pitch-fastball` | `sprites/pitch/fastball.png` | 28×28 | ✅ | Fastball — red. A flame / straight-line "heat" motif. |
| `pitch-curve` | `sprites/pitch/curve.png` | 28×28 | ✅ | Curve — blue. A looping/dropping arrow. |
| `pitch-slider` | `sprites/pitch/slider.png` | 28×28 | ✅ | Slider — yellow. A late sideways dart. |
| `pitch-changeup` | `sprites/pitch/changeup.png` | 28×28 | ✅ | Changeup — green `#37d69e`. A slow / "off-speed" motif. (Holding RMB on the changeup is a SECRET knuckleball — undocumented, no icon of its own.) |

## UI & FX — procedural, NEVER sprites

Listed so the forge doesn't waste a pass on them. All drawn in `main.ts`:
strike-zone frame + 9-grid, PCI reticle / pitcher aim crosshair, the collapsing
contact-window ring, the pitch-accuracy meter, the outfield **minimap**, the
score/count/outs/bases HUD, result banners, the home-channel game list + detail
card + buttons (but **NOT** its `menu-bg` backdrop, which IS a sprite),
countdown + lobby text, confetti/particle bursts, the ball's **height-shadow** +
the **landing reticle**, the **dive** motion-streak/dust + the dive-ready pip, the
**M menu** (settings + records card), and the sky gradient.

> Update this whenever a sprite-able element is added or wired. A row flips 🗂 → ✅
> the moment its `src/sprite-manifest.ts` entry + `main.ts` draw-branch land —
> keep it in lockstep with `SPRITE-SPEC.md`.

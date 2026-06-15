# Platform Byte Racing — Asset List (the WHAT)

> **`SPRITE-SPEC.md` is the HOW** (style + per-asset look + sizes + filename
> convention); **this is the WHAT** — the flat by-filename checklist to
> batch-generate in one pass. Drop finished PNGs into `art/sprites/` by filename;
> the loader (`src/sprites.ts` + `src/sprite-manifest.ts`) picks each up with
> **no code change**, falling back to the procedural neon draw until then. See
> **`AGENTS.md`** for the generate workflow.
>
> **Status:** 🗂 = to generate · 🔄 = exists but regenerate · ✅ = forged + wired (skip).
> **Render:** all stylized `$generate2dsprite` forge (no hyper-real assets in this game).
> Transparent background on every asset; no contact shadow.

## Wired now — drop a PNG in and it appears (no code change)

| key | file | size | status | notes |
|---|---|---|---|---|
| racer | `sprites/racer.png` | 44×60 | 🗂 | the player byte; faces RIGHT, **near-white** so the chosen colour multiply-tints it |
| tile-solid | `sprites/tile-solid.png` | 64×64 | 🗂 | ground/wall slab, bright cyan top edge; tiles seamlessly |
| tile-ice | `sprites/tile-ice.png` | 64×64 | 🗂 | slippery frosted pale-blue floor |
| tile-pad | `sprites/tile-pad.png` | 64×64 | 🗂 | magenta vertical boost pad, upward chevron |
| tile-spike | `sprites/tile-spike.png` | 64×64 | 🗂 | rose-red upward spike bed (always lethal) |
| tile-saw | `sprites/tile-saw.png` | 64×64 | 🗂 | orange circular sawblade, centred/upright (engine rotates it) |

## Deferred — procedural for now (don't forge until the draw call is wired)

| element | why it stays procedural |
|---|---|
| laser | strobes on/off on the deterministic hazard clock — needs animation, not one frame |
| crusher / Thwomp | head slams down a variable depth on the clock — animated, not one frame |
| finish | full-height candy-stripe curtain spanning a whole column |
| checkpoint | flag-on-a-pole that rises above its tile (taller than one cell) |

<!-- When you wire one of the deferred elements in main.ts, move its row up to
     "Wired now", add a matching entry to src/sprite-manifest.ts, and forge it. -->

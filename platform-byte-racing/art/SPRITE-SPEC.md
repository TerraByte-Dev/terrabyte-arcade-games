# Platform Byte Racing — Sprite Spec (the HOW)

> Forge-facing source of truth for every sprite this game can load. Sprites are
> generated externally by the **`agent-sprite-forge`** Codex skill
> (`$generate2dsprite`) from this spec, then dropped into `art/sprites/` **by
> filename — no code change required**. See **`AGENTS.md`** for the workflow and
> **`ITEM-LIST.md`** for the flat by-filename checklist.
>
> PBR renders **procedural digital-glitch neon on a 2D canvas** today and has a
> complete primitive fallback for every element. A missing PNG = exactly today's
> look (the loader reports `has(key) === false` and `main.ts` runs the vector
> draw), so dropping a PNG in upgrades just that one element with **zero
> regression**. The game can stay 100% vector forever; this file just makes the
> pipeline ready.

## Style / direction
- **Digital-glitch neon on near-black** (`#05060d`). Neon-on-dark vector world:
  electric cyan `#1fe0ff` is the primary, magenta `#ff2bd6` the glitch-split
  secondary, lethal hazards run hot (rose/orange/red), the finish/checkpoint run
  green `#40ffa6`. High contrast; **legibility outranks spectacle** — a hazard's
  silhouette must read instantly at speed.
- **Crisp, not soft.** Authored with **image-smoothing OFF** in mind (the loader
  disables smoothing) — clean hard edges, a subtle inner glow is fine but no
  heavy blur. Think "vector glyph with a neon rim-light," not painterly.
- **Side-on platformer perspective** (the camera looks at the X/Y plane). The
  racer and hazards are seen from the side. No cast/contact shadows on any
  sprite (the world is flat-lit neon).
- **Transparent background** on every sprite (PNG alpha). Trim to the bounding
  box. The racer in particular must have a fully clear background — no ground
  line, no halo baked in (the engine adds the glow).

## Filename convention
- `sprites/<key>.png`, lowercase kebab. The key in `src/sprite-manifest.ts` maps
  1:1 to the filename. Keep names stable once chosen.
- Tiles are `sprites/tile-<name>.png`; the racer is `sprites/racer.png`.

## Native sizes (author at these px)
- **Tiles: 64×64** (2× the 32px sim tile — keeps edges crisp when the camera
  upscales; the loader blits them down into the 32px cell).
- **Racer: 44×60** (drawn into the ~22×30 body box; the margin is breathing room
  + the neon rim).

## Render mode — forge vs hyper-real
- **All entries use the stylized `$generate2dsprite` forge.** PBR has **no**
  hyper-real assets — there's no `🎞` row in `ITEM-LIST.md`.

## Per-asset notes
- **`racer`** — the player "byte": a small, characterful neon cube/wedge creature
  with a face/visor, facing **RIGHT** (the loader flips it for facing left).
  Author it **near-white / very desaturated** so the engine's multiply-tint
  paints it the player's chosen colour in a networked race (and it reads white in
  solo). Energetic, readable silhouette at 22×30 on screen.
- **`tile-solid`** — the ground/wall block: dark slab (`#0c1430`) with a bright
  cyan top edge + a faint cyan inner border. Tileable left/right and stacked.
- **`tile-ice`** — slippery floor: translucent pale-blue slab with a bright
  frosted top edge; reads "slick" vs. the matte solid.
- **`tile-pad`** — vertical boost pad: magenta cell with an upward chevron/arrow
  glyph (it launches you UP). Should read as "spring/launch."
- **`tile-spike`** — a bed of upward rose-red spikes (`#ff6b81`) on a faint base;
  always-lethal, so make the points unmistakable. Static (no animation).
- **`tile-saw`** — a circular orange sawblade (`#ff9a3d`) with teeth + a dark hub,
  authored centred & upright; the engine **rotates** it each frame (don't bake
  motion blur). Always-lethal.

## Stays procedural (don't forge yet — catalogued in ITEM-LIST.md as deferred)
- **Laser** + **Crusher/Thwomp**: clock-driven animations (strobe on/off, a head
  that slams down a variable depth) that a single frame can't represent — they're
  drawn procedurally against the deterministic hazard clock.
- **Finish** (full-height candy-stripe curtain) and **Checkpoint** (flag on a
  pole rising above the tile): multi-cell / taller-than-a-tile vector looks.
- HUD, glitch VFX, the parallax dot-grid background, the camera, and all menu/
  editor chrome are **never** sprites.

# Terrabyte Sports — Sprite Spec

The forge-facing source of truth for every sprite the game loads. The current art
was **forged with the `gpt-image-2` image model** (the premium Wii-Sports
"clay-toy" look) and processed into `art/sprites/` — the full pipeline + every
per-asset prompt live in **`art/_gen/PROMPTS.md`** (magenta chroma-key for cut-outs,
`art/_gen/process.py` for key/crop/tile/resize). Re-art any element by dropping a
same-named PNG into `art/sprites/`. (The `agent-sprite-forge` Codex skill,
`$generate2dsprite`, remains a valid alternate forge.)

**Manifest-dims rule (important):** every `src/sprite-manifest.ts` `w`/`h` MUST
equal the PNG's REAL pixel size — `Sprites.draw` scales by `sizePx / max(w,h)`, so
mis-declaring a 256-px-tall PNG as 56 renders it ~4.5× too big. The art is authored
larger than its on-screen footprint (for crisp downscaling); the manifest tracks
the actual files (`process.py` prints final dims).

Every sprite below has a **primitive fallback = the original Phaser `Graphics`
draw** (rounded-rect Bytes, a circle ball, fill-rect turf), so with zero PNGs the
game still runs and a dropped-in PNG upgrades that element with no regression.
Baseball **and** Tennis are now fully arted, but the fallbacks remain.

## Where this lives (for the forge)

- **Repo:** `TerraByte-Dev/terrabyte-arcade-games` (this repo, the `terrabyte-sports/` folder).
  Every path in this doc is relative to that folder.
- **Generate into:** `art/sprites/<key>.png` — the `key` column of the tables
  below (e.g. `art/sprites/baseball.png`, `art/sprites/byte-batter.png`). That's
  the *only* place to drop files; the loader + vite plugin do the rest.
- **No code edits to add art:** a dropped-in PNG for a **Wired today** key is
  picked up automatically, no `src/` change. (Wiring a **Catalogued** asset *is* a
  code change — drop the PNG, add a `src/sprite-manifest.ts` row, branch the
  `main.ts` draw.)

## Pipeline (how drop-in works)

- `art/sprites/` is exposed at `/sprites/<filename>` by a small plugin in
  `vite.config.ts` (audio already owns the default `public/` publicDir, so this
  is a *second* static root): **dev** serves the folder live (no rebuild);
  **build** copies it to `dist/sprites/` in `closeBundle`. The Node server
  (`server/index.ts`) serves `dist/` statically, so `/sprites/<file>` resolves in
  production too. `.dockerignore` ignores only `/playtest-*.png`, so
  `art/sprites/*.png` ship in the image.
- The in-code manifest is `src/sprite-manifest.ts` — it mirrors the **Wired
  today** table below. Each entry is `{ key, file, w, h, anchor }`: `file` is the
  served path, `w`/`h` the native size, `anchor` is `"feet"` (actors stand on
  their point — bottom-center) or `"center"` (the ball).
- The loader (`src/sprites.ts`) requests every path in Phaser's `preload`. Until
  a real PNG exists the request 404s, `has(key)` stays `false`, and `main.ts`
  draws the **existing Graphics primitive**. Drop `art/sprites/baseball.png` in
  and on the next reload `has("baseball")` flips true and the sprite blits in
  place of the circle — **zero code change**, no rebuild in dev (vite serves the
  folder live).
- **The strike-zone grid, PCI reticle, contact-window ring, the bat swing-arc,
  the minimap, HUD panels/buttons, result banners, particles, and the sky
  gradient are NEVER sprites.** They're gameplay/UI feedback drawn procedurally in
  `main.ts`. Do not generate art for them.

## Global style notes — "Sunday Plastic"

- **Fiction:** Terrabyte Sports is a cozy Wii-Sports-style rec-center suite; v1 is
  **Baseball** — a Sunday-afternoon sandlot duel played by little **Byte** people.
  The look is **warm, rounded, toy-bright**: soft vector/clay shapes, gentle
  shadows, no hard outlines. Think molded-plastic toy figures on a sunny diamond,
  not pixel-art.
- **Palette** (the engine's `main.ts C{}` — match it so sprites sit in the scene):
  turf `#5fbf60`, infield clay `#e0a06a`, base-line chalk `#f0d9b8`, ink (linework
  / eyes) `#283645`, panel cream `#f2f4f7`, sky `#8fd4f0`→`#bfe9ff`, fence mint
  `#cfe8d8`, gold (home-run / highlight) `#ffd24a`, grape `#9b6bff`. The ball is
  **white with red seams** `#d23b3b`.
- **Team colors** (the four seats, applied by the engine as a tint — see below):
  `#ff6b5e` · `#3fa9f5` · `#ffc542` · `#37d69e`.
- **All sprites: transparent background (PNG, RGBA).** Trim to the bounding box;
  the loader centers (ball) or feet-anchors (actors) them.
- **Author at native size** (the `w`×`h` in the table). The renderer scales to the
  scene with smooth filtering (the soft toy look) — author clean soft shapes, not
  hinted pixels.
- **Byte actors are tinted per team.** Phaser `setTint` **multiplies** the whole
  texture by the team color, so author the Bytes in a **neutral near-white / light
  palette** (white-grey jersey + cap, light skin, ink eyes). White × team-color =
  the team color; the lighter the source, the more saturated the tint. One neutral
  sprite per role serves all four seats — like colored plastic figurines.

---

## Wired in code today

Every row below is loaded by `src/sprite-manifest.ts` **right now**; drop the PNG
in and it appears. Until then the listed primitive is drawn. The four Bytes share
one neutral sprite each (tinted by team color); the ball is one sprite (tinted
gold on a home run). Keys match what `main.ts` looks up.

| key | file | size (px) | anchor | frames | primitive fallback → what the sprite replaces |
|---|---|---|---|---|---|
| `byte-batter` | `sprites/byte-batter.png` | 40×56 | feet | 1 | Rounded-rect body + circle head + cap + ink eyes, side-on at the plate. Sprite replaces the **body/head**; the animated **bat swing-arc stays procedural** on top. Tinted by team color. |
| `byte-pitcher` | `sprites/byte-pitcher.png` | 40×56 | feet | 1 | The Byte on the mound (windup/release lunge is engine-driven position). Front-on, mid-throw read. Tinted by team color. |
| `byte-fielder` | `sprites/byte-fielder.png` | 44×56 | feet | 1 | The outfielder; primitive adds a brown glove disc. Glove should be **in the sprite** (a bit wider). Tinted by team color. |
| `byte-fielder-dive` | `sprites/byte-fielder-dive.png` | 64×40 | center | 1 | The outfielder mid-**dive** — a HORIZONTAL, fully-extended lunge, glove stretched out front, body airborne/parallel to the ground (think a layout catch). **Wider than tall** (it's sideways). Drawn in place of the upright `byte-fielder` only while diving (the engine adds a motion-streak + dust under it); center-anchored since it's off the ground. Author the lunge pointing **right** (+x) at native orientation — the engine draws it un-rotated, so a generic rightward layout reads fine in all directions for now. Neutral/near-white, tinted by team color. |
| `byte-runner` | `sprites/byte-runner.png` | 40×56 | feet | 1 | Base-runner (engine bobs its Y as it runs). Mid-stride. Tinted by team color (usually gold seat). |
| `baseball` | `sprites/baseball.png` | 16×16 | center | 1 | White circle + two red seam arcs; the engine **rotates** it for spin and grows it near the plate. Tinted **gold** when a ball clears the fence. |

### Field (the overhaul — also wired)

The field is textured too. `turf` and `dirt` are **tileable** and drawn as masked
tiles clipped to the projected outfield fan / infield diamond (and the duel-view
grass band / batter's-box ellipse); the rest are blitted at their projected
positions. Author `turf`/`dirt` **seamlessly tileable**; author the others to the
listed footprint aspect (the loader scales by the longest side, aspect preserved).

| key | file | size (px) | anchor | render → primitive fallback |
|---|---|---|---|---|
| `turf` | `sprites/turf.png` | 128×128 | tile | masked tile over the outfield fan (field view) + far-grass band (duel) → flat `#5fbf60` |
| `dirt` | `sprites/dirt.png` | 128×128 | tile | masked tile over the infield diamond + batter's-box ellipse → flat `#e0a06a` |
| `base` | `sprites/base.png` | 24×24 | center | blit at each base, tinted **gold** when occupied → white rounded square |
| `home-plate` | `sprites/home-plate.png` | 64×20 | center | blit under the strike zone (duel) → white ellipse |
| `mound` | `sprites/mound.png` | 120×36 | center | blit on the mound (duel) → clay ellipse |
| `fence` | `sprites/fence.png` | 64×24 | center | chunks blitted along the outfield arc, rotated to the tangent → mint stroked arc |
| `stadium-backdrop` | `sprites/stadium-backdrop.png` | 960×220 | center | band behind the mound (duel), above the sky → none (sky shows) |
| `menu-bg` | `sprites/menu-bg.png` | 1536×960 | center | the HOME-CHANNEL backdrop — a soft, **defocused** sunny sandlot (full-colour, **NOT** tinted; author already blurry/bokeh, no runtime blur). Scaled to cover behind the menu with a frost scrim over it (`drawHome`), depth 1, home screen only → the sky gradient shows |
| `duel-bg` | `sprites/duel-bg.png` | 1536×960 | center | the BATTING (duel) view backdrop — a full-frame EMPTY behind-the-plate ballpark (no players), drawn cover-to-frame at depth 1 (`drawDuelBackdrop`); the strike zone / pitcher / batter / ball render on top (batter's box stays perfect) → the old turf-rect + dirt-ellipse flat fills |

### Pitcher UI (optional icons)

Small icons for the pitcher-only pitch panel; fallback is a colored chip + the
abbreviation, so they're polish, not required. Author crisp at ~28 px.

| key | file | size | anchor | render → primitive fallback |
|---|---|---|---|---|
| `pitch-fastball` | `sprites/pitch/fastball.png` | 28×28 | center | panel chip → red "FB" chip |
| `pitch-curve` | `sprites/pitch/curve.png` | 28×28 | center | panel chip → blue "CU" chip |
| `pitch-slider` | `sprites/pitch/slider.png` | 28×28 | center | panel chip → yellow "SL" chip |
| `pitch-changeup` | `sprites/pitch/changeup.png` | 28×28 | center | panel chip → green "CH" chip (changeup — off-speed motif; RMB on it is a SECRET knuckleball, no icon) |

**Always procedural (do not generate):** strike-zone frame + 9-grid, the PCI
reticle (batter) / aim crosshair (pitcher), the collapsing contact-window ring,
the bat swing-arc, the pitch-accuracy meter, the outfield minimap, the
score/count/bases HUD, result banners, confetti/particle bursts, the ball's
height-shadow + the landing reticle, the dive motion-streak/dust + dive-ready
pip, the **M menu** (settings + records card), the sky gradient, and the
home-channel **UI** (game list, detail card, buttons) + lobby/countdown screens.
**Exception:** the home channel's `menu-bg` BACKDROP *is* a generated sprite
(above) — the only generated art on those screens.

## Typography (not a sprite, but part of the look)

The UI font is **Oswald** — a condensed, athletic display face — **self-hosted**
as woff2 (`public/fonts/oswald-{400,500,700}.woff2`, `@font-face`-d in
`index.html`; no CDN so it works offline, Vite copies it into `dist/fonts/`). It's
the global `FONT` const in `main.ts` (system-sans fallbacks), so the entire UI
adopts it once loaded. Swap the woff2 + the `@font-face`/`FONT` family to change
the sporty feel.

---

## Catalogued for the overhaul (not yet wired)

Only one element is left to sprite-ize. It stays **procedural today** — wiring it
is: drop the PNG, add its manifest row, and replace the matching `Graphics` call
in `main.ts` with a `sprites.has(...) ? draw : primitive` branch.

| key | file | size (px) | anchor | frames | notes |
|---|---|---|---|---|---|
| `bat` | `sprites/bat.png` | 12×40 | center | 1 | The bat as its own sprite, rotated along the swing arc (today it's a `#caa05a` line). Wiring it means rotating the sprite by the same `ang`. The batter's body is already a sprite; the bat is the last procedural piece of an actor. |

> Keep this file in lockstep with `src/sprite-manifest.ts`: a row moves from
> **Catalogued** to **Wired today** the moment its manifest entry + `main.ts`
> branch land. The full prose catalog lives in `ITEM-LIST.md`.

---

## Tennis (sport #2) — WIRED ✅ (gpt-image-2 art live)

Tennis is now **fully arted** (was primitive in M1). `byte-tennis`, `tennis-ball`,
and `tennis-court` are wired in `src/main.ts` `drawTennisView` + `src/sprite-manifest.ts`:
the player draws via `BYTE_POSE_KEY["tennis"]` (`drawByteAt`, tinted per side), the
ball as a no-tint sprite at depth 22, and the court as a tileable sprite masked to
the perspective quad at depth 2 with the **white lines drawn over it procedurally**.
The **primitive fallback = the original draw** still runs if a PNG is missing.

Court coords: meters, **net at y=0**, near side (you) bottom-of-screen, far side
(opponent) top, mild perspective shrink toward the far baseline. Bytes are tinted
per side from the same four team colors. **Court LINES, the net tape/posts, the
score HUD, the serve timing meter, the bounce-read reticle, the aim crosshair, and
the racket swing-arc stay PROCEDURAL** (gameplay/UI) — do not generate them.

| key | file | size (px) | anchor | primitive fallback → what the sprite replaces |
|---|---|---|---|---|
| `byte-tennis` | `sprites/byte-tennis.png` | 40×56 | feet | The neutral tennis Byte (ready stance, knees soft, racket low in hand). Body+head only — the **racket swing-arc stays procedural** on top (like the bat). Neutral/near-white, **tinted per side**. |
| `tennis-ball` | `sprites/tennis-ball.png` | 16×16 | center | The optic-yellow felt ball + its curved white seam. Engine adds the ground shadow + height; **no tint** (author in colour). Replaces the yellow circle. |
| `tennis-court` | `sprites/tennis-court.png` | 128×128 | tile | Seamlessly **tileable** court surface (hard-court teal-green or grass `#5fbf60`, faint texture). Masked to the projected court quad; **the white lines draw procedurally over it** → flat `#5fbf60`. |
| `tennis-bg` | `sprites/tennis-bg.png` | 1536×960 | center | the tennis ARENA backdrop — a full-frame painted stadium (open court center + stands wrapping top/left/right), cover-to-frame at depth 1; the court tile/lines/players/ball + **spectator chips** render on top → the flat green surround |

> **Spectators in the stands are NOT generated art.** Connected watchers render as
> Byte "pfp" chips (`drawAvatarChip` — team-tinted disc + skin face + ink eyes + cap
> brim) flanking the tennis scoreboard, from the room's `spectators` broadcast
> (`SpectatorView {name, avatar}`); each look comes from `avatarFromName`.

> Optional later: `byte-tennis-serve` (a ball-toss serve pose) shown only in the
> serve phase, and a `tennis-net` band if the procedural net ever wants art. Neither
> is needed to look finished.

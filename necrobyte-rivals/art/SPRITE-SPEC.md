# Necrobyte Rivals — Sprite Spec

The **forge-facing source of truth** for every sprite the game loads. Sprites are
**generated externally** (the Codex sprite forge) from this spec and dropped into
`art/sprites/` **by filename** — no code change required.

> ## 🗺️ v6 — PATH-FIRST MAP PIPELINE (maps are AUTHORED in code; art is generated to MATCH) — supersedes v5.1
>
> **Why (feedback #15).** The old map pipeline ran backwards: the forge painted a road, then
> `trace_maps.py` skeleton-traced it back into `content/maps.ts` `path` — an error-prone step that made
> the painted road and the creep lane DRIFT ("the maps are still so poorly aligned"). v6 inverts it:
> the **`path` in `content/maps.ts` is the source of truth**, and the backdrop is generated to match it.
> The in-game procedural track is drawn from that same `path`, so the painted road and the lane coincide
> **by construction — no tracing, no drift.**
>
> ### ▶ CODEX RECIPE (img2img — the one that actually aligns; do this in a Codex session)
> `edit_image` is **broken on the Claude box** (every upload 400s `unsupported mimetype octet-stream`), but it
> works in **Codex** — so forge the maps there:
> 1. **Generate the green guides:** `node scripts/export_paths.mjs` then `python scripts/render_path_ref.py`
>    → `scripts/_path_ref/<key>.png` — a bright **#00FF00** line (+ green start / dark-red end orbs) on a neutral
>    1080×1440 canvas, drawn at **path×2**. _(Why path×2 is exactly the lane: the manifest declares every
>    `lane-bg-*` at **1080×1440** and `drawSprite` scales by `size/max(w,h)` preserving aspect, so the image maps
>    1:1 onto the 540×720 lane → image pixel `(2·lx, 2·ly)` == lane `(lx, ly)`. Keep the ref at 1080×1440.)_
> 2. **img2img each map:** edit `_path_ref/<key>.png` with its prompt below. The road in the art must run **exactly
>    along the green line** (the road IS the line); keep the line + orbs crisp + unmoved so they key out cleanly.
> 3. **Key the green out:** `python scripts/clean_maps.py --src <dir-of-edited-PNGs>` → cleaned **1080×1440** in
>    `art/sprites/maps/<key>.png` (red end orb kept; resized to 1080×1440 if the editor emitted another size).
> 4. **Gate + ship:** `python scripts/render_ingame.py <key>` (the procedural track must sit dead-on the painted
>    road), then deploy. **No tracing** — the path never moves, so alignment holds by construction.
>
> **Per-map EDIT prompts** (copy-paste; each starts from `_path_ref/<key>.png`). Shared frame: _"Edit this image. It
> has a bright pure-green (#00FF00) path line with a green start orb and a dark-red end orb on a neutral canvas.
> Treat the green line as the FIXED centerline of a worn road/trail and paint a richly detailed, painterly,
> semi-realistic TOP-DOWN dark-fantasy map AROUND it so the map's main road runs exactly along the green line (the
> road IS the line). Keep the green line, green start orb, and dark-red end orb EXACTLY where they are — do not
> move, reroute, smooth, shorten, or thin them; keep them crisp + fully saturated so they chroma-key out cleanly.
> Keep every other green desaturated/olive so the #00FF00 line is the only pure green. No text, no UI, no border.
> Full-bleed 1080×1440."_ — then the per-map biome:
>
> - **serpentine** — a haunted graveyard ("Boneyard") at night: weathered headstones, tombs, gnarled dead trees,
>   drifting violet fog + ghostly wisps; the road is a worn dirt grave-trail. Keep grass/moss dull olive.
> - **crossbones** — a cursed crypt bone-yard: cracked crypt-stone strewn with skulls & crossbones, broken
>   sarcophagi, purple necrotic mist, violet runes; the road is a worn flagstone path that crosses over itself once
>   near center (the green line does this — keep one clean crossing).
> - **emberfall** — a volcanic wasteland: glowing lava rivers, charred black rock, ash + embers, purple obsidian
>   obelisks, a giant half-buried skull; the road is a charred safe path winding between the lava.
> - **frostmaw** — a frozen glacier: cracked deep-blue ice, snow drifts, ice spires, frozen ruins, an aurora; the
>   road is a packed-snow trail spiralling inward to a frozen central arena (the green line spirals in).
> - **toxmire** — a poison fen: toxic bog pools, DESATURATED olive/yellow-green muck + reeds, dead mangroves, purple
>   toxic crystals; the road is a boggy boardwalk/causeway. Keep ALL greens dull so the line stays unique.
> - **cathedral** — the floor of a ruined gothic cathedral nave: cracked flagstones, toppled moonlit pews, shafts of
>   colored light from shattered stained glass, tarnished gold; the road is a processional aisle weaving between pews.
> - **chasm** — a bottomless blood-red chasm: dark rocky ledges around a glowing red abyss, embers; the road is a
>   narrow bone BRIDGE zig-zagging across the void (the green line is the bridge). Give the red end orb a thin bright
>   rim so it reads against the red.
> - **catacomb** — cramped underground ossuary catacombs: chambers walled with stacked bones + skulls, brown/tan
>   earth, dim torch glow; the road is a worn tunnel-floor threading the maze.
>
> ### Fallback (generate + composite) — used this round, but it under-delivers
> When `edit_image` is unavailable: `generate_image` a plain biome TERRAIN plate (NO road) → `python
> scripts/compose_maps.py` carves the authored road onto it at path×2. The composited road is **geometrically
> aligned** (verified), BUT the generated terrain's OWN features (lava rivers, ice cracks, nave rows) don't follow
> the line, so the map still reads as "not lined up." **Prefer the Codex img2img recipe above** — that's the only one
> where the dominant road IN the art follows the lane. (Deploy source either way is the cleaned `art/sprites/maps/*.png`
> — the maps deploy exception; never robocopy maps forge→workshop.)
>

---

> ## 🟢 v5.1 — RE-FORGE THE 8 MAP BACKDROPS: GREEN LINE **ON THE SCENE'S OWN WINDING ROAD** _(SUPERSEDED by §v6 — kept for history)_
>
> **Why.** Each map's backdrop already has a **winding path/road painted into the terrain** — that road
> IS the creep lane. The code track (`content/maps.ts` `path`) was made independently and never matched
> it. The fix: lay a bright, chroma-key-able **`#00FF00` line directly along that painted road's
> centerline** so we can trace the `path` onto it; after tracing, the green is keyed out and the **road
> itself (plus the procedural track) is the visible lane**.
>
> > **‼️ v5.1 CORRECTION — read this.** The first v5 pass failed because it told the forge to draw the
> > green in rigid GEOMETRIC shapes ("4 horizontal passes", "a big X", "a spiral"), so the forge painted
> > an organic biome **with its own winding road** AND a separate straight-edged green zig-zag floating
> > over it — the two didn't match, so the traced track ignored the road the eye actually follows. **The
> > green line must HUG the scene's real road, not invent its own geometry.** Design one clear road
> > through the terrain, then glue the green to it.
>
> > **🖼 RENDER MODE — HD PAINTERLY, _not_ the stylized sprite forge.** The 8 map backdrops are
> > full-scene environment art. **Do NOT run `$generate2dsprite` / the `agent-sprite-forge` pipeline on
> > them, and do NOT use any "crisp pixel-art / smoothing-OFF" instruction** (those v1–v3 notes are for
> > the small unit sprites and are superseded here). Generate each as a **high-fidelity, painterly,
> > semi-realistic dark-fantasy illustration rendered natively at the full 1080×1440** (this is the
> > `🎞`/photoreal-style exception path in `AGENTS.md`): real lighting, depth, materials, soft edges —
> > NO pixelation, NO low-res-then-upscale, NO contact-sheet downscaling. Match the look of the existing
> > 5 backdrops (they are HD painterly, not pixel sprites). The only crisp, hard-edged element is the
> > `#00FF00` guide line + the two orbs painted on top.
> >
>
> **Re-forge ALL 8** `sprites/maps/<key>.png` (**1080×1440**, unchanged size/filename): serpentine,
> crossbones, emberfall, frostmaw, toxmire, cathedral, chasm, catacomb. **Keep each map's existing
> biome / palette / theme exactly** — you are only ADDING three things on top:
>
> 1. **THE ROAD + its `#00FF00` centerline.** First give the map ONE clear, prominent **path/road
>    through the terrain** — a worn dirt trail, a paved processional, a bone bridge, a channel cleared
>    between lava / pews / tunnels — running entrance → exit and **following the landscape naturally**
>    (curving around ruins, through clearings, the biome framing it on both sides; smooth organic bends,
>    not robotic right angles). Then lay a bold, fully-saturated **pure `#00FF00`** line (~14–22 px,
>    slightly glowing) **directly along that road's CENTERLINE**, hugging every bend faithfully end to
>    end. ‼️ The green is a tracing aid painted ON the real road — it must **NOT** be a separate
>    straight-edged zig-zag floating over the terrain. The road and the green are the SAME route, so when
>    the green is keyed out the road still reads as the lane. Use a colour nothing else in the scene
>    uses; keep it inside the frame (it touches an edge only at the entrance/exit orb).
> 2. **START orb — a DARKER-GREEN glowing light** at the route ENTRANCE (deep emerald, ~`#0a7a2a`,
>    clearly darker than the bright line). Marks where the undead spawn = `path[0]`.
> 3. **END orb — a DARKER-RED glowing light** at the route EXIT (deep crimson, ~`#8a0a14`; keep it
>    darker/redder than any fire or lava so it stays distinct). Marks where they leak = `path[last]`.
>
> The two orbs being DARKER than the bright line is what lets us tell entrance from exit and find the
> endpoints when tracing — so do not make the orbs bright green/red. **Render the line and the two orbs
> as glowing strokes / lights ONLY — do NOT letter the words "START" or "END" (or any text) into the
> image.**
>
> > **⚠️ Green-on-green maps (toxmire especially; also any mossy/foliage scene).** The biome's OWN
> > greens must stay **desaturated olive / yellow-green** so the route line is the ONLY pure, saturated
> > `#00FF00` in the image. Give the line a thin dark outline if needed so it separates cleanly from
> > grass/moss. (Frostmaw/blue, emberfall/orange, catacomb/brown, cathedral/grey — green pops freely;
> > **serpentine's graveyard may have grass/moss — keep that olive too**.)
>
> **Per-map ROAD** (entrance → exit). The road is a real, prominent terrain feature drawn to wind
> through the landscape; the shapes below are **loose character, drawn organically — not rigid lines**.
> The road should be long and wander across most of the board (good tower coverage), and the green line
> hugs its centerline. Start orb where the road begins, end orb where it ends.
>
> | key (name) | the road (ENTRANCE ➜ EXIT) | biome to keep |
> |---|---|---|
> | **serpentine** (Boneyard) | green start **upper-LEFT** ➜ a long graveyard trail that **snakes down the board in big lazy S-bends** (wide sweeps, full height) ➜ red end **lower-LEFT**. | purple foggy graveyard — headstones, dead trees, violet wisps; keep any grass/moss **desaturated olive** so the `#00FF00` line stays unique. |
> | **crossbones** (Crypt Cross) | green start **upper-LEFT** ➜ a road that sweeps down across the boneyard and **crosses over itself once near the center** (the skull-&-crossbones X) ➜ red end **lower-LEFT**. Keep it one continuous, readable road — a single clean crossing, not a tangle. | purple bone-yard with skull & crossbones motifs. |
> | **emberfall** (Emberfall) | green start **upper-LEFT** ➜ a path **winding down between the rivers of lava** in broad switchbacks ➜ red end **lower-LEFT**. | volcanic — lava cracks, ash, charred ground, purple obelisks, a skull. |
> | **frostmaw** (Frostmaw) | green start **upper-LEFT** ➜ a road that **spirals inward across the glacier** to a central frozen arena ➜ red end at the **CENTER**. | frozen glacier — ice, deep blue, aurora glow, frozen ruins. |
> | **toxmire** (Toxmire) | green start **top-CENTER** ➜ a boggy trail **winding down the fen in a long lazy S** ➜ red end **bottom-CENTER**. | poison fen — **olive / desaturated** grass, bog, purple crystals (keep greens dull). |
> | **cathedral** (Cathedral) | green start **top-CENTER** ➜ a **processional road down the nave that weaves side to side between the pews**, stepping lower as it goes ➜ red end **bottom-CENTER**. | ruined gothic nave — shattered stained glass, moonlit stone pews, gold accents, dark. |
> | **chasm** (Chasm Bridge) | green start **upper-LEFT** ➜ **the bone bridge itself, zig-zagging across the red chasm** in long spans ➜ red end **lower-RIGHT** _(give the dark-red end orb a thin bright outline so it reads against the red)_. | a narrow bone bridge over a bottomless **RED** chasm — embers, deep drop, ominous. |
> | **catacomb** (Catacombs) | green start **upper-LEFT** ➜ a road **threading through the maze of bone tunnels** (tight turns, but a clear single route) ➜ red end **lower-LEFT**. | cramped ossuary — bone-stacked walls, brown / tan, claustrophobic. |
>
> The exact pixels don't need to match the old code `path` — the code is RE-TRACED onto wherever the road
> goes. Make the **ROAD prominent and coherent** (it's what players read as the lane), keep each map's
> character + biome, and keep the green **glued to the road's centerline**. **Full WHAT-list: ITEM-LIST.md §6.**

> ## 🔱 REVAMP v4 — TOP-DOWN GAMEPLAY + FANTASY REALISM + SHOP HEADSHOTS (do this first; supersedes v1–v3)
>
> Three direction changes — the headline being the BTD-style **rotation** payoff. See
> **ITEM-LIST.md** for the full generate-checklist (every key + status).
>
> ### 1. Style → FANTASY REALISM (less pixel-art)
> Drop the crisp pixel-art look. Author **painterly, semi-realistic fantasy** art — rendered
> forms, real lighting + materials, soft edges (the loader turns image-smoothing **ON** for any
> sprite flagged `topdown`/`smooth`). Keep the necro identity + the **category colour-coding**
> (the silhouette/palette table further below still applies) — just rendered "real", not pixels.
>
> ### 2. TWO art sets per tower
> **(a) LANE sprite — TOP-DOWN, ROTATES to aim (the battlefield art).**
>   - Author **straight top-down** (camera looking down), the unit's weapon/front pointing **UP
>     (north / −Y)**. The engine rotates the whole sprite to face its target (`facing + 90°`), so
>     a constantly-turning turret looks natural — this is *why* BTD towers read so well, and why
>     our aim-barrel hack existed. Centre-anchored, transparent bg, trim to the bounding box.
>   - Files/sizes UNCHANGED from v3: `tower-<key>.png` **176**, `tower-<key>-elite.png` **208**;
>     creeps `creep-<key>.png` + troops `troop-<key>.png` at their v3 sizes — **TOP-DOWN now too**
>     (they rotate to face their march down the lane). **Same characters as the tables below —
>     only the PERSPECTIVE + style change.**
>   - When a top-down PNG is dropped, set `topdown: true` on its row in `sprite-manifest.ts` (or
>     ping me to flip them) — that switches the lane from the aim-barrel overlay to true body
>     rotation. Until then the barrel keeps working, so the game stays playable mid-regen.
>
> **(b) SHOP-CARD HEADSHOT — a portrait, does NOT rotate (shop + armory cards).**
>   - A **3/4 hero portrait / bust** (chest-up, characterful, looking out) — the renderer already
>     paints the **category colour + a soft radial** behind it, so author the character on
>     **transparent** (safest) or a flat category fill. This is the only place the 3/4 look
>     survives — upgraded to fantasy-realism + framed as a clean headshot.
>   - Keyed `portrait-<key>.png` / `portrait-<key>-elite.png`, **256×256** (uniform; the loader
>     synthesises the manifest row — no code edit needed). The `-elite` portrait = the "final form".
>
> ### 3. The CREDIT token (replaces 💰 / $)
>   - `sprites/ui-credit.png` **64×64** — a small **arcane credit coin** (the necro-byte currency):
>     gold/bronze disc, glowing **violet rune/gem** centre, slight bevel. Drawn inline before cash
>     amounts (resource bar, shop, send costs). Until forged, a procedural gold-coin-with-violet-gem
>     draws in its place.
>
> ### 4. Troop-type INDICATOR icons (small UI glyphs)
>   - Little **type indicators** drawn on each send-dock tile (so a raid reads at a glance) AND on a
>     selected tower's **"HITS" row** (what it can attack). **`sprites/icon-<type>.png` 48×48** each —
>     clean, readable glyphs on a transparent bg, tinted per type, legible down to ~12 px. Until
>     forged, a procedural glyph draws (so they already work). The set + tints:
>     - `icon-ground` `#9aa6cc` — a foot-soldier / unit on the ground. `icon-fly` `#74c0fc` — winged
>       (needs anti-air). `icon-camo` `#c8a8ff` — an **eye** (needs a detector). `icon-armored`
>       `#ffb05a` — a **shield** (tanky). `icon-split` `#ffd23b` — splits into more. `icon-regen`
>       `#3ddc97` — heals (a cross/plus). `icon-jam` `#ff7a88` — blocks detection (a no-symbol).
>       `icon-swarm` `#d9d2b8` — many cheap bodies (a cluster). `icon-gift` `#5fe0a0` — a heart
>       (a life-gift troop).
>
> ### 5. Per-PATH tower sprites (the tower reflects your build)
>   - A tower's LANE sprite now changes to its **dominant upgrade path** — the highest-tier path
>     (on a TIE, the most recently upgraded). Once any path reaches **tier 2**, draw that path's
>     form. Each tower needs **3 path variants** `tower-<key>-a.png` / `-b.png` / `-c.png` (**208**,
>     top-down), where a/b/c = the tower's path **0/1/2** = the three columns in the upgrade panel
>     (e.g. Average Joe: a=Marksmanship, b=Rapid Drill, c=Field Kit). Make each variant clearly read
>     as THAT path's theme (scoped rifle vs gatling vs detector-scope, etc.). The base
>     `tower-<key>.png` (176) covers tier 0–1. Loader-synthesised → drop-in. (The old single
>     `tower-<key>-elite` is now just a fallback.)
>
> ### 6. Sizing + the NEW HP display
>   - **Bigger on the lane** — big creeps/bosses now render larger. **Author the WHOLE creature
>     INSIDE the frame, trimmed to its bounding box — NO run-off / cropping** (the renderer fits the
>     longer side + centers it, so anything past the edge is lost). Big troops want bigger native PNGs.
>   - **No more circular HP ring** — a small **horizontal HP bar draws BELOW** each unit (canvas, not
>     art), with a violet chevron marking enemy raids. So **do NOT bake any HP indicator into the
>     troop art**, and keep the silhouette clean (no need to leave a ring of empty space).
>
> The per-character art notes in the tables below (silhouette / palette / who they are) still
> hold — apply them in the new **top-down + fantasy-realism** style. The v1–v3 blocks below are
> kept only as the character + size reference.

> ## ⚡ REVAMP v3 — REGENERATE ALL AT THESE LARGER SIZES (do this first)
>
> The lane now uses a **zoomed-in camera** (~1.55× cover, both lanes, with cursor
> edge-scroll). On a 4K display every sprite renders **much larger**, so the v2
> native sizes upscale and go blurry. **Regenerate ALL 48 sprites + the 5 map
> backdrops at the new native sizes below.** Keep the **exact same art** — the
> "Vibrant Necro v2" style, palette, silhouettes, and **filenames are unchanged**;
> ONLY the resolution goes up. (`drawSprite` fits each PNG to the on-screen size and
> uses the manifest only for aspect, so the bigger PNGs just look crisper.) The
> manifest `src/render/sprite-manifest.ts` is already updated to match.
>
> **New native sizes (v3):**
> - **Towers** `tower-<key>` → **176×176**; **elite** `tower-<key>-elite` → **208×208**.
> - **Undead:** crawler **112**, ghoul **120**, houndskull **112**, carrion_bat **120×96**,
>   bonebrute **152**, rothulk **152**, wight **120**, plaguebeast **152**, plagueling **88**,
>   marrowhulk **256**, bonewyrm **352** (all square unless noted).
> - **Troops** `troop-<key>`: conscript **112**, gunhand **136**, scrap_drone **112**,
>   powderkeg **152**, shrapnel_shell **136**, splinter **88**, mana_wisp **120**, frost_mote **120**,
>   cinder_shade **136**, smokeling **112**, pox_carrier **144**, zealot **152**, chiblade **120**.
> - **Lane backdrops** `sprites/maps/<key>.png` → **1080×1440** (all 5: serpentine, crossbones,
>   emberfall, frostmaw, toxmire — same low-contrast biomes as v2).
> - **`sprites/fx/status-curse.png`** → **32×32** (was 16; bump for the zoom).
>
> Do NOT change style/palette/silhouettes/filenames — sizes only. Placeholder tokens
> keep drawing until each PNG lands, so the game stays playable mid-regen. The v2 block
> below is the **style reference**; its *sizes* are superseded by these.

> ## ⚡ REVAMP v2 — REGENERATE ALL AT THESE SIZES + STYLE (do this first)
>
> The UI got much bigger + vibrant. **Regenerate all 48 existing sprites at the new
> native sizes below, in the "Vibrant Necro v2" style, and add the new assets.**
> Filenames/paths are unchanged (the manifest is already updated to match).
>
> **Vibrant Necro v2 style:** saturated 80–95% fills, bold 2–3px `#0a0a12` outline,
> top-left rim-light + a gloss specular, 3-value cel shading, silhouette-first —
> Bloons-bright, but keep the necro identity. Category fills target the new accents:
> Marksmen `#ff3b4e`, Siege `#ff7a18`, Arcane `#2b9dff`, Shadow `#9d6bff`, Support `#3ddc97`.
>
> **New native sizes:** towers `tower-<key>` → **96×96**; elite `tower-<key>-elite` → **112×112**;
> crawler/ghoul/houndskull → 28/32/32; carrion_bat/wight → 40×32 / 44; bonebrute/rothulk/plaguebeast → 52/50/52;
> plagueling → 28; marrowhulk → **128**; bonewyrm → **192**; troops `troop-<key>` → 28–52 (match each family).
>
> **New assets to generate:**
> - **5 lane backdrops, 540×720** at `sprites/maps/<key>.png` for keys `serpentine, crossbones, emberfall,
>   frostmaw, toxmire` — themed biomes (graveyard / crypt / volcanic / frozen / poison-fen), **low-contrast**
>   so the track + tokens stay readable on top. Manifest keys `lane-bg-<key>` are already wired.
> - **`sprites/fx/status-curse.png` 16×16** — dark-violet hex/skull (the missing 6th status icon).
> - Optional **`sprites/ui/logo.png` 768×256**.
>
> Placeholder tokens keep drawing until each PNG lands, so the game stays playable mid-regen.

## Pipeline (how drop-in works)

- `art/` is vite's `publicDir`. Files under `art/sprites/` are served at
  `/sprites/<filename>` (dev server + production build alike).
- The in-code manifest is `src/render/sprite-manifest.ts` — it mirrors the tables
  below. Each entry's `file` is the served path; `w`/`h` are the native size.
- Until a real PNG exists at that path, the renderer draws the **geometric token
  placeholder** (category color + shape + glyph for towers; colored dot + HP pip
  for creeps). So the game is fully playable today; dropping in
  `art/sprites/tower-mage.png` makes it appear on the next reload — no rebuild in
  dev (vite serves `publicDir` live).
- **NEVER sprites — drawn procedurally in canvas:** the lane track + build nodes,
  shot tracers, range circles, HP pips, tier readouts, the whole HUD (palette /
  upgrade panel / send bar / ribbons), and the lobby/countdown/win overlays. Do
  not generate art for any of these.

> ## 📋 2026-06-13 feedback iterations (items 1–9): NO new sprites
> The two recent feedback rounds added only **canvas-drawn** visuals — the tower
> aim barrels, the varied damage-type projectiles + impact heads, the send-queue
> "⏳ queued" chip, the per-troop **TYPE labels** on send tiles, and the How-to
> **troop key**. All of these are in the "NEVER sprites" list above; the live game
> needs **no new art** beyond the towers/creeps/troops already tabled below. The
> only PENDING new art is in **"Planned content"** further down: the **anime Legends
> set** and the **life-steal support troop**.

## Global style notes

- **Fiction:** a head-to-head siege. Fantasy **defenders** (the towers) hold a
  geometric lane against an endless tide of **undead beasts**; players also send
  **attack-troops** down each other's lanes. Grim-but-readable, a touch of neon
  necromancy. Match accent violet `#7048e8`; lane ink near-black `#06070d`.
- **Top-down / slight 3/4 view** (a tower-defense camera looking down a track).
  Towers sit beside the lane; creeps walk it. The **center** of each sprite is its
  core — silhouettes must read at small size (towers render ~26–40 px, small
  creeps ~18–28 px).
- **All sprites: transparent background (PNG, RGBA).** Trim to the bounding box;
  the renderer centers + scales them. Author at the native size listed (no
  pre-scaling). **Crisp pixel-art**, image smoothing OFF.
- **Color-code by category** — the silhouette should *read* as its category even
  in grayscale, but the palette nails it home:

  | Category | Color | Token shape (silhouette cue) | Class fantasy |
  |---|---|---|---|
  | Marksmen | crimson `#e03131` | triangle / pointed | precise shooters — gunmen, archer, turret |
  | Siege | orange `#e8590c` | square / blocky | heavy ordnance — cannon, mortar |
  | Arcane | azure `#1971c2` | diamond / robed | elemental mages — staff casters |
  | Shadow | violet `#7048e8` | star / sleek | assassins & plague — ninja, doctor |
  | Support | emerald `#2f9e44` | circle / rounded | holy & buff — knight, monk |

- **Undead palette:** bleached bone `#d9d2b8`, sickly rot-green `#8fb56a`, cold
  shadow. They are clearly *monsters*, contrasted against the living defenders.
- **Sent troops** are tinted by the **sending category's color** and read as
  *living attackers in motion* (mid-stride, weapon out) — deliberately distinct
  from the shambling undead so a defender can tell a raid from the baseline wave.

---

## Towers — base (generate first)

The 12 towers across all 5 categories, at tier 0-0-0. `frames` is 1 (static).
File: `sprites/tower-<key>.png`.

| key | file | size (px) | frames | palette / style |
|---|---|---|---|---|
| `tower-average_joe` | `sprites/tower-average_joe.png` | 48×48 | 1 | Marksmen crimson. Everyman conscript-gunner: flat cap, rolled sleeves, plain bolt rifle shouldered. Humble, scrappy. |
| `tower-renegade` | `sprites/tower-renegade.png` | 48×48 | 1 | Marksmen crimson. Outlaw gunslinger: long duster, brimmed hat, twin heavy revolvers. Lean, dangerous. |
| `tower-droid` | `sprites/tower-droid.png` | 48×48 | 1 | Marksmen crimson. Boxy auto-turret on a tripod, single glowing red sensor-eye, twin barrels. Mechanical. |
| `tower-cannoneer` | `sprites/tower-cannoneer.png` | 48×48 | 1 | Siege orange. Squat iron cannon on a wheeled carriage, brass barrel, a gunner crouched behind. Heavy. |
| `tower-bombardier` | `sprites/tower-bombardier.png` | 48×48 | 1 | Siege orange. Steep-angled mortar tube on a baseplate, stacked shells beside it. Lobbing artillery. |
| `tower-mage` | `sprites/tower-mage.png` | 48×48 | 1 | Arcane azure. Robed staff-mage, hood up, a glowing azure orb atop the staff; faint rune trim. |
| `tower-cryomancer` | `sprites/tower-cryomancer.png` | 48×48 | 1 | Arcane azure→pale ice. Frost mage in white-blue robes, jagged ice-crystal staff, breath-mist. |
| `tower-pyromancer` | `sprites/tower-pyromancer.png` | 48×48 | 1 | Arcane azure robe with ember-orange accents. Fire mage, flame cupped in one hand, scorched hem. |
| `tower-shinobi` | `sprites/tower-shinobi.png` | 48×48 | 1 | Shadow violet. Crouched ninja, wrapped mask, a shuriken poised; sleek, low silhouette. |
| `tower-plague_doctor` | `sprites/tower-plague_doctor.png` | 48×48 | 1 | Shadow violet. Beaked plague-doctor mask, long waxed coat, a bubbling green vial raised. |
| `tower-crusader` | `sprites/tower-crusader.png` | 48×48 | 1 | Support emerald + gold. Holy knight, tall tower shield with a cross sigil, sword; radiant trim. |
| `tower-monk` | `sprites/tower-monk.png` | 48×48 | 1 | Support emerald. Serene robed monk, hands in a mudra, a soft glowing aura-ring at the feet. |

## Towers — elite (tier 3+ form)

Shown by the renderer once a tower reaches **tier 3 on any path** — a visibly
upgraded, more imposing version of the same character (bigger weapon, glowing
accents, battle-worn). One per tower. File: `sprites/tower-<key>-elite.png`.

| key | file | size (px) | frames | palette / style |
|---|---|---|---|---|
| `tower-average_joe-elite` | `sprites/tower-average_joe-elite.png` | 56×56 | 1 | Crimson. Joe leveled-up: scoped marksman rifle, bandolier, steadier stance. Still the everyman, now lethal. |
| `tower-renegade-elite` | `sprites/tower-renegade-elite.png` | 56×56 | 1 | Crimson. Renegade ascendant: hand-cannon revolvers, glowing crimson rounds, coat flared. |
| `tower-droid-elite` | `sprites/tower-droid-elite.png` | 56×56 | 1 | Crimson. Gatling/railgun turret: rotary barrels or a charged rail-coil, extra sensor dish, heat glow. |
| `tower-cannoneer-elite` | `sprites/tower-cannoneer-elite.png` | 56×56 | 1 | Orange. Siege cannon: longer reinforced barrel, cluster-shell rack, smoke. |
| `tower-bombardier-elite` | `sprites/tower-bombardier-elite.png` | 56×56 | 1 | Orange. Heavy mortar battery: twin tubes or a massive bore, glowing firestorm shell. |
| `tower-mage-elite` | `sprites/tower-mage-elite.png` | 56×56 | 1 | Azure. Archmage: floating, robes billowing, a blazing arcane orb / meteor crackling overhead. |
| `tower-cryomancer-elite` | `sprites/tower-cryomancer-elite.png` | 56×56 | 1 | Ice. Absolute-zero mage: armored in ice, a glacial lance, frozen ground beneath. |
| `tower-pyromancer-elite` | `sprites/tower-pyromancer-elite.png` | 56×56 | 1 | Ember. Inferno mage: wreathed in flame, a roaring fire-jet, molten staff. |
| `tower-shinobi-elite` | `sprites/tower-shinobi-elite.png` | 56×56 | 1 | Violet. Jonin: dual blades + a fan of shuriken in motion, after-image trail, glowing mark-sigil. |
| `tower-plague_doctor-elite` | `sprites/tower-plague_doctor-elite.png` | 56×56 | 1 | Violet. Pestilence master: billowing toxic cloud, twin vials, a heavier beaked mask. |
| `tower-crusader-elite` | `sprites/tower-crusader-elite.png` | 56×56 | 1 | Emerald/gold. Champion: winged-helm, greatsword wreathed in holy light, aegis shield. |
| `tower-monk-elite` | `sprites/tower-monk-elite.png` | 56×56 | 1 | Emerald. Grandmaster: levitating, a wide radiant chi-aura, flowing sashes. |

---

## Undead bestiary (the baseline wave stream)

Walk down the lane toward the exit. Bone/rot palette, clearly monstrous. File:
`sprites/creep-<key>.png`. Bosses are large.

| key | file | size (px) | frames | palette / style |
|---|---|---|---|---|
| `creep-crawler` | `sprites/creep-crawler.png` | 22×22 | 1 | Weakest swarm. A skittering severed bone-claw / crawling rib-hand. Bleached `#d9d2b8`. |
| `creep-ghoul` | `sprites/creep-ghoul.png` | 24×24 | 1 | Hunched rotting humanoid, sunken eyes, tattered flesh. Grey-green. |
| `creep-houndskull` | `sprites/creep-houndskull.png` | 24×24 | 1 | Fast skeletal hound, bare skull, ribcage, lunging gait. Bone-white. |
| `creep-carrion_bat` | `sprites/creep-carrion_bat.png` | 26×20 | 1 | **camo flyer** — gaunt undead bat, translucent membrane wings, faint violet shimmer (reads as ghostly/hard-to-see). |
| `creep-bonebrute` | `sprites/creep-bonebrute.png` | 32×32 | 1 | **armored** — massive bone-plated brute, fused-skeleton armor, slabs of shield-bone. Pale ivory. |
| `creep-rothulk` | `sprites/creep-rothulk.png` | 32×32 | 1 | **regen** — bloated rot-troll, dripping green pus, wounds visibly knitting. Sickly `#8fb56a`. |
| `creep-wight` | `sprites/creep-wight.png` | 26×26 | 1 | Fast pack-runner: lean armored revenant, faint cold-blue eyes, sprinting. |
| `creep-plaguebeast` | `sprites/creep-plaguebeast.png` | 32×32 | 1 | **splitter** — swollen pustulant beast packed with smaller forms; looks ready to burst. Rot-green. |
| `creep-plagueling` | `sprites/creep-plagueling.png` | 16×16 | 1 | The tiny split-child: a single hopping pustule with legs. Rot-green. |
| `creep-marrowhulk` | `sprites/creep-marrowhulk.png` | 72×72 | 1 | **mini-boss** — towering bone-titan fused from a hundred skeletons, glowing marrow-core in the chest. Imposing. |
| `creep-bonewyrm` | `sprites/creep-bonewyrm.png` | 110×110 | 1 | **behemoth boss** — colossal serpentine skeletal wyrm, ribbed spine, necrotic violet glow in the eye-sockets and maw. The screen-filler. |

## Sent attack-troops (the raids)

Living defenders turned attackers — tinted by the sending category's color,
distinct from the undead (mid-stride, weapon out). File: `sprites/troop-<key>.png`.

| key | file | size (px) | frames | palette / style |
|---|---|---|---|---|
| `troop-conscript` | `sprites/troop-conscript.png` | 24×24 | 1 | Crimson. Charging chaff levy — ragged soldier, bayonet forward, mid-run. Cheap, numerous. |
| `troop-gunhand` | `sprites/troop-gunhand.png` | 28×28 | 1 | Crimson. Tougher mercenary gunhand, revolver up, coat. |
| `troop-scrap_drone` | `sprites/troop-scrap_drone.png` | 24×24 | 1 | Crimson. **flying** — small hovering scrap-drone, rotor blur, a jammer-dish (reads as anti-detection). |
| `troop-powderkeg` | `sprites/troop-powderkeg.png` | 30×30 | 1 | Orange. **armored** — a trundling barrel-golem clad in iron plate, fuse smoking. |
| `troop-shrapnel_shell` | `sprites/troop-shrapnel_shell.png` | 26×26 | 1 | Orange. **splitter** — a rolling spiked shell crammed with splinters. |
| `troop-splinter` | `sprites/troop-splinter.png` | 16×16 | 1 | Orange. The split-child: a single jagged shrapnel shard skittering. |
| `troop-mana_wisp` | `sprites/troop-mana_wisp.png` | 24×24 | 1 | Azure. A darting will-o-wisp of raw mana, trailing sparks; fast and slippery. |
| `troop-frost_mote` | `sprites/troop-frost_mote.png` | 24×24 | 1 | Ice-blue. A floating frost-mote / snow-elemental, drifting cold. |
| `troop-cinder_shade` | `sprites/troop-cinder_shade.png` | 26×26 | 1 | Ember-orange. **regen** — a smoldering shade wreathed in re-kindling embers, wounds re-lighting. |
| `troop-smokeling` | `sprites/troop-smokeling.png` | 24×24 | 1 | Violet. **camo** — a half-seen smoke-imp, wisping in and out of visibility. |
| `troop-pox_carrier` | `sprites/troop-pox_carrier.png` | 28×28 | 1 | Violet. **splitter** — a hunched plague-bearer cradling a sloshing pox-jar. |
| `troop-zealot` | `sprites/troop-zealot.png` | 32×32 | 1 | Emerald. **armored** — a heavily-armored holy zealot, raised shield, grim march. Your beefiest raid. |
| `troop-chiblade` | `sprites/troop-chiblade.png` | 26×26 | 1 | Emerald. A fast, lithe chi-warrior mid-strike, glowing fists/blade. |

---

## Planned content (forge ahead of code — backlog features)

These are upcoming features whose ART can be generated now and dropped in by
filename; the gameplay wiring follows. Use the **v3 native sizes** (towers 176 /
elite 208, troops match their family ~120–152).

### Life-steal support troop (the "soul leech" raid)

A new **Support**-category sent troop: if it LEAKS the rival's lane it refunds
lives to the SENDER (a vampiric support send). Distinct from the holy zealot —
ghostly and draining, not armored. Wire = a `lifeStealOnLeak` `CreepDef` + an
`ecoBump:-1` support send.

| key | file | size (px) | frames | palette / style |
|---|---|---|---|---|
| `troop-soul_leech` | `sprites/troop-soul_leech.png` | 136×136 | 1 | Support emerald, **vampiric**. A translucent wraith / soul-leech drifting forward, trailing stolen wisps of green life-essence backward (toward its sender). Hollow glowing eyes, tattered spectral shroud. Reads as "drains life," clearly not the armored zealot. |

### Anime Legends set (the ⭐ hub-feedback ask — Zoro / Luffy / Ace, with "gear 5")

**ROSTER LOCKED — generate these now.** Three anime hero towers, each slotted into
an existing category (so they keep that category's color + token shape) but with an
**unmistakable anime silhouette**, and each with a hype **"final form" elite** shown
once the tower hits **tier 3 on any path**. Same Vibrant-Necro pipeline + sizes as the
v3 set (towers **176**, elite **208**, troops **136**). They are already wired in code
(TowerDef + send + creep + manifest); placeholders draw until each PNG lands, so drop
them in by filename. Keep filenames EXACT.

**Towers — base (tier 0):**

| key | file | size | category (color / shape) | character / style |
|---|---|---|---|---|
| `tower-ronin` | `sprites/tower-ronin.png` | 176×176 | Shadow (violet `#7048e8` / star) | **Zoro-style three-sword ronin.** Green-haired swordsman, black bandana, three katana — one clenched in his teeth, two drawn low; haramaki sash, scarred. Crouched, fast, lethal. |
| `tower-straw_captain` | `sprites/tower-straw_captain.png` | 176×176 | Siege (orange `#e8590c` / square) | **Luffy-style rubber brawler.** Straw hat, open red vest, shorts; one rubbery arm cocked back and stretched for a giant haymaker. Grinning, scrappy, bouncy. |
| `tower-flame_ace` | `sprites/tower-flame_ace.png` | 176×176 | Arcane (azure `#1971c2`, **ember accents** / diamond) | **Ace-style fire-fist.** Shirtless brawler, cowboy/firefighter hat, orange flames cupped around both fists, freckles, beaded necklace. Confident stance, heat-shimmer. |

**Towers — elite "final form" (tier 3+):**

| key | file | size | character / style |
|---|---|---|---|
| `tower-ronin-elite` | `sprites/tower-ronin-elite.png` | 208×208 | **ASURA.** The ronin wreathed in a demonic violet aura — a towering nine-sword, three-faced / six-armed shadow-phantom rising behind him. Menacing, ghostly, blades everywhere. |
| `tower-straw_captain-elite` | `sprites/tower-straw_captain-elite.png` | 208×208 | **GEAR 5.** White hair, white open coat + shorts, glowing white outline, cartoonish "toon-force" grin, white smoke-ring halo, rubber-physics warp. The hype payoff sprite — make it POP. |
| `tower-flame_ace-elite` | `sprites/tower-flame_ace-elite.png` | 208×208 | **FLAME EMPEROR.** Body half-turned to living fire, a towering wall/pillar of flame behind, molten eyes, embers streaming. Logia-fire, imposing. |

**Sent-troops (their raids, tinted by the tower's category color):**

| key | file | size | character / style |
|---|---|---|---|
| `troop-ronin_blade` | `sprites/troop-ronin_blade.png` | 136×136 | Violet. A lean swordsman mid-dash, single katana slashing forward, motion-blur trail. Fast, slippery. |
| `troop-straw_crew` | `sprites/troop-straw_crew.png` | 136×136 | Orange. **armored** — a stocky rubber crewmate bracing behind a barrel/plank shield, trudging. Tanky soak. |
| `troop-flame_spirit` | `sprites/troop-flame_spirit.png` | 136×136 | Ember-orange. **regen** — a small drifting fire-elemental / flame-wisp, re-kindling embers around it. |

### Soulbound set (life-GIFT — a themed trio of necro towers, WIRED + live)

The "soul leech" feature, expanded to a 3-tower themed set (like the anime set). Each tower sends a
**life-GIFT troop**: it deals NO leak damage, but if it CROSSES the rival's lane it HEALS the SENDER
(+lives, clamped at max). The enemy can let it pass for free — but you heal, so they must invest to
stop it (a detector for the camo wraith, anti-air for the flying revenant). Same v4 pipeline + sizes
(towers **176** / elite **208** / portrait **256** / troop **136**), top-down + fantasy realism,
necro identity. Code is live; placeholders draw until these PNGs land.

**Towers — base `tower-<key>.png` (top-down) + elite `-elite` + shop headshot `portrait-<key>`/`-elite`:**

| key | category | character / style (+ elite "final form") |
|---|---|---|
| `soulbinder` | Support (emerald) | Robed **necromancer** binding souls — bone staff, green soul-wisps, a banner of bone. Elite: a towering **LICH** wreathed in soul-fire. |
| `wraithcaller` | Shadow (violet) | Hooded **spirit-caller** loosing wailing wraiths — tattered cloak, spectral hands, banshee glow. Elite: a death-shrouded master with a fan of screaming wraiths. |
| `revenant_caller` | Arcane (azure) | **Gravecaller** raising flying revenants — skull-staff, levitating, necrotic-violet aura. Elite: an **ARCHLICH** with orbiting spectres. |

**Troops (life-gift, top-down, tinted by category):**

| key | file | size | style |
|---|---|---|---|
| `troop-soul_leech` | `sprites/troop-soul_leech.png` | 136 | ✅ forged — emerald soul-wraith (ground). |
| `troop-wraith` | `sprites/troop-wraith.png` | 136 | Violet, **camo** — a half-seen spectral wraith wisping in/out of sight. |
| `troop-revenant` | `sprites/troop-revenant.png` | 136 | Azure, **flying** — a winged skeletal revenant / floating death-spirit. |

Plus one new indicator (see §4): **`icon-gift`** 48×48 — a heart / up-plus in soul-green (`#5fe0a0`),
marking a life-gift troop on its send-dock tile.

## Stretch (listed for the forge — low priority, not wired in code yet)

Generate the three sections above first; these are nice-to-haves. Wiring any of
them is a one-line `sprite-manifest.ts` entry.

| key | file | size (px) | frames | palette / style |
|---|---|---|---|---|
| `status-slow` | `sprites/fx/status-slow.png` | 16×16 | 1 | Small icon: blue droplet / chill swirl (a creep is slowed). |
| `status-freeze` | `sprites/fx/status-freeze.png` | 16×16 | 1 | Icon: ice crystal (frozen). |
| `status-burn` | `sprites/fx/status-burn.png` | 16×16 | 1 | Icon: orange flame (burning). |
| `status-poison` | `sprites/fx/status-poison.png` | 16×16 | 1 | Icon: green bubble/skull (poisoned). |
| `status-mark` | `sprites/fx/status-mark.png` | 16×16 | 1 | Icon: violet target reticle (marked). |
| `lane-bg-serpentine` | `sprites/maps/serpentine.png` | 540×720 | 1 | Optional decorative lane backdrop (cracked-earth graveyard) UNDER the procedural track. Must keep the track readable. |
| `lane-bg-crossbones` | `sprites/maps/crossbones.png` | 540×720 | 1 | Optional decorative backdrop for the Crossbones map. |

> **Per-path ultimates (future):** when we want each maxed path to look unique
> (BTD6-style), split each `-elite` into the two non-capped paths' tier-4 forms
> (e.g. `tower-mage-archmage` vs `tower-mage-meteor`). ~24 sprites; defer until the
> base + elite set looks good in-game.

> **Upgrade-overhaul round (NEW):** the Bank tower (`tower-bank` + `-elite` + `-a/-b/-c` + portraits),
> its eco troops (`troop-bank_note` / `troop-wire_note` 120), the rush troops (`troop-blitzling` /
> `troop-shadowling` 96), and the power-variant troops (`troop-iron_wall` 152 / `troop-arc_titan` 144)
> all follow the existing scheme + sizes — pure drop-in. Full art direction in `ITEM-LIST.md §5c`.
> Tier 5 reuses the dominant-path `-a/-b/-c` variant sprite (no new keys).

> **Lobby round (NEW):** 3 new map backdrops `sprites/maps/{cathedral,chasm,catacomb}.png` (1080×1440,
> under the procedural track) + the lobby/menu key art `sprites/menu-bg.png` (1920×1080, **forge it
> PRE-BLURRED** — the menu draws it scale-to-cover with NO runtime blur, which goes black headless).
> All pure drop-in; procedural fallbacks render until forged. Full direction in `ITEM-LIST.md §6 / §6b`.

> Keep this file in lockstep with `src/render/sprite-manifest.ts`.

# Necrobyte Rivals — Asset List (generate-checklist)

Every PNG the game can load, so we can batch-generate in one pass. **`SPRITE-SPEC.md`
is the HOW** (style + the v4 top-down / fantasy-realism direction + per-character look);
this is the **WHAT** (the flat checklist). Drop PNGs into `art/sprites/` by filename;
the loader falls back to the geometric placeholder / current art until each lands.

**Direction (v4 — see SPRITE-SPEC):** FANTASY REALISM, less pixel-art (smoothing ON).
Two sets per tower: **LANE = top-down** (authored facing UP; the engine rotates it to
aim) and **SHOP = a 3/4 headshot** on a category-colour background. Plus a CREDIT token.

**Status:** 🗂 = to generate · 🔄 = exists but REGEN · ✅ = forged + wired (drop-in done).

> **✅ ALL FORGED + LIVE 2026-06-13 (`7c81246`).** Every lane sprite, shop portrait, and `ui-credit`
> below is generated, dropped in, and rendering live with **rotation ON** — the 🔄/🗂 marks below are
> now historical. (The per-sprite `topdown` flag was dropped: all lane art is top-down, so the
> renderer rotates any loaded lane sprite, and image-smoothing defaults ON.) To re-art later, drop a
> new PNG at the same filename — it swaps in on reload, no code. Optional remaining: lane backdrops
> `sprites/maps/*` + status FX (low priority, see SPRITE-SPEC §Stretch).

---

## 1. Lane — TOWER bodies (TOP-DOWN, rotate to aim)

Author straight top-down, weapon/front pointing **UP**. `tower-<key>.png` 176×176 ·
`tower-<key>-elite.png` 208×208 (the tier-3+ "final form"). Category colour + character
per the SPRITE-SPEC tables.

| key | category | base 176 | elite 208 | status |
|---|---|---|---|---|
| average_joe | marksmen | `tower-average_joe.png` | `tower-average_joe-elite.png` | 🔄 |
| renegade | marksmen | `tower-renegade.png` | `tower-renegade-elite.png` | 🔄 |
| droid | marksmen | `tower-droid.png` | `tower-droid-elite.png` | 🔄 |
| cannoneer | siege | `tower-cannoneer.png` | `tower-cannoneer-elite.png` | 🔄 |
| bombardier | siege | `tower-bombardier.png` | `tower-bombardier-elite.png` | 🔄 |
| mage | arcane | `tower-mage.png` | `tower-mage-elite.png` | 🔄 |
| cryomancer | arcane | `tower-cryomancer.png` | `tower-cryomancer-elite.png` | 🔄 |
| pyromancer | arcane | `tower-pyromancer.png` | `tower-pyromancer-elite.png` | 🔄 |
| shinobi | shadow | `tower-shinobi.png` | `tower-shinobi-elite.png` | 🔄 |
| plague_doctor | shadow | `tower-plague_doctor.png` | `tower-plague_doctor-elite.png` | 🔄 |
| crusader | support | `tower-crusader.png` | `tower-crusader-elite.png` | 🔄 |
| monk | support | `tower-monk.png` | `tower-monk-elite.png` | 🔄 |
| ronin | shadow (anime) | `tower-ronin.png` | `tower-ronin-elite.png` (ASURA) | 🔄 |
| straw_captain | siege (anime) | `tower-straw_captain.png` | `tower-straw_captain-elite.png` (GEAR 5) | 🔄 |
| flame_ace | arcane (anime) | `tower-flame_ace.png` | `tower-flame_ace-elite.png` (FLAME EMPEROR) | 🔄 |

## 2. Shop — TOWER headshots (3/4 portrait, category-colour bg)

`portrait-<key>.png` 256×256 · `portrait-<key>-elite.png` 256×256. Chest-up bust,
characterful, on transparent (the card paints the category colour behind). Same 15 towers
as above — elite portrait = the final form. All 🗂 (new):

`portrait-{average_joe, renegade, droid, cannoneer, bombardier, mage, cryomancer,
pyromancer, shinobi, plague_doctor, crusader, monk, ronin, straw_captain, flame_ace}.png`
**+** the matching `-elite` for each (30 files total).

## 2b. Per-PATH tower variants (lane — the tower reflects your build)

Each tower needs **3 path variants** `tower-<key>-a.png` / `-b.png` / `-c.png` (**208**, top-down) —
the look once that upgrade PATH (a/b/c = the 3 upgrade-panel columns, path 0/1/2) is dominant
(tier ≥2). Loader-synthesised → drop-in; base `tower-<key>.png` (176) covers tier 0–1. **18 towers ×
3 = 54 sprites, all 🗂.** Path themes = the panel column names (see SPRITE-SPEC §5). Keys:

`{average_joe, renegade, droid, cannoneer, bombardier, mage, cryomancer, pyromancer, shinobi,
plague_doctor, crusader, monk, ronin, straw_captain, flame_ace, soulbinder, wraithcaller,
revenant_caller}` × `{-a, -b, -c}`.

> **Sizing + HP (applies to ALL lane art) — SPRITE-SPEC §6:** author the WHOLE creature inside the
> frame (NO run-off/cropping); big troops want bigger native PNGs. The circular HP ring is GONE —
> a horizontal HP bar draws below each unit (canvas), so do NOT bake HP into the art.

## 3. Lane — UNDEAD creeps (TOP-DOWN, rotate to march)

`creep-<key>.png`, sizes per v3. Bone/rot palette, top-down, facing UP.

| key | file | size | status |
|---|---|---|---|
| crawler | `creep-crawler.png` | 112 | 🔄 |
| ghoul | `creep-ghoul.png` | 120 | 🔄 |
| houndskull | `creep-houndskull.png` | 112 | 🔄 |
| carrion_bat | `creep-carrion_bat.png` | 120×96 | 🔄 |
| bonebrute | `creep-bonebrute.png` | 152 | 🔄 |
| rothulk | `creep-rothulk.png` | 152 | 🔄 |
| wight | `creep-wight.png` | 120 | 🔄 |
| plaguebeast | `creep-plaguebeast.png` | 152 | 🔄 |
| plagueling | `creep-plagueling.png` | 88 | 🔄 |
| marrowhulk | `creep-marrowhulk.png` | 256 | 🔄 |
| bonewyrm | `creep-bonewyrm.png` | 352 | 🔄 |

## 4. Lane — SENT troops (TOP-DOWN, rotate to march)

`troop-<key>.png`, tinted by the sending category. Top-down, facing UP.

| key | file | size | status |
|---|---|---|---|
| conscript | `troop-conscript.png` | 112 | 🔄 |
| gunhand | `troop-gunhand.png` | 136 | 🔄 |
| scrap_drone | `troop-scrap_drone.png` | 112 | 🔄 |
| powderkeg | `troop-powderkeg.png` | 152 | 🔄 |
| shrapnel_shell | `troop-shrapnel_shell.png` | 136 | 🔄 |
| splinter | `troop-splinter.png` | 88 | 🔄 |
| mana_wisp | `troop-mana_wisp.png` | 120 | 🔄 |
| frost_mote | `troop-frost_mote.png` | 120 | 🔄 |
| cinder_shade | `troop-cinder_shade.png` | 136 | 🔄 |
| smokeling | `troop-smokeling.png` | 112 | 🔄 |
| pox_carrier | `troop-pox_carrier.png` | 144 | 🔄 |
| zealot | `troop-zealot.png` | 152 | 🔄 |
| chiblade | `troop-chiblade.png` | 120 | 🔄 |
| ronin_blade | `troop-ronin_blade.png` | 136 | 🔄 |
| straw_crew | `troop-straw_crew.png` | 136 | 🔄 |
| flame_spirit | `troop-flame_spirit.png` | 136 | 🔄 |
| soul_leech | `troop-soul_leech.png` | 136 | ✅ art forged (life-steal troop — code still pending) |

## 5. UI

| key | file | size | status | note |
|---|---|---|---|---|
| ui-credit | `sprites/ui-credit.png` | 64×64 | ✅ | The CREDIT coin (replaces 💰/$). Gold disc + violet rune/gem. |
| icon-ground | `sprites/icon-ground.png` | 48×48 | 🗂 | Troop type: ground unit (`#9aa6cc`). |
| icon-fly | `sprites/icon-fly.png` | 48×48 | 🗂 | Flying — needs anti-air (`#74c0fc`). |
| icon-camo | `sprites/icon-camo.png` | 48×48 | 🗂 | Camo (an eye) — needs a detector (`#c8a8ff`). |
| icon-armored | `sprites/icon-armored.png` | 48×48 | 🗂 | Armored / tanky (a shield) (`#ffb05a`). |
| icon-split | `sprites/icon-split.png` | 48×48 | 🗂 | Splits into more (`#ffd23b`). |
| icon-regen | `sprites/icon-regen.png` | 48×48 | 🗂 | Heals — a cross/plus (`#3ddc97`). |
| icon-jam | `sprites/icon-jam.png` | 48×48 | 🗂 | Blocks detection — a no-symbol (`#ff7a88`). |
| icon-swarm | `sprites/icon-swarm.png` | 48×48 | 🗂 | Many cheap bodies — a cluster (`#d9d2b8`). |
| icon-gift | `sprites/icon-gift.png` | 48×48 | 🗂 | Life-GIFT troop — a heart/plus, soul-green (`#5fe0a0`). |

The `icon-*` set draws on send-dock tiles + a selected tower's HITS row; procedural glyphs draw
until forged (see SPRITE-SPEC §4). 48×48, transparent, legible at ~12 px.

## 5b. Soulbound set (life-gift towers — WIRED + live, art pending)

Each refunds lives to the SENDER on cross (0 leak damage). See SPRITE-SPEC "Soulbound set".

| key | base 176 | elite 208 | portrait 256 | troop 136 | status |
|---|---|---|---|---|---|
| soulbinder (support) | `tower-soulbinder.png` | `-elite` | `portrait-soulbinder` + `-elite` | `troop-soul_leech.png` ✅ | 🗂 |
| wraithcaller (shadow, camo) | `tower-wraithcaller.png` | `-elite` | `portrait-wraithcaller` + `-elite` | `troop-wraith.png` | 🗂 |
| revenant_caller (arcane, flying) | `tower-revenant_caller.png` | `-elite` | `portrait-revenant_caller` + `-elite` | `troop-revenant.png` | 🗂 |

## 5c. Upgrade-overhaul round (NEW — wired + live with procedural fallbacks, art pending)

All drop-in by filename (same loader/synth scheme: base 176 / elite 208 / `-a/-b/-c` path variants 208 /
`portrait-<key>` + `-elite` 256 auto-synthesised). Top-down, fantasy-realism, transparent bg.

**Bank tower** (support; 0-damage economy engine — a fortified vault / treasury: gold + emerald, coins,
ledger, vault door. Capital path = grander vault; Knowledge path = library/observatory; Security path =
guards/turrets). Its troops are flying money.

| key | base 176 | elite 208 | path variants 208 | portrait 256 | troop 120 |
|---|---|---|---|---|---|
| bank (support) | `tower-bank.png` | `tower-bank-elite.png` | `tower-bank-a/-b/-c.png` | `portrait-bank` + `-elite` | `troop-bank_note.png` (glowing gold coin/banknote) · `troop-wire_note.png` (bigger crypto-coin ₿, soul-green) |

**Rush + power variant troops** (path-unlocked sent troops; tinted by their tower's category):

| key | size | art |
|---|---|---|
| `troop-blitzling.png` | 96×96 | RUSH — a tiny crimson speed-blur / dart (motion streaks); reads FAST + fragile |
| `troop-shadowling.png` | 96×96 | RUSH — a violet camo speed-blur (smoke wisps); fast + sneaky |
| `troop-iron_wall.png` | 152×152 | POWER (siege orange) — a hulking riveted iron slab/golem; heavily armored |
| `troop-arc_titan.png` | 144×144 | POWER (arcane azure) — a big crystalline arcane golem |

**Tier-5 ultimate forms (optional):** tier 5 renders the dominant-path variant (`tower-<key>-a/-b/-c`).
For a distinct "ultimate" T5 look, forge grander versions of those same files — no new keys, pure drop-in.

## 6. Maps — PATH-FIRST backdrops ✅ (v6 — supersedes the v5.1 green-line re-forge)

Lane backdrops `sprites/maps/<key>.png` **1080×1440**. **The HOW is SPRITE-SPEC.md §v6 — read it first.**
In one breath: the **`path` in `content/maps.ts` is the source of truth**; the backdrop is generated to
MATCH it, not the reverse. We generate a themed biome TERRAIN plate per map (gpt-image, NO road) and
`scripts/compose_maps.py` carves the AUTHORED road onto it at path×2 → the painted road IS the lane, and
the in-game track (drawn from the same path) sits dead-on it. **No tracing, no drift** (fixes feedback #15
"the maps are still so poorly aligned").

> **‼️ Why v6 (the inversion):** v5.1 had the forge paint a road, then `trace_maps.py` traced it back into
> the code `path` — an error-prone round-trip that made the painted road and the creep lane DRIFT. v6
> removes the trace entirely: author the path, generate terrain, composite the road from the path. The
> green-line / img2img variant is the ideal when MCP `edit_image` works (it's broken on this box — uploads
> as octet-stream); the **generate + composite** variant shipped this round.

**🖼 Render mode:** HD PAINTERLY full-scene terrain at **1024×1536** (gpt-image `generate_image`, quality
high), resized to 1080×1440 by compose_maps — NO `$generate2dsprite` / pixel forge. The TERRAIN must have
**NO road / path / text / UI / border** (the road is composited after). Per-map terrain prompts: SPRITE-SPEC §v6.

**Status: 🔄 RE-FORGE all 8 in a Codex session (img2img).** The auto generate+composite pass shipped but
UNDER-DELIVERS — the composited road is geometrically aligned, but the generated terrain's own features (lava
rivers, ice cracks, nave rows) don't follow the line, so it still reads "not lined up." **Use the Codex img2img
recipe + the 8 copy-paste EDIT prompts in `SPRITE-SPEC.md §v6`** (start from the `scripts/_path_ref/<key>.png`
green guides; theme so the road IN the art runs along the line; then `clean_maps.py` keys the green out). The
table below is reference — route SHAPE comes from the authored `path`; **biome to keep** is the prompt body:

| key | file | the road (ENTRANCE ➜ EXIT) | biome to keep | status |
|---|---|---|---|---|
| serpentine | `maps/serpentine.png` | upper-LEFT ➜ a graveyard trail **snaking down in big lazy S-bends** (full height) ➜ lower-LEFT | purple foggy graveyard — keep grass/moss olive | 🔄 |
| crossbones | `maps/crossbones.png` | upper-LEFT ➜ a road that sweeps down and **crosses itself once near center** (the skull-&-crossbones X) — one clean crossing, not a tangle ➜ lower-LEFT | purple skull-&-crossbones bone-yard | 🔄 |
| emberfall | `maps/emberfall.png` | upper-LEFT ➜ a path **winding down between rivers of lava** in broad switchbacks ➜ lower-LEFT | volcanic lava/ash + purple obelisks | 🔄 |
| frostmaw | `maps/frostmaw.png` | upper-LEFT ➜ a road **spiralling inward across the glacier** to a central arena ➜ **CENTER** | frozen glacier, blue, aurora | 🔄 |
| toxmire | `maps/toxmire.png` | top-CENTER ➜ a boggy trail **winding down the fen in a long lazy S** ➜ bottom-CENTER | poison fen — keep greens DULL olive | 🔄 |
| cathedral | `maps/cathedral.png` | top-CENTER ➜ a **processional road weaving side-to-side between the pews** down the nave ➜ bottom-CENTER | ruined gothic nave — stained glass, moonlit pews, gold, dark | 🔄 |
| chasm | `maps/chasm.png` | upper-LEFT ➜ **the bone bridge zig-zagging across the red chasm** in long spans ➜ lower-RIGHT | bone bridge over a bottomless **RED** chasm, embers | 🔄 |
| catacomb | `maps/catacomb.png` | upper-LEFT ➜ a road **threading through the maze of bone tunnels** (a clear single route) ➜ lower-LEFT | cramped ossuary, bone walls, brown/tan | 🔄 |

The terrain needs no baked road — `compose_maps.py` carves the route from the authored `path`, so the
backdrop always matches the lane exactly. Re-theme a map = regenerate its terrain plate + re-run
`compose_maps.py` (the path, and thus the alignment, never moves).

## 6b. Lobby / menu backdrop (NEW — the pretty load-in)

| key | `sprites/menu-bg.png` | art direction |
|---|---|---|
| menu-bg | `sprites/menu-bg.png` **1920×1080** | EPIC key art for the lobby/menu backdrop — a necro tower-defense battle vista (two lanes, undead tide, violet/bone palette). **Forge it PRE-BLURRED** (gaussian, heavy) — the client draws it scale-to-cover behind the menus with NO runtime blur (runtime blur renders BLACK in headless). Until forged, a procedural violet gradient shows. |

The status-icon stretch set (`sprites/fx/status-*.png` 32×32) is as specced in SPRITE-SPEC §Stretch — low priority.

---

> Keep this list + `SPRITE-SPEC.md` in lockstep with `src/render/sprite-manifest.ts`.

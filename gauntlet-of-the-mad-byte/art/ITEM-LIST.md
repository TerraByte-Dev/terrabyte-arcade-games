# Gauntlet of the Mad Byte — Item & Entity List (sprite source)

The running list of **every** item / class / monster / prop / portal / tile in the
game, so the **Codex sprite forge** can batch-generate art. Pipeline: drop a PNG
into `art/sprites/<path>` by the exact filename below — the loader
(`src/render/sprites.ts`) falls back to a sized color placeholder until then, so
nothing breaks and art is pure drop-in. Keep this in lockstep with
`SPRITE-SPEC.md` (style/size authority) and `src/render/sprite-manifest.ts` (the
wired list). All sprites: **transparent PNG (RGBA), pixel-art, image-smoothing
OFF, "corrupted terabyte" glitch/CRT theme, neon-on-near-black**.

**Status legend:** ✅ wired + art present · ◐ wired, art = placeholder (generate it) · ☐ planned (spec ready, not wired yet).

---

## Classes (player bodies)

4 classes share 4 weapon types (RotMG-style). The body sprite is looked up by
`classId`; players are told apart by an engine-drawn slot ring + nameplate, so ONE
sprite per class covers all seats. Walk cycles optional (renderer is static today).

| key | file | size | status | description |
|---|---|---|---|---|
| `wizard` | `sprites/wizard-idle.png` | 28×28 | ✅ | Robed data-mage; purple robe `#6f7bd6`, cyan glyph trim, faceless hood. Glass-cannon. |
| `knight` | `sprites/knight-idle.png` | 30×30 | ✅ (wires in P4) | Heavy armored silhouette, shield glint, steel `#b8c0d8`. Tanky melee (sword). |
| `archer` | `sprites/archer-idle.png` | 26×30 | ✅ (wires in P4) | Slim, hooded, quiver on back, green `#7dff9e` accents. Ranged (bow). |
| `priest` | `sprites/priest-idle.png` | 28×28 | ✅ (wires in P4) | Pale robe, halo glyph, gold `#ffd23b` trim. Support/self-heal (staff). **No pets, ever.** |
| `wizard-walk` | `sprites/wizard-walk.png` | 28×28 ×4 (strip 112×28) | ☐ | 4-frame walk cycle, same robe. |

## Weapon types (how a weapon fires — P4)

The equipped **weapon's type** drives the projectile (count / spread / speed /
range / melee); ATT scales its damage, DEX its fire rate. Classes share types.

| type | fires | feel |
|---|---|---|
| `wand` | 1 fast cyan bolt | wizard/priest — steady single-target |
| `staff` | 2-bolt narrow spread, slower + harder | wizard/priest — area |
| `bow` | 1 long-range fast arrow | archer — reach + kiting |
| `sword` | 3-shot short melee arc, high dmg | knight — get-in-close |

## Items — weapons (by type, P4/P5 tiers)

Slot `weapon`. `weaponType` decides how it fires; rarity rises with bag color
(common → uncommon → **WHITE**). Starter weapon is per-class.

| key | file | size | type | rarity | status | description |
|---|---|---|---|---|---|---|
| `wand-basic` | `sprites/item/wand-basic.png` | 16×16 | wand | common | ✅ | Starter data-wand; small cyan bolt. Wizard start. |
| `staff-sharded` | `sprites/item/staff-sharded.png` | 16×16 | staff | common | ✅ | +ATT cracked-crystal staff. |
| `wand-buffered` | `sprites/item/wand-buffered.png` | 16×16 | wand | uncommon | ✅ | +DEX pipeline wand. |
| `wand-overflow` | `sprites/item/wand-overflow.png` | 16×16 | wand | uncommon | ✅ | +ATT overflow wand; bolt bleeds extra glyphs. |
| `wand-quantum` | `sprites/item/wand-quantum.png` | 16×16 | wand | WHITE | ✅ | Wizard white wand — +ATT/+DEX; superposed twin-bolt shimmer. |
| `kernel-core` | `sprites/item/kernel-core.png` | 16×16 | staff | WHITE | ✅ | Build-bender: +ATT/+DEX, +1 shot; glowing core. |
| `staff-cascade` | `sprites/item/staff-cascade.png` | 16×16 | staff | uncommon | ✅ | +ATT/+WIS cascade staff; tiered crystal head. |
| `sword-rusty` | `sprites/item/sword-rusty.png` | 16×16 | sword | common | ✅ | Knight start. Pitted iron short-sword, faint rust-glitch. |
| `sword-checksum` | `sprites/item/sword-checksum.png` | 16×16 | sword | uncommon | ✅ | +ATT/+DEF checksum blade; hash-etched fuller. |
| `bow-shortbow` | `sprites/item/bow-shortbow.png` | 16×16 | bow | common | ✅ | Archer start. Bent-cable shortbow, taut data-string. |
| `bow-recursive` | `sprites/item/bow-recursive.png` | 16×16 | bow | uncommon | ✅ | +DEX/+SPD recursive bow; nested limbs. |
| `staff-acolyte` | `sprites/item/staff-acolyte.png` | 16×16 | staff | common | ✅ | Priest start. Pale rod, halo crystal. |
| `blade-defrag` | `sprites/item/blade-defrag.png` | 16×16 | sword | Legendary | ✅ | Knight legendary — segmented defrag-blade, cyan edge. (BOOMERANG arc enchant-weapon.) |
| `bow-longscan` | `sprites/item/bow-longscan.png` | 16×16 | bow | Legendary | ✅ | Archer legendary — long-scan recurve; PIERCES a whole line. |

## Items — ability (slot `ability` — the class special)

| key | file | size | rarity | status | description |
|---|---|---|---|---|---|
| `spell-bolt` | `sprites/item/spell-bolt.png` | 16×16 | common | ✅ | Wizard — fan of bolts (MP). |
| `seal-guard` | `sprites/item/seal-guard.png` | 16×16 | common | ✅ | Knight — shield-bash seal (knockback ring). |
| `quiver-volley` | `sprites/item/quiver-volley.png` | 16×16 | common | ✅ | Archer — arrow volley (wide cone). |
| `sigil-mend` | `sprites/item/sigil-mend.png` | 16×16 | common | ✅ | Priest — self-mend sigil (heal, no pets). |

## Items — armor (slot `armor`) + rings (slot `ring`)

| key | file | size | slot | rarity | status | description |
|---|---|---|---|---|---|---|
| `robe-parity` | `sprites/item/robe-parity.png` | 16×16 | armor | common | ✅ | +HP/+DEF cloth robe. |
| `cloak-static` | `sprites/item/cloak-static.png` | 16×16 | armor | uncommon | ✅ | +SPD/+HP static-shimmer cloak. |
| `plate-firewall` | `sprites/item/plate-firewall.png` | 16×16 | armor | uncommon | ✅ | +HP/+DEF firewall plate; heavy ember-lit slabs. |
| `aegis-bitstream` | `sprites/item/aegis-bitstream.png` | 16×16 | armor | WHITE | ✅ | +HP/+DEF/+SPD; shield glint. |
| `shroud-phantom` | `sprites/item/shroud-phantom.png` | 16×16 | armor | WHITE | ✅ | +HP/+SPD/+DEX phantom shroud; half-transparent flicker. |
| `ring-clock` | `sprites/item/ring-clock.png` | 16×16 | ring | common | ✅ | +MP clock crystal. |
| `ring-heatsink` | `sprites/item/ring-heatsink.png` | 16×16 | ring | common | ✅ | +DEF heat sink. |
| `ring-cache` | `sprites/item/ring-cache.png` | 16×16 | ring | uncommon | ✅ | +HP/+MP cache ring; layered memory band. |
| `ring-thread` | `sprites/item/ring-thread.png` | 16×16 | ring | uncommon | ✅ | +DEX/+SPD thread ring; spun-fiber loop. |
| `register-vampiric` | `sprites/item/register-vampiric.png` | 16×16 | ring | WHITE | ✅ | +ATT, lifesteal register. |
| `ring-overclock` | `sprites/item/ring-overclock.png` | 16×16 | ring | WHITE | ✅ | +ATT/+DEX overclock ring; pulsing red core. |

## Items — NEW tiers: Uncommon (green) + Epic (purple)

The rarity ladder is now **5-tier**: Common(grey) → **Uncommon(green `#5fe07a`)** →
Rare(blue `#66e0ff`) → **Epic(purple `#b066ff`)** → Legendary(gold `#ffd23b`).
The old `uncommon`(blue) items are now **Rare** and the old `white`(gold) items are
now **Legendary** — SAME glow, so their existing PNGs are unchanged. These 12
new icons are forged. All `16×16`, transparent, pixel-art, neon-on-near-black.

| key | file | size | type/slot | tier | status | description |
|---|---|---|---|---|---|---|
| `wand-leaky` | `sprites/item/wand-leaky.png` | 16×16 | wand | Uncommon (green) | ✓ | +DEX leaky data-wand; faint green drip. |
| `staff-spindle` | `sprites/item/staff-spindle.png` | 16×16 | staff | Uncommon (green) | ✓ | +ATT spindle staff; thin green crystal. |
| `bow-greenstick` | `sprites/item/bow-greenstick.png` | 16×16 | bow | Uncommon (green) | ✓ | +DEX/+SPD green-twig bow. |
| `sword-nicked` | `sprites/item/sword-nicked.png` | 16×16 | sword | Uncommon (green) | ✓ | +ATT/+DEF nicked blade, green edge-gleam. |
| `garb-mesh` | `sprites/item/garb-mesh.png` | 16×16 | armor | Uncommon (green) | ✓ | +HP/+DEF mesh garb, green weave. |
| `ring-trickle` | `sprites/item/ring-trickle.png` | 16×16 | ring | Uncommon (green) | ✓ | +MP/+HP trickle ring, green bead. |
| `wand-eigen` | `sprites/item/wand-eigen.png` | 16×16 | wand | Epic (purple) | ✓ | +ATT/+DEX eigen-wand; purple resonance. |
| `staff-fractal` | `sprites/item/staff-fractal.png` | 16×16 | staff | Epic (purple) | ✓ | +ATT/+WIS fractal staff; recursive violet head. |
| `bow-parallax` | `sprites/item/bow-parallax.png` | 16×16 | bow | Epic (purple) | ✓ | +DEX/+SPD parallax bow; split purple limbs. |
| `blade-segfault` | `sprites/item/blade-segfault.png` | 16×16 | sword | Epic (purple) | ✓ | +ATT/+DEF segfault blade; glitch-purple fracture. |
| `carapace-daemon` | `sprites/item/carapace-daemon.png` | 16×16 | armor | Epic (purple) | ✓ | +HP/+DEF daemon carapace; chitin purple plates. |
| `ring-mmap` | `sprites/item/ring-mmap.png` | 16×16 | ring | Epic (purple) | ✓ | +HP/+MP mmap ring; paged purple band. |

## Items — consumables (stat potions, P3 — LIVE)

Drunk from the inventory (click); each permanently raises one of the 8 stats toward
its cap. Drop as a quarter of non-white loot. All 8 stat-potion sprites are present.

| key | file | size | raises | status |
|---|---|---|---|---|
| `pot-life` | `sprites/item/pot-life.png` | 16×16 | +20 Max HP (red flask `#ff5277`) | ✅ |
| `pot-mana` | `sprites/item/pot-mana.png` | 16×16 | +10 Max MP (cyan flask `#5fd0ff`) | ✅ |
| `pot-att` | `sprites/item/pot-att.png` | 16×16 | +2 ATT (orange `#ff8b5f`) | ✅ |
| `pot-def` | `sprites/item/pot-def.png` | 16×16 | +2 DEF (steel `#b8c0d8`) | ✅ |
| `pot-spd` | `sprites/item/pot-spd.png` | 16×16 | +2 SPD (green `#7dff9e`) | ✅ |
| `pot-dex` | `sprites/item/pot-dex.png` | 16×16 | +2 DEX (gold `#ffd23b`) | ✅ |
| `pot-vit` | `sprites/item/pot-vit.png` | 16×16 | +2 VIT (pink `#ff5bd0`) | ✅ |
| `pot-wis` | `sprites/item/pot-wis.png` | 16×16 | +2 WIS (violet `#c08bff`) | ✅ |

> Potion sprites: a small flask/vial silhouette, the listed accent color glowing
> inside, a tiny stat glyph etched on the glass. Read at 16px.

## Items — consumables (instant HP/MP heals, LIVE)

RotMG-style **drink-to-restore-NOW** potions (distinct from the permanent stat
potions above): clicking one instantly restores HP/MP (capped, no waste at full),
and they're the common survival drop now that the realm is lethal. They also load
into the new **consumable quick-slots** (2 stacking slots, keys F / V). Make them
read clearly different from the magenta/cyan *stat* potions — bolder, rounder
"quaff" flasks with a USE glyph, not a stat glyph.

| key | file | size | restores | status |
|---|---|---|---|---|
| `hp-potion` | `sprites/item/hp-potion.png` | 16×16 | +150 HP — bold **red** `#ff3b4e` flask, white cross/`+` glyph | ✅ |
| `mp-potion` | `sprites/item/mp-potion.png` | 16×16 | +100 MP — bold **blue** `#3b8bff` flask, white spark/bolt glyph | ✅ |

## Monsters (Realm) + bosses

Each minion has a DISTINCT behavior + danmaku primitive (server-driven); the sprite
is just the silhouette. Boss keys match the sim `type` + `BOSS_DEFS`.

| key | file | size | status | description |
|---|---|---|---|---|
| `bit` | `sprites/minion-bit.png` | 18×18 | ✅ | **swarm** — 1/0 glyph blob, green; weak, melee. |
| `packet` | `sprites/minion-packet.png` | 22×16 | ✅ | **kite** — cyan packet; aimed shotgun. |
| `daemon` | `sprites/minion-daemon.png` | 26×26 | ✅ | **orbit** — orange daemon; radial bursts; tanky. |
| `sentinel` | `sprites/mon-sentinel.png` | 28×28 | ✅ | **turret** — violet hover-turret; rotating spokes. |
| `crawler` | `sprites/mon-crawler.png` | 24×20 | ✅ | **charger** — pink dasher; telegraph → lunge → gapped wall. |
| `chkdsk` | `sprites/boss-chkdsk.png` | 96×96 | ✅ | CHKDSK.EXE — teaching boss (3 phases). |
| `k3rn3l` | `sprites/boss-k3rn3l.png` | 96×96 | ✅ | K3RN3L P4N1C — marquee boss (4 phases; telegraphs then DASHES across the arena — no longer random-teleports). |
| `root_kit` | `sprites/boss-root-kit.png` | 96×96 | ✅ | ROOT-KIT, the Hermit Daemon — cable-tentacle core (realm event god). |
| `madbyte` | `sprites/boss-madbyte.png` | 120×120 | ✅ | MADBYTE.EXE — the Shatters finale (multi-element prism). |
| `defrag-twins` | `sprites/boss-defrag-twins.png` | 64×64 (×2 placed) | ✅ art / ☐ unwired | THE DEFRAG TWINS — linked pair; PNG exists but no `BOSS_DEFS` entry yet. |

### Dungeon enemies (15) + dungeon gods (6) — ☐ FORGE (see the top of SPRITE-SPEC.md for prompts)

The dungeon overhaul added 15 biome enemies (`mon-<key>.png`) + 6 unique dungeon gods
(`boss-<key>.png`). `key` MUST equal the sim `MonsterType`/`BossKey`. All have manifest rows +
biome-tinted fallbacks today. Full per-asset prompts + palettes live in **SPRITE-SPEC.md**
("Dungeon-specific ENEMIES" / "Dungeon + event BOSSES"); this is the lockstep checklist.

| key | file | size | status |
|---|---|---|---|
| `slagling` / `cinder-charger` / `forgewright` | `mon-…png` | 18×18 / 24×20 / 30×30 | ✓ lava |
| `ripple-kiter` / `drip-swarm` | `mon-…png` | 22×16 / 18×18 | ✓ water |
| `frost-turret` / `glacier-warden` | `mon-…png` | 28×28 / 30×30 | ✓ ice |
| `rot-swarm` / `plague-lober` / `corruptor` | `mon-…png` | 18×18 / 22×18 / 30×30 | ✓ toxic |
| `null-orbiter` / `void-lurker` / `singularity` | `mon-…png` | 26×26 / 24×20 / 32×32 | ✓ void |
| `static-wisp` / `arc-sentinel` | `mon-…png` | 16×16 / 28×28 | ✓ storm |
| `segfault` | `boss-segfault.png` | 96×96 | ✓ breach (circuit) god |
| `molten_core` | `boss-molten-core.png` | 104×104 | ✓ foundry (lava) god |
| `hydra_cache` | `boss-hydra-cache.png` | 112×112 | ✓ cache (water) god |
| `registrar` | `boss-registrar.png` | 104×104 | ✓ registry (ice) god |
| `leak_lord` | `boss-leak-lord.png` | 96×96 | ✓ leak (toxic) god |
| `null_oracle` | `boss-null-oracle.png` | 116×116 | ✓ nullsector (void) god |

## Nexus props + NPCs

| key | file | size | status | description |
|---|---|---|---|---|
| `prop-portal` | `sprites/prop/portal-realm.png` | 48×48 | ✅ | Realm portal (walk in → Realm). Swirling purple ring. |
| `prop-vault` | `sprites/prop/vault-chest.png` | 32×32 | ✅ | **Vault chest (SE) — FUNCTIONAL:** deposit/withdraw gear; lives in the durable save + buy slots with glory. |
| `prop-box` | `sprites/prop/mystery-box.png` | 32×32 | ✅ | **Mystery box (SW) — FUNCTIONAL:** combine 5 same-rarity gear → 1 of the next tier. |
| `prop-fountain` | `sprites/prop/nexus-fountain.png` | 40×40 | ✅ art / ☐ unwired | Central Nexus decoration; PNG present, no manifest row yet. |
| `prop-statue` | `sprites/nexus-statue.png` | 40×64 | ✅ | Sealed-run statue plinth (Hall of Fame). |
| `npc-charsel` | `sprites/prop/npc-charsel.png` | 36×52 | ✅ | Char-select NPC — terminal-keeper avatar; stand on it to pick/create one of your 2 characters. |
| `prop-hub-portal` | `sprites/prop/portal-hub.png` | 48×48 | ✓ | Nexus → dungeon HUB; gold `#ffd23b` glory-gated gateway. |
| `prop-merchant` | `sprites/prop/merchant.png` | 36×52 | ✓ | **Glory merchant (N of vault) — FUNCTIONAL:** sell unwanted gear for glory. A hooded data-broker NPC, green `#7dff9e` ledger glow. |

## Portals (realm → realm, dungeon rift, exit)

Currently drawn as procedural glowing rings. Generating sprites lets them read as
real portals. Each is a flat top-down ring/disc; the engine adds the pulse glow.

| key | file | size | status | description |
|---|---|---|---|---|
| `portal-realm` | `sprites/prop/portal-realm.png` | 48×48 | ✅ | Nexus → Realm. Purple `#b066ff` swirl. |
| `portal-rift` | `sprites/prop/portal-rift.png` | 56×56 | ✅ | Realm dungeon **BREACH** rift — pink `#ff6b9d` torn tear. |
| `portal-exit` | `sprites/prop/portal-exit.png` | 44×44 | ✅ | Dungeon **EXIT** back to the Realm — cyan ring. (Also reused for the new boss-kill exit.) |
| `portal-door` | `sprites/prop/portal-door.png` | 56×56 | ✓ | Multi-room **OPEN** door (engine tints by element); inward-arrow glyph. |
| `portal-door-locked` | `sprites/prop/portal-door-locked.png` | 56×56 | ✓ | Multi-room **SEALED** door; dim grey/red ring + lock glyph. |

## Ground / map tiles (NEW — environment)

The world ground is currently a flat fill. A **64×64 seamless, tileable** PNG per
zone lets the renderer tile the floor for a real map feel. Author edge-matched
(top↔bottom, left↔right) so it tiles without seams. Subtle — it sits UNDER
everything, so low contrast, no bright focal points.

| key | file | size | status | description |
|---|---|---|---|---|
| `tile-nexus` | `sprites/tiles/tile-nexus.png` | 64×64 | ✅ | Nexus floor — calm dark hex/grid plating, faint cyan seams. Safe-zone feel. |
| `tile-realm` | `sprites/tiles/tile-realm.png` | 64×64 | ✅ | Realm ground — corrupted data-soil, dim magenta bit-rot flecks. |
| `tile-realm-edge` | `sprites/tiles/tile-realm-edge.png` | 64×64 | ✅ | Optional realm border/void variant (darker, glitch static). |

## Dungeon tiles (per dungeon type)

Each dungeon instance gets its own floor tile (also 64×64 seamless). Dungeon defs
live in `src/sim/dungeons.ts` (`breach`, `vault`, …); the key matches the def id as
`tile-dgn-<id>`.

| key | file | size | status | description |
|---|---|---|---|---|
| `tile-dgn-breach` | `sprites/tiles/tile-dgn-breach.png` | 64×64 | ✅ | THE BREACH — cracked black slab, pink fracture lines + glitch sparks. (legacy) |
| `tile-dgn-vault` | `sprites/tiles/tile-dgn-vault.png` | 64×64 | ✅ | Vault dungeon — cold metal grid, gold rivets. (legacy) |

### Dungeon ELEMENT tiles (the continuous-map engine keys off these) — ☐ FORGE

64×64 seamless, low-contrast (sits under everything). Each dungeon room's element picks its
floor tile + accent. Full palettes in SPRITE-SPEC.md ("Dungeon ELEMENT tiles").

| key | file | size | status |
|---|---|---|---|
| `tile-dgn-circuit` | `sprites/tiles/tile-dgn-circuit.png` | 64×64 | ✓ teal board + cyan traces |
| `tile-dgn-lava` | `sprites/tiles/tile-dgn-lava.png` | 64×64 | ✓ basalt + orange cracks |
| `tile-dgn-water` | `sprites/tiles/tile-dgn-water.png` | 64×64 | ✓ deep blue caustics |
| `tile-dgn-ice` | `sprites/tiles/tile-dgn-ice.png` | 64×64 | ✓ pale frost + cracks |
| `tile-dgn-toxic` | `sprites/tiles/tile-dgn-toxic.png` | 64×64 | ✓ green sludge bubbles |
| `tile-dgn-void` | `sprites/tiles/tile-dgn-void.png` | 64×64 | ✓ near-black + purple static |
| `tile-dgn-storm` | `sprites/tiles/tile-dgn-storm.png` | 64×64 | ✓ violet arcs + scanlines |

> Loot bags, bullets, telegraphs, HP bars, the minimap, and the whole
> inventory/vault frame are **procedural — never sprites.** Don't generate art for
> them. Update this file whenever an item/class/monster/prop/portal/tile is added.

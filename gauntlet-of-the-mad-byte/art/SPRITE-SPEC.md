# Gauntlet of the Mad Byte — Sprite Spec

The forge-facing source of truth for every sprite the game loads. Sprites are
**generated externally** (the Codex sprite forge) from this spec and dropped into
`art/sprites/` by filename — **no code change required**.

## Pipeline (how drop-in works)

- `art/` is vite's `publicDir`. Files under `art/sprites/` are served at
  `/sprites/<filename>` (dev server + production build alike).
- The in-code manifest is `src/render/sprite-manifest.ts` — it mirrors the table
  below. Each entry's `file` is the served path; its `w`/`h` are the native size.
- Until a real PNG exists at that path, the loader (`src/render/sprites.ts`)
  draws a **correctly-sized solid-color placeholder** (the entry's `color` +
  a short label). So the game is fully playable today; dropping in
  `art/sprites/wizard-idle.png` makes it appear on the next reload, no rebuild in
  dev (vite serves `publicDir` live).
- **Bullets, telegraphs, HP bars, and HUD are NEVER sprites.** They are drawn
  procedurally in canvas (`src/render/glow.ts`, `src/render/telegraphs.ts`) per
  the spec's telegraph grammar. Do not generate art for them.

## Global style notes

- **Fiction:** the corrupted realm of the Mad Byte — a failing terabyte drive.
  Bit-rot minions, glitch-mage bosses (CHKDSK.EXE, K3RN3L P4N1C, …). Neon-on-dark,
  CRT/glitch accents. Party accent purple `#b066ff`; arena ink near-black `#03040a`.
- **All sprites: transparent background (PNG, RGBA).** Trim to the bounding box;
  the loader centers them.
- **Pixel-art, crisp** — rendered with image smoothing OFF. Author at native size
  (no pre-scaling); the renderer scales to the arena.
- Top-down / slight-3/4 view to match the danmaku camera. Readable silhouette at
  small size — the player hitbox is tiny (7 px), so the **center** of each
  character should read as its core.

---

## ▶ FORGED ✓ — the post-S8 art set (32 assets, dropped in + LIVE 2026-06-15)

**All ✓ below — every wired sprite key now has matching art; nothing renders a fallback.**
This was the "remaining to forge" checklist; the owner generated + dropped all 32 PNGs and
they're verified against `src/render/sprite-manifest.ts` (filename = manifest `file`, so
they wired with no code change) and deployed. Kept as the record of the batch + the per-asset
prompts/palettes (detailed tables further down). To RE-art any one, drop a same-named PNG.

**Dungeon enemies — 15** (`art/sprites/mon-<key>.png`, top-down, transparent, biome-tinted):
- ✓ lava: `mon-slagling` 18×18 · `mon-cinder-charger` 24×20 · `mon-forgewright` 30×30
- ✓ water: `mon-ripple-kiter` 22×16 · `mon-drip-swarm` 18×18
- ✓ ice: `mon-frost-turret` 28×28 · `mon-glacier-warden` 30×30
- ✓ toxic: `mon-rot-swarm` 18×18 · `mon-plague-lober` 22×18 · `mon-corruptor` 30×30
- ✓ void: `mon-null-orbiter` 26×26 · `mon-void-lurker` 24×20 · `mon-singularity` 32×32
- ✓ storm: `mon-static-wisp` 16×16 · `mon-arc-sentinel` 28×28

**Dungeon gods — 6** (`art/sprites/boss-<key>.png`, top-down, larger, neon-on-near-black):
- ✓ `boss-segfault` 96×96 · `boss-molten-core` 104×104 · `boss-hydra-cache` 112×112
- ✓ `boss-registrar` 104×104 · `boss-leak-lord` 96×96 · `boss-null-oracle` 116×116

**Element floor tiles — 7** (`art/sprites/tiles/tile-dgn-<element>.png`, 64×64 seamless, low-contrast):
- ✓ `tile-dgn-circuit` · `tile-dgn-lava` · `tile-dgn-water` · `tile-dgn-ice` · `tile-dgn-toxic` · `tile-dgn-void` · `tile-dgn-storm`

**Dungeon doors + hub portal + merchant — 4** (`art/sprites/prop/`):
- ✓ `portal-door.png` 56×56 (open, engine-tinted by element) · `portal-door-locked.png` 56×56 (sealed) · `portal-hub.png` 48×48 (Nexus→hub, gold) · `merchant.png` 36×52 (Nexus glory-merchant NPC, green `#7dff9e`)

---

## Wired in code today (real PNGs are dropped in ✓)

Every row below is loaded by `src/render/sprite-manifest.ts` right now. **The
forge PNGs are present in `art/sprites/`** (player, 5 monsters, 2 bosses, the 11
equipment icons under `item/`, and the nexus props under `prop/`), so the game
renders real art — the solid-color placeholder is only the fallback if a file is
missing. Players are told apart by an engine-drawn slot ring + nameplate, so ONE
wizard art covers all seats. Loot bags + bullets stay procedural (glowing diamonds
/ additive glow) — no sprite needed.

Each realm minion now has a DISTINCT movement behavior + danmaku primitive (so a
crowd reads as a mixed threat), and the two bosses are live (HP-threshold phases,
combo→stagger rhythm, an unclearable ambient layer) in both realm "god" events and
at the core of instanced **dungeons**. The sprite is just the silhouette — behavior
and bullets are engine-driven.

| key | file | size (px) | frames | behavior + palette / style |
|---|---|---|---|---|
| `wizard` | `sprites/wizard-idle.png` | 28×28 | 1 | Player. Robed data-mage; purple robe `#6f7bd6`, cyan glyph trim; faceless hooded; faint scanline glow. |
| `bit` | `sprites/minion-bit.png` | 18×18 | 1 | **swarm** — flickering 1/0 glyph blob, green-on-dark; weak, fans around you in numbers, melee. |
| `packet` | `sprites/minion-packet.png` | 22×16 | 1 | **kite** — corrupted cyan data packet; holds its distance and peppers an aimed shotgun. |
| `daemon` | `sprites/minion-daemon.png` | 26×26 | 1 | **orbit** — heavier orange daemon; circles you lobbing radial bursts; tanky. |
| `sentinel` | `sprites/mon-sentinel.png` | 28×28 | 1 | **turret** — slow hovering violet `#c9a0ff` sentinel; near-stationary, fires rotating spokes. Tanky. |
| `crawler` | `sprites/mon-crawler.png` | 24×20 | 1 | **charger** — fast pink `#ff5f8b` dasher; telegraphs (red ring), lunges for a melee hit, lobs a gapped wall on recovery. |
| `chkdsk` | `sprites/boss-chkdsk.png` | 96×96 | 1 | CHKDSK.EXE — scrolling-error-text monolith; cyan terminal glow. Teaching boss (3 phases, drifts). |
| `k3rn3l` | `sprites/boss-k3rn3l.png` | 96×96 | 1 | K3RN3L P4N1C — glitch-mage; magenta/purple corruption. Marquee (4 phases); telegraphs then DASHES across the arena (chaseable) rather than random-teleporting. |

**Portals & telegraphs are procedural (not sprites):** the realm→realm portal, the
dungeon **rift** (pink ring, "⌖ THE BREACH"), and the dungeon **exit** portal are
drawn as glowing rings; the charger melee wind-up is a pulsing red ring; boss bars,
the low-HP vignette, kill-pops, HP bars, and the inventory/vault frame are all
canvas. Don't generate art for them.

---

## Upcoming (art already forged ✓ — awaiting the system, not yet wired)

These PNGs are **already present in `art/sprites/`** but nothing in code uses them
yet — they wait on their feature (more classes, the rest of the boss pool, the
walk-cycle renderer, sealed-run statues). Wiring one is a one-line manifest entry
(or a `BOSS_DEFS`/`DUNGEON_DEFS` entry) — then move its row up.

| key | file | size | frames | notes |
|---|---|---|---|---|
| `wizard-walk` | `sprites/wizard-walk.png` | 28×28 | 4 (strip 112×28) | 4-frame walk cycle; same robe as idle. (Renderer is static today.) |
| `knight` | `sprites/knight-idle.png` | 30×30 | 1 | Heavier silhouette, shield glint. **At a fame milestone — post-5-boss-pool.** |
| `archer` | `sprites/archer-idle.png` | 26×30 | 1 | Slim, quiver. |
| `priest` | `sprites/priest-idle.png` | 28×28 | 1 | Pale robe, halo glyph. **No pets, ever.** |
| `boss-root-kit` | `sprites/boss-root-kit.png` | 96×96 | 1 | ROOT-KIT, the Hermit Daemon — cable-tentacle core. |
| `boss-defrag-twins` | `sprites/boss-defrag-twins.png` | 64×64 | 1 (×2 placed) | THE DEFRAG TWINS — linked pair. |
| `boss-madbyte` | `sprites/boss-madbyte.png` | 120×120 | 1 | MADBYTE.EXE finale. |
| `nexus-statue` | `sprites/nexus-statue.png` | 40×64 | 1 | Sealed-run statue plinth (Nexus). |

> The 4 class bodies (`wizard` ✅, `knight`/`archer`/`priest` art present) wire in
> **P4** (classes + weapon types); the renderer will pick the body by `classId`.

---

## Items, potions, weapons → see ITEM-LIST.md

The full per-item table (equipment by weapon type, the 8 stat potions, armor,
rings) is in **`ITEM-LIST.md`** — it's the running list the forge works from.
Authoring notes for the families:

- **Equipment icons** are `16×16`, centered, readable at inventory size. Weapon
  icons should read as their **weapon type** (wand = rod+bolt, staff = crystal
  head, bow = curved limb+string, sword = blade). **Rarity by glow (5-tier ladder):**
  Common grey `#8a93b0` · Uncommon **green** `#5fe07a` · Rare blue `#66e0ff` ·
  Epic **purple** `#b066ff` · Legendary gold `#ffd23b`. (The old 3-tier art still
  fits: the previous "uncommon" items are now **Rare** — same blue glow — and the
  previous "white" items are now **Legendary** — same gold. The NEW green
  Uncommon + purple Epic icons are now forged.)
- **Stat potions** (`pot-*`, `16×16`): a small flask/vial silhouette, the stat's
  accent color glowing inside, a tiny stat glyph etched on the glass.
- **Heal potions** (`hp-potion` red `#ff3b4e` / `mp-potion` blue `#3b8bff`,
  `16×16`): instant HP/MP restore (drink, or load into a quick-slot). Author them
  **distinct from the stat potions** — bolder, rounder "quaff" flask, a bright USE
  glyph (white cross/`+` for HP, spark/bolt for MP), no stat letter. They read at
  the inventory + the on-bar quick-slot size.

---

## Portals (`sprites/prop/portal-*.png`)

Top-down ring/disc the engine pulses + glows over. Flat, centered, transparent.

| key | file | size | notes |
|---|---|---|---|
| `portal-realm` | `prop/portal-realm.png` | 48×48 | ✅ Nexus → Realm; purple `#b066ff` swirl. |
| `portal-rift` | `prop/portal-rift.png` | 56×56 | ☐ dungeon BREACH rift; pink `#ff6b9d` torn tear. |
| `portal-exit` | `prop/portal-exit.png` | 44×44 | ☐ dungeon EXIT; cyan ring. |
| `portal-door` | `prop/portal-door.png` | 56×56 | ✓ **multi-room dungeon — OPEN forward door**; bright cyan/green ring + inward arrow glyph (engine tints by room element). |
| `portal-door-locked` | `prop/portal-door-locked.png` | 56×56 | ✓ **multi-room dungeon — SEALED door** ("clear the room"); dim grey/red ring + lock/chain glyph. |
| `prop-hub-portal` | `prop/portal-hub.png` | 48×48 | ✓ Nexus → dungeon HUB; purple `#b066ff` gateway, glory-gated. |

The char-select NPC is a prop too: `prop/npc-charsel.png`, `36×52` — a
terminal-keeper avatar you stand on to pick/create one of your 2 characters (P4).

---

## Ground / dungeon TILES (`sprites/tiles/*.png`) — NEW

The world floor is a flat fill today; a **seamless 64×64 tile per zone** lets the
renderer tile the ground for a real map. **Author edge-matched** (top↔bottom,
left↔right wrap with no seam). These sit UNDER everything — keep them **low
contrast, no bright focal points**, subtle theme texture only.

| key | file | size | notes |
|---|---|---|---|
| `tile-nexus` | `tiles/tile-nexus.png` | 64×64 | calm dark hex/grid plating, faint cyan seams (safe zone). |
| `tile-realm` | `tiles/tile-realm.png` | 64×64 | corrupted data-soil, dim magenta bit-rot flecks. |
| `tile-realm-edge` | `tiles/tile-realm-edge.png` | 64×64 | optional darker border/void variant. |
| `tile-dgn-breach` | `tiles/tile-dgn-breach.png` | 64×64 | cracked black slab, pink fracture lines + glitch sparks. |
| `tile-dgn-vault` | `tiles/tile-dgn-vault.png` | 64×64 | cold metal grid, gold rivets (secure storage). |

### Dungeon ELEMENT tiles (multi-room engine) — `tiles/tile-dgn-<element>.png`, 64×64 seamless

Each multi-room dungeon room carries an **element** that picks its floor tile (and an accent palette in code). These are the highest-leverage new art: they make a lava room vs a water room read as completely different worlds. Same rules — **seamless, low-contrast, sits under everything**.
| key | element | size | notes |
|---|---|---|---|
| `tile-dgn-circuit` | Circuit (baseline tech) | 64×64 | dark teal board, faint cyan `#3fd0ff` traces + solder dots. |
| `tile-dgn-lava` | Lava / Overheat | 64×64 | near-black basalt, glowing orange `#ff5a1f` cracks + ember flecks. |
| `tile-dgn-water` | Flooded Cache | 64×64 | deep blue `#2f7dff` water, subtle caustic ripples, darker edges. |
| `tile-dgn-ice` | Frozen Registry | 64×64 | pale cyan `#8fe6ff` frost over dark, hairline cracks + frosted grid. |
| `tile-dgn-toxic` | Memory Leak | 64×64 | sickly green `#7dff5a` sludge, slow bubbles, pitted dark floor. |
| `tile-dgn-void` | Null Sector | 64×64 | near-black, purple `#b066ff` star-static + faint corruption noise. |
| `tile-dgn-storm` | Static Storm | 64×64 | dark with electric violet/white `#e0c0ff` arcs + scanline flicker. |

> Tiles + portals wire alongside the **dungeon engine**. Keys +
> sizes are fixed now so they can be forged ahead. Keep this file in lockstep with
> `src/render/sprite-manifest.ts` and `ITEM-LIST.md`.

---

## Dungeon-specific ENEMIES (DUNGEON OVERHAUL) — NEW

15 new enemies, each living in only a handful of dungeons/biomes.
**Top-down, transparent background, sized to its hitbox** (the renderer draws a themed
placeholder box until the PNG drops in — game runs today). Style: small readable neon-on-dark
creatures, biome-tinted. `key` MUST equal the sim `MonsterType` string. ☐ = un-forged.

| key | file | size | biome | forge prompt |
|---|---|---|---|---|
| `slagling` | `mon-slagling.png` | 18×18 | lava | ☐ top-down molten salamander larva, glowing cracked-magma skin, orange-red `#ff7a3f`. |
| `cinder-charger` | `mon-cinder-charger.png` | 24×20 | lava | ☐ top-down hunched ember-beetle charger trailing sparks, deep orange `#ff5a1f`. |
| `forgewright` | `mon-forgewright.png` | 30×30 | lava | ☐ top-down heavy anvil-golem turret, molten seams, orange `#ff9a3f` (mini-elite). |
| `ripple-kiter` | `mon-ripple-kiter.png` | 22×16 | water | ☐ top-down darting water-skimmer/manta, translucent blue `#2f7dff`. |
| `drip-swarm` | `mon-drip-swarm.png` | 18×18 | water | ☐ top-down small blue slime droplet, pale `#5fb0ff`. |
| `frost-turret` | `mon-frost-turret.png` | 28×28 | ice | ☐ top-down four-armed ice turret with rotating frost spokes, pale cyan `#8fe6ff`. |
| `glacier-warden` | `mon-glacier-warden.png` | 30×30 | ice | ☐ top-down hulking ice-shard warden, pale cyan-white `#bdf0ff` (mini-elite). |
| `rot-swarm` | `mon-rot-swarm.png` | 18×18 | toxic | ☐ top-down small green pustule/gnat-cluster, sickly `#7dff5a`. |
| `plague-lober` | `mon-plague-lober.png` | 22×18 | toxic | ☐ top-down bloated toxin-lobber, dripping green `#9aff6a`. |
| `corruptor` | `mon-corruptor.png` | 30×30 | toxic | ☐ top-down corrupted data-spider/orbiter, sickly green `#5acc3f` (mini-elite). |
| `null-orbiter` | `mon-null-orbiter.png` | 26×26 | void | ☐ top-down void wraith ringed by a dark accretion halo, purple `#b066ff`. |
| `void-lurker` | `mon-void-lurker.png` | 24×20 | void | ☐ top-down fast shadow-charger, dark purple `#8a3fd0`. |
| `singularity` | `mon-singularity.png` | 32×32 | void | ☐ top-down slow heavy black-hole turret, purple event horizon `#c98bff` (mini-elite). |
| `static-wisp` | `mon-static-wisp.png` | 16×16 | storm | ☐ top-down tiny electric wisp/spark mote, violet-white `#e0c0ff`. |
| `arc-sentinel` | `mon-arc-sentinel.png` | 28×28 | storm | ☐ top-down tesla-coil sentinel sweeping arcs, violet `#d0a8ff` (mini-elite). |

## Dungeon + event BOSSES (DUNGEON OVERHAUL) — NEW

One unique god per dungeon + a new event god. **Top-down, transparent, larger; neon-on-near-black
glitch-mage style.** `key` MUST equal the sim `BossKey` string. ☐ = un-forged.

| key | file | size | where | forge prompt |
|---|---|---|---|---|
| `segfault` | `boss-segfault.png` | 96×96 | breach (circuit) | ☐ half-formed circuit-wraith, flickering blue-white `#3fd0ff`, glitch/static edges — reads fragile (it cowers at low HP). |
| `molten_core` | `boss-molten-core.png` | 104×104 | foundry (lava) | ☐ a lava anvil-turret core leaking `#ff5a1f`, glowing vents that flare when enraged. |
| `hydra_cache` | `boss-hydra-cache.png` | 112×112 | cache (water) | ☐ a three-headed `#2f7dff` data-serpent rising from flooded cache (the Three-Headed Query). |
| `registrar` | `boss-registrar.png` | 104×104 | registry (ice) | ☐ a crystalline ice magistrate `#8fe6ff` ringed by floating key-glyphs. |
| `leak_lord` | `boss-leak-lord.png` | 96×96 | leak (toxic) | ☐ a sprawling `#7dff5a` ooze-god, hunched/retreating silhouette (it cowers + flees collection). |
| `null_oracle` | `boss-null-oracle.png` | 116×116 | nullsector (void) | ☐ a hollow `#b066ff` eye-of-static with a swirling void-rift core (the Void That Reads You). |
| `root_kit` | `boss-root-kit.png` | 96×96 | event (realm) | ✓ forged — a hermit shrine-daemon of tangled green `#7dff5a` roots/tendrils, stationary turret. |
| `madbyte` | `boss-madbyte.png` | 120×120 | shatters (finale) | ✓ forged — a shattered-glass corruption-god with a multi-element prism core, violet-white `#e0c0ff` — the Mad Byte itself. |

> All of the above have manifest rows + correctly-sized biome-tinted fallback boxes already, so the
> game runs now; dropping a same-named PNG into `art/sprites/` needs no code change. Keep this file
> in lockstep with `src/render/sprite-manifest.ts` + `ITEM-LIST.md`. **Forged in the
> top checklist:** the 6 dungeon gods above (segfault…null_oracle), all 15 dungeon enemies, the 7
> element tiles, the 2 doors, hub portal, and merchant. `root_kit`/`madbyte`/`chkdsk`/`k3rn3l` ARE forged.

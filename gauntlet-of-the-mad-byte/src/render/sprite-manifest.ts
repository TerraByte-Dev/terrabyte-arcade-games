/**
 * Gauntlet of the Mad Byte — the in-code sprite manifest.
 *
 * Mirrors art/SPRITE-SPEC.md. Every entry is a file the user batch-generates and
 * drops into art/sprites/ (vite's publicDir), served at `file`. Until a real PNG
 * exists, the loader (sprites.ts) draws a correctly-sized solid-color placeholder
 * — the game runs today; dropped-in art needs no code change. Keys for enemies
 * and bosses match their sim `type` so the renderer can look them up directly.
 *
 * Bullets, telegraphs, shots, and HUD are procedural — never sprites.
 */

import type { SpriteSpec } from "./sprites";

export const SLOT_COLORS = ["#3fd0ff", "#ff5bd0", "#ffd23b", "#7dff9e"] as const;

export const SPRITES: SpriteSpec[] = [
  // class bodies (looked up by classId; art present for all four)
  { key: "wizard", file: "/sprites/wizard-idle.png", w: 28, h: 28, color: "#6f7bd6", label: "WIZ" },
  { key: "knight", file: "/sprites/knight-idle.png", w: 30, h: 30, color: "#b8c0d8", label: "KNT" },
  { key: "archer", file: "/sprites/archer-idle.png", w: 26, h: 30, color: "#7dff9e", label: "ARC" },
  { key: "priest", file: "/sprites/priest-idle.png", w: 28, h: 28, color: "#ffd23b", label: "PRI" },
  // minions
  { key: "bit", file: "/sprites/minion-bit.png", w: 18, h: 18, color: "#7dff9e", label: "01" },
  { key: "packet", file: "/sprites/minion-packet.png", w: 22, h: 16, color: "#5fd0ff", label: "PKT" },
  { key: "daemon", file: "/sprites/minion-daemon.png", w: 26, h: 26, color: "#ff8b5f", label: "DMN" },
  { key: "sentinel", file: "/sprites/mon-sentinel.png", w: 28, h: 28, color: "#c9a0ff", label: "SNT" },
  { key: "crawler", file: "/sprites/mon-crawler.png", w: 24, h: 20, color: "#ff5f8b", label: "CRW" },
  // dungeon-specific enemies (P2) — key === MonsterType; fallback box tinted to its biome
  { key: "slagling", file: "/sprites/mon-slagling.png", w: 18, h: 18, color: "#ff7a3f", label: "SLG" },
  { key: "cinder-charger", file: "/sprites/mon-cinder-charger.png", w: 24, h: 20, color: "#ff5a1f", label: "CDR" },
  { key: "forgewright", file: "/sprites/mon-forgewright.png", w: 30, h: 30, color: "#ff9a3f", label: "FRG" },
  { key: "ripple-kiter", file: "/sprites/mon-ripple-kiter.png", w: 22, h: 16, color: "#2f7dff", label: "RPL" },
  { key: "drip-swarm", file: "/sprites/mon-drip-swarm.png", w: 18, h: 18, color: "#5fb0ff", label: "DRP" },
  { key: "frost-turret", file: "/sprites/mon-frost-turret.png", w: 28, h: 28, color: "#8fe6ff", label: "FRT" },
  { key: "glacier-warden", file: "/sprites/mon-glacier-warden.png", w: 30, h: 30, color: "#bdf0ff", label: "GLC" },
  { key: "rot-swarm", file: "/sprites/mon-rot-swarm.png", w: 18, h: 18, color: "#7dff5a", label: "ROT" },
  { key: "plague-lober", file: "/sprites/mon-plague-lober.png", w: 22, h: 18, color: "#9aff6a", label: "PLG" },
  { key: "corruptor", file: "/sprites/mon-corruptor.png", w: 30, h: 30, color: "#5acc3f", label: "COR" },
  { key: "null-orbiter", file: "/sprites/mon-null-orbiter.png", w: 26, h: 26, color: "#b066ff", label: "NUL" },
  { key: "void-lurker", file: "/sprites/mon-void-lurker.png", w: 24, h: 20, color: "#8a3fd0", label: "VLK" },
  { key: "singularity", file: "/sprites/mon-singularity.png", w: 32, h: 32, color: "#c98bff", label: "SNG" },
  { key: "static-wisp", file: "/sprites/mon-static-wisp.png", w: 16, h: 16, color: "#e0c0ff", label: "WSP" },
  { key: "arc-sentinel", file: "/sprites/mon-arc-sentinel.png", w: 28, h: 28, color: "#d0a8ff", label: "ARC" },
  // bosses — key === BossKey. chkdsk/k3rn3l/root_kit are realm event gods; the rest are dungeon gods
  { key: "chkdsk", file: "/sprites/boss-chkdsk.png", w: 96, h: 96, color: "#3fd0ff", label: "CHK" },
  { key: "k3rn3l", file: "/sprites/boss-k3rn3l.png", w: 96, h: 96, color: "#b066ff", label: "K3R" },
  { key: "root_kit", file: "/sprites/boss-root-kit.png", w: 96, h: 96, color: "#7dff5a", label: "RTK" },
  { key: "segfault", file: "/sprites/boss-segfault.png", w: 96, h: 96, color: "#3fd0ff", label: "SGF" },
  { key: "molten_core", file: "/sprites/boss-molten-core.png", w: 104, h: 104, color: "#ff5a1f", label: "MLT" },
  { key: "hydra_cache", file: "/sprites/boss-hydra-cache.png", w: 112, h: 112, color: "#2f7dff", label: "HYD" },
  { key: "registrar", file: "/sprites/boss-registrar.png", w: 104, h: 104, color: "#8fe6ff", label: "RGS" },
  { key: "leak_lord", file: "/sprites/boss-leak-lord.png", w: 96, h: 96, color: "#7dff5a", label: "LLK" },
  { key: "null_oracle", file: "/sprites/boss-null-oracle.png", w: 116, h: 116, color: "#b066ff", label: "ORC" },
  { key: "madbyte", file: "/sprites/boss-madbyte.png", w: 120, h: 120, color: "#e0c0ff", label: "MAD" },
  // nexus props (keys consumed by render/game.ts drawNexusProps)
  { key: "prop-portal", file: "/sprites/prop/portal-realm.png", w: 48, h: 48, color: "#b066ff", label: "PRT" },
  { key: "prop-vault", file: "/sprites/prop/vault-chest.png", w: 32, h: 32, color: "#3fd0ff", label: "VLT" },
  { key: "prop-box", file: "/sprites/prop/mystery-box.png", w: 32, h: 32, color: "#ffd23b", label: "BOX" },
  { key: "prop-charsel", file: "/sprites/prop/npc-charsel.png", w: 36, h: 52, color: "#b066ff", label: "NPC" },
  { key: "prop-hub-portal", file: "/sprites/prop/portal-hub.png", w: 48, h: 48, color: "#ffd23b", label: "HUB" },
  { key: "prop-merchant", file: "/sprites/prop/merchant.png", w: 36, h: 52, color: "#7dff9e", label: "SHOP" },
  { key: "prop-statue", file: "/sprites/nexus-statue.png", w: 40, h: 64, color: "#ffd23b", label: "HoF" },
  // portals (rift = realm→dungeon, exit = dungeon→realm); realm portal is prop-portal
  { key: "portal-rift", file: "/sprites/prop/portal-rift.png", w: 56, h: 56, color: "#ff6b9d", label: "RFT" },
  { key: "portal-exit", file: "/sprites/prop/portal-exit.png", w: 44, h: 44, color: "#3fd0ff", label: "EXT" },
  // multi-room dungeon DOORS (forward progression): open ring (engine tints by element) + sealed lock
  { key: "portal-door", file: "/sprites/prop/portal-door.png", w: 56, h: 56, color: "#3fd0ff", label: "DOOR" },
  { key: "portal-door-locked", file: "/sprites/prop/portal-door-locked.png", w: 56, h: 56, color: "#6b7590", label: "LOCK" },
  // ground / dungeon tiles (64×64 seamless; the renderer tiles them under the world)
  { key: "tile-nexus", file: "/sprites/tiles/tile-nexus.png", w: 64, h: 64, color: "#0c1326", label: "" },
  { key: "tile-realm", file: "/sprites/tiles/tile-realm.png", w: 64, h: 64, color: "#0a0f1d", label: "" },
  { key: "tile-realm-edge", file: "/sprites/tiles/tile-realm-edge.png", w: 64, h: 64, color: "#070b16", label: "" },
  // legacy dungeon tiles (kept as harmless aliases; engine now keys off element)
  { key: "tile-dgn-breach", file: "/sprites/tiles/tile-dgn-breach.png", w: 64, h: 64, color: "#120a18", label: "" },
  { key: "tile-dgn-vault", file: "/sprites/tiles/tile-dgn-vault.png", w: 64, h: 64, color: "#0e1118", label: "" },
  // ELEMENT floor tiles (64×64 seamless, low-contrast — one per dungeon element)
  { key: "tile-dgn-circuit", file: "/sprites/tiles/tile-dgn-circuit.png", w: 64, h: 64, color: "#0a141c", label: "" },
  { key: "tile-dgn-lava", file: "/sprites/tiles/tile-dgn-lava.png", w: 64, h: 64, color: "#1a0a06", label: "" },
  { key: "tile-dgn-water", file: "/sprites/tiles/tile-dgn-water.png", w: 64, h: 64, color: "#06101f", label: "" },
  { key: "tile-dgn-ice", file: "/sprites/tiles/tile-dgn-ice.png", w: 64, h: 64, color: "#0a141a", label: "" },
  { key: "tile-dgn-toxic", file: "/sprites/tiles/tile-dgn-toxic.png", w: 64, h: 64, color: "#0a160a", label: "" },
  { key: "tile-dgn-void", file: "/sprites/tiles/tile-dgn-void.png", w: 64, h: 64, color: "#100818", label: "" },
  { key: "tile-dgn-storm", file: "/sprites/tiles/tile-dgn-storm.png", w: 64, h: 64, color: "#120e1c", label: "" },
  // equipment icons — keyed by the item `key` so the inventory can look them up
  { key: "wand-basic", file: "/sprites/item/wand-basic.png", w: 16, h: 16, color: "#8a93b0", label: "wnd" },
  { key: "staff-sharded", file: "/sprites/item/staff-sharded.png", w: 16, h: 16, color: "#8a93b0", label: "stf" },
  { key: "wand-buffered", file: "/sprites/item/wand-buffered.png", w: 16, h: 16, color: "#66e0ff", label: "wnd" },
  { key: "kernel-core", file: "/sprites/item/kernel-core.png", w: 16, h: 16, color: "#ffd23b", label: "ker" },
  { key: "spell-bolt", file: "/sprites/item/spell-bolt.png", w: 16, h: 16, color: "#8a93b0", label: "blt" },
  { key: "robe-parity", file: "/sprites/item/robe-parity.png", w: 16, h: 16, color: "#8a93b0", label: "rob" },
  { key: "cloak-static", file: "/sprites/item/cloak-static.png", w: 16, h: 16, color: "#66e0ff", label: "clk" },
  { key: "aegis-bitstream", file: "/sprites/item/aegis-bitstream.png", w: 16, h: 16, color: "#ffd23b", label: "aeg" },
  { key: "ring-clock", file: "/sprites/item/ring-clock.png", w: 16, h: 16, color: "#8a93b0", label: "rng" },
  { key: "ring-heatsink", file: "/sprites/item/ring-heatsink.png", w: 16, h: 16, color: "#8a93b0", label: "rng" },
  { key: "register-vampiric", file: "/sprites/item/register-vampiric.png", w: 16, h: 16, color: "#ffd23b", label: "vmp" },
  // P4 class weapons (sword/bow/staff) + class abilities
  { key: "sword-rusty", file: "/sprites/item/sword-rusty.png", w: 16, h: 16, color: "#8a93b0", label: "swd" },
  { key: "bow-shortbow", file: "/sprites/item/bow-shortbow.png", w: 16, h: 16, color: "#8a93b0", label: "bow" },
  { key: "staff-acolyte", file: "/sprites/item/staff-acolyte.png", w: 16, h: 16, color: "#8a93b0", label: "stf" },
  { key: "blade-defrag", file: "/sprites/item/blade-defrag.png", w: 16, h: 16, color: "#ffd23b", label: "bld" },
  { key: "bow-longscan", file: "/sprites/item/bow-longscan.png", w: 16, h: 16, color: "#ffd23b", label: "bow" },
  { key: "seal-guard", file: "/sprites/item/seal-guard.png", w: 16, h: 16, color: "#8a93b0", label: "sl" },
  { key: "quiver-volley", file: "/sprites/item/quiver-volley.png", w: 16, h: 16, color: "#8a93b0", label: "qv" },
  { key: "sigil-mend", file: "/sprites/item/sigil-mend.png", w: 16, h: 16, color: "#8a93b0", label: "sg" },
  // P5 tiered gear — fills each weapon type + armor + ring to a common→uncommon→white ladder
  { key: "wand-overflow", file: "/sprites/item/wand-overflow.png", w: 16, h: 16, color: "#66e0ff", label: "wnd" },
  { key: "wand-quantum", file: "/sprites/item/wand-quantum.png", w: 16, h: 16, color: "#ffd23b", label: "wnd" },
  { key: "staff-cascade", file: "/sprites/item/staff-cascade.png", w: 16, h: 16, color: "#66e0ff", label: "stf" },
  { key: "bow-recursive", file: "/sprites/item/bow-recursive.png", w: 16, h: 16, color: "#66e0ff", label: "bow" },
  { key: "sword-checksum", file: "/sprites/item/sword-checksum.png", w: 16, h: 16, color: "#66e0ff", label: "swd" },
  { key: "plate-firewall", file: "/sprites/item/plate-firewall.png", w: 16, h: 16, color: "#66e0ff", label: "plt" },
  { key: "shroud-phantom", file: "/sprites/item/shroud-phantom.png", w: 16, h: 16, color: "#ffd23b", label: "shr" },
  { key: "ring-cache", file: "/sprites/item/ring-cache.png", w: 16, h: 16, color: "#66e0ff", label: "rng" },
  { key: "ring-thread", file: "/sprites/item/ring-thread.png", w: 16, h: 16, color: "#66e0ff", label: "rng" },
  { key: "ring-overclock", file: "/sprites/item/ring-overclock.png", w: 16, h: 16, color: "#ffd23b", label: "rng" },
  // stat potions (consumables, P3) — keyed by item key; drunk from the inventory
  { key: "pot-life", file: "/sprites/item/pot-life.png", w: 16, h: 16, color: "#ff5277", label: "hp" },
  { key: "pot-mana", file: "/sprites/item/pot-mana.png", w: 16, h: 16, color: "#5fd0ff", label: "mp" },
  { key: "pot-att", file: "/sprites/item/pot-att.png", w: 16, h: 16, color: "#ff8b5f", label: "att" },
  { key: "pot-def", file: "/sprites/item/pot-def.png", w: 16, h: 16, color: "#b8c0d8", label: "def" },
  { key: "pot-spd", file: "/sprites/item/pot-spd.png", w: 16, h: 16, color: "#7dff9e", label: "spd" },
  { key: "pot-dex", file: "/sprites/item/pot-dex.png", w: 16, h: 16, color: "#ffd23b", label: "dex" },
  { key: "pot-vit", file: "/sprites/item/pot-vit.png", w: 16, h: 16, color: "#ff5bd0", label: "vit" },
  { key: "pot-wis", file: "/sprites/item/pot-wis.png", w: 16, h: 16, color: "#c08bff", label: "wis" },
  // instant-heal consumables (restore HP/MP NOW) — RotMG red/blue, distinct from
  // the magenta "Potion of Life" / cyan "Potion of Mana" permanent-stat potions
  { key: "hp-potion", file: "/sprites/item/hp-potion.png", w: 16, h: 16, color: "#ff3b4e", label: "HP" },
  { key: "mp-potion", file: "/sprites/item/mp-potion.png", w: 16, h: 16, color: "#3b8bff", label: "MP" },
  // NEW Uncommon (green #5fe07a) tier — one per weapon type + armor + ring
  { key: "wand-leaky", file: "/sprites/item/wand-leaky.png", w: 16, h: 16, color: "#5fe07a", label: "wnd" },
  { key: "staff-spindle", file: "/sprites/item/staff-spindle.png", w: 16, h: 16, color: "#5fe07a", label: "stf" },
  { key: "bow-greenstick", file: "/sprites/item/bow-greenstick.png", w: 16, h: 16, color: "#5fe07a", label: "bow" },
  { key: "sword-nicked", file: "/sprites/item/sword-nicked.png", w: 16, h: 16, color: "#5fe07a", label: "swd" },
  { key: "garb-mesh", file: "/sprites/item/garb-mesh.png", w: 16, h: 16, color: "#5fe07a", label: "arm" },
  { key: "ring-trickle", file: "/sprites/item/ring-trickle.png", w: 16, h: 16, color: "#5fe07a", label: "rng" },
  // NEW Epic (purple #b066ff) tier — one per weapon type + armor + ring
  { key: "wand-eigen", file: "/sprites/item/wand-eigen.png", w: 16, h: 16, color: "#b066ff", label: "wnd" },
  { key: "staff-fractal", file: "/sprites/item/staff-fractal.png", w: 16, h: 16, color: "#b066ff", label: "stf" },
  { key: "bow-parallax", file: "/sprites/item/bow-parallax.png", w: 16, h: 16, color: "#b066ff", label: "bow" },
  { key: "blade-segfault", file: "/sprites/item/blade-segfault.png", w: 16, h: 16, color: "#b066ff", label: "swd" },
  { key: "carapace-daemon", file: "/sprites/item/carapace-daemon.png", w: 16, h: 16, color: "#b066ff", label: "arm" },
  { key: "ring-mmap", file: "/sprites/item/ring-mmap.png", w: 16, h: 16, color: "#b066ff", label: "rng" }
];

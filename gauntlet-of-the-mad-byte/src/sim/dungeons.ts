/**
 * Gauntlet of the Mad Byte — dungeon definitions + PROCEDURAL generator.
 *
 * A DungeonDef is now a TEMPLATE (theme), not a fixed room list: an element
 * palette, a monster roster pool, a boss, a tier, a glory cost, and a loot table.
 * `generateDungeon` turns a template into a fresh, randomized BRANCHING ROOM-TREE
 * each run — a main path of rooms ending at the boss, plus a few dead-end side
 * rooms hanging off it (bonus loot). No two runs share a layout. (There is no
 * wall/collision engine, so the "maze" lives at the ROOM-GRAPH level: rectangle
 * room-zones joined by gated door portals, not tile corridors.)
 *
 * Each generated room carries an ELEMENT (lava/water/ice/toxic/void/circuit/storm)
 * that drives its floor tile + accent palette, a per-tier+depth roster, and a set
 * of forward DOORS (up/left/right) to its child rooms — each LOCKED until the room
 * is cleared. Every room also has an always-open BACK portal (bottom) to its parent
 * (the realm for the entry room), so you can never get trapped and can backtrack the
 * tree freely. Difficulty + layout size scale with `tier`.
 */

import type { ElementId, MonsterType } from "./types";
import type { DungeonMapOpts } from "./dungeon-map";
import type { BossKey } from "./boss";

export type { ElementId };

/** A forward door points to a neighbour by direction (its screen position). */
export type DoorDir = "up" | "left" | "right";

/**
 * A dungeon TEMPLATE. Layout (room count, branches, sizes, rosters, per-room
 * elements) is generated procedurally from these per run.
 */
export interface DungeonDef {
  key: string;
  name: string;
  /** 1..N difficulty → monster HP/dmg multiplier, glory cost band, loot quality + layout size. */
  tier: number;
  /** Hub entry price in glory currency (cheap early … reserved ~100k for the finale). */
  gloryCost: number;
  /** Element palette — rooms pick from these; the boss room uses the signature `elements[0]`. */
  elements: ElementId[];
  /** Monster types that can populate this dungeon's rooms. */
  roster: MonsterType[];
  bossKey: BossKey;
  /** Per-dungeon loot table (Batch 5): restrict + bias the drop pool. */
  loot?: { pool?: string[]; qualityBonus?: number; legendaryMult?: number };
}

/** One PROCEDURALLY-GENERATED room (a node in the instance's room-tree). */
export interface GenRoom {
  element: ElementId;
  size: { w: number; h: number };
  /** Minions scattered on creation (already tier+depth scaled). */
  spawn: { type: MonsterType; count: number }[];
  isBoss: boolean;
  /** Parent room index in the tree, or -1 for the entry room (parent = the realm). */
  parent: number;
  /** Distance from the entry room (entry = 0). */
  depth: number;
  /** Forward doors to child rooms (gated until this room is cleared). */
  doors: { dir: DoorDir; target: number }[];
}

// Themed loot pools (Batch 5). applyPool intersects these with each rolled tier's
// pool and falls back to the full tier pool if the intersection is empty, so a pool
// never starves a drop — it just BIASES which keys a dungeon hands out. Universal
// armor + rings ride every pool so any class gets usable defensive gear.
const ARMOR_RING_KEYS = [
  "robe-parity", "cloak-static", "aegis-bitstream", "plate-firewall", "shroud-phantom", "garb-mesh", "carapace-daemon",
  "ring-clock", "ring-heatsink", "ring-cache", "ring-thread", "ring-overclock", "ring-trickle", "ring-mmap", "register-vampiric"
];
const CASTER_POOL = [
  "wand-basic", "wand-buffered", "wand-overflow", "wand-quantum", "wand-leaky", "wand-eigen",
  "staff-sharded", "staff-acolyte", "staff-cascade", "staff-spindle", "staff-fractal",
  "spell-bolt", "kernel-core", "sigil-mend",
  ...ARMOR_RING_KEYS
];
const MARTIAL_POOL = [
  "sword-rusty", "sword-checksum", "sword-nicked", "blade-defrag", "blade-segfault",
  "bow-shortbow", "bow-longscan", "bow-recursive", "bow-greenstick", "bow-parallax",
  "seal-guard", "quiver-volley",
  ...ARMOR_RING_KEYS
];

/**
 * The dungeon catalogue. Authoring a new dungeon = one template entry: an element
 * palette, a roster pool, a boss, a tier, a glory cost, and a loot table. Layout is
 * generated. The two wired bosses are chkdsk + k3rn3l (their art exists).
 */
export const DUNGEON_DEFS: Record<string, DungeonDef> = {
  // ---- tier 1 — the free starter (also the realm random-rift default) ----
  breach: {
    key: "breach", name: "THE BREACH", tier: 1, gloryCost: 3000,
    elements: ["circuit", "circuit", "storm"], roster: ["bit", "packet", "crawler", "static-wisp"], bossKey: "segfault",
    loot: { qualityBonus: 0.05 }
  },
  // ---- tier 2 — overheated foundry (forges martial gear) ----
  foundry: {
    key: "foundry", name: "THE FOUNDRY", tier: 2, gloryCost: 6000,
    elements: ["lava", "lava", "circuit"], roster: ["slagling", "cinder-charger", "forgewright", "crawler"], bossKey: "molten_core",
    loot: { pool: MARTIAL_POOL, qualityBonus: 0.1 }
  },
  // ---- tier 3 — flooded cache (hoards caster relics) ----
  cache: {
    key: "cache", name: "THE FLOODED CACHE", tier: 3, gloryCost: 12000,
    elements: ["water", "water", "circuit", "ice"], roster: ["drip-swarm", "ripple-kiter", "glacier-warden", "packet"], bossKey: "hydra_cache",
    loot: { pool: CASTER_POOL, qualityBonus: 0.15 }
  },
  // ---- tier 4 — frozen registry ----
  registry: {
    key: "registry", name: "THE FROZEN REGISTRY", tier: 4, gloryCost: 20000,
    elements: ["ice", "ice", "water"], roster: ["frost-turret", "glacier-warden", "ripple-kiter", "static-wisp"], bossKey: "registrar",
    loot: { qualityBonus: 0.22, legendaryMult: 1.2 }
  },
  // ---- tier 5 — memory leak ----
  leak: {
    key: "leak", name: "THE MEMORY LEAK", tier: 5, gloryCost: 32000,
    elements: ["toxic", "toxic", "lava", "void"], roster: ["rot-swarm", "plague-lober", "corruptor", "null-orbiter"], bossKey: "leak_lord",
    loot: { qualityBonus: 0.28, legendaryMult: 1.4 }
  },
  // ---- tier 6 — null sector ----
  nullsector: {
    key: "nullsector", name: "THE NULL SECTOR", tier: 6, gloryCost: 50000,
    elements: ["void", "void", "toxic", "storm"], roster: ["null-orbiter", "void-lurker", "singularity", "arc-sentinel"], bossKey: "null_oracle",
    loot: { qualityBonus: 0.38, legendaryMult: 1.8 }
  },
  // ---- tier 8 — the finale (Shatters / Oryx-3 analogue) ----
  shatters: {
    key: "shatters", name: "THE SHATTERS", tier: 8, gloryCost: 100000,
    elements: ["storm", "ice", "void", "lava"], roster: ["void-lurker", "singularity", "arc-sentinel", "cinder-charger", "forgewright"], bossKey: "madbyte",
    loot: { qualityBonus: 0.55, legendaryMult: 3.0 }
  }
};

export const DUNGEON_KEYS = Object.keys(DUNGEON_DEFS);

/**
 * TEMPORARY testing discount: while true, EVERY dungeon costs 1 glory to enter
 * (the real per-dungeon `gloryCost` values above are kept intact). Flip to false
 * to restore normal pricing. Both the server charge and the client price display
 * route through `dungeonGloryCost`, so they always agree.
 */
export const DUNGEON_DISCOUNT = true;

/** The glory price to actually charge/show for a dungeon right now (honors the discount). */
export function dungeonGloryCost(def: DungeonDef): number {
  return DUNGEON_DISCOUNT ? 1 : def.gloryCost;
}

/**
 * The subset the free realm RANDOM rift may open (low tiers only — the rift is a
 * free entrance, so the finale must be hub-only / glory-gated). The hub exposes
 * every dungeon.
 */
export const REALM_RIFT_KEYS = DUNGEON_KEYS.filter((k) => DUNGEON_DEFS[k].tier <= 2);

/**
 * Monster HP/damage multiplier for a dungeon tier (band-style scaling, reusing
 * makeMonster's `scale`). Player feedback was "too easy — an idiot could win," so
 * even tier 1 now deals FULL minion damage (was 0.7×) and the curve climbs steeply:
 * a tier-8 finale is a genuine wall (~4× HP, ~3.2× damage). Now that dungeon rooms
 * have WALLS (cover both ways), the raw numbers carry the threat. Tunable — watch
 * the live feedback and dial `hp`/`dmg` here.
 */
export function dungeonTierScale(tier: number): { hp: number; dmg: number } {
  const t = Math.max(1, tier);
  return { hp: 1.0 + 0.45 * (t - 1), dmg: 1.0 + 0.32 * (t - 1) };
}

/**
 * Per-dungeon CONTINUOUS-MAP generation knobs (the new model). Each of the 7
 * dungeons gets a distinct layout character — size grows with tier (owner accepts
 * load time), and the per-dungeon overrides give identity: tight industrial mazes
 * (Foundry), open caverns (Cache), orderly long halls (Registry), sprawling branchy
 * corruption (Leak), a big looping gauntlet (Shatters). Pure data → both the server
 * and the client derive the IDENTICAL map from this + the instance seed.
 */
export function dungeonMapOpts(def: DungeonDef): DungeonMapOpts {
  const t = Math.max(1, def.tier);
  const w = 2600 + t * 240; // tier 1 ≈ 2840px … tier 8 ≈ 4520px wide
  const h = Math.round(w * 0.78);
  const baseRooms = Math.min(20, 8 + Math.round(t * 1.1));
  // element HAZARD floor density, tier-scaled (endgame rooms are more dangerous). Pure data,
  // applied after the layout is final so it never changes the silhouette.
  const hazard = Math.min(0.12, 0.05 + t * 0.012);
  const base = (o: Omit<DungeonMapOpts, "hazard">): DungeonMapOpts => ({ ...o, hazard });
  switch (def.key) {
    case "foundry": // tight industrial maze, narrow halls, chokepoints
      return base({ w, h, rooms: baseRooms + 2, roomMin: 4, roomMax: 8, corridorWidth: 2, loops: 0.1 });
    case "cache": // open flooded caverns — big rooms, many loops, sightlines
      return base({ w: w + 240, h: h + 220, rooms: baseRooms, roomMin: 6, roomMax: 13, corridorWidth: 3, loops: 0.3 });
    case "registry": // a cold archive — orderly, long straight halls, few loops
      return base({ w, h, rooms: baseRooms + 1, roomMin: 5, roomMax: 9, corridorWidth: 2, loops: 0.07 });
    case "leak": // corrupted sprawl — many rooms, branchy, dead-end heavy
      return base({ w, h, rooms: baseRooms + 3, roomMin: 4, roomMax: 9, corridorWidth: 2, loops: 0.34 });
    case "nullsector": // fractured — medium, moderate loops
      return base({ w: w + 200, h, rooms: baseRooms, roomMin: 5, roomMax: 11, corridorWidth: 2, loops: 0.2 });
    case "shatters": // the finale gauntlet — big, many rooms, lots of flanks
      return base({ w: w + 420, h: h + 320, rooms: 18, roomMin: 5, roomMax: 12, corridorWidth: 2, loops: 0.26 });
    case "breach":
    default: // gentle starter — wide halls, readable
      return base({ w, h, rooms: baseRooms, roomMin: 5, roomMax: 11, corridorWidth: 3, loops: 0.15 });
  }
}

// --- procedural generation -------------------------------------------------

const pick = <T>(arr: readonly T[], rng: () => number): T => arr[Math.floor(rng() * arr.length)];
const ri = (lo: number, hi: number, rng: () => number): number => lo + Math.floor(rng() * (hi - lo + 1));

/** A tier+jitter room size (higher tier → roomier; h a bit shorter than w). Tightened
 *  (was 1450/1750 base) now that rooms have WALLS — smaller rooms read as corridors +
 *  chambers and keep the fight dense + enemies on-screen, instead of vast empty halls. */
function genSize(tier: number, rng: () => number, boss: boolean): { w: number; h: number } {
  const w = Math.round((boss ? 1500 : 1180) + tier * 55 + rng() * 320);
  const h = Math.round(w * (0.74 + rng() * 0.12));
  return { w, h };
}

/** A per-room roster: 2-3 of the dungeon's monster types, count scaled by tier + depth. */
function genRoster(def: DungeonDef, depth: number, rng: () => number, boss: boolean): { type: MonsterType; count: number }[] {
  const types = [...def.roster].sort(() => rng() - 0.5).slice(0, boss ? ri(1, 2, rng) : ri(2, 3, rng));
  const budget = (boss ? 4 : 6) + def.tier * 0.8 + depth * 1.2; // total monsters this room
  return types.map((type) => ({ type, count: Math.max(2, Math.round((budget / types.length) * (0.75 + rng() * 0.5))) }));
}

/**
 * Build a fresh branching room-tree for a dungeon template. Index 0 is the entry
 * room (parent -1). Exactly one room is the boss room (the end of the main path).
 * Branch rooms are dead-ends hanging off main-path rooms. `rng` is supplied by the
 * caller (the server seeds it per instance), so generation never touches the shared
 * sim RNG stream (golden/determinism stay clean).
 */
export function generateDungeon(def: DungeonDef, rng: () => number): GenRoom[] {
  const tier = def.tier;
  // main path length INCLUDING the boss room (3..7, longer at higher tiers)
  const pathLen = Math.min(7, 3 + Math.floor(rng() * 2) + Math.floor(tier / 3));
  const rooms: GenRoom[] = [];
  for (let i = 0; i < pathLen; i += 1) {
    const isBoss = i === pathLen - 1;
    rooms.push({
      element: isBoss ? def.elements[0] : pick(def.elements, rng),
      size: genSize(tier, rng, isBoss),
      spawn: genRoster(def, i, rng, isBoss),
      isBoss,
      parent: i - 1,
      depth: i,
      doors: []
    });
  }
  // main-path doors: each room leads UP to the next
  for (let i = 0; i < pathLen - 1; i += 1) rooms[i].doors.push({ dir: "up", target: i + 1 });
  // dead-end branches off random non-boss main-path rooms (left/right doors)
  const branches = Math.min(4, 1 + Math.floor(rng() * (1 + Math.floor(tier / 3))));
  for (let b = 0; b < branches; b += 1) {
    const host = Math.floor(rng() * (pathLen - 1)); // a non-boss main-path room
    const used = rooms[host].doors.map((d) => d.dir);
    const dir: DoorDir = used.includes("left") ? "right" : used.includes("right") ? "left" : rng() < 0.5 ? "left" : "right";
    if (used.includes(dir)) continue; // host already has both side doors
    const idx = rooms.length;
    rooms.push({
      element: pick(def.elements, rng),
      size: genSize(tier, rng, false),
      spawn: genRoster(def, rooms[host].depth + 1, rng, false),
      isBoss: false,
      parent: host,
      depth: rooms[host].depth + 1,
      doors: []
    });
    rooms[host].doors.push({ dir, target: idx });
  }
  return rooms;
}

// --- room geometry (positions derived from each room's size) ---------------

/** A forward door's position for a given direction. */
export function doorAt(dir: DoorDir, size: { w: number; h: number }): { x: number; y: number; r: number } {
  if (dir === "up") return { x: size.w / 2, y: 70, r: 42 };
  if (dir === "left") return { x: 70, y: size.h / 2, r: 42 };
  return { x: size.w - 70, y: size.h / 2, r: 42 }; // right
}
/** The BACK portal (bottom-center) — always open; returns to the parent room (or the realm). */
export function dungeonBack(size: { w: number; h: number }): { x: number; y: number; r: number } {
  return { x: size.w / 2, y: size.h - 70, r: 44 };
}
/** Where players land when they enter a room (just above the back portal). */
export function dungeonSpawn(size: { w: number; h: number }): { x: number; y: number } {
  return { x: size.w / 2, y: size.h - 170 };
}
/** Where the dungeon boss anchors (top-center). */
export function dungeonBossAnchor(size: { w: number; h: number }): { x: number; y: number } {
  return { x: size.w / 2, y: 210 };
}

/**
 * Hub portal layout — one ring per dungeon, derived from DUNGEON_KEYS so the
 * server (walk-detection + glory debit) and client (render) agree without a wire
 * field. A centered grid, up to `perRow` per row.
 */
export function hubPortalLayout(size: { w: number; h: number }): { defKey: string; x: number; y: number; r: number }[] {
  const keys = DUNGEON_KEYS;
  const perRow = 4;
  const colGap = size.w / (perRow + 1);
  const rowGap = 230;
  const top = 250;
  return keys.map((defKey, i) => {
    const row = Math.floor(i / perRow);
    const col = i % perRow;
    const inRow = Math.min(perRow, keys.length - row * perRow);
    const x = size.w / 2 + (col - (inRow - 1) / 2) * colGap;
    const y = top + row * rowGap;
    return { defKey, x, y, r: 46 };
  });
}

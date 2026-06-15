/**
 * Gauntlet of the Mad Byte — core simulation types (sim space, DOM-free).
 *
 * RotMG model: a big free-roam WORLD split into zones (nexus / realm), the
 * camera follows the player, monsters roam, loot drops in floor bags, and the
 * player carries equipment + a backpack. The server owns all of it; clients get
 * a per-zone snapshot and render through a follow/rotate/zoom camera.
 */

import type { Vec2 } from "./math";
import type { ZoneId, ZoneKind } from "./constants";
import type { WallGrid } from "./maze";
import type { Stat8 } from "../../shared/account";

export type { ZoneId, ZoneKind };

// ---------------------------------------------------------------------------
// Items / inventory (RotMG: weapon · ability · armor · ring + backpack)
// ---------------------------------------------------------------------------

/**
 * Dungeon-room ELEMENT — drives the room's floor tile (`tile-dgn-<element>`), an
 * accent palette (door/exit glow + vignette), and a RESERVED per-tick hazard hook
 * (ship "none" first; element = visual theme to start). Lives here in the DOM-free
 * core so both constants.ts (the accent table) and dungeons.ts (room defs) import it.
 */
export type ElementId = "circuit" | "lava" | "water" | "ice" | "toxic" | "void" | "storm";

/** Equip slots are weapon/ability/armor/ring; "potion" tags an unequippable consumable. */
export type ItemSlot = "weapon" | "ability" | "armor" | "ring" | "potion";
/** 5-tier ladder: Common(grey) → Uncommon(green) → Rare(blue) → Epic(purple) → Legendary(gold). */
export type Rarity = "common" | "uncommon" | "rare" | "epic" | "legendary";

/**
 * Item bonuses (as of P3): flat additions to the 8 RotMG stats, PLUS two effects
 * that are NOT stats but item FLAGS — `extraShots` (extra projectiles) and
 * `lifestealFrac` (fraction of damage healed). `recomputeStats` folds the Stat8
 * keys into `SimPlayer.total` and the flags into their own derived fields.
 */
export type ItemMods = Partial<Stat8> & {
  extraShots?: number;
  lifestealFrac?: number;
  // per-item shot-IDENTITY overrides (weapon feedback #23) — override the weapon-type
  // default (classes.ts WEAPON_TYPES) for special/legendary weapons. Resolved by
  // resolveShotIdentity (items.ts). FLAGS, not Stat8 — never folded into STAT_KEYS.
  pierce?: number;
  bounce?: number;
  arc?: "sine" | "boomerang";
  arcAmp?: number;
  arcFreq?: number;
};

/** Gear is equipped; a consumable (stat potion) is used from a slot to raise a stat. */
export type ItemKind = "gear" | "consumable";

export interface Item {
  id: string; // unique instance id
  key: string; // sprite/def key (e.g. "kernel-core")
  name: string;
  slot: ItemSlot;
  rarity: Rarity;
  kind: ItemKind;
  mods: ItemMods;
  /** up to 3 super-rare ENCHANT keys (feedback #1) — multipliers folded by recomputeStats;
   *  rides the live Item (so a trade carries them) + persists as StoredItem.ench. */
  ench?: string[];
}

/** A consumable quick-slot: a stack (≤ QUICK_STACK_MAX) of one consumable key. */
export interface QuickSlot {
  key: string;
  count: number;
}

/** A player's gear: one item per equip slot + a backpack of N slots + quick-slots. */
export interface Inventory {
  equip: Partial<Record<ItemSlot, Item>>;
  backpack: (Item | null)[]; // length INVENTORY_SLOTS
  /** Consumable quick-slots (RotMG heal/mana stacks, key-bound). Length QUICK_SLOTS. */
  quick: (QuickSlot | null)[];
}

// ---------------------------------------------------------------------------
// Player
// ---------------------------------------------------------------------------

/**
 * Live status-effect state (RotMG debuffs inflicted by tagged enemy shots).
 * Expiries are elapsed-ms. Transient runtime ONLY — never persisted, cleared on
 * death / zone change. All values mutated server-side (combat.ts / room.ts).
 */
export interface PlayerCond {
  armorBreakUntil: number;
  slowUntil: number;
  paralyzeUntil: number;
  bleedUntil: number;
  bleedNextAt: number;
  bleedPerTick: number;
  /** NEW statuses (transient, never persisted). */
  sickUntil: number; // no healing from any source
  weaknessUntil: number; // reduced outgoing damage
  dazedUntil: number; // wild shot spread (client renders)
  blindUntil: number; // heavy vignette (client renders)
}

export interface SimPlayer {
  id: number; // slot+1
  slot: number;
  /** One of the 4 classes (= ClassId in shared/account). P2 only ever loads wizard. */
  classId: "wizard" | "knight" | "archer" | "priest";
  name: string;
  lifeUuid: string;

  zone: ZoneId;
  pos: Vec2;
  aim: number; // world aim angle (rad)
  facing: number;

  hp: number;
  maxHp: number;
  mp: number;
  maxMp: number;
  level: number;
  xp: number;
  xpNext: number;
  glory: number;

  alive: boolean;
  ghosted: boolean;
  connected: boolean;

  inv: Inventory;

  // 8-stat system (P3): `stats` is permanent (class base + per-level + potions);
  // `total` = stats + equipped-gear stat mods, recomputed by recomputeStats.
  stats: Stat8;
  total: Stat8;
  // item FLAGS folded from gear (NOT stats): extra projectiles + lifesteal fraction
  extraShots: number;
  lifestealFrac: number;
  // ENCHANT multipliers folded from equipped items' ench lists (feedback #1). 1 = none.
  dmgMult: number;
  projSpeedMult: number;
  projSizeMult: number;

  // per-life style flags (glory)
  tookDamage: boolean;
  shotsFired: number;
  shotsHit: number;

  // anti-cheat pacing
  lastFireTick: number;
  lastAbilityTick: number;

  input: PlayerInput;
  /** Camera rotation the client reports (server rotates screen-relative move). */
  camAngle: number;

  /** Status-effect runtime (RotMG debuffs); not persisted, cleared on death/zone. */
  cond: PlayerCond;
  /** Precomputed move-speed multiplier from conditions (1 normal · 0.5 slow · 0 paralyzed). */
  moveScale: number;
  /** elapsed-ms of the last damage taken (any source). Drives the in-combat regen gate. Transient. */
  lastDamageAt: number;
}

/** Screen-relative movement (server rotates by camAngle) + held interact. */
export interface PlayerInput {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
  interact: boolean;
}

// ---------------------------------------------------------------------------
// Monsters
// ---------------------------------------------------------------------------

export type MonsterType =
  | "bit" | "packet" | "daemon" | "sentinel" | "crawler" // legacy 5 (realm bands + breach)
  | "slagling" | "cinder-charger" | "forgewright" // lava (Foundry)
  | "ripple-kiter" | "drip-swarm" | "frost-turret" | "glacier-warden" // water / ice (Cache, Registry)
  | "rot-swarm" | "plague-lober" | "corruptor" // toxic (Leak)
  | "null-orbiter" | "void-lurker" | "singularity" // void (Null Sector)
  | "static-wisp" | "arc-sentinel"; // storm (Breach-hard, Shatters)

/** Movement archetypes — dispatched in stepMonster, one pure branch each. */
export type Behavior = "chase" | "swarm" | "kite" | "orbit" | "charger";

/** Charger sub-states (telegraph windup → dash lunge → idle cooldown). */
export type ChargeState = "idle" | "telegraph" | "dashing";

/**
 * Per-instance boss state machine (only present on boss monsters). The static
 * boss definition (phases/combos) lives in src/sim/boss.ts; this is the live,
 * mutable runtime the room advances each tick.
 */
export interface BossRuntime {
  defKey: string;
  name: string;
  /** Index into the def's phases[] (advances as HP crosses thresholds). */
  phaseIndex: number;
  /** Which combo step of the current phase fires next. */
  comboStep: number;
  /** elapsed-ms the next combo volley may fire at. */
  comboFireAt: number;
  /** elapsed-ms the next ambient drip may fire at. */
  ambientFireAt: number;
  /** elapsed-ms the next reposition/teleport happens at. */
  moveAt: number;
  /** True during the post-combo vulnerability window. */
  staggered: boolean;
  /** elapsed-ms the stagger window closes at. */
  staggerUntil: number;
  /** Combo notches for the boss bar: total in this phase + how many done. */
  notchesTotal: number;
  notchesDone: number;
  /** Reactionary ENRAGE sliding window: when this window opened + damage taken in it. */
  dmgWindowStart: number;
  dmgInWindow: number;
  /** elapsed-ms the current enrage (sped-up combo) lasts until. */
  enrageUntil: number;
  /** One-way latch: once a boss enters a COWER phase it never un-cowers. */
  cowered: boolean;
}

export interface Monster {
  id: number;
  type: MonsterType;
  pos: Vec2;
  vel: Vec2;
  hp: number;
  maxHp: number;
  radius: number;
  alive: boolean;
  contactDmg: number;
  contactCdUntil: number;
  lastFireAt: number;
  /** Idle wander heading (rad), retargeted periodically. */
  wanderAngle: number;
  wanderUntil: number;
  spawnTick: number;
  /** Damage dealt per slot (loot/xp participation). */
  dmgBy: number[];
  /** Outgoing-damage multiplier (band or dungeon-tier scaling) — applied to BOTH
   *  contact (folded into contactDmg at spawn) and ranged volleys (stepZone). 1 = base. */
  dmgMult: number;

  // --- behavior runtime (set by stepMonster; pure, snapshot-only) ---
  /** Free phase accumulator: orbit angle, swarm offset seed, kite timer. */
  behaviorPhase: number;
  /** Charger machine. */
  chargeState: ChargeState;
  /** elapsed-ms deadline for the current charge sub-state. */
  chargeUntil: number;
  /** Locked-in dash heading (rad) chosen at telegraph start. */
  chargeAim: number;
  /** When set (elapsed-ms until), a melee windup telegraph is showing. */
  telegraphUntil: number;

  /** Present only on bosses — the phase/stagger/combo state machine. */
  boss?: BossRuntime;
  /** dungeon-boss only: confine the boss to its carved arena (anchor + radius) so it
   *  can't drift/dash THROUGH walls and flee (bosses ignore wall collision). Realm
   *  event bosses leave this undefined — they roam the open realm. */
  leash?: { x: number; y: number; r: number };

  /** Realm biome band this monster was spawned in (0 bottom … N-1 top). Undefined
   *  for dungeon/event spawns → no band scaling. Drives reward + damage scaling. */
  band?: number;
}

// ---------------------------------------------------------------------------
// Loot bags (floor entities with contents — RotMG bags)
// ---------------------------------------------------------------------------

export interface LootBag {
  id: number;
  zone: ZoneId;
  pos: Vec2;
  /** Bag color tier. white > cyan > purple > common. */
  tier: "common" | "purple" | "cyan" | "white";
  ownerSlot: number; // soulbound
  items: Item[];
  spawnTick: number;
}

// ---------------------------------------------------------------------------
// Sim state — per-zone entity sets
// ---------------------------------------------------------------------------

export interface ZoneState {
  kind: ZoneKind;
  /** World size (px) — global for permanent zones, per-instance for dungeons. */
  size: { w: number; h: number };
  /** Where players land when they enter this zone. */
  spawn: { x: number; y: number };
  monsters: Monster[];
  loot: LootBag[];
  /** dungeon-only: which DUNGEON_DEFS entry built this instance. */
  dungeonDef?: string;
  /** dungeon-only: which instance (seq) this room belongs to (groups rooms for teardown). */
  dungeonSeq?: number;
  /** dungeon-only: room index in the instance (0..rooms-1; boss room is the last). */
  roomIndex?: number;
  /** dungeon-only: the room's element — picks its floor tile + accent palette. */
  element?: ElementId;
  /** dungeon-only: the room's WALL GRID (collision + occlusion). Built per room from
   *  the instance wallSeed + roomIndex; the client re-derives the identical grid from
   *  the snap descriptor (wallSeed/roomIndex), so it is never transmitted. */
  walls?: WallGrid;
  /** dungeon-only: true on the boss room (no forward door; exit opens after the boss dies). */
  isBoss?: boolean;
  /** dungeon-only (CONTINUOUS-MAP model): the exit portal back to the realm, placed in
   *  the start room. Walking it leaves the instance. */
  exitPortal?: { x: number; y: number; r: number };
  /** dungeon-only: a SECOND exit spawned at the boss's death location on kill (player
   *  feedback #18 — "an exit should spawn at the end of dungeons on boss kill, near the
   *  boss but not over the bags"). Offset clear of the loot scatter. */
  bossExitPortal?: { x: number; y: number; r: number };
  /** dungeon-only: the mixed map seed (= instance descriptor); the client re-derives the
   *  identical continuous map from (dungeonDef + this) via generateDungeonMap. */
  mapSeed?: number;
  /** dungeon-only: elapsed-ms teardown deadline (refreshed while occupied). NOTE: teardown
   *  is now driven per-INSTANCE off the room.ts `dungeons` Map; kept for back-compat. */
  expiresAt?: number;
}

export interface SimState {
  players: SimPlayer[];
  /** Dynamic zone registry: "nexus" + "realm" + live "dungeon:<n>" instances. */
  zones: Map<ZoneId, ZoneState>;
  tick: number;
  elapsed: number;
  nextMonsterId: number;
  nextLootId: number;
  nextItemId: number;
}

export interface SimEvent {
  kind: string;
  [key: string]: unknown;
}

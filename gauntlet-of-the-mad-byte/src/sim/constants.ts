/**
 * Gauntlet of the Mad Byte — simulation tunables (sim space, DOM-free).
 *
 * RotMG model: the world is LARGER than the viewport and the camera follows the
 * player (centered), so coordinates are world-space, not a fixed arena. Two
 * zones live in the container — the NEXUS hub and the REALM. Server + client
 * agree on these numbers.
 */

import type { Behavior, ElementId, MonsterType } from "./types";
import type { PatternType } from "./patterns";
import type { ShotEffect } from "./conditions";

export const TICK_HZ = 60;
export const TICK_DT = 1 / TICK_HZ;

/** Max players sharing the container (Nexus + Realm). Raised for a friend realm. */
export const MAX_PLAYERS = 8;

// ---------------------------------------------------------------------------
// World / zones (RotMG: big free-roam world, camera-centered)
// ---------------------------------------------------------------------------

/** What flavor a zone is (drives props, music, teardown). */
export type ZoneKind = "nexus" | "realm" | "dungeon" | "hub";
/** Zone identifier. Permanent: "nexus" | "realm" | "hub". Ephemeral: `dungeon:<seq>:r<k>`. */
export type ZoneId = string;

/** Size (px) of the PERMANENT zones. Dungeon instances carry their own. */
export const ZONE_SIZE: Record<"nexus" | "realm" | "hub", { w: number; h: number }> = {
  nexus: { w: 1400, h: 1000 },
  realm: { w: 3600, h: 2600 },
  hub: { w: 1600, h: 1100 }
};

/** Where players appear when they enter a permanent zone. */
export const ZONE_SPAWN: Record<"nexus" | "realm" | "hub", { x: number; y: number }> = {
  nexus: { x: 700, y: 760 }, // near the bottom; realm portal is up north
  realm: { x: 1800, y: 2400 }, // bottom-center of the realm (entrance)
  hub: { x: 800, y: 940 } // bottom-center, just above the return portal
};

/** The realm portal sits here in the Nexus (walk into it to enter the realm). */
export const NEXUS_REALM_PORTAL = { x: 700, y: 180, r: 46 };
/** The dungeon-HUB portal in the Nexus (walk in → the glory-gated dungeon hub).
 *  Placed upper-RIGHT so it doesn't sit on the straight walk-up path to the realm. */
export const NEXUS_HUB_PORTAL = { x: 1050, y: 300, r: 40 };
/** Where the hub→nexus return portal sits inside the hub (walk in → back to the Nexus). */
export const HUB_RETURN_PORTAL = { x: 800, y: 1030, r: 44 };

// ---------------------------------------------------------------------------
// Dungeon ELEMENTS — accent palette per element (floor tile is `tile-dgn-<id>`).
// The accent tints the room's door/exit glow + an edge vignette so the whole room
// reads themed. Hazards are a reserved follow-up (element = visual theme first).
// ---------------------------------------------------------------------------
export const ELEMENT_ACCENT: Record<ElementId, string> = {
  circuit: "#3fd0ff",
  lava: "#ff5a1f",
  water: "#2f7dff",
  ice: "#8fe6ff",
  toxic: "#7dff5a",
  void: "#b066ff",
  storm: "#e0c0ff"
};

/**
 * Element HAZARD floor (P5): standing on a `TILE.HAZARD` cell in a dungeon room applies this
 * per cadence (server-resolved in room.ts, never patterns.ts). Matches the owner's pairing —
 * lava→burn(=bleed), water→slow, ice→slip(=dazed), toxic→sick, void→manaDrain, storm→paralyze;
 * the two "free" elements teach the new statuses (ice→dazed, circuit→weakness).
 */
export interface HazardDef {
  effect: ShotEffect;
  /** chip damage per tick (0 = status-only). */
  dmg: number;
  everyMs: number;
}
export const ELEMENT_HAZARD: Record<ElementId, HazardDef> = {
  lava: { effect: "bleed", dmg: 14, everyMs: 500 },
  water: { effect: "slow", dmg: 0, everyMs: 400 },
  ice: { effect: "dazed", dmg: 0, everyMs: 500 },
  toxic: { effect: "sick", dmg: 6, everyMs: 600 },
  void: { effect: "manaDrain", dmg: 0, everyMs: 500 },
  storm: { effect: "paralyze", dmg: 8, everyMs: 900 },
  circuit: { effect: "weakness", dmg: 0, everyMs: 500 }
};
/** Vault chest (SE) + mystery box (SW) props — interactable later. */
export const NEXUS_VAULT = { x: 1200, y: 820, r: 28 };
export const NEXUS_MYSTERY_BOX = { x: 220, y: 820, r: 26 };
/** Character-select NPC — stand near it to pick / create one of your 2 characters. */
export const NEXUS_CHAR_NPC = { x: 920, y: 600, r: 28 };
/** Hall-of-Fame shrine (W of spawn) — stand near it to read the glory leaderboards. */
export const NEXUS_SHRINE = { x: 470, y: 560, r: 30 };
/** Glory merchant (N of the vault) — sell unwanted gear for spendable glory currency. */
export const NEXUS_MERCHANT = { x: 1200, y: 560, r: 28 };
/** What the merchant pays (glory currency) to buy a gear item, by rarity, + a per-enchant
 *  bonus. Legendaries are the headline (off-class / dupe legendaries → glory for vault slots
 *  + dungeon-hub runs). Tunable. */
export const SELL_PRICE: Record<string, number> = { common: 4, uncommon: 12, rare: 35, epic: 110, legendary: 400 };
export const SELL_ENCHANT_BONUS = 60;

// ---------------------------------------------------------------------------
// Social (P8): teleport-to-player + whisper
// ---------------------------------------------------------------------------

/** Cooldown between teleports-to-player (anti-spam; same zone only). */
export const TELEPORT_COOLDOWN_MS = 6000;
/** Max whisper length after sanitization. */
export const WHISPER_MAX_LEN = 140;
/** A pending trade request expires after this (the other player must reciprocate). */
export const TRADE_REQUEST_TTL_MS = 25000;

// ---------------------------------------------------------------------------
// Camera (RotMG: rotate with Q/E, zoom with O/P, player centered)
// ---------------------------------------------------------------------------

export const CAMERA = {
  zoomDefault: 1.0,
  zoomMin: 0.55,
  zoomMax: 2.2,
  zoomStep: 1.12, // multiplicative per O/P press
  rotateSpeed: 1.9 // rad/s while holding Q/E
};

// ---------------------------------------------------------------------------
// Player
// ---------------------------------------------------------------------------

export const PLAYER_RUN_SPEED = 230;
export const BULLET_MAX_SPEED = PLAYER_RUN_SPEED; // enemy bullets never out-run you

export const PLAYER_BASE_MAX_HP = 120;
export const PLAYER_HP_PER_LEVEL = 22;
export const PLAYER_BASE_MAX_MP = 100;
export const PLAYER_MP_PER_LEVEL = 10;
export const PLAYER_MP_REGEN = 14;
export const PLAYER_HP_REGEN = 2; // slow passive regen (RotMG vit) hp/s

export const PLAYER_HITBOX_RADIUS = 8;
// RENDER-ONLY body size (px at ppw=1). Bumped 28 → 36 for visibility (player
// feedback). The true hitbox stays PLAYER_HITBOX_RADIUS — RotMG draws a big body
// over a tiny centered hitbox. Consumed only in src/render/game.ts.
export const PLAYER_SPRITE_SIZE = 36;

// ---------------------------------------------------------------------------
// Wizard weapon + ability
// ---------------------------------------------------------------------------

export const WIZARD_SHOT = { dmg: 16, fireRate: 5.5, speed: 460, range: 540, radius: 4 };
export const WIZARD_SPELL = { dmg: 48, mpCost: 35, count: 7, spread: 0.62, speed: 520, range: 460, radius: 5, cooldownMs: 420 };

// ---------------------------------------------------------------------------
// XP / leveling / boons (RotMG: levels 1→20, then glory/fame)
// ---------------------------------------------------------------------------

export const MAX_LEVEL = 20;
export function xpForLevel(level: number): number {
  return Math.round(30 * Math.pow(1.22, level - 1));
}
export const XP_PER_MINION = 7;
export const PARTICIPATION_FRACTION = 0.04;

// ---------------------------------------------------------------------------
// Monsters (free-roam realm) — behavior + danmaku per type
// ---------------------------------------------------------------------------

/** One enemy ranged volley (routes through emitPattern → the shared VM). */
export interface MonsterFire {
  type: PatternType;
  params: Record<string, number>;
  dmg: number;
  /** Optional RotMG-style status this volley inflicts on a self-hit (else plain damage). */
  effect?: ShotEffect;
}

export interface MinionDef {
  maxHp: number;
  speed: number;
  radius: number;
  contactDmg: number;
  xp: number;
  /** ms between ranged volleys (0 = melee-only). */
  fireEveryMs: number;
  /** acquisition range (px) for the nearest-player target. */
  aggro: number;
  /** movement archetype (dispatched in stepMonster). */
  behavior: Behavior;
  /** ranged attack, or null for a pure melee type. */
  fire: MonsterFire | null;
  /** orbit radius (px) — "orbit". */
  orbitR?: number;
  /** kite stand-off band (px) — "kite". */
  kiteMin?: number;
  kiteMax?: number;
  /** charger tuning — "charger". */
  chargeRange?: number;
  chargeWindupMs?: number;
  chargeDashMs?: number;
  chargeCooldownMs?: number;
  chargeSpeedMult?: number;
}

/**
 * The realm roster. Each type now has a DISTINCT movement behavior and a
 * DISTINCT danmaku primitive (not all aimedShotgun), so a crowd reads as a
 * mixed threat instead of a uniform blob chasing you.
 */
export const MINIONS: Record<MonsterType, MinionDef> = {
  // weak swarmer — fans around you in numbers, melee only
  bit: {
    maxHp: 26, speed: 100, radius: 13, contactDmg: 13, xp: 6,
    fireEveryMs: 0, aggro: 360, behavior: "swarm", fire: null
  },
  // keeps its distance and peppers an aimed shotgun
  packet: {
    maxHp: 44, speed: 125, radius: 12, contactDmg: 15, xp: 10,
    fireEveryMs: 1600, aggro: 470, behavior: "kite", kiteMin: 200, kiteMax: 330,
    // kiter SLOWS you so its shotgun lands + you can't close the gap
    fire: { type: "aimedShotgun", dmg: 14, effect: "slow", params: { count: 3, spread: 0.5, speed: 170, speedJitter: 20 } }
  },
  // circles you while lobbing radial bursts — tanky
  daemon: {
    maxHp: 92, speed: 64, radius: 16, contactDmg: 20, xp: 17,
    fireEveryMs: 2200, aggro: 520, behavior: "orbit", orbitR: 230,
    // tanky orbiter STRIPS your armor (DEF→0 briefly) so it can punch through.
    // `aimed` rotates the ring to face you each volley → consecutive bursts differ.
    fire: { type: "radialBurst", dmg: 16, effect: "armorBreak", params: { count: 10, speed: 150, jitter: 0.05, speedJitter: 28, aimed: 1 } }
  },
  // slow hovering turret — tight orbit reads as near-stationary, rotating spokes
  sentinel: {
    maxHp: 170, speed: 30, radius: 19, contactDmg: 26, xp: 28,
    fireEveryMs: 2700, aggro: 560, behavior: "orbit", orbitR: 90,
    // turret PARALYZES on a clean hit (short, no-refresh) — read the spokes + dodge
    fire: { type: "rotatingSpokes", dmg: 18, effect: "paralyze", params: { arms: 4, perArm: 5, speed: 150, spin: 0.16, gapTicks: 3 } }
  },
  // fast dasher — telegraphs, lunges for a melee hit, lobs a gapped wall on recovery
  crawler: {
    maxHp: 58, speed: 150, radius: 12, contactDmg: 26, xp: 14,
    fireEveryMs: 2600, aggro: 500, behavior: "charger",
    chargeRange: 360, chargeWindupMs: 650, chargeDashMs: 430, chargeCooldownMs: 1500, chargeSpeedMult: 2.3,
    // lunging dasher's wall makes you BLEED (damage-over-time) + accelerates outward
    fire: { type: "bulletWallWithGap", dmg: 18, effect: "bleed", params: { count: 14, spread: 1.6, speed: 150, gapWidth: 3, accel: 40 } }
  },

  // ── LAVA (Foundry t2, Shatters) — aggressive melee/charger + bleed/heavy ──
  slagling: {
    maxHp: 34, speed: 118, radius: 13, contactDmg: 16, xp: 8,
    fireEveryMs: 2400, aggro: 380, behavior: "swarm",
    fire: { type: "delayedBloom", dmg: 12, effect: "bleed", params: { count: 8, speed: 150, delayTicks: 24 } }
  },
  "cinder-charger": {
    maxHp: 78, speed: 150, radius: 14, contactDmg: 30, xp: 16,
    fireEveryMs: 2600, aggro: 520, behavior: "charger",
    chargeRange: 380, chargeWindupMs: 600, chargeDashMs: 460, chargeCooldownMs: 1400, chargeSpeedMult: 2.4,
    fire: { type: "bulletWallWithGap", dmg: 18, effect: "bleed", params: { count: 14, spread: 1.7, speed: 150, gapWidth: 3, accel: 50 } }
  },
  forgewright: {
    maxHp: 210, speed: 28, radius: 20, contactDmg: 28, xp: 34,
    fireEveryMs: 2600, aggro: 580, behavior: "orbit", orbitR: 110,
    // close-orbit anvil: a FAST aimed ring with a short LIFE = a small AoE "blast"
    // that punishes hugging it then fades (anti-stack) instead of flying into walls.
    fire: { type: "radialBurst", dmg: 16, effect: "heavy", params: { count: 14, speed: 220, jitter: 0.04, speedJitter: 24, aimed: 1, life: 40 } }
  },

  // ── WATER/ICE (Cache t3, Registry t4) — control: slow / dazed ──
  "ripple-kiter": {
    maxHp: 50, speed: 132, radius: 12, contactDmg: 14, xp: 11,
    fireEveryMs: 1500, aggro: 480, behavior: "kite", kiteMin: 210, kiteMax: 340,
    fire: { type: "aimedShotgun", dmg: 13, effect: "slow", params: { count: 3, spread: 0.5, speed: 175, speedJitter: 18 } }
  },
  "drip-swarm": {
    maxHp: 30, speed: 108, radius: 12, contactDmg: 13, xp: 7,
    fireEveryMs: 0, aggro: 360, behavior: "swarm", fire: null
  },
  "frost-turret": {
    maxHp: 180, speed: 26, radius: 19, contactDmg: 22, xp: 30,
    fireEveryMs: 2700, aggro: 560, behavior: "orbit", orbitR: 90,
    fire: { type: "rotatingSpokes", dmg: 16, effect: "dazed", params: { arms: 4, perArm: 5, speed: 150, spin: 0.15, gapTicks: 3 } }
  },
  "glacier-warden": {
    maxHp: 260, speed: 52, radius: 18, contactDmg: 26, xp: 36,
    fireEveryMs: 2500, aggro: 540, behavior: "orbit", orbitR: 200,
    fire: { type: "delayedBloom", dmg: 15, effect: "slow", params: { count: 16, speed: 150, delayTicks: 30, speedJitter: 20 } }
  },

  // ── TOXIC (Leak t5) — bleed + SICK attrition you can't out-heal ──
  "rot-swarm": {
    maxHp: 40, speed: 122, radius: 12, contactDmg: 15, xp: 9,
    fireEveryMs: 2200, aggro: 400, behavior: "swarm",
    fire: { type: "aimedShotgun", dmg: 11, effect: "bleed", params: { count: 2, spread: 0.4, speed: 160 } }
  },
  "plague-lober": {
    maxHp: 64, speed: 120, radius: 13, contactDmg: 16, xp: 15,
    fireEveryMs: 1700, aggro: 500, behavior: "kite", kiteMin: 200, kiteMax: 330,
    fire: { type: "aimedShotgun", dmg: 13, effect: "sick", params: { count: 4, spread: 0.7, speed: 170, speedJitter: 18 } }
  },
  corruptor: {
    maxHp: 230, speed: 58, radius: 17, contactDmg: 24, xp: 33,
    fireEveryMs: 2300, aggro: 520, behavior: "orbit", orbitR: 220,
    fire: { type: "radialBurst", dmg: 15, effect: "bleed", params: { count: 12, speed: 150, jitter: 0.05, speedJitter: 26, aimed: 1 } }
  },

  // ── VOID (Null Sector t6, Shatters) — strip resources: manaDrain / weakness / armorBreak ──
  "null-orbiter": {
    maxHp: 150, speed: 66, radius: 16, contactDmg: 20, xp: 26,
    fireEveryMs: 2100, aggro: 540, behavior: "orbit", orbitR: 230,
    fire: { type: "radialBurst", dmg: 15, effect: "manaDrain", params: { count: 10, speed: 150, jitter: 0.05, speedJitter: 28, aimed: 1 } }
  },
  "void-lurker": {
    maxHp: 120, speed: 156, radius: 13, contactDmg: 28, xp: 24,
    fireEveryMs: 2500, aggro: 520, behavior: "charger",
    chargeRange: 400, chargeWindupMs: 560, chargeDashMs: 440, chargeCooldownMs: 1500, chargeSpeedMult: 2.5,
    fire: { type: "bulletWallWithGap", dmg: 17, effect: "armorBreak", params: { count: 16, spread: 1.8, speed: 150, gapWidth: 3 } }
  },
  singularity: {
    maxHp: 300, speed: 24, radius: 21, contactDmg: 26, xp: 42,
    fireEveryMs: 2800, aggro: 600, behavior: "orbit", orbitR: 80,
    // slow point-blank turret: spiral arms now EXPIRE (life) so they read as a
    // contained event-horizon swirl instead of filling the screen forever.
    fire: { type: "spiralArms", dmg: 14, effect: "weakness", params: { count: 40, speed: 150, turn: 0.36, gapTicks: 2, arms: 2, life: 150 } }
  },

  // ── STORM (Breach-hard t1, Shatters) — fast tempo + paralyze / blindness ──
  "static-wisp": {
    maxHp: 38, speed: 150, radius: 11, contactDmg: 14, xp: 10,
    fireEveryMs: 1500, aggro: 480, behavior: "kite", kiteMin: 170, kiteMax: 300,
    fire: { type: "aimedShotgun", dmg: 12, effect: "paralyze", params: { count: 3, spread: 0.45, speed: 180, speedJitter: 20 } }
  },
  "arc-sentinel": {
    maxHp: 200, speed: 30, radius: 19, contactDmg: 24, xp: 32,
    fireEveryMs: 2600, aggro: 580, behavior: "orbit", orbitR: 95,
    fire: { type: "waveSweep", dmg: 15, effect: "blindness", params: { count: 22, arc: 6.283, speed: 150, sweepTicks: 40 } }
  }
};

/** Free-roam realm population the director keeps alive (scales with players). */
export const REALM_BASE_POP = 26;
export const REALM_POP_PER_PLAYER = 8;
export const REALM_MAX_MONSTERS = 90;
export const MONSTER_WANDER_SPEED_FRAC = 0.45; // idle wander vs aggro chase
export const SOFT_LEASH = 900; // monster gives up chase past this

// ---------------------------------------------------------------------------
// Biome bands (player feedback: "places to grind xp — difficulty by distance to
// the TOP of the map. Top = super hard / late-game / god loot / can 1-shot you;
// bottom = super easy, tier-1 weapons work"). The realm entrance is at the
// BOTTOM (y≈2400), so y=0 is the brutal top. Bands are vertical quartiles;
// higher index = closer to the top = harder + better loot. Pure data — all band
// scaling is applied server-side (monsters.ts/room.ts), never in patterns.ts.
// ---------------------------------------------------------------------------

export interface RealmBand {
  name: string;
  /** monster maxHp multiplier. */
  hpMult: number;
  /** monster contact + ranged damage multiplier. */
  dmgMult: number;
  /** kill XP multiplier. */
  xpMult: number;
  /** added to the type's LOOT_QUALITY (clamped 0..1) — tougher bands → better tiers. */
  lootQualityBonus: number;
  /** multiplier on WHITE_BAG_CHANCE — the top is "god loot". */
  whiteChanceMult: number;
}

/** Index 0 = bottom (easy entrance) … last = top (brutal). Damage nudged up across
 *  the board (player feedback: "I couldn't die if I tried at level 14") — the bottom
 *  Shallows stays a forgiving on-ramp, but the upper bands now bite. Tunable. */
export const REALM_BANDS: RealmBand[] = [
  { name: "The Shallows", hpMult: 0.8, dmgMult: 0.7, xpMult: 1.0, lootQualityBonus: 0.0, whiteChanceMult: 1 },
  { name: "The Reaches", hpMult: 1.5, dmgMult: 1.25, xpMult: 2.0, lootQualityBonus: 0.15, whiteChanceMult: 1.8 },
  { name: "The Spires", hpMult: 2.8, dmgMult: 2.1, xpMult: 4.0, lootQualityBonus: 0.4, whiteChanceMult: 3.2 },
  { name: "The Crown", hpMult: 5.0, dmgMult: 3.4, xpMult: 8.0, lootQualityBonus: 0.75, whiteChanceMult: 6 }
];

/** World-y → band index (0 bottom/easy … REALM_BANDS.length-1 top/brutal). */
export function bandForY(y: number, h: number): number {
  const n = REALM_BANDS.length;
  const fracFromTop = Math.max(0, Math.min(1, y / Math.max(1, h))); // 0 at top, 1 at bottom
  return Math.min(n - 1, Math.floor((1 - fracFromTop) * n));
}

/** A world-y inside a band's vertical slice (for placing event bosses). */
export function bandYRange(band: number, h: number): { yTop: number; yBot: number } {
  const n = REALM_BANDS.length;
  return { yTop: ((n - 1 - band) / n) * h, yBot: ((n - band) / n) * h };
}

/** Per-band monster-type ladder: lower bands favor weak swarmers, the top is all teeth. */
export function bandMonsterType(band: number, r: number): MonsterType {
  switch (band) {
    case 0:
      return r < 0.55 ? "bit" : r < 0.85 ? "packet" : r < 0.95 ? "crawler" : "daemon";
    case 1:
      return r < 0.32 ? "bit" : r < 0.6 ? "packet" : r < 0.8 ? "crawler" : r < 0.93 ? "daemon" : "sentinel";
    case 2:
      return r < 0.14 ? "bit" : r < 0.4 ? "packet" : r < 0.63 ? "crawler" : r < 0.84 ? "daemon" : "sentinel";
    default:
      // the Crown (top band) mixes in a couple of dungeon mini-elites for realm variety
      return r < 0.2 ? "crawler" : r < 0.42 ? "daemon" : r < 0.62 ? "sentinel" : r < 0.8 ? "forgewright" : "null-orbiter";
  }
}

/** Damage multiplier for a (possibly band-less) monster — band-less stays 1.0 (dungeons/events). */
export function bandDmgMult(band: number | undefined): number {
  return band === undefined ? 1 : REALM_BANDS[band].dmgMult;
}

// ---------------------------------------------------------------------------
// Bosses / event "gods" (pattern-VM driven) — kept; spawn as realm events later
// ---------------------------------------------------------------------------

export function bossHpScale(seated: number): number {
  return 1 + 0.5 * Math.max(0, seated - 1);
}
export const STAGGER_SECONDS = 5;
/** Damage you deal to a boss OUTSIDE its stagger window (≈35% — dodge to get paid). */
export const NON_STAGGER_DMG_MULT = 0.35;
/** XP / glory for felling a boss (per participant past the threshold). */
export const BOSS_XP = 140;
export const BOSS_WHITE_BAG_CHANCE = 0.4;

// ---------------------------------------------------------------------------
// Loot + gear + inventory (RotMG bags + right-side inventory)
// ---------------------------------------------------------------------------

export const LOOT_PICKUP_RANGE = 34; // stand within this to see a bag's contents
export const WHITE_BAG_CHANCE = 0.05;
export const LOOT_LIFETIME_MS = 45000;
/** Max items ONE floor loot bag holds = 4 columns × 2 rows. Overflow (a big haul, or
 *  more drops merged into a public pile) spills into a NEW bag — keeps the bag UI a tidy
 *  4×2 grid instead of one ever-growing row off the panel. Independent of backpack size. */
export const LOOT_BAG_SLOTS = 8;
/** Backpack slots PER PAGE (one page shown at a time in the panel). */
export const INVENTORY_PAGE = 8;
/** Total backpack capacity = 2 pages of 8 (the regular bag + a default extension bag).
 *  The UI toggles which 8-slot page it shows; all server logic indexes 0..15. */
export const INVENTORY_SLOTS = INVENTORY_PAGE * 2; // 16 (bag 1 + extension)
export const EQUIP_SLOTS = 4; // weapon, ability, armor, ring
export const QUICK_SLOTS = 2; // consumable quick-slots (heal/mana, key-bound F/V)
export const QUICK_STACK_MAX = 5; // each quick-slot stacks up to this many of one consumable
export const VAULT_SLOTS = 16; // Nexus vault — persistent gear stash (survives death)

// --- drop-table tuning (P5) — the tier-weighting knobs `rollItem` reads -----
/** Share of NON-white drops that are stat potions (the rest is tier-weighted gear). */
export const POTION_DROP_FRAC = 0.22;
/**
 * 5-tier loot ladder chances (rollItem walks legendary→…→uncommon top-down; common
 * is the remainder). Per tier: `base` at quality 0, plus `q`×quality. Tuned so a
 * weak kill is mostly common/uncommon and a boss/Crown-band kill (quality 1) reaches
 * epic/legendary. White (top-tier) bags force a legendary separately. At q=1 the
 * gear sum is ~0.93 (≈7% common); all cumulative sums stay ≤ 1.
 */
export const LOOT_TIER: Record<"legendary" | "epic" | "rare" | "uncommon", { base: number; q: number }> = {
  legendary: { base: 0.0, q: 0.06 },
  epic: { base: 0.01, q: 0.18 },
  rare: { base: 0.08, q: 0.3 },
  uncommon: { base: 0.2, q: 0.1 }
};
/** Odds a gear roll is restricted to the owner-class's usable kit (else any type — vault/trade fodder). */
export const CLASS_USABLE_BIAS = 0.65;
/** Per-minion "loot quality" 0..1 — weights the uncommon tier up + reads as danger. */
export const LOOT_QUALITY: Record<MonsterType, number> = {
  bit: 0.0,
  packet: 0.18,
  crawler: 0.3,
  daemon: 0.45,
  sentinel: 0.65,
  // dungeon-specific: swarmers low, kiters/chargers mid, mini-elite turrets/tanks high
  slagling: 0.05,
  "cinder-charger": 0.34,
  forgewright: 0.7,
  "ripple-kiter": 0.2,
  "drip-swarm": 0.05,
  "frost-turret": 0.7,
  "glacier-warden": 0.7,
  "rot-swarm": 0.05,
  "plague-lober": 0.2,
  corruptor: 0.7,
  "null-orbiter": 0.45,
  "void-lurker": 0.34,
  singularity: 0.7,
  "static-wisp": 0.2,
  "arc-sentinel": 0.7
};
/** A god's loot quality (boss bags already force a white roll separately). */
export const BOSS_LOOT_QUALITY = 1.0;

// ---------------------------------------------------------------------------
// Glory (banked client-side; localStorage + gossip)
// ---------------------------------------------------------------------------

export const GLORY_PER_MINION = 2;
export const GLORY_PER_BOSS_BASE = 120;
export const GLORY_FLAGS = {
  untouchable: 0.25,
  closer: 0.1,
  sharpshooter: 0.1,
  vengeance: 0.15
} as const;

// ---------------------------------------------------------------------------
// HOME overlay / tab-hidden ghost grace (ms)
// ---------------------------------------------------------------------------

export const GHOST_GRACE_MS = 1500;

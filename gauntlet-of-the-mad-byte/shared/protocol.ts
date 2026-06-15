/**
 * Gauntlet of the Mad Byte — wire protocol (RotMG free-roam model).
 *
 * SINGLE SOURCE OF TRUTH, imported by server + client.
 *
 * Per-zone snapshots: each client receives a snap of ITS zone (nexus/realm) —
 * other players + monsters in that zone, its own soulbound loot bags, and its
 * own full state (hp/mp/xp/inventory). Danmaku ({t:"pattern"}) and ally shots
 * ({t:"playerFire"}) are sent only to players in the firer's zone. The server
 * still never instantiates danmaku bullets (clients unfold pattern events); hits
 * are trust-the-client, server-validated. The leaderboard is localStorage+gossip.
 */

import type { PatternEvent } from "../src/sim/patterns";
import type { ItemSlot, Rarity, ZoneId, ZoneKind } from "../src/sim/types";
import type { Account, ClassId, Stat8 } from "./account";
export { MAX_PLAYERS } from "../src/sim/constants";

export const SIM_HZ = 60;
export const SNAP_HZ = 30;

// ---------------------------------------------------------------------------
// Inventory move locations
// ---------------------------------------------------------------------------

export type ItemLoc =
  | { kind: "equip"; slot: ItemSlot }
  | { kind: "backpack"; index: number }
  | { kind: "bag"; bagId: number; index: number }
  | { kind: "vault"; index: number }
  | { kind: "quick"; index: number };

// ---------------------------------------------------------------------------
// Client -> Server
// ---------------------------------------------------------------------------

export type ClientMsg =
  | { t: "hello"; name: string }
  /** SCREEN-relative movement + held interact. Server rotates by camera angle. */
  | { t: "input"; up: boolean; down: boolean; left: boolean; right: boolean; interact: boolean }
  /** Camera rotation (rad), throttled — used to rotate movement into world space. */
  | { t: "camera"; angle: number }
  /** World aim angle (rad). */
  | { t: "aim"; a: number }
  | { t: "fire" }
  | { t: "ability" }
  | { t: "enemyHit"; target: number; weapon: "shot" | "spell" }
  | { t: "selfHit"; shotId: number }
  /** Walk into the Nexus realm portal -> Realm. */
  | { t: "enterRealm" }
  /** R -> back to the Nexus. */
  | { t: "returnNexus" }
  /** Move an item between equip / backpack / a floor bag / the vault. */
  | { t: "moveItem"; from: ItemLoc; to: ItemLoc }
  | { t: "dropItem"; from: ItemLoc }
  /** Use one consumable from a quick-slot (key-bound, F/V). */
  | { t: "useQuick"; index: number }
  /** Drink a stat potion from a slot (raises a permanent stat toward its cap). */
  | { t: "usePotion"; loc: ItemLoc }
  | { t: "board"; entries: BoardEntry[] }
  /**
   * Gossip the durable account blob (fetched from arcade-api, keyed by the
   * verified email + game) after `hello`. The server re-validates every field
   * (characters, the vault, and currency all live in this one blob), holds it
   * authoritative in RAM, hydrates the active character, and echoes it back.
   */
  | { t: "account"; email: string; account: Account }
  /** Switch the live character to another occupied account slot (Nexus NPC). */
  | { t: "selectCharacter"; index: number }
  /** Roll a fresh character into an empty account slot (Nexus NPC). */
  | { t: "createCharacter"; index: number; classId: ClassId }
  /** Spend glory currency to grow the vault by one slot (at the Nexus vault). */
  | { t: "buyVaultSlot" }
  /** Mystery box: consume 5 same-rarity backpack GEAR items → mint 1 of the next rarity
   *  (at the Nexus box). Server re-reads each item's rarity from its def (never trusts the
   *  client) and mutates atomically. */
  | { t: "mysteryReroll"; indices: number[] }
  /** Sell backpack GEAR to the Nexus merchant for glory currency (server prices each item
   *  by its own def rarity + enchants; consumes atomically). */
  | { t: "sellItems"; indices: number[] }
  /** Teleport to another player in the SAME zone (server-validated + cooldown). */
  | { t: "teleport"; targetSlot: number }
  /** Whisper text to a single other player (server-sanitized, delivered to one slot). */
  | { t: "whisper"; targetSlot: number; text: string }
  /** Request a trade with another Nexus player; a mutual request opens the session. */
  | { t: "tradeRequest"; targetSlot: number }
  /** Set the backpack indices you're offering (replaces; resets BOTH confirms). */
  | { t: "tradeOffer"; indices: number[] }
  /** Confirm your current offer; when both sides confirm, the server atomically swaps. */
  | { t: "tradeConfirm" }
  /** Cancel the active trade (no items move). */
  | { t: "tradeCancel" }
  | { t: "ghost"; on: boolean };

// ---------------------------------------------------------------------------
// Snapshot view types
// ---------------------------------------------------------------------------

export interface ItemSnap {
  id: string;
  key: string;
  name: string;
  slot: ItemSlot;
  rarity: Rarity;
  /** true for a heal/mana consumable that loads into an F/V quick-slot (clicking it
   *  loads/stacks it there rather than drinking it like a permanent-stat potion). */
  quick?: boolean;
  /** up to 3 enchant keys (feedback #1) — the client shows the suffixes + a glow. */
  ench?: string[];
}

export interface InvSnap {
  equip: Partial<Record<ItemSlot, ItemSnap>>;
  backpack: (ItemSnap | null)[];
}

/** Other players in the same zone (lean). */
export interface PlayerSnap {
  slot: number;
  classId: ClassId;
  name: string;
  x: number;
  y: number;
  facing: number;
  hp: number;
  maxHp: number;
  level: number;
  alive: boolean;
  ghosted: boolean;
  /** Active debuff names (paralyze/slow/armorBreak/bleed/…) for the floating status
   *  icons above this player's head. Omitted when none active (snapshot-size guard). */
  effects?: string[];
}

/** The requesting player's own full state. */
export interface SelfSnap {
  slot: number;
  classId: ClassId;
  zone: ZoneId;
  x: number;
  y: number;
  facing: number;
  hp: number;
  maxHp: number;
  mp: number;
  maxMp: number;
  level: number;
  xp: number;
  xpNext: number;
  /** CHARACTER glory — the per-character leaderboard metric (NOT spendable). */
  glory: number;
  /** Account-level spendable Glory currency (minted only on character death). */
  gloryCurrency: number;
  /** Which of the 2 account slots this live character occupies. */
  charIndex: number;
  alive: boolean;
  ghosted: boolean;
  fireRate: number;
  extraShots: number;
  /** Permanent 8 stats (base + levels + potions) — for the stat row / cur-cap UI. */
  stats: Stat8;
  /** Effective stats (permanent + equipped gear) — drives combat + gear-delta UI. */
  total: Stat8;
  /** Move-speed multiplier from status effects (1 normal · 0.5 slow · 0 paralyzed).
   *  The client mirrors it onto its predicted player so movement prediction matches. */
  moveScale?: number;
  /** Active debuff names (paralyze/slow/armorBreak/bleed) for the HUD chips. */
  effects?: string[];
  /** ENCHANT projectile multipliers (feedback #1) so own-shot prediction matches the
   *  server broadcast (1 / omitted = none). dmg enchants are server-only (not here). */
  projSpeedMult?: number;
  projSizeMult?: number;
  /** Consumable quick-slots (key + count), for the on-panel F/V slots. */
  quick?: ({ key: string; count: number } | null)[];
  inv: InvSnap;
}

export interface MonsterSnap {
  id: number;
  type: string;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  radius: number;
  /** 1 while this monster is showing a melee wind-up telegraph. */
  tel?: number;
  /** 1 if this monster is a boss (minimap draws it as a diamond). */
  boss?: number;
}

export interface LootSnap {
  id: number;
  x: number;
  y: number;
  tier: "common" | "purple" | "cyan" | "white";
  ownerSlot: number;
  items: (ItemSnap | null)[];
}

/** Lean boss-bar payload (≤1 per zone; only present while a boss is alive). */
export interface BossSnap {
  id: number;
  name: string;
  hp: number;
  maxHp: number;
  /** Current phase index + total phase count (for segmented bar). */
  phase: number;
  phases: number;
  /** True during the vulnerability window. */
  staggered: boolean;
  /** Combo notches: total in this phase + how many landed (flare on stagger). */
  notchesTotal: number;
  notchesDone: number;
}

// ---------------------------------------------------------------------------
// Leaderboard
// ---------------------------------------------------------------------------

export interface BoardEntry {
  uuid: string;
  name: string;
  glory: number;
  level: number;
  at: number;
  /** Class of the fallen character (for the HoF shrine's class tint). */
  classId?: ClassId;
}

/** One live "alive glory" Hall-of-Fame row (server-computed from connected players). */
export interface HofEntry {
  slot: number;
  name: string;
  glory: number;
  level: number;
  classId: ClassId;
}

/** Live trade-window state (per recipient) for an active server-authoritative trade. */
export interface TradeSnap {
  partnerSlot: number;
  partnerName: string;
  /** YOUR offered backpack indices (the items you're putting up). */
  yourOffer: number[];
  /** The partner's offered items, for display (read-only). */
  partnerOffer: (ItemSnap | null)[];
  yourConfirmed: boolean;
  partnerConfirmed: boolean;
}

// ---------------------------------------------------------------------------
// Server -> Client
// ---------------------------------------------------------------------------

export type ServerMsg =
  | { t: "welcome"; clientId: string; slot: number; snapHz: number }
  | {
      t: "snap";
      tick: number;
      zone: ZoneId;
      /** Zone flavor (drives props / portals client-side). */
      zoneKind: ZoneKind;
      /** dungeon-only: which DUNGEON_DEFS built it. */
      zoneDef?: string;
      /** dungeon room only: the room's ELEMENT — picks the floor tile + accent palette. */
      element?: string;
      /** Current zone's world size — dungeons aren't a static import anymore. */
      zoneSize: { w: number; h: number };
      self: SelfSnap;
      players: PlayerSnap[];
      monsters: MonsterSnap[];
      loot: LootSnap[];
      boss?: BossSnap;
      /** Realm only: the active dungeon-rift portal, if one is open. */
      rift?: { x: number; y: number; r: number };
      /** CONTINUOUS-MAP dungeon descriptor: the client re-derives the IDENTICAL whole-map
       *  grid (rooms + corridors + boss arena) from (zoneDef + dungeonSeed) via
       *  generateDungeonMap — only the seed is transmitted, never the grid. */
      dungeonSeed?: number;
      /** dungeon only: the EXIT portal back to the realm (placed in the start room). */
      exit?: { x: number; y: number; r: number };
      /** dungeon only: a SECOND exit spawned at the boss on kill (#18). */
      bossExit?: { x: number; y: number; r: number };
    }
  | { t: "pattern"; ev: PatternEvent }
  | {
      t: "playerFire";
      slot: number;
      x: number;
      y: number;
      aim: number;
      weapon: "shot" | "spell";
      shotId: number;
      tick: number;
      count: number;
      spread: number;
      speed: number;
      range: number;
      radius: number;
      // shot IDENTITY (#23) — resolved server-side, re-applied by the client so observers
      // see the same pierce/bounce/arc the firer predicted. Omitted = straight, no pierce.
      pierce?: number;
      bounce?: number;
      arc?: "sine" | "boomerang";
      arcAmp?: number;
      arcFreq?: number;
    }
  | { t: "board"; entries: BoardEntry[] }
  /** Live "alive glory" Hall-of-Fame (top connected players) — drives the Nexus
   *  shrine alongside the death board. Server-computed, broadcast on change. */
  | { t: "hof"; alive: HofEntry[] }
  /** Live trade-window state for the recipient (null when the trade ends). */
  | { t: "trade"; trade: TradeSnap | null }
  /** Authoritative account blob (characters + vault + currency) echoed back for
   *  the client to persist to arcade-api. The vault rides in here now. */
  | { t: "account"; account: Account }
  | { t: "event"; kind: string; data?: unknown }
  | { t: "error"; code: string; message: string };

// ---------------------------------------------------------------------------
// Presence (hub badge) — unchanged shape
// ---------------------------------------------------------------------------

export interface PresenceInfo {
  id: string;
  humans: number;
  bots: number;
  mode: string;
  joinable: boolean;
  detail?: string;
}

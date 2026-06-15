/**
 * Gauntlet of the Mad Byte — the persistent ACCOUNT data model (single source,
 * imported by client + compiled server, like shared/protocol.ts).
 *
 * Durable per-player state lives in arcade-api (`/api/character`, keyed by the
 * verified Cloudflare Access email). The CLIENT fetches it, gossips it to the
 * game server (which holds it authoritative in-session + re-validates every
 * field, the same trust model as the leaderboard), and persists changes back.
 * Characters, the VAULT, and the glory currency all live in this ONE blob. Items
 * are stored KEY-ONLY on the wire and at rest; the server rebuilds the full Item
 * (with stat mods) from ITEM_DEFS by key on load.
 *
 * This is the contract for the whole RotMG overhaul: 8 stats, multi-character
 * accounts (2 slots), a spendable Glory currency, and a growable vault.
 */

import { INVENTORY_SLOTS } from "../src/sim/constants";
import type { ItemSlot } from "../src/sim/types";

/** The 8 RotMG stats. */
export type Stat = "hp" | "mp" | "att" | "def" | "spd" | "dex" | "vit" | "wis";
export type Stat8 = Record<Stat, number>;
export const STAT_KEYS: Stat[] = ["hp", "mp", "att", "def", "spd", "dex", "vit", "wis"];

/** The 4 playable classes (art exists for all four). */
export type ClassId = "wizard" | "knight" | "archer" | "priest";
export const CLASS_IDS: ClassId[] = ["wizard", "knight", "archer", "priest"];

// ---------------------------------------------------------------------------
// Account-domain bounds (the server re-validates every gossiped field — the
// blob is client-mediated, friends-only trust model, same as the vault/board).
// ---------------------------------------------------------------------------

/** Character slots per account (perma-death frees one; the other persists). */
export const CHAR_SLOTS = 2;
/** Hard ceilings the server clamps gossiped numbers to (anti-inflation). */
export const GLORY_CAP = 10_000_000;
export const CURRENCY_CAP = 10_000_000;
/** Per-stat clamp for the persisted Stat8 (not the combat driver until P3). */
export const STAT_MIN = 0;
export const STAT_MAX = 999;

/**
 * Wizard base stats at level 1 (the combat driver as of P3). Tuned for a
 * "punchier" RotMG curve: base output sits modestly below the old multiplier
 * feel (slower clears early), and the spread to a maxed 8/8 character is large.
 * P4's CLASS_DEFS will give each class its own base/caps/per-level block; until
 * then every character is a wizard, so this single block is canonical.
 *
 *   ATT 18 → shot dmg ≈ round(16 * (0.5 + 18/50)) = 14 (vs the old flat 16)
 *   DEX  0 → fire rate = base 5.5 (gear/potions speed it up)
 *   SPD 18 → move ≈ 214 px/s (slightly under the old 230; cap reaches ~345)
 *   VIT  6 → ~2 hp/s · WIS 12 → ~14 mp/s (parity with the old regen)
 */
export const BASE_STATS: Stat8 = { hp: 100, mp: 100, att: 18, def: 0, spd: 18, dex: 0, vit: 4, wis: 12 };

/** Per-class 8/8 ceiling — the most a stat can reach via levels + potions. */
export const STAT_CAPS: Stat8 = { hp: 770, mp: 385, att: 75, def: 40, spd: 75, dex: 75, vit: 60, wis: 60 };

/** Vault economy: the durable stash starts at 1 slot and grows by spending currency. */
export const VAULT_SLOTS_MAX = 40;
/** glory-currency cost to buy the NEXT vault slot when you currently have `slots`. */
export function vaultSlotCost(slots: number): number {
  return 50 * Math.max(1, Math.round(slots));
}

/** Average stat gain per level (level 1→20). Potions fill the rest to the cap. */
export const PER_LEVEL_STATS: Stat8 = { hp: 20, mp: 8, att: 2, def: 1, spd: 1, dex: 2, vit: 1, wis: 1 };

/** Items are stored by key only; the server rebuilds mods from ITEM_DEFS. Enchants
 *  (feedback #1) persist as up to 3 enchant KEYS, server-revalidated on load. */
export interface StoredItem {
  key: string;
  ench?: string[];
}

/** A consumable quick-slot stack (RotMG-style F/V heal slots): a key + a count. */
export interface StoredQuick {
  key: string;
  count: number;
}

/** One persisted character (one of two slots on an account). */
export interface StoredChar {
  classId: ClassId;
  level: number;
  xp: number;
  xpNext: number;
  /** Permanent stats: class base + per-level gains + applied potions. */
  stats: Stat8;
  equip: Partial<Record<ItemSlot, StoredItem>>;
  backpack: (StoredItem | null)[];
  /** Consumable quick-slots (heal/mana stacks bound to F/V). Length QUICK_SLOTS. */
  quick: (StoredQuick | null)[];
  /** CHARACTER glory — the leaderboard metric (NOT spendable). */
  glory: number;
  createdAt: number;
  lastPlayedAt: number;
}

/** Collection-logbook entry: how many of an item key you've collected + where it dropped. */
export interface DiscoveredEntry {
  count: number;
  /** Source tags — dungeon keys, "realm", or "boss". Deduped + bounded server-side. */
  sources: string[];
}

/** The whole persisted account (one per verified email). */
export interface Account {
  v: 1;
  characters: [StoredChar | null, StoredChar | null];
  /** Spendable Glory currency (account-level, minted only on character death). */
  gloryCurrency: number;
  /** Vault size — starts at 1, grows by spending gloryCurrency. */
  vaultSlots: number;
  vault: (StoredItem | null)[];
  /** Ledger/flavor. */
  fame: number;
  deepestLevel: number;
  /** Collection logbook (Batch 5): itemKey → {count, sources}. Optional so old blobs
   *  round-trip; sanitizeAccount/emptyAccount default it to {}. */
  discovered?: Record<string, DiscoveredEntry>;
}

export const ACCOUNT_VERSION = 1 as const;

export function emptyAccount(): Account {
  return {
    v: ACCOUNT_VERSION,
    characters: [null, null],
    gloryCurrency: 0,
    vaultSlots: 1,
    vault: [null],
    fame: 0,
    deepestLevel: 0,
    discovered: {}
  };
}

/**
 * A fresh level-1 character for a class. The starter loadout mirrors
 * `starterItems()` (a basic wand + bolt spell) but stored KEY-ONLY; the server
 * rebuilds full Items from ITEM_DEFS on load. `now` stamps createdAt/lastPlayedAt
 * (the caller passes Date.now() — kept out of the pure model for the client). P4
 * will source the starter weapon + base stats from CLASS_DEFS per class.
 */
export function freshChar(classId: ClassId, now: number, base?: Stat8, startWeapon?: string, startAbility?: string): StoredChar {
  // base/startWeapon/startAbility come from the caller's CLASS_DEFS (the server),
  // defaulting to the wizard loadout so this stays cycle-free + smoke-friendly.
  return {
    classId,
    level: 1,
    xp: 0,
    xpNext: 0,
    stats: { ...(base ?? BASE_STATS) },
    equip: { weapon: { key: startWeapon ?? "wand-basic" }, ability: { key: startAbility ?? "spell-bolt" } },
    backpack: new Array(INVENTORY_SLOTS).fill(null),
    quick: [null, null],
    glory: 0,
    createdAt: now,
    lastPlayedAt: now
  };
}

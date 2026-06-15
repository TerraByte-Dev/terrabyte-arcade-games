/**
 * Gauntlet of the Mad Byte — item defs + loot rolling (RotMG bags + gear).
 *
 * Pure data. Gear gives flat bonuses to the 8 RotMG stats (P3); two non-stat
 * item FLAGS survive — `extraShots` and `lifestealFrac`. Stat POTIONS are
 * consumables (kind "consumable") that raise a permanent stat toward its cap
 * when used. Items roll into floor bags on monster death (soulbound per
 * participant); the bag's tier colors it. See ITEM-LIST.md for the sprite list.
 *
 * Drop tables: every weapon type + armor + ring spans the full 5-tier ladder
 * (common→uncommon→rare→epic→legendary); `rollItem` walks the ladder top-down with
 * `quality`-scaled chances (constants.ts LOOT_TIER), biases weapon drops toward the
 * owner-class's usable types, supports an optional per-dungeon `pool` whitelist, and
 * never drops the class-only ability items. Tuning knobs live in constants.ts.
 */

import { mulberry32 } from "./rng";
import * as C from "./constants";
import type { Item, ItemKind, ItemMods, ItemSlot, Rarity } from "./types";
import { STAT_KEYS, type Stat, type ClassId } from "../../shared/account";
import { CLASS_DEFS, WEAPON_TYPES, defaultWeaponType, type WeaponType, type ShotArc } from "./classes";
import { ENCHANT_KEYS, ENCHANT_DROP_CHANCE, ENCHANT_SECOND_CHANCE, ENCHANT_THIRD_CHANCE } from "./enchants";

interface ItemDef {
  key: string;
  name: string;
  slot: ItemSlot;
  rarity: Rarity;
  kind: ItemKind;
  mods: ItemMods;
  /** weapons only: which weapon type decides how it fires (P4). */
  weaponType?: WeaponType;
  /** consumable only: the permanent stat raised (and by how much) when used. */
  potion?: { stat: Stat; amount: number };
  /** consumable only: instant HP/MP restored when drunk (RotMG-style heal pot). */
  heal?: { hp?: number; mp?: number };
}

export const ITEM_DEFS: ItemDef[] = [
  // --- weapons (ATT = damage, DEX = fire rate; weaponType decides how it fires) ---
  { key: "wand-basic", name: "Data Wand", slot: "weapon", rarity: "common", kind: "gear", weaponType: "wand", mods: {} },
  { key: "staff-sharded", name: "Sharded Staff", slot: "weapon", rarity: "common", kind: "gear", weaponType: "staff", mods: { att: 6 } },
  { key: "wand-buffered", name: "Buffered Wand", slot: "weapon", rarity: "rare", kind: "gear", weaponType: "wand", mods: { dex: 10 } },
  { key: "wand-overflow", name: "Overflow Wand", slot: "weapon", rarity: "rare", kind: "gear", weaponType: "wand", mods: { att: 8 } },
  { key: "wand-quantum", name: "Quantum Wand", slot: "weapon", rarity: "legendary", kind: "gear", weaponType: "wand", mods: { att: 12, dex: 12, bounce: 1 } },
  { key: "kernel-core", name: "Kernel Core", slot: "weapon", rarity: "legendary", kind: "gear", weaponType: "staff", mods: { att: 10, dex: 8, extraShots: 1, bounce: 2 } },
  { key: "staff-cascade", name: "Cascade Staff", slot: "weapon", rarity: "rare", kind: "gear", weaponType: "staff", mods: { att: 10, wis: 6 } },
  { key: "sword-rusty", name: "Rusty Blade", slot: "weapon", rarity: "common", kind: "gear", weaponType: "sword", mods: {} },
  { key: "sword-checksum", name: "Checksum Blade", slot: "weapon", rarity: "rare", kind: "gear", weaponType: "sword", mods: { att: 8, def: 4 } },
  { key: "bow-shortbow", name: "Shortbow", slot: "weapon", rarity: "common", kind: "gear", weaponType: "bow", mods: {} },
  { key: "bow-recursive", name: "Recursive Bow", slot: "weapon", rarity: "rare", kind: "gear", weaponType: "bow", mods: { dex: 10, spd: 4 } },
  { key: "staff-acolyte", name: "Acolyte Staff", slot: "weapon", rarity: "common", kind: "gear", weaponType: "staff", mods: {} },
  { key: "blade-defrag", name: "Defrag Blade", slot: "weapon", rarity: "legendary", kind: "gear", weaponType: "sword", mods: { att: 12, def: 3, arc: "boomerang", arcAmp: 34 } },
  { key: "bow-longscan", name: "Long-Scan Recurve", slot: "weapon", rarity: "legendary", kind: "gear", weaponType: "bow", mods: { att: 8, dex: 8, pierce: 4 } },
  // --- ability (the class special; slot "ability") ---
  { key: "spell-bolt", name: "Bolt Spell", slot: "ability", rarity: "common", kind: "gear", mods: {} },
  { key: "seal-guard", name: "Guard Seal", slot: "ability", rarity: "common", kind: "gear", mods: {} },
  { key: "quiver-volley", name: "Volley Quiver", slot: "ability", rarity: "common", kind: "gear", mods: {} },
  { key: "sigil-mend", name: "Mending Sigil", slot: "ability", rarity: "common", kind: "gear", mods: {} },
  // --- armor (HP / DEF / SPD) ---
  { key: "robe-parity", name: "Parity Robe", slot: "armor", rarity: "common", kind: "gear", mods: { hp: 40, def: 2 } },
  { key: "cloak-static", name: "Static Cloak", slot: "armor", rarity: "rare", kind: "gear", mods: { spd: 8, hp: 20 } },
  { key: "plate-firewall", name: "Firewall Plate", slot: "armor", rarity: "rare", kind: "gear", mods: { hp: 60, def: 5 } },
  { key: "aegis-bitstream", name: "Bitstream Aegis", slot: "armor", rarity: "legendary", kind: "gear", mods: { hp: 80, def: 6, spd: 4 } },
  { key: "shroud-phantom", name: "Phantom Shroud", slot: "armor", rarity: "legendary", kind: "gear", mods: { hp: 50, spd: 10, dex: 6 } },
  // --- rings ---
  { key: "ring-clock", name: "Clock Crystal", slot: "ring", rarity: "common", kind: "gear", mods: { mp: 40 } },
  { key: "ring-heatsink", name: "Heat Sink", slot: "ring", rarity: "common", kind: "gear", mods: { def: 4 } },
  { key: "ring-cache", name: "Cache Ring", slot: "ring", rarity: "rare", kind: "gear", mods: { hp: 30, mp: 20 } },
  { key: "ring-thread", name: "Thread Ring", slot: "ring", rarity: "rare", kind: "gear", mods: { dex: 6, spd: 6 } },
  { key: "register-vampiric", name: "Vampiric Register", slot: "ring", rarity: "legendary", kind: "gear", mods: { att: 6, lifestealFrac: 0.08 } },
  { key: "ring-overclock", name: "Overclock Ring", slot: "ring", rarity: "legendary", kind: "gear", mods: { att: 8, dex: 8 } },
  // --- NEW Uncommon (green) tier — mild, fills the gap between common and rare ---
  { key: "wand-leaky", name: "Leaky Wand", slot: "weapon", rarity: "uncommon", kind: "gear", weaponType: "wand", mods: { dex: 5 } },
  { key: "staff-spindle", name: "Spindle Staff", slot: "weapon", rarity: "uncommon", kind: "gear", weaponType: "staff", mods: { att: 5 } },
  { key: "bow-greenstick", name: "Greenstick Bow", slot: "weapon", rarity: "uncommon", kind: "gear", weaponType: "bow", mods: { dex: 5, spd: 2 } },
  { key: "sword-nicked", name: "Nicked Blade", slot: "weapon", rarity: "uncommon", kind: "gear", weaponType: "sword", mods: { att: 5, def: 2 } },
  { key: "garb-mesh", name: "Mesh Garb", slot: "armor", rarity: "uncommon", kind: "gear", mods: { hp: 30, def: 2 } },
  { key: "ring-trickle", name: "Trickle Ring", slot: "ring", rarity: "uncommon", kind: "gear", mods: { mp: 25, hp: 10 } },
  // --- NEW Epic (purple) tier — between rare and legendary ---
  { key: "wand-eigen", name: "Eigen Wand", slot: "weapon", rarity: "epic", kind: "gear", weaponType: "wand", mods: { att: 10, dex: 6 } },
  { key: "staff-fractal", name: "Fractal Staff", slot: "weapon", rarity: "epic", kind: "gear", weaponType: "staff", mods: { att: 12, wis: 8 } },
  { key: "bow-parallax", name: "Parallax Bow", slot: "weapon", rarity: "epic", kind: "gear", weaponType: "bow", mods: { dex: 12, spd: 6 } },
  { key: "blade-segfault", name: "Segfault Blade", slot: "weapon", rarity: "epic", kind: "gear", weaponType: "sword", mods: { att: 11, def: 5 } },
  { key: "carapace-daemon", name: "Daemon Carapace", slot: "armor", rarity: "epic", kind: "gear", mods: { hp: 70, def: 6 } },
  { key: "ring-mmap", name: "MMap Ring", slot: "ring", rarity: "epic", kind: "gear", mods: { hp: 40, mp: 30 } },
  // --- stat potions (consumables → raise a permanent stat toward its cap) ---
  { key: "pot-life", name: "Potion of Life", slot: "potion", rarity: "common", kind: "consumable", mods: { hp: 20 }, potion: { stat: "hp", amount: 20 } },
  { key: "pot-mana", name: "Potion of Mana", slot: "potion", rarity: "common", kind: "consumable", mods: { mp: 10 }, potion: { stat: "mp", amount: 10 } },
  { key: "pot-att", name: "Potion of Attack", slot: "potion", rarity: "common", kind: "consumable", mods: { att: 2 }, potion: { stat: "att", amount: 2 } },
  { key: "pot-def", name: "Potion of Defense", slot: "potion", rarity: "common", kind: "consumable", mods: { def: 2 }, potion: { stat: "def", amount: 2 } },
  { key: "pot-spd", name: "Potion of Speed", slot: "potion", rarity: "common", kind: "consumable", mods: { spd: 2 }, potion: { stat: "spd", amount: 2 } },
  { key: "pot-dex", name: "Potion of Dexterity", slot: "potion", rarity: "common", kind: "consumable", mods: { dex: 2 }, potion: { stat: "dex", amount: 2 } },
  { key: "pot-vit", name: "Potion of Vitality", slot: "potion", rarity: "common", kind: "consumable", mods: { vit: 2 }, potion: { stat: "vit", amount: 2 } },
  { key: "pot-wis", name: "Potion of Wisdom", slot: "potion", rarity: "common", kind: "consumable", mods: { wis: 2 }, potion: { stat: "wis", amount: 2 } },
  // --- instant-heal consumables (RotMG drink: restore HP/MP NOW, not a permanent
  //     stat raise). The bread-and-butter survival drop now that the realm bites. ---
  { key: "hp-potion", name: "Health Potion", slot: "potion", rarity: "common", kind: "consumable", mods: {}, heal: { hp: 150 } },
  { key: "mp-potion", name: "Magic Potion", slot: "potion", rarity: "common", kind: "consumable", mods: {}, heal: { mp: 100 } }
];

const BY_KEY = new Map(ITEM_DEFS.map((d) => [d.key, d]));
const GEAR = ITEM_DEFS.filter((d) => d.kind === "gear");
// Two consumable families: instant heals (the survival staple) and permanent
// stat potions. Drops favor heals so a lethal realm stays fair (see rollItem).
const HEAL_POTIONS = ITEM_DEFS.filter((d) => d.kind === "consumable" && d.heal);
const STAT_POTIONS = ITEM_DEFS.filter((d) => d.kind === "consumable" && d.potion);
// The random-drop pool is weapons/armor/rings ONLY — the class abilities never
// drop (they're starter-only class specials). Split by rarity for tier-weighting.
const DROP_GEAR = GEAR.filter((d) => d.slot === "weapon" || d.slot === "armor" || d.slot === "ring");
const DROP_COMMON = DROP_GEAR.filter((d) => d.rarity === "common");
const DROP_UNCOMMON = DROP_GEAR.filter((d) => d.rarity === "uncommon");
const DROP_RARE = DROP_GEAR.filter((d) => d.rarity === "rare");
const DROP_EPIC = DROP_GEAR.filter((d) => d.rarity === "epic");
const DROP_LEGENDARY = DROP_GEAR.filter((d) => d.rarity === "legendary");
/** Gear pool per rarity — the mystery-box reroll mints from these (feedback #11). */
const POOL_BY_RARITY: Record<Rarity, ItemDef[]> = {
  common: DROP_COMMON,
  uncommon: DROP_UNCOMMON,
  rare: DROP_RARE,
  epic: DROP_EPIC,
  legendary: DROP_LEGENDARY
};
/** The 5-tier rarity ladder, low→high. */
export const RARITY_ORDER: Rarity[] = ["common", "uncommon", "rare", "epic", "legendary"];
/** The next rarity up the ladder, or null at the top (legendary can't be rerolled). */
export function nextRarity(r: Rarity): Rarity | null {
  const i = RARITY_ORDER.indexOf(r);
  return i >= 0 && i < RARITY_ORDER.length - 1 ? RARITY_ORDER[i + 1] : null;
}
/** Tier pools high→low, with the chance knobs (constants.ts LOOT_TIER). Walked top-down. */
const TIER_LADDER: { rarity: "legendary" | "epic" | "rare" | "uncommon"; pool: ItemDef[] }[] = [
  { rarity: "legendary", pool: DROP_LEGENDARY },
  { rarity: "epic", pool: DROP_EPIC },
  { rarity: "rare", pool: DROP_RARE },
  { rarity: "uncommon", pool: DROP_UNCOMMON }
  // common is the remainder (DROP_COMMON)
];

const STAT_LABEL: Record<Stat, string> = { hp: "HP", mp: "MP", att: "ATT", def: "DEF", spd: "SPD", dex: "DEX", vit: "VIT", wis: "WIS" };

/** The stat mods for an item key — used by the client to build hover tooltips. */
export function itemMods(key: string): ItemMods | undefined {
  return BY_KEY.get(key)?.mods;
}

/** The permanent-stat effect of a consumable key (null for gear / unknown keys). */
export function potionEffect(key: string): { stat: Stat; amount: number } | null {
  const d = BY_KEY.get(key);
  return d && d.kind === "consumable" && d.potion ? d.potion : null;
}

/** The instant HP/MP restore of a heal consumable (null for stat potions / gear). */
export function healEffect(key: string): { hp?: number; mp?: number } | null {
  const d = BY_KEY.get(key);
  return d && d.kind === "consumable" && d.heal ? d.heal : null;
}

/** The weapon type for a weapon item key (null if not a weapon / unknown key). */
export function weaponTypeOf(key: string | undefined | null): WeaponType | null {
  if (!key) return null;
  return BY_KEY.get(key)?.weaponType ?? null;
}

/** A weapon's resolved SHOT IDENTITY (pierce/bounce/arc, feedback #23). */
export interface ShotIdentity {
  pierce: number;
  bounce: number;
  arc?: ShotArc;
  arcAmp: number;
  arcFreq: number;
}

/**
 * Resolve a weapon's shot identity: per-item ITEM_DEFS.mods OVERRIDE the weapon-type
 * default (classes.ts WEAPON_TYPES). Identical on the client (own-shot prediction) and
 * the server (playerFire broadcast + the enemyHit hit-cap), so both ends agree. Lives
 * OUTSIDE the danmaku VM — these are player shots, not patterns.ts geometry.
 */
export function resolveShotIdentity(weaponKey: string | undefined | null, classId: ClassId): ShotIdentity {
  const wt = weaponTypeOf(weaponKey) ?? defaultWeaponType(classId);
  const base = WEAPON_TYPES[wt];
  const mods = weaponKey ? BY_KEY.get(weaponKey)?.mods : undefined;
  const pick = (a: number | undefined, b: number | undefined, d: number) => a ?? b ?? d;
  const arc = (mods?.arc ?? base.arc) as ShotArc | undefined;
  return {
    pierce: Math.max(0, Math.floor(pick(mods?.pierce, base.pierce, 0))),
    bounce: Math.max(0, Math.floor(pick(mods?.bounce, base.bounce, 0))),
    arc,
    arcAmp: arc ? pick(mods?.arcAmp, base.arcAmp, 18) : 0,
    arcFreq: arc ? pick(mods?.arcFreq, base.arcFreq, 0.05) : 0
  };
}

/** Human-readable stat lines for a tooltip, e.g. ["+6 ATT", "+1 Shot"]. */
export function formatMods(mods: ItemMods): string[] {
  const sign = (x: number) => `${x >= 0 ? "+" : ""}${x}`;
  const out: string[] = [];
  for (const k of STAT_KEYS) {
    const v = mods[k];
    if (v) out.push(`${sign(v)} ${STAT_LABEL[k]}`);
  }
  if (mods.extraShots) out.push(`${sign(mods.extraShots)} Shot${Math.abs(mods.extraShots) === 1 ? "" : "s"}`);
  if (mods.lifestealFrac) out.push(`${mods.lifestealFrac >= 0 ? "+" : ""}${Math.round(mods.lifestealFrac * 100)}% Lifesteal`);
  if (mods.pierce) out.push(`Pierces ${mods.pierce}`);
  if (mods.bounce) out.push(`Ricochets ${mods.bounce}`);
  if (mods.arc) out.push(mods.arc === "boomerang" ? "Boomerang shots" : "Weaving shots");
  return out;
}

function toItem(d: ItemDef, instanceId: number, ench?: string[]): Item {
  const it: Item = { id: `it-${instanceId}`, key: d.key, name: d.name, slot: d.slot, rarity: d.rarity, kind: d.kind, mods: d.mods };
  if (ench && ench.length) it.ench = ench.slice(0, 3);
  return it;
}

export function makeItem(key: string, instanceId: number, ench?: string[]): Item | null {
  const d = BY_KEY.get(key);
  return d ? toItem(d, instanceId, ench) : null;
}

/** Roll super-rare enchant slots onto a freshly-dropped GEAR item (feedback #1: god-roll
 *  hunting — even common bags can roll an enchant). Consumables never enchant. Deterministic
 *  in the caller's loot rng. Mutates + returns the item. */
function enchanted(item: Item, rng: () => number): Item {
  if (item.kind !== "gear") return item;
  if (rng() >= ENCHANT_DROP_CHANCE) return item;
  let slots = 1;
  if (rng() < ENCHANT_SECOND_CHANCE) {
    slots = 2;
    if (rng() < ENCHANT_THIRD_CHANCE) slots = 3;
  }
  const ench: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < slots; i += 1) {
    const k = ENCHANT_KEYS[Math.floor(rng() * ENCHANT_KEYS.length)];
    if (!seen.has(k)) {
      seen.add(k); // DEDUP — matches sanitizeEnch so a legit roll never stacks the same key
      ench.push(k);
    }
  }
  if (ench.length) item.ench = ench;
  return item;
}

/** Starter loadout: a basic wand + the bolt spell (RotMG starts you armed). */
export function starterItems(nextId: () => number): Item[] {
  return [makeItem("wand-basic", nextId())!, makeItem("spell-bolt", nextId())!];
}

/** Context for a loot roll (P5 drop tables). */
export interface LootRoll {
  /** Top-tier bag — pulls a guaranteed LEGENDARY item. */
  white?: boolean;
  /** Bias weapon drops toward this class's usable types (armor/rings are universal). */
  classId?: ClassId;
  /** Monster strength 0..1 — slides probability mass UP the 5-tier ladder. */
  quality?: number;
  /** Optional per-dungeon whitelist of item keys (intersect with the tier pool). */
  pool?: string[];
}

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

/**
 * Pick from a tier pool, biased toward gear the owner-class can actually use:
 * non-weapons are universal, weapons must match an allowed type. A cross-class
 * weapon still drops some of the time (RotMG-style — vault it, trade it, or it's
 * dead), so the realm's economy isn't purely self-serving.
 */
function pickBiased(rng: () => number, pool: ItemDef[], classId?: ClassId): ItemDef {
  if (classId && pool.length > 0 && rng() < C.CLASS_USABLE_BIAS) {
    const allowed = CLASS_DEFS[classId].allowedWeapons;
    const usable = pool.filter((d) => !d.weaponType || allowed.includes(d.weaponType));
    if (usable.length > 0) return usable[Math.floor(rng() * usable.length)];
  }
  return pool[Math.floor(rng() * pool.length)];
}

/**
 * Roll 1 item for a bag. White (top-tier) bags pull a guaranteed LEGENDARY item;
 * otherwise a fraction of drops are stat/heal potions and the rest is gear whose
 * tier is chosen by walking the 5-rung ladder top-down with `quality`-scaled
 * chances (tougher kills + deeper biomes/dungeons → better tiers). Weapon picks
 * bias toward the owner-class's usable types. Deterministic in `seed`.
 */
export function rollItem(seed: number, roll: LootRoll, instanceId: number): Item {
  const rng = mulberry32(seed >>> 0);
  if (roll.white && DROP_LEGENDARY.length > 0) {
    return enchanted(toItem(pickBiased(rng, applyPool(DROP_LEGENDARY, roll.pool), roll.classId), instanceId), rng);
  }
  if (rng() < C.POTION_DROP_FRAC) {
    // Mostly heal potions (the survival staple), sometimes a permanent stat potion.
    const pool = rng() < 0.7 && HEAL_POTIONS.length > 0 ? HEAL_POTIONS : STAT_POTIONS;
    return toItem(pool[Math.floor(rng() * pool.length)], instanceId);
  }
  const q = clamp01(roll.quality ?? 0);
  const r = rng();
  let cum = 0;
  for (const tier of TIER_LADDER) {
    const knob = C.LOOT_TIER[tier.rarity];
    cum += (knob?.base ?? 0) + (knob?.q ?? 0) * q;
    if (r < cum && tier.pool.length > 0) {
      return enchanted(toItem(pickBiased(rng, applyPool(tier.pool, roll.pool), roll.classId), instanceId), rng);
    }
  }
  return enchanted(toItem(pickBiased(rng, applyPool(DROP_COMMON, roll.pool), roll.classId), instanceId), rng); // remainder
}

/**
 * Roll ONE gear item of a SPECIFIC rarity — the mystery-box reroll mint (feedback #11).
 * Deterministic in `seed`; biases toward the owner-class's usable types; keeps the same
 * low-prob enchant attach as a normal drop (so a reroll isn't a free enchant farm).
 * Returns null only if that rarity has no gear pool (never for uncommon..legendary).
 */
export function rollItemOfRarity(seed: number, rarity: Rarity, instanceId: number, classId?: ClassId): Item | null {
  const pool = POOL_BY_RARITY[rarity];
  if (!pool || pool.length === 0) return null;
  const rng = mulberry32(seed >>> 0);
  return enchanted(toItem(pickBiased(rng, pool, classId), instanceId), rng);
}

/** Restrict a tier pool to a dungeon's whitelist when present; fall back to the full
 *  pool if the intersection is empty so a roll can never return nothing. */
function applyPool(tierPool: ItemDef[], whitelist?: string[]): ItemDef[] {
  if (!whitelist || whitelist.length === 0) return tierPool;
  const filtered = tierPool.filter((d) => whitelist.includes(d.key));
  return filtered.length > 0 ? filtered : tierPool;
}

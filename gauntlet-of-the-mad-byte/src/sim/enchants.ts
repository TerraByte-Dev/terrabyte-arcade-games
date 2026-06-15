/**
 * Gauntlet of the Mad Byte — ENCHANTMENTS (player feedback #1: up to 3 super-rare
 * enchant slots on ANY item, even white/common bags → god-roll hunting).
 *
 * Pure + DOM-free. Enchants are MULTIPLIERS layered on top of an item's flat stat mods
 * (they are NOT Stat8 and never touch the per-class stat caps). They ride on the live
 * Item instance (`Item.ench`), persist as `StoredItem.ench` (key-only, server-revalidated),
 * and are folded into SimPlayer multiplier fields by recomputeStats (combat.ts). Effects
 * are applied entirely server-side (damage) or threaded through the player-shot path
 * (projectile speed/size) — none of this touches the danmaku VM / golden replay.
 */

import type { Rarity } from "./types";

export interface EnchantDef {
  key: string;
  /** suffix shown after the item name, RotMG-style ("Quantum Wand of Fury"). */
  name: string;
  /** display tier (drives the chip color in the tooltip). */
  rarity: Rarity;
  /** multiplicative buffs (1.06 = +6%). Any subset. */
  mult: { dmg?: number; projSpeed?: number; projSize?: number };
}

/** The enchant table. Keys are the ONLY values that survive sanitize (unknown → dropped). */
export const ENCHANT_DEFS: Record<string, EnchantDef> = {
  "ench-dmg": { key: "ench-dmg", name: "of Power", rarity: "epic", mult: { dmg: 1.06 } },
  "ench-dmg-major": { key: "ench-dmg-major", name: "of Fury", rarity: "legendary", mult: { dmg: 1.12 } },
  "ench-pspeed": { key: "ench-pspeed", name: "of Velocity", rarity: "epic", mult: { projSpeed: 1.15 } },
  "ench-psize": { key: "ench-psize", name: "of Heft", rarity: "epic", mult: { projSize: 1.3 } }
};

export const ENCHANT_KEYS = Object.keys(ENCHANT_DEFS);
export const MAX_ENCHANT_SLOTS = 3;

export function isEnchantKey(k: string): boolean {
  return Object.prototype.hasOwnProperty.call(ENCHANT_DEFS, k);
}

/**
 * Validate a stored ench list: keep only known keys, DEDUP (each enchant at most once),
 * cap at MAX_ENCHANT_SLOTS. Dedup is the load-bearing anti-cheat: the account blob is
 * client-gossiped, so without it a tampered blob could stack `ench-dmg-major` ×3 for a
 * free flat multiplier. With dedup the most an item can carry is the 3 DISTINCT enchants.
 * (Caller gates this to GEAR only — consumables/abilities never carry enchants.)
 */
export function sanitizeEnch(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const e of raw) {
    if (typeof e === "string" && isEnchantKey(e) && !seen.has(e)) {
      seen.add(e);
      out.push(e);
    }
    if (out.length >= MAX_ENCHANT_SLOTS) break;
  }
  return out.length ? out : undefined;
}

// Hard ceilings on the TOTAL folded enchant multiplier (recomputeStats clamps to these) —
// defense-in-depth so cross-slot stacking (a dmg enchant on every one of 4 equipped items)
// can't compound past a legit single-item god-roll. Generous vs the real best roll.
export const MAX_ENCH_DMG_MULT = 1.5;
export const MAX_ENCH_PROJSPEED_MULT = 1.5;
export const MAX_ENCH_PROJSIZE_MULT = 1.6;

export interface EnchantMults {
  dmg: number;
  projSpeed: number;
  projSize: number;
}

/** Fold a list of enchant keys into multiplicative buffs (skips unknown keys). */
export function enchantMults(keys: string[] | undefined): EnchantMults {
  const m: EnchantMults = { dmg: 1, projSpeed: 1, projSize: 1 };
  if (!keys) return m;
  for (const k of keys) {
    const d = ENCHANT_DEFS[k];
    if (!d) continue;
    if (d.mult.dmg) m.dmg *= d.mult.dmg;
    if (d.mult.projSpeed) m.projSpeed *= d.mult.projSpeed;
    if (d.mult.projSize) m.projSize *= d.mult.projSize;
  }
  return m;
}

/** Human-readable enchant suffix lines for an item tooltip, e.g. ["of Power", "of Heft"]. */
export function formatEnch(keys: string[] | undefined): string[] {
  if (!keys) return [];
  return keys.map((k) => ENCHANT_DEFS[k]?.name).filter((s): s is string => !!s);
}

// --- loot-roll tuning (deterministic in the loot seed) ---
export const ENCHANT_DROP_CHANCE = 0.06; // fraction of GEAR drops that get >=1 enchant
export const ENCHANT_SECOND_CHANCE = 0.18; // chance of a 2nd slot
export const ENCHANT_THIRD_CHANCE = 0.1; // chance of a 3rd slot (given a 2nd)

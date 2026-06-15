/**
 * Gauntlet of the Mad Byte — combat + progression (pure, server-owned).
 *
 * Effective stats = base(level) + equipped items. The server is the single
 * source of truth for damage (trust-the-client hits validate against these).
 */

import { MAX_LEVEL, xpForLevel } from "./constants";
import { STAT_KEYS, type Stat8 } from "../../shared/account";
import { CLASS_DEFS, WEAPON_TYPES, classCaps, classPerLevel, defaultWeaponType, type WeaponTypeDef } from "./classes";
import { weaponTypeOf } from "./items";
import { CONDITION_DEFS, CONDITION_DURATION_MULT, type ShotEffect } from "./conditions";
import { enchantMults, MAX_ENCH_DMG_MULT, MAX_ENCH_PROJSPEED_MULT, MAX_ENCH_PROJSIZE_MULT } from "./enchants";
import type { ItemMods, SimPlayer } from "./types";

/** The weapon-type profile the player currently fires with (falls back per class). */
function equippedWeapon(p: SimPlayer): WeaponTypeDef {
  return WEAPON_TYPES[weaponTypeOf(p.inv.equip.weapon?.key) ?? defaultWeaponType(p.classId)];
}

// --- RotMG stat → effect curves -------------------------------------------------
// All server-authoritative and OUTSIDE the deterministic pattern VM
// (src/sim/patterns.ts), so retuning these can never drift golden-replay.

/** ATT → weapon-damage multiplier. att 0 → 0.5×, 50 → 1.5×, 75 → 2.0×. */
function attMult(att: number): number {
  return 0.5 + att / 50;
}
/** DEX → fire-rate multiplier on a weapon's base rate. dex 0 → 1×, 75 → ~1.56×. */
function dexMult(dex: number): number {
  return 1 + dex * 0.0075;
}
/** SPD → move-speed multiplier on PLAYER_RUN_SPEED. spd 18 → ~0.93×, 75 → 1.5×. */
export function spdMult(spd: number): number {
  return 0.75 + spd / 100;
}
/**
 * VIT → HP regen per second. 0 below the first Vitality point, then a flat ramp
 * of REGEN_PER_VIT per VIT (player feedback: the old `1+0.5·vit` topped out around
 * ~23/s on a maxed Knight, far too fast — "I made the regen way too fast"). The new
 * curve is anchored so the tankiest class at max level with NO vit gear regens ~5/s,
 * and SCALES UP from there with bonus VIT from gear. A level-20 Knight has VIT ≈ 44
 * (base 6 + 2/level), so 0.11·44 ≈ 4.8/s ≈ 5; stacking +VIT gear lifts total.vit and
 * thus regen further. Passive healing stays an INVESTMENT (vit-0 never heals) and
 * is recovery, not a crutch — heal potions cover burst damage. Tune REGEN_PER_VIT live.
 */
export const REGEN_PER_VIT = 0.11;
export function hpRegenPerSec(vit: number): number {
  return vit < 1 ? 0 : REGEN_PER_VIT * vit;
}
/** WIS → MP regen per second. wis 12 → 14/s, 60 → 62/s. */
export function mpRegenPerSec(wis: number): number {
  return 2 + wis;
}

/** Fold an item's stat mods into `total`; return its (non-stat) flag contributions. */
function addMods(total: Stat8, m: ItemMods): { extraShots: number; lifesteal: number } {
  for (const k of STAT_KEYS) total[k] += m[k] ?? 0;
  return { extraShots: m.extraShots ?? 0, lifesteal: m.lifestealFrac ?? 0 };
}

/**
 * Recompute `total` (permanent stats + equipped-gear stat mods) and the derived
 * fields. HP/MP stats ARE max HP/MP directly (RotMG). Gear may push `total`
 * above the per-class cap (only the PERMANENT stats are cap-bound, via levels +
 * potions). extraShots/lifesteal come purely from gear flags, not stats.
 */
export function recomputeStats(p: SimPlayer): void {
  const total: Stat8 = { ...p.stats };
  let extraShots = 0;
  let lifesteal = 0;
  let dmgMult = 1;
  let projSpeedMult = 1;
  let projSizeMult = 1;
  for (const item of Object.values(p.inv.equip)) {
    if (!item) continue;
    const f = addMods(total, item.mods);
    extraShots += f.extraShots;
    lifesteal += f.lifesteal;
    // ENCHANTS (feedback #1): multiplicative buffs from ANY equipped item's ench list.
    if (item.ench && item.ench.length) {
      const e = enchantMults(item.ench);
      dmgMult *= e.dmg;
      projSpeedMult *= e.projSpeed;
      projSizeMult *= e.projSize;
    }
  }
  for (const k of STAT_KEYS) total[k] = Math.max(0, Math.round(total[k]));
  p.total = total;
  p.extraShots = Math.max(0, Math.round(extraShots));
  p.lifestealFrac = Math.max(0, lifesteal);
  // CLAMP the folded enchant multipliers (defense-in-depth: a tampered client account can't
  // compound dmg/proj enchants across all 4 equip slots past a legit single-item god-roll).
  p.dmgMult = Math.min(dmgMult, MAX_ENCH_DMG_MULT);
  p.projSpeedMult = Math.min(projSpeedMult, MAX_ENCH_PROJSPEED_MULT);
  p.projSizeMult = Math.min(projSizeMult, MAX_ENCH_PROJSIZE_MULT);
  p.maxHp = Math.max(20, total.hp);
  p.maxMp = Math.max(0, total.mp);
  if (p.hp > p.maxHp) p.hp = p.maxHp;
  if (p.mp > p.maxMp) p.mp = p.maxMp;
}

/** Raise the PERMANENT stats by one level's worth (clamped to the per-class caps). */
export function applyLevelStats(p: SimPlayer): void {
  const caps = classCaps(p.classId);
  const per = classPerLevel(p.classId);
  for (const k of STAT_KEYS) p.stats[k] = Math.min(caps[k], p.stats[k] + per[k]);
}

export function grantXp(p: SimPlayer, amount: number): void {
  if (!p.alive || amount <= 0 || p.level >= MAX_LEVEL) return;
  p.xp += amount;
  while (p.level < MAX_LEVEL && p.xp >= p.xpNext) {
    p.xp -= p.xpNext;
    p.level += 1;
    p.xpNext = xpForLevel(p.level);
    applyLevelStats(p); // permanent stat gains for the level
    recomputeStats(p);
    p.hp = Math.min(p.maxHp, p.hp + 30);
    p.mp = Math.min(p.maxMp, p.mp + 15);
  }
  if (p.level >= MAX_LEVEL) p.xp = 0;
}

export function effectiveShotDamage(p: SimPlayer): number {
  return equippedWeapon(p).dmg * attMult(p.total.att) * p.dmgMult;
}
export function effectiveSpellDamage(p: SimPlayer): number {
  return CLASS_DEFS[p.classId].ability.dmg * attMult(p.total.att) * p.dmgMult;
}
export function effectiveFireRate(p: SimPlayer): number {
  return equippedWeapon(p).fireRate * dexMult(p.total.dex);
}

/**
 * DEF → flat damage reduction with DIMINISHING RETURNS past 10. Exactly 1:1 up to
 * 10 DEF (so a little armor fully counts — and the smoke's "DEF 10 turns 30 into
 * 20" holds), then each further point gives less, asymptoting toward +60 of
 * reduction. This keeps a high-DEF tank (Knight) meaningfully sturdier than a
 * squishy (Wizard) WITHOUT flooring every hit to 1 — so the raised enemy damage
 * makes DEF matter instead of being wasted overkill.
 */
function defReduction(def: number): number {
  if (def <= 10) return def;
  const over = def - 10;
  return 10 + over * (1 - over / (over + 60));
}

/** ms after taking damage that the player counts as "in combat" (passive HP regen off). */
export const IN_COMBAT_MS = 1500;
/** True while the player is in combat (took damage within IN_COMBAT_MS). */
export function inCombat(p: SimPlayer, elapsedMs: number): boolean {
  return elapsedMs - p.lastDamageAt < IN_COMBAT_MS;
}

/**
 * Stamp the LINGERING condition part of an effect (no damage). Reused by enemy shots,
 * hazard tiles, and contact. heavy/defIgnore are damage-only (handled at the hit site) →
 * no-op here. Keeps all status state mutation in one place.
 */
export function applyEffectToPlayer(p: SimPlayer, effect: ShotEffect, elapsedMs: number): void {
  const cd = CONDITION_DEFS[effect];
  // One chokepoint for the global "tweak across the board" duration scaler.
  const dur = Math.round(cd.durationMs * CONDITION_DURATION_MULT);
  switch (effect) {
    case "armorBreak":
      p.cond.armorBreakUntil = elapsedMs + dur;
      break;
    case "manaDrain":
      p.mp = Math.max(0, p.mp - (cd.manaDrain ?? 0));
      break;
    case "slow":
      p.cond.slowUntil = elapsedMs + dur;
      break;
    case "paralyze":
      if (p.cond.paralyzeUntil <= elapsedMs) p.cond.paralyzeUntil = elapsedMs + dur; // no chain-lock
      break;
    case "bleed":
      p.cond.bleedUntil = elapsedMs + dur;
      p.cond.bleedPerTick = cd.bleedPerTick ?? 0;
      p.cond.bleedNextAt = elapsedMs + (cd.bleedEveryMs ?? 500);
      break;
    case "sick":
      p.cond.sickUntil = elapsedMs + dur;
      break;
    case "weakness":
      p.cond.weaknessUntil = elapsedMs + dur;
      break;
    case "dazed":
      p.cond.dazedUntil = elapsedMs + dur;
      break;
    case "blindness":
      p.cond.blindUntil = elapsedMs + dur;
      break;
    // heavy / defIgnore → damage-only, nothing lingers
  }
}

/** Apply incoming damage after armor (DEF mitigation); returns HP lost (>=1 on a hit). */
export function applyDamageToPlayer(p: SimPlayer, raw: number, elapsedMs: number): number {
  const dmg = Math.max(1, Math.round(raw - defReduction(p.total.def)));
  p.hp = Math.max(0, p.hp - dmg);
  p.tookDamage = true;
  p.lastDamageAt = elapsedMs;
  return dmg;
}

/**
 * Apply a damaging ENEMY SHOT that may carry a RotMG status effect. Server-only
 * (resolves from the shotId→effect registry in room.ts). `heavy` multiplies raw
 * damage; `defIgnore`/`armorBreak` zero armor for the hit (armorBreak also lingers);
 * `manaDrain` burns MP; `slow`/`paralyze`/`bleed` stamp the condition for the tick
 * loop. Reuses the same diminishing-returns DEF curve as a plain hit.
 */
export function applyShotToPlayer(p: SimPlayer, raw: number, effect: ShotEffect | undefined, elapsedMs: number): number {
  let dmg = raw;
  let ignoreDef = false;
  if (effect) {
    const cd = CONDITION_DEFS[effect];
    if (effect === "heavy") dmg = raw * (cd.dmgMult ?? 1);
    else if (effect === "defIgnore") ignoreDef = true;
    else applyEffectToPlayer(p, effect, elapsedMs); // armorBreak/slow/paralyze/bleed/manaDrain/sick/weakness/dazed/blindness
  }
  // an armorBreak shot zeroes DEF on its own hit too (armorBreakUntil was just set above)
  const armorBroken = p.cond.armorBreakUntil > elapsedMs;
  const effDef = ignoreDef || armorBroken ? 0 : p.total.def;
  const hit = Math.max(1, Math.round(dmg - defReduction(effDef)));
  p.hp = Math.max(0, p.hp - hit);
  p.tookDamage = true;
  p.lastDamageAt = elapsedMs;
  return hit;
}

/**
 * Per-tick status upkeep: drain bleed (ignores DEF) and recompute the move-speed
 * scale from slow/paralyze. Called beside regenPlayer each server tick; the room
 * checks for a bleed-out death afterward.
 */
export function tickConditions(p: SimPlayer, elapsedMs: number): void {
  const c = p.cond;
  if (c.bleedUntil > elapsedMs && elapsedMs >= c.bleedNextAt) {
    c.bleedNextAt = elapsedMs + (CONDITION_DEFS.bleed.bleedEveryMs ?? 500);
    p.hp = Math.max(0, p.hp - Math.max(1, Math.round(c.bleedPerTick)));
    p.tookDamage = true;
    p.lastDamageAt = elapsedMs; // DoT counts as combat → no passive regen while bleeding
  }
  if (c.paralyzeUntil > elapsedMs) p.moveScale = 0;
  else if (c.slowUntil > elapsedMs) p.moveScale = CONDITION_DEFS.slow.moveScale ?? 0.5;
  else p.moveScale = 1;
}

/** Active debuff names for the HUD (server → SelfSnap.effects). */
export function activeConditions(p: SimPlayer, elapsedMs: number): string[] {
  const c = p.cond;
  const out: string[] = [];
  if (c.paralyzeUntil > elapsedMs) out.push("paralyze");
  if (c.slowUntil > elapsedMs) out.push("slow");
  if (c.armorBreakUntil > elapsedMs) out.push("armorBreak");
  if (c.bleedUntil > elapsedMs) out.push("bleed");
  if (c.sickUntil > elapsedMs) out.push("sick");
  if (c.weaknessUntil > elapsedMs) out.push("weakness");
  if (c.dazedUntil > elapsedMs) out.push("dazed");
  if (c.blindUntil > elapsedMs) out.push("blindness");
  return out;
}

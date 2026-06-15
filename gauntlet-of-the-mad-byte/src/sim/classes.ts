/**
 * Gauntlet of the Mad Byte — classes + weapon types (P4).
 *
 * The 4 classes (wizard/knight/archer/priest) SHARE 4 weapon types
 * (wand/staff/bow/sword) RotMG-style: a weapon's `weaponType` decides HOW it
 * fires (count/spread/speed/range/melee), ATT scales its damage, DEX its rate.
 * Each class has its own base/caps/per-level Stat8, the weapon types it may
 * equip, a starter loadout, and a class ability.
 *
 * Pure data, DOM-free, deterministic-safe (no patterns.ts coupling). Imports the
 * wizard stat blocks from shared/account ONE-DIRECTIONALLY (account never imports
 * this module at value level), so there is no circular-require footgun.
 */

import { BASE_STATS, PER_LEVEL_STATS, STAT_CAPS, type ClassId, type Stat8 } from "../../shared/account";

export type WeaponType = "wand" | "staff" | "bow" | "sword";
export const WEAPON_TYPES_IDS: WeaponType[] = ["wand", "staff", "bow", "sword"];

/** How a weapon type fires. ATT scales `dmg`, DEX scales `fireRate` (combat.ts). */
export interface WeaponTypeDef {
  /** base damage per projectile (before ATT). */
  dmg: number;
  /** base shots/sec (before DEX). */
  fireRate: number;
  speed: number;
  range: number;
  /** projectiles per shot. */
  count: number;
  /** spread (rad) when count > 1. */
  spread: number;
  radius: number;
  /** sword = short-range melee arc. */
  melee: boolean;
  // ── shot IDENTITY (player feedback #23: "different weapons should behave
  //    differently"). All resolved client+server via resolveShotIdentity (items.ts);
  //    pierce/bounce/arc live OUTSIDE the danmaku VM (player shots, not patterns.ts). ──
  /** # of enemies a shot passes THROUGH before it's consumed (0 = stops on first hit). */
  pierce?: number;
  /** # of times a shot ricochets off a wall before it's absorbed (0 = absorbed). */
  bounce?: number;
  /** non-straight flight path: "sine" weaves, "boomerang" bulges out and back. */
  arc?: ShotArc;
  /** arc displacement amplitude (px) + angular frequency (rad/px traveled). */
  arcAmp?: number;
  arcFreq?: number;
}

/** A non-straight shot flight path (weapon identity). */
export type ShotArc = "sine" | "boomerang";

export const WEAPON_TYPES: Record<WeaponType, WeaponTypeDef> = {
  // wizard/priest single fast cyan bolt — rapid precise single-target (the spam wand)
  wand: { dmg: 16, fireRate: 5.5, speed: 460, range: 540, count: 1, spread: 0, radius: 4, melee: false },
  // slower 2-bolt spread, hits harder — AREA: the bolts RICOCHET off walls (corridor clear)
  staff: { dmg: 26, fireRate: 3.6, speed: 420, range: 520, count: 2, spread: 0.1, radius: 5, melee: false, bounce: 1 },
  // long-range fast arrow — REACH + LINE: PIERCES through a row of enemies
  bow: { dmg: 20, fireRate: 4.6, speed: 620, range: 720, count: 1, spread: 0, radius: 4, melee: false, pierce: 2 },
  // short-range 3-shot melee — the shots WEAVE a wide slash arc; high dmg, get in close
  sword: { dmg: 34, fireRate: 3.0, speed: 300, range: 150, count: 3, spread: 0.5, radius: 6, melee: true, arc: "sine", arcAmp: 22, arcFreq: 0.06 }
};

/** A class's special ability (Space / RMB), fired as a one-off volley. */
export interface AbilityDef {
  mpCost: number;
  cooldownMs: number;
  count: number;
  spread: number;
  speed: number;
  range: number;
  radius: number;
  dmg: number;
}

export interface ClassDef {
  name: string;
  base: Stat8;
  caps: Stat8;
  perLevel: Stat8;
  startWeapon: string;
  startAbility: string;
  allowedWeapons: WeaponType[];
  ability: AbilityDef;
}

const stat = (hp: number, mp: number, att: number, def: number, spd: number, dex: number, vit: number, wis: number): Stat8 => ({ hp, mp, att, def, spd, dex, vit, wis });

export const CLASS_DEFS: Record<ClassId, ClassDef> = {
  // wizard reuses the P3 wizard blocks verbatim, so existing wizard characters are unchanged.
  wizard: {
    name: "Wizard",
    base: BASE_STATS,
    caps: STAT_CAPS,
    perLevel: PER_LEVEL_STATS,
    startWeapon: "wand-basic",
    startAbility: "spell-bolt",
    allowedWeapons: ["wand", "staff"],
    ability: { mpCost: 35, cooldownMs: 420, count: 7, spread: 0.62, speed: 520, range: 460, radius: 5, dmg: 48 }
  },
  // tanky melee — high HP/DEF, low MP/DEX, sword only. DEF lead widened (base
  // 4→8, +2→+3/level) so a Knight is visibly sturdier than a Wizard once enemy
  // damage is high enough to matter (player feedback: "a knight feels no tankier
  // than a wizard").
  knight: {
    name: "Knight",
    base: stat(160, 60, 20, 8, 16, 0, 6, 4),
    caps: stat(900, 250, 70, 55, 60, 55, 75, 40),
    perLevel: stat(28, 4, 2, 3, 1, 1, 2, 1),
    startWeapon: "sword-rusty",
    startAbility: "seal-guard",
    allowedWeapons: ["sword"],
    ability: { mpCost: 30, cooldownMs: 600, count: 10, spread: 1.4, speed: 360, range: 200, radius: 7, dmg: 30 }
  },
  // ranged DPS — high SPD/DEX, bow only
  archer: {
    name: "Archer",
    base: stat(110, 90, 18, 0, 20, 6, 5, 8),
    caps: stat(720, 330, 72, 45, 75, 75, 60, 55),
    perLevel: stat(22, 6, 2, 1, 2, 2, 1, 1),
    startWeapon: "bow-shortbow",
    startAbility: "quiver-volley",
    allowedWeapons: ["bow"],
    ability: { mpCost: 30, cooldownMs: 500, count: 9, spread: 0.9, speed: 600, range: 640, radius: 4, dmg: 36 }
  },
  // support — high MP/WIS, self-heal ability, staff/wand
  priest: {
    name: "Priest",
    base: stat(100, 130, 16, 0, 18, 0, 5, 16),
    caps: stat(700, 500, 65, 45, 70, 70, 65, 75),
    perLevel: stat(20, 10, 1, 1, 1, 2, 1, 2),
    startWeapon: "staff-acolyte",
    startAbility: "sigil-mend",
    allowedWeapons: ["staff", "wand"],
    ability: { mpCost: 40, cooldownMs: 550, count: 8, spread: 0.7, speed: 480, range: 480, radius: 5, dmg: 40 }
  }
};

export function classBase(id: ClassId): Stat8 {
  return CLASS_DEFS[id].base;
}
export function classCaps(id: ClassId): Stat8 {
  return CLASS_DEFS[id].caps;
}
export function classPerLevel(id: ClassId): Stat8 {
  return CLASS_DEFS[id].perLevel;
}
/** The weapon type this class falls back to when nothing valid is equipped. */
export function defaultWeaponType(id: ClassId): WeaponType {
  return CLASS_DEFS[id].allowedWeapons[0];
}

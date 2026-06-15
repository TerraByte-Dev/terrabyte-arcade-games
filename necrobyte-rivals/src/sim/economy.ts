/**
 * Necrobyte Rivals — economy & the 4-2-0 crosspath rule (pure helpers).
 *
 * Crosspath legality: you may invest in at most 2 paths; at most ONE path may
 * exceed tier 2; and the designated utility path (cappedPath) tops out at tier 2
 * by construction (its tier list is length 2). Legal: 4-2-0, 4-0-2, 2-4-0, 0-4-2,
 * 2-0-4, 0-2-4 and anything below.
 */

import { BASE_ECO } from "./constants";
import { TOWERS, maxTierOf } from "./content/towers";
import { getSend } from "./content";
import type { Side, TowerDef } from "./types";

export type Tiers = readonly [number, number, number];

/** Is the whole [A,B,C] configuration legal under the 4-2-0 rule? */
export function isLegalConfig(def: TowerDef, tiers: Tiers): boolean {
  for (let p = 0; p < 3; p += 1) {
    if (tiers[p] < 0 || tiers[p] > maxTierOf(def, p)) return false;
  }
  const invested = tiers.filter((t) => t > 0).length;
  if (invested > 2) return false;
  const aboveTwo = tiers.filter((t) => t > 2).length;
  if (aboveTwo > 1) return false;
  return true;
}

/** Can `path` be raised by one tier from the current config? */
export function canUpgrade(def: TowerDef, tiers: Tiers, path: number): boolean {
  if (path < 0 || path > 2) return false;
  if (tiers[path] >= maxTierOf(def, path)) return false;
  const next: [number, number, number] = [tiers[0], tiers[1], tiers[2]];
  next[path] += 1;
  return isLegalConfig(def, next);
}

/** Cash cost of the next tier on `path`, or null if that upgrade is illegal. */
export function nextUpgradeCost(def: TowerDef, tiers: Tiers, path: number): number | null {
  if (!canUpgrade(def, tiers, path)) return null;
  return def.paths[path].tiers[tiers[path]].cost;
}

/** Total cash sunk into a tower at a given config (base + purchased tiers). */
export function towerTotalCost(def: TowerDef, tiers: Tiers): number {
  let total = def.cost;
  for (let p = 0; p < 3; p += 1) {
    for (let t = 0; t < tiers[p]; t += 1) total += def.paths[p].tiers[t].cost;
  }
  return total;
}

/** Passive eco a side's standing towers contribute each tick (their composition). */
export function towerEcoYield(side: Side): number {
  let sum = 0;
  for (const t of side.towers) sum += TOWERS[t.def]?.ecoYield ?? 0;
  return sum;
}

/**
 * Bank-style support MULTIPLIER for the owner's income ("eco") or XP gain ("xp"). Each tower
 * with the matching aura adds `base` for being built + `perTier` × its aura-path's invested tier.
 * Used by `ecoIncome()` (server) and the client's XP award. `towers` is {def, tiers:[A,B,C]} so it
 * works from both the runtime Tower and a client snapshot (mapped d/a/b/c).
 */
export function towerAuraMult(towers: ReadonlyArray<{ def: string; tiers: readonly number[] }>, kind: "eco" | "xp"): number {
  let m = 1;
  for (const t of towers) {
    const def = TOWERS[t.def];
    const aura = kind === "eco" ? def?.ecoAura : def?.xpAura;
    if (aura) m += aura.base + aura.perTier * (t.tiers[aura.path] ?? 0);
  }
  return m;
}

/**
 * Is `sendKey` available to this side? You must own the source tower; a path-unlocked VARIANT
 * also requires that tower to have invested `unlock.path` to at least `unlock.minTier`. The server
 * validates this in applySend (no sending troops you haven't unlocked); the client uses it to build
 * the send dock.
 */
export function sendAvailableTo(side: Side, sendKey: string): boolean {
  const send = getSend(sendKey);
  if (!send) return false;
  for (const t of side.towers) {
    if (t.def !== send.fromTower) continue;
    if (!send.unlock) return true;
    if ((t.tiers[send.unlock.path] ?? 0) >= send.unlock.minTier) return true;
  }
  return false;
}

/**
 * A side's per-tick income (paid every ECO_TICK_MS): the guaranteed base drip,
 * plus the send-accrued ecoRate (persistent — no decay), plus the passive eco
 * from every tower it has standing. Building cheap/support towers earns more eco;
 * spending ecoRate on negative-eco "power" sends trades income for pressure.
 */
export function ecoIncome(side: Side): number {
  return (BASE_ECO + side.ecoRate + towerEcoYield(side)) * towerAuraMult(side.towers, "eco");
}

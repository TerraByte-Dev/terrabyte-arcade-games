/**
 * Necrobyte Rivals — target selection (pure).
 *
 * Honours camo (needs an active detector), flying (needs anti-air), range, and
 * the player's chosen target mode. Returns the chosen creep or null.
 */

import type { Creep, TargetMode, TowerStats } from "./types";

export interface CreepPos {
  creep: Creep;
  x: number;
  y: number;
}

/** Can this tower (given its stats + whether detection is active) hit this creep? */
export function canTarget(stats: TowerStats, creep: Creep, detectActive: boolean): boolean {
  if (!creep.alive) return false;
  if (creep.props.includes("flying") && !stats.antiAir) return false;
  if (creep.props.includes("camo") && !detectActive) return false;
  return true;
}

/**
 * Pick a target for a tower at (tx,ty). `detectActive` = the tower detects camo
 * AND the lane's detection is not currently jammed by a sabotage troop.
 */
export function selectTarget(
  tx: number,
  ty: number,
  stats: TowerStats,
  mode: TargetMode,
  creeps: CreepPos[],
  detectActive: boolean
): Creep | null {
  const r2 = stats.range * stats.range;
  let best: Creep | null = null;
  let bestKey = 0;
  let have = false;
  for (const cp of creeps) {
    const cr = cp.creep;
    if (!canTarget(stats, cr, detectActive)) continue;
    const dx = cp.x - tx;
    const dy = cp.y - ty;
    const d2 = dx * dx + dy * dy;
    if (d2 > r2) continue;
    let key: number;
    switch (mode) {
      case "first": key = cr.prog; break; // furthest along = closest to leaking
      case "last": key = -cr.prog; break;
      case "strong": key = cr.hp; break;
      case "close": key = -d2; break;
      default: key = cr.prog;
    }
    if (!have || key > bestKey) {
      best = cr;
      bestKey = key;
      have = true;
    }
  }
  return best;
}

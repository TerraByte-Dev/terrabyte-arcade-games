/**
 * Necrobyte Rivals — content registry barrel.
 *
 * Single import surface for all static game data + lookups. Imported by the
 * server (authoritative sim) AND the client (palette, cards, lane render), so it
 * stays pure data with zero DOM. Category metadata (color + placeholder shape)
 * lives here too, since both the renderer and any UI need it.
 */

import type { Category, TowerDef } from "../types";

export { TOWERS, TOWER_LIST, computeTowerStats, maxTierOf, towerDmgType } from "./towers";
export { CREEPS, CREEP_LIST, leakByHp } from "./creeps";
export { SENDS, SEND_LIST, sendChargeWait } from "./sends";
export { MAPS, MAP_LIST, DEFAULT_MAP, DEFAULT_THEME, buildGeometry, geometryOf, pointAt, progressFrac, distToTrack, isPlaceable } from "./maps";
export { roundOf, spawnGap, baselineHpScale, baselineCreepFor, bossForRound } from "./waves";

import { TOWERS, TOWER_LIST } from "./towers";
import { CREEPS } from "./creeps";
import { SENDS } from "./sends";

export type ShapeToken = "triangle" | "square" | "diamond" | "star" | "circle";

export interface CategoryMeta {
  key: Category;
  label: string;
  color: string; // placeholder token fill (design-bible color)
  shape: ShapeToken;
  role: string;
}

/** Design-bible category colors + placeholder token shapes (no art yet). */
/** Vibrant (Bloons-style) category accents — the renderer also keeps per-color glow. */
export const CATEGORY_META: Record<Category, CategoryMeta> = {
  marksmen: { key: "marksmen", label: "Marksmen", color: "#ff3b4e", shape: "triangle", role: "Precision single-target, range, camo/air" },
  siege: { key: "siege", label: "Siege", color: "#ff7a18", shape: "square", role: "AoE splash, slow heavy hits, anti-armor" },
  arcane: { key: "arcane", label: "Arcane", color: "#2b9dff", shape: "diamond", role: "Magic damage, elemental status, boss damage" },
  shadow: { key: "shadow", label: "Shadow", color: "#9d6bff", shape: "star", role: "Fast attack, camo-detect, debuff, DoT" },
  support: { key: "support", label: "Support", color: "#3ddc97", shape: "circle", role: "Auras, buffs, holy anti-undead" }
};

export const CATEGORY_ORDER: Category[] = ["marksmen", "siege", "arcane", "shadow", "support"];

/** Towers grouped by category, in roster order — drives the build palette. */
export function towersByCategory(): Record<Category, TowerDef[]> {
  const out = { marksmen: [], siege: [], arcane: [], shadow: [], support: [] } as Record<Category, TowerDef[]>;
  for (const t of TOWER_LIST) out[t.category].push(t);
  return out;
}

export function getTower(key: string): TowerDef | undefined {
  return TOWERS[key];
}
export function getCreepDef(key: string) {
  return CREEPS[key];
}
export function getSend(key: string) {
  return SENDS[key];
}

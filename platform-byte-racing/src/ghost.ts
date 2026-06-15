/**
 * Platform Byte Racing — ghost recording + personal-best store (client).
 *
 * A ghost is just the recorded INPUT stream of a run. Because the sim is
 * deterministic, replaying those inputs through a fresh sim reproduces the run
 * byte-for-byte — so a ghost is tiny (one small int per tick) and exact. This is
 * the "the editor playtest is your first ghost, for free" guarantee made real.
 *
 * PBs persist in localStorage (works standalone, no backend needed — the
 * contract's "must boot without /api" rule). The same compact record swaps onto
 * the arcade-api /api/* durable store for shared leaderboards in STEP 5.
 */

import type { InputState, Stats } from "./sim";

const BITS: (keyof InputState)[] = ["left", "right", "up", "down", "dash", "flow"];

export function packInput(i: InputState): number {
  let b = 0;
  for (let k = 0; k < BITS.length; k++) if (i[BITS[k]]) b |= 1 << k;
  return b;
}

export function unpackInput(b: number): InputState {
  return {
    left: (b & 1) !== 0,
    right: (b & 2) !== 0,
    up: (b & 4) !== 0,
    down: (b & 8) !== 0,
    dash: (b & 16) !== 0,
    flow: (b & 32) !== 0
  };
}

export interface GhostRecord {
  v: 1;
  track: string;
  stats: Stats;
  finishTick: number;
  inputs: number[]; // packed input per tick, length === finishTick
}

const key = (track: string) => `pbr:pb:${track}`;

export function loadPB(track: string): GhostRecord | null {
  try {
    const raw = localStorage.getItem(key(track));
    if (!raw) return null;
    const r = JSON.parse(raw);
    if (r && r.v === 1 && Array.isArray(r.inputs) && typeof r.finishTick === "number") {
      return r as GhostRecord;
    }
  } catch {
    /* ignore corrupt/blocked storage */
  }
  return null;
}

export function savePB(rec: GhostRecord): void {
  try {
    localStorage.setItem(key(rec.track), JSON.stringify(rec));
  } catch {
    /* storage full / blocked — PB just won't persist, no crash */
  }
}

export type Medal = "author" | "gold" | "silver" | "none";

export function medalFor(seconds: number, m: { author: number; gold: number; silver: number }): Medal {
  if (seconds <= m.author) return "author";
  if (seconds <= m.gold) return "gold";
  if (seconds <= m.silver) return "silver";
  return "none";
}

export const MEDAL_META: Record<Medal, { label: string; color: string; icon: string }> = {
  author: { label: "AUTHOR", color: "#1fe0ff", icon: "✦" },
  gold: { label: "GOLD", color: "#ffd23b", icon: "●" },
  silver: { label: "SILVER", color: "#cfe1ff", icon: "●" },
  none: { label: "FINISH", color: "#9affd0", icon: "🏁" }
};

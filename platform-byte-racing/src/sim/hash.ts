/**
 * Deterministic state hashing for the golden-replay harness.
 *
 * FNV-1a over a fixed-precision serialization of the physical player state.
 * Because the SAME compiled sim module runs on both the server and the client,
 * identical input → identical floats → identical hash. A drift here would mean a
 * ghost/replay desync, so the harness treats a hash mismatch as a hard failure.
 */

import type { SimState } from "./types";

/** Quantize to 1/64 px so the hash is stable yet still catches real drift. */
function q(n: number): number {
  return Math.round(n * 64);
}

/** The physical fields that define a replay (events/VFX excluded by design). */
export function serializeState(s: SimState): string {
  const p = s.player;
  return [
    s.tick,
    q(p.x),
    q(p.y),
    q(p.vx),
    q(p.vy),
    p.grounded ? 1 : 0,
    p.onWall,
    q(p.charge * 1000),
    q(p.flow * 1000),
    p.sliding ? 1 : 0,
    p.dashTimer,
    p.finished ? 1 : 0,
    p.finishTick,
    q(p.lastCpX),
    q(p.lastCpY)
  ].join(",");
}

export function fnv1a(str: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    // h *= 16777619, kept in 32-bit via Math.imul (deterministic everywhere)
    h = Math.imul(h, 0x01000193);
  }
  // unsigned hex
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** Rolling hash of a whole run: fold each tick's serialized state into one digest. */
export function digestState(prev: string, s: SimState): string {
  return fnv1a(prev + "|" + serializeState(s));
}

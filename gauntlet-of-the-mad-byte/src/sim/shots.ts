/**
 * Gauntlet of the Mad Byte — PLAYER-SHOT geometry helpers (weapon identity, #23).
 *
 * Pure + DOM-free. These power pierce / wall-bounce / arc for PLAYER shots, which live
 * entirely OUTSIDE the danmaku VM (patterns.ts) — player fire is a separate broadcast
 * path (room.ts playerFire → client this.shots), so none of this touches the golden
 * replay. Extracted here so both the client step-loop and the headless smoke share the
 * exact same math.
 */

import { isWall, type WallGrid } from "./maze";

export type ShotArc = "sine" | "boomerang";

/**
 * Perpendicular display/hit offset for an arcing shot, measured from the current path
 * segment's start (segTraveled = distance travelled since launch or the last bounce).
 * 0 at segTraveled = 0 (so a bounce re-anchors cleanly), magnitude bounded by `amp`.
 *  - sine: weaves back and forth at angular frequency `freq` (rad per px).
 *  - boomerang: bulges out to `amp` at mid-range and returns to 0 by the end of range.
 */
export function shotArcOffset(arc: ShotArc | undefined, amp: number, freq: number, range: number, segTraveled: number): number {
  if (!arc || amp === 0) return 0;
  if (arc === "boomerang") return Math.sin(Math.PI * Math.min(1, segTraveled / Math.max(1, range))) * amp;
  return Math.sin(segTraveled * freq) * amp; // sine
}

/**
 * Axis-separated wall reflection. Call when the integrated point (x, y) is inside a wall
 * and the previous point (px, py) was not. Tests each axis independently against the tile
 * grid and flips the corresponding velocity component (a corner flips both). Exact for the
 * axis-aligned tile world — no edge-normal math. Returns the reflected velocity; the caller
 * repositions to (px, py), decrements its bounce budget, and re-anchors any arc.
 */
export function reflectVelocity(grid: WallGrid, x: number, y: number, px: number, py: number, vx: number, vy: number): { vx: number; vy: number } {
  const hitX = isWall(grid, x, py); // crossed a VERTICAL wall (in x) → flip vx
  const hitY = isWall(grid, px, y); // crossed a HORIZONTAL wall (in y) → flip vy
  if (hitX) vx = -vx;
  if (hitY) vy = -vy;
  if (!hitX && !hitY) {
    vx = -vx; // diagonal/corner entry: reverse both
    vy = -vy;
  }
  return { vx, vy };
}

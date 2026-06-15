/**
 * Gauntlet of the Mad Byte — pure math helpers (sim space).
 *
 * Zero engine, zero DOM. Everything here runs headless on the Node server AND
 * in the browser, so the simulation is identical on both ends. No Math.random
 * (seeded RNG lives in rng.ts) — these are deterministic given their inputs.
 */

export const TAU = Math.PI * 2;

export interface Vec2 {
  x: number;
  y: number;
}

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function len(x: number, y: number): number {
  return Math.hypot(x, y);
}

export function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Squared distance — cheaper when you only need to compare against a radius. */
export function dist2(ax: number, ay: number, bx: number, by: number): number {
  const dx = ax - bx;
  const dy = ay - by;
  return dx * dx + dy * dy;
}

/** Wrap an angle into [0, TAU). */
export function normalizeAngle(a: number): number {
  const m = a % TAU;
  return m < 0 ? m + TAU : m;
}

/** Signed shortest delta from `from` to `to`, in (-PI, PI]. */
export function shortestAngle(from: number, to: number): number {
  let d = (to - from) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}

/** Interpolate angles the short way around the circle. */
export function lerpAngle(a: number, b: number, t: number): number {
  return normalizeAngle(a + shortestAngle(a, b) * t);
}

/**
 * Necrobyte Rivals — tiny math helpers (sim space, DOM-free, zero deps).
 * Shared by the pure sim, the server, and the client renderer.
 */

export type Vec2 = { x: number; y: number };

export const TAU = Math.PI * 2;

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}
export function clamp01(v: number): number {
  return clamp(v, 0, 1);
}
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
export function lerpAngle(a: number, b: number, t: number): number {
  let d = ((b - a + Math.PI) % TAU) - Math.PI;
  if (d < -Math.PI) d += TAU;
  return a + d * t;
}
export function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
export function dist2(a: Vec2, b: Vec2): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
}
export function angleTo(from: Vec2, to: Vec2): number {
  return Math.atan2(to.y - from.y, to.x - from.x);
}

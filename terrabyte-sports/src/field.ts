/**
 * The 2.5D "tabletop tilt" projection — pure geometry, no Phaser. Field meters
 * (home plate at origin, +y to center field, +x to the right-field line) map to
 * a tilted diorama: depth compresses toward the top and far things shrink. The
 * flat ground-shadow uses project(fx, fy, 0); the ball adds height.
 */

import { clamp01, lerp } from "./sim/math";

export const FIELD = {
  W: 960,
  H: 600,
  /** Home plate's screen anchor (near the bottom-center). */
  originX: 480,
  originY: 568,
  pxPerM: 10.6,
  /** Vertical compression of depth (1 = isometric-ish, lower = flatter table). */
  depthTilt: 0.74,
  /** Horizontal shrink at the deepest point (perspective). */
  farScale: 0.46,
  /** Meters of depth mapped before reaching farScale. */
  fieldDepth: 60,
  /** Height (m) → screen px lift. */
  heightLift: 5.2
};

export interface Projected {
  x: number;
  y: number;
  /** Perspective scale at this depth (1 near, farScale deep) — size sprites by it. */
  scale: number;
}

export function project(fx: number, fy: number, h = 0): Projected {
  const depth = clamp01(fy / FIELD.fieldDepth);
  const persp = lerp(1, FIELD.farScale, depth);
  return {
    x: FIELD.originX + fx * FIELD.pxPerM * persp,
    y: FIELD.originY - fy * FIELD.pxPerM * FIELD.depthTilt - h * FIELD.heightLift,
    scale: persp
  };
}

/** Approximate inverse (ignores height) — for steering the fielder with the mouse. */
export function unproject(sx: number, sy: number): { x: number; y: number } {
  const fy = (FIELD.originY - sy) / (FIELD.pxPerM * FIELD.depthTilt);
  const depth = clamp01(fy / FIELD.fieldDepth);
  const persp = lerp(1, FIELD.farScale, depth);
  const fx = (sx - FIELD.originX) / (FIELD.pxPerM * persp);
  return { x: fx, y: Math.max(0, fy) };
}

const D = 18; // BASE_DISTANCE (m); diamond corners at 45°.
const DIAG = D * Math.SQRT1_2;
/** Field-meter positions of the four bases (index 0 home, 1 first, 2 second, 3 third). */
export const BASE_POS: { x: number; y: number }[] = [
  { x: 0, y: 0 }, // home
  { x: DIAG, y: DIAG }, // first
  { x: 0, y: D * Math.SQRT2 }, // second
  { x: -DIAG, y: DIAG } // third
];

/** Outfield fence sample points (for drawing the back arc). */
export function fencePoints(fenceDistance: number, n = 24): Projected[] {
  const pts: Projected[] = [];
  for (let i = 0; i <= n; i += 1) {
    const a = lerp(-Math.PI / 4, Math.PI / 4, i / n);
    pts.push(project(Math.sin(a) * fenceDistance, Math.cos(a) * fenceDistance, 0));
  }
  return pts;
}

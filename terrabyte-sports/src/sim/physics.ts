/**
 * Batted-ball flight — deterministic & seeded. Maps a contact (power, launch,
 * spray) to a trajectory (distance, hang time, landing point, apex). Pure.
 *
 * Field frame: home plate at origin, +y toward center field, +x toward the
 * right-field (first-base) line. A spray angle of 0 is straightaway center.
 */

import { clamp, clamp01, lerp, mulberry32, jitter, normalizeVec, type Vec2 } from "./math";
import type { BattedBall } from "./types";
import {
  BALL_ROLL_DECEL,
  FENCE_DISTANCE,
  FOUL_HALF_ANGLE,
  HANG_JITTER_MS,
  HANG_MAX_MS,
  HANG_MIN_MS,
  HIT_DISTANCE_JITTER,
  HIT_DISTANCE_MAX,
  HIT_DISTANCE_MIN,
  SPRAY_JITTER
} from "./constants";

/**
 * @param power     0..1 exit power (already quality-scaled by the swing judge).
 * @param launchY  −1..1 — −1 a flat liner, +1 a towering loft.
 * @param sprayIn  −1..1-ish — lateral aim; magnitude >1 sprays into foul ground.
 * @param seed      deterministic seed (same seed ⇒ same ball everywhere).
 */
export function makeBattedBall(power: number, launchY: number, sprayIn: number, seed: number): BattedBall {
  const rng = mulberry32(seed >>> 0);
  const p = clamp01(power);
  const launchNorm = clamp01((clamp(launchY, -1, 1) + 1) / 2); // 0 flat .. 1 lofted

  // Distance: power sets the ceiling; launch efficiency peaks just below a mid
  // loft (~25°). Hard LINERS still carry deep (and, with low hang, beat the
  // fielder for extra bases); only towering POP-UPS die short (and, with high
  // hang, become routine outs). This is what makes the catch race feel right.
  const LAUNCH_PEAK = 0.35;
  const launchEff = clamp01(1 - Math.abs(launchNorm - LAUNCH_PEAK) * 0.7);
  const distance = Math.max(
    2,
    lerp(HIT_DISTANCE_MIN, HIT_DISTANCE_MAX, p) * launchEff + jitter(rng, HIT_DISTANCE_JITTER)
  );

  // Hang scales with loft (a pop-up hangs forever; a liner barely).
  const hangMs = clamp(
    lerp(HANG_MIN_MS, HANG_MAX_MS, launchNorm) + jitter(rng, HANG_JITTER_MS),
    HANG_MIN_MS - HANG_JITTER_MS,
    HANG_MAX_MS + HANG_JITTER_MS
  );

  // Spray → angle. A small seeded jitter scatters the exact landing so identical
  // swings don't plot on a grid (aim still dominates — it's ±SPRAY_JITTER). CRITICAL:
  // the SAME jittered angle decides the landing point AND fair/foul, so a foul ball
  // truly lands in foul territory and a fair crushed ball is never silently denied
  // its home run (no re-clamp beneath the foul line). |sprayIn| ≳ 0.87 sprays past
  // the foul line into foul ground.
  const sprayJittered = sprayIn + jitter(rng, SPRAY_JITTER);
  const sprayAngle = clamp(sprayJittered, -1.25, 1.25) * (FOUL_HALF_ANGLE * 1.15);
  const isFoul = Math.abs(sprayAngle) > FOUL_HALF_ANGLE;

  const landing: Vec2 = {
    x: Math.sin(sprayAngle) * distance,
    y: Math.cos(sprayAngle) * distance
  };

  const apex = launchNorm * (distance * 0.32 + 5);
  const isHomeRun = !isFoul && distance >= FENCE_DISTANCE;

  return { distance, hangMs, landing, sprayAngle, apex, exitPower: p, isHomeRun, isFoul, seed: seed >>> 0 };
}

/** Initial ground-roll speed (m/s) once a batted ball lands. Harder contact rolls
 *  faster, but kept just under FIELDER_SPEED (8.6) so a roller never escapes the
 *  chase — the fielder always converges and secures it. */
export const rollInitialSpeed = (exitPower: number): number => 3.5 + clamp01(exitPower) * 5;

/** Where a landed ball comes to REST — its full roll-out from the landing point.
 *  Fielders INTERCEPT this point rather than chasing the moving ball forever. */
export function ballRestPoint(bb: BattedBall): Vec2 {
  const v0 = rollInitialSpeed(bb.exitPower);
  const totalRoll = (v0 * v0) / (2 * BALL_ROLL_DECEL);
  let dir = normalizeVec(bb.landing);
  if (dir.x === 0 && dir.y === 0) dir = { x: 0, y: 1 };
  return { x: bb.landing.x + dir.x * totalRoll, y: bb.landing.y + dir.y * totalRoll };
}

export interface BattedBallSample {
  /** Ground-projected position (meters). */
  pos: Vec2;
  /** Height above ground (meters). */
  height: number;
  /** True once the ball has completed its flight and is on the ground. */
  landed: boolean;
}

/**
 * Position + height of a batted ball at live time `tMs`. A parabola from home to
 * the landing point peaking at `apex`; after `hangMs` the ball ROLLS outward
 * from the landing point (decelerating), so a live ball is always moving — the
 * fielder chases a moving target and nothing ever looks frozen.
 */
export function battedBallAt(bb: BattedBall, tMs: number): BattedBallSample {
  if (tMs < bb.hangMs) {
    const u = clamp01(tMs / bb.hangMs);
    const pos = { x: bb.landing.x * u, y: bb.landing.y * u };
    const height = 4 * bb.apex * u * (1 - u); // parabola, 0 at ends, apex at u=0.5
    return { pos, height, landed: false };
  }
  // Rolling: out from the landing point along its travel direction, decelerating.
  const tr = (tMs - bb.hangMs) / 1000;
  // Initial roll speed stays just UNDER a sprinting fielder (FIELDER_SPEED 8.6) so a
  // hard-hit roller doesn't outrun the chase forever — the fielder always converges
  // and secures it, which kills the old "ball rolls past everyone → triple" tail.
  const rollSpeed0 = rollInitialSpeed(bb.exitPower); // m/s — harder contact still rolls farther
  const tStop = rollSpeed0 / BALL_ROLL_DECEL;
  const tt = Math.min(tr, tStop);
  const rollDist = rollSpeed0 * tt - 0.5 * BALL_ROLL_DECEL * tt * tt;
  let dir = normalizeVec(bb.landing);
  if (dir.x === 0 && dir.y === 0) dir = { x: 0, y: 1 };
  let px = bb.landing.x + dir.x * rollDist;
  let py = bb.landing.y + dir.y * rollDist;
  // A ball that DIDN'T clear the fence can't roll PAST it — it stops at the wall.
  // (Otherwise a ball that lands at ~56m rolls to ~60m and looks like a home run
  // that "didn't count".) A real home run keeps flying out, untouched by this.
  if (!bb.isHomeRun) {
    const distFromHome = Math.hypot(px, py);
    if (distFromHome > FENCE_DISTANCE) {
      const s = FENCE_DISTANCE / distFromHome;
      px *= s;
      py *= s;
    }
  }
  return { pos: { x: px, y: py }, height: 0, landed: true };
}

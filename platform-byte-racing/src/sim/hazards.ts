/**
 * Platform Byte Racing — lethal-hazard clock (owner feedback #5).
 *
 * Timed hazards (Laser, Crusher/Thwomp) pulse on a single deterministic clock
 * derived purely from the integer sim tick — no RNG, no trig, no wall-clock — so
 * the authoritative server, every client's local sim, the ghost replay, and the
 * golden harness all agree to the bit. Static hazards (Spike, Saw) don't need a
 * clock; they're always lethal.
 *
 * Both the sim (player.ts, for lethality) and the renderer (main.ts, for the
 * telegraph + the descending hammer head) call THESE functions, so what kills
 * you is exactly what you see.
 */

import {
  HAZARD_CYCLE,
  LASER_ON_TICKS,
  LASER_WARN_TICKS,
  CRUSHER_SLAM_AT,
  CRUSHER_ON_TICKS,
  CRUSHER_WARN_TICKS,
  CRUSHER_SLAM_RAMP
} from "./constants";

/** 0 = dormant · 1 = warning (telegraph, not yet lethal) · 2 = lethal. */
export type HazardState = 0 | 1 | 2;

export interface HazardClock {
  laser: HazardState;
  crusher: HazardState;
}

function phaseOf(tick: number): number {
  return ((tick % HAZARD_CYCLE) + HAZARD_CYCLE) % HAZARD_CYCLE;
}

/** Resolve the shared hazard clock for a given tick. */
export function hazardClock(tick: number): HazardClock {
  const phase = phaseOf(tick);

  // Laser: lethal at the start of the cycle; warns in the run-up to re-firing.
  let laser: HazardState = 0;
  if (phase < LASER_ON_TICKS) laser = 2;
  else if (phase >= HAZARD_CYCLE - LASER_WARN_TICKS) laser = 1;

  // Crusher: a single slam mid-cycle, with a short telegraph before it drops.
  let crusher: HazardState = 0;
  if (phase >= CRUSHER_SLAM_AT && phase < CRUSHER_SLAM_AT + CRUSHER_ON_TICKS) crusher = 2;
  else if (phase >= CRUSHER_SLAM_AT - CRUSHER_WARN_TICKS && phase < CRUSHER_SLAM_AT) crusher = 1;

  return { laser, crusher };
}

/**
 * The crusher head's live depth (in cells below its anchor) for a given tick,
 * 0..reach. It's 0 while dormant/warning, ramps from 0→reach over the first
 * CRUSHER_SLAM_RAMP of the lethal window (the fast slam), then holds at reach.
 * Both lethality (sim) and the head render (client) use this, so the kill zone
 * is exactly the slammed shaft you can see.
 */
export function crusherHeadDepth(tick: number, reach: number): number {
  const phase = phaseOf(tick);
  const t = phase - CRUSHER_SLAM_AT;
  if (t < 0 || t >= CRUSHER_ON_TICKS) return 0;
  const ramp = CRUSHER_ON_TICKS * CRUSHER_SLAM_RAMP;
  const frac = ramp > 0 ? Math.min(1, t / ramp) : 1;
  return reach * frac;
}

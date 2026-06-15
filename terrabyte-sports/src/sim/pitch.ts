/**
 * Pitch model — deterministic & seeded. A pitch is chosen (type), aimed
 * (target), and thrown (accuracy). Each type has a distinct flight time, break
 * (lateral + vertical, applied late for sliders), and a deception "tell"
 * (arm speed) the batter reads. Pure: no Phaser / DOM.
 *
 * Plate space: x left(−)/right(+), y high(−)/low(+); |x|,|y| ≤ 1 = strike zone.
 */

import { clamp, clamp01, jitter, lerp, mulberry32 } from "./math";
import type { Pitch, PitchInput } from "./types";
import {
  BREAK_TRUENESS_EXP,
  BREAK_TRUENESS_MIN,
  KNUCKLE_BREAK_LATE,
  KNUCKLE_BREAK_MAX,
  KNUCKLE_FLIGHT_MS,
  KNUCKLE_WOBBLE_AMP,
  KNUCKLE_WOBBLE_FREQ,
  PITCH_CONFIG,
  PITCH_MISS_MAX,
  PITCH_SLOWDOWN_MAX,
  RADAR_FAST_MS,
  RADAR_MAX_MPH,
  RADAR_MIN_MPH,
  RADAR_SLOW_MS,
  SPEED_LUCK_MPH,
  STRIKE_ZONE_HALF
} from "./constants";

/** Flight time (ms) → believable radar MPH (shared by sim + client). The anchors
 *  (720ms→110, 1522ms→68) are SOFT-clamped a little past their range so a lucky
 *  pitch can read a touch above the ripper line / below the floor (feedback #25). */
export function mphFromFlight(flightMs: number): number {
  const t = clamp((RADAR_SLOW_MS - flightMs) / (RADAR_SLOW_MS - RADAR_FAST_MS), -0.12, 1.22);
  return RADAR_MIN_MPH + (RADAR_MAX_MPH - RADAR_MIN_MPH) * t;
}

/** A ±SPEED_LUCK_MPH swing expressed in flight-time ms (the band's mph→ms slope). */
export const SPEED_LUCK_MS = (SPEED_LUCK_MPH / (RADAR_MAX_MPH - RADAR_MIN_MPH)) * (RADAR_SLOW_MS - RADAR_FAST_MS);

export function makePitch(input: PitchInput, seed: number): Pitch {
  const cfg = PITCH_CONFIG[input.type];
  const rng = mulberry32(seed >>> 0);

  // The SECRET knuckleball: holding RMB (fast) on a CHANGEUP throw triggers it. The
  // game never tells you. Every other throw uses its slow/fast velocity variant.
  const knuckle = input.type === "changeup" && !!input.fast;

  // The green timing bar (accuracy) now drives SPEED too: perfect timing keeps the base
  // (fastest) flight time — the "true ripper" — while worst timing floats the ball in
  // SLOWER (×PITCH_SLOWDOWN_MAX), giving the batter more reaction time. Player feedback.
  const acc = clamp(input.accuracy, 0, 1);
  const speedMult = lerp(PITCH_SLOWDOWN_MAX, 1.0, acc); // 1.0 at perfect → SLOWDOWN_MAX at worst

  let flightMs: number;
  let breakX: number;
  let breakY: number;
  let breakLate: number;
  let armFast: boolean;
  let ease: number;
  if (knuckle) {
    flightMs = KNUCKLE_FLIGHT_MS * speedMult;
    breakLate = KNUCKLE_BREAK_LATE;
    armFast = false; // it floats
    ease = 1;
    // Erratic: a RANDOM direction + magnitude each pitch (biased a touch down).
    const ang = rng() * Math.PI * 2;
    const mag = 0.3 + rng() * (KNUCKLE_BREAK_MAX - 0.3);
    breakX = Math.cos(ang) * mag;
    breakY = Math.sin(ang) * mag * 0.6 + 0.12;
  } else {
    flightMs = (input.fast ? cfg.fastMs : cfg.slowMs) * speedMult;
    breakLate = cfg.breakLate;
    armFast = cfg.armFast;
    ease = cfg.ease ?? 1;
    const sideSign = rng() < 0.5 ? -1 : 1; // which way the lateral break runs
    breakX = cfg.breakX * sideSign;
    breakY = cfg.breakY; // + = drops
  }

  // ±luck on the ACTUAL speed (seeded): a small flight-time nudge so velocity varies
  // a little throw-to-throw — you can land a touch above/below the speed you aimed
  // for, and the gun reads it honestly (feedback #25). Floored so it never inverts.
  flightMs = Math.max(300, flightMs + jitter(rng, SPEED_LUCK_MS));
  const peakMph = Math.round(mphFromFlight(flightMs));

  // The green timing bar = how TRUE the pitch is to its graphic: perfect timing
  // (accuracy 1) gives the FULL shown break; worst timing only BREAK_TRUENESS_MIN
  // (near zero) of it — a curve thrown badly barely curves. The curve is NONLINEAR
  // (acc^EXP) so the nasty movement concentrates at near-perfect timing (feedback #20:
  // exaggerate the high end, near-zero at worst). (Also still scatters location.)
  const trueness = BREAK_TRUENESS_MIN + (1 - BREAK_TRUENESS_MIN) * Math.pow(acc, BREAK_TRUENESS_EXP);
  breakX *= trueness;
  breakY *= trueness;

  // Accuracy: a low-accuracy throw also misses the intended target (seeded).
  const miss = (1 - acc) * PITCH_MISS_MAX;
  const plateX = clamp(input.targetX + jitter(rng, miss), -1.6, 1.6);
  const plateY = clamp(input.targetY + jitter(rng, miss), -1.6, 1.6);

  // The break shifts the ball release→plate, so the apparent release line is the
  // plate point minus the break — that's what makes a slider start looking like
  // a strike and dart off late.
  const releaseX = plateX - breakX;
  const releaseY = plateY - breakY;

  const inZone = Math.abs(plateX) <= STRIKE_ZONE_HALF && Math.abs(plateY) <= STRIKE_ZONE_HALF;

  return {
    type: input.type,
    releaseX,
    releaseY,
    plateX,
    plateY,
    breakX,
    breakY,
    breakLate,
    flightMs,
    armFast,
    knuckle,
    ease,
    peakMph,
    inZone,
    seed: seed >>> 0
  };
}

export const idealContactMs = (p: Pitch): number => p.flightMs;

/** Instantaneous radar reading (mph) at flight time `tMs`: the ball's plate-ward
 *  speed scaled to its peak. A steady pitch (ease 1) reads its peak after the gun
 *  "catches up"; an EASED pitch (the changeup, ease>1) starts slow and rushes to
 *  peak late — so the gun visibly shows it changing speed (feedback #25). */
export function instantPitchMph(pitch: Pitch, tMs: number): number {
  const prog = clamp01(tMs / pitch.flightMs);
  // Depth-speed factor du/dt ∝ prog^(ease−1), normalized to 1 at the plate. For
  // a steady pitch this is flat (1); the radar's first-third "catch up" still applies.
  const easeFactor = pitch.ease <= 1.01 ? 1 : Math.pow(prog, pitch.ease - 1);
  const catchUp = Math.min(1, prog / 0.3);
  return Math.round(pitch.peakMph * Math.min(1, easeFactor) * catchUp);
}

/** Ball plate-plane position + depth at flight time. u: 0 release(far) → 1 plate(near). */
export function pitchAt(pitch: Pitch, tMs: number): { x: number; y: number; u: number } {
  // Depth approach: eased so a changeup reads slow-then-fast (ease>1 lags early,
  // rushes late). Linear (ease 1) for everything else. Contact is still at flightMs.
  const u = Math.pow(clamp(tMs / pitch.flightMs, 0, 1), pitch.ease);
  const b = Math.pow(u, pitch.breakLate); // break accumulates (late for high exponents)
  let x = pitch.releaseX + pitch.breakX * b;
  let y = pitch.releaseY + pitch.breakY * b;
  if (pitch.knuckle) {
    // A seeded two-axis wobble that GROWS toward the plate (×u) — the float gets
    // wilder + harder to read the later it goes.
    const ph = (pitch.seed % 628) / 100; // ≈0..2π phase, unique per pitch
    x += Math.sin(u * KNUCKLE_WOBBLE_FREQ + ph) * KNUCKLE_WOBBLE_AMP * u;
    y += Math.cos(u * KNUCKLE_WOBBLE_FREQ * 0.85 + ph * 1.3) * KNUCKLE_WOBBLE_AMP * u;
  }
  return { x, y, u };
}

/**
 * Batting resolution — a precision/aiming game. Pure.
 *
 * The batter places a ZONE (PCI) reticle where they read the pitch crossing the
 * plate, picks a swing type (contact/normal/power), and TIMES the swing. The two
 * axes are decoupled so aim is reliable: the horizontal CONTACT POINT (where the
 * reticle meets the ball) sets DIRECTION — meet its left side → right field, its
 * right side → left field — while TIMING + swing type set POWER. A high pitch
 * flies, a low one is a grounder; a great swing (barrel + power swing + perfect
 * timing) earns a home run.
 */

import { clamp, clamp01, lerp } from "./math";
import type { BattedBall, Pitch, SwingInput, SwingQuality, SwingType } from "./types";
import { makeBattedBall } from "./physics";
import {
  BARREL_PULL_GAIN,
  BUNT_DZX_MAX,
  BUNT_DZY_MIN,
  BUNT_POWER_CAP,
  BUNT_TIMING_MAX,
  FOUL_QUALITY,
  OVER_TRUEING_FADE,
  PCI_RADIUS,
  POWER_FLOOR,
  SPRAY_GAIN,
  SWING_POWER,
  TIMING_GOOD_MS,
  TIMING_PERFECT_MS,
  TIMING_WHIFF_MS,
  TIMING_WEIGHT,
  TOP_CONTACT_PENALTY,
  ZONE_WEIGHT
} from "./constants";

export interface TimingJudgment {
  quality: SwingQuality;
  /** 0..1 — how good the timing was (1 = dead-on). */
  score: number;
  /** −1 early, +1 late, 0 on-time. */
  sign: number;
}

export function judgeTiming(timingMs: number, swingType: SwingType): TimingJudgment {
  const a = Math.abs(timingMs);
  const P = TIMING_PERFECT_MS[swingType];
  const G = TIMING_GOOD_MS[swingType];
  const W = TIMING_WHIFF_MS[swingType];
  if (a <= P) return { quality: "perfect", score: 1 - (a / P) * 0.12, sign: 0 };
  if (a <= G) return { quality: "good", score: lerp(0.85, 0.55, (a - P) / (G - P)), sign: Math.sign(timingMs) };
  if (a <= W) {
    return { quality: timingMs < 0 ? "early" : "late", score: lerp(0.5, 0.2, (a - G) / (W - G)), sign: Math.sign(timingMs) };
  }
  return { quality: "whiff", score: 0, sign: Math.sign(timingMs) };
}

export interface SwingResolution {
  result: "whiff" | "foul" | "inPlay";
  quality: SwingQuality;
  /** 0..1 combined contact quality (drives audio/juice). */
  contactQuality: number;
  battedBall?: BattedBall;
}

/**
 * Resolve a swing against a pitch. `seed` makes the batted ball deterministic.
 */
export function resolveSwing(swing: SwingInput, pitch: Pitch, seed: number): SwingResolution {
  const pciR = PCI_RADIUS[swing.swingType];
  const dx = swing.zoneX - pitch.plateX;
  const dy = swing.zoneY - pitch.plateY;
  const d = Math.hypot(dx, dy);

  // Zone miss — the bat wasn't where the ball was → swing and miss.
  if (d > pciR) return { result: "whiff", quality: "whiff", contactQuality: 0 };
  const zoneCover = clamp01(1 - d / pciR); // 1 = barrel, 0 = edge of the zone

  const t = judgeTiming(swing.timingMs, swing.swingType);
  if (t.quality === "whiff") return { result: "whiff", quality: "whiff", contactQuality: 0 };

  // Contact quality (zone × timing) still gates fouls/dribblers and drives juice.
  const contactQ = clamp01(ZONE_WEIGHT * zoneCover + TIMING_WEIGHT * t.score);

  // Where on the ball the bat met it (reticle vs the actual ball):
  //   dzx < 0 → met the ball's LEFT side; dzy > 0 → swung UNDER (loft), dzy < 0 → OVER (top it).
  const dzx = clamp(swing.zoneX - pitch.plateX, -1, 1);
  const dzy = clamp(swing.zoneY - pitch.plateY, -1, 1);

  // Topping the ball (meeting its UPPER half, dzy<0) is a weak chopper — it bleeds exit
  // power the more you're over it; square/under contact keeps full power. SQUARING the
  // ball up (dzy≈0) is what earns the big carry / a home run (player feedback #18: an
  // over-the-top hit should be a weak grounder, not "clobbered like a perfect hit").
  const topMult = clamp01(1 + Math.min(dzy, 0) * TOP_CONTACT_PENALTY);

  // BUNT: the ONLY path to a true dead-short ball — a CONTACT swing that nicks the
  // ball's BOTTOM (dzy ≥ MIN), near-CENTER (|dzx| ≤ MAX), with soft/late TIMING. A
  // deliberate short-game tap. Otherwise (feedback #23) a contact swing keeps a high
  // power FLOOR so it's a reliable SOFT hit, never an accidental bunt-distance dribble.
  const isBunt =
    swing.swingType === "contact" && dzy >= BUNT_DZY_MIN && Math.abs(dzx) <= BUNT_DZX_MAX && t.score <= BUNT_TIMING_MAX;

  // POWER comes from TIMING + the swing type's ceiling; the barrel (zoneCover) is a
  // gating multiplier; topping the ball cuts it. The per-type FLOOR keeps even a
  // mis-timed contact swing from dribbling (contact's floor is high). Timing LEADS — a
  // perfectly-timed power swing on a squared-up ball earns the big carry.
  const floor = POWER_FLOOR[swing.swingType];
  let power = clamp01(
    SWING_POWER[swing.swingType] * (floor + (1 - floor) * t.score) * (0.72 + 0.28 * zoneCover) * topMult
  );
  if (isBunt) power = Math.min(power, BUNT_POWER_CAP); // cap the deliberate tap short

  // LAUNCH = pitch height + where you met the ball. (high pitch plateY<0 → loft; low
  // pitch plateY>0 → grounder; dzy>0 swung UNDER → loft, dzy<0 over → drive down.)
  const baseLaunch = -clamp(pitch.plateY, -1.4, 1.4) * 0.55 + dzy * 0.95;
  // A barrel "trues" the launch toward a FLAT line drive (target 0, not +loft) — but the
  // truing FADES as you top the ball (dzy<0), so a topped ball is NOT rescued into a
  // clobbered drive; it stays the downward grounder its contact dictates. (#18)
  const trueing = contactQ * BARREL_PULL_GAIN * clamp01(1 + dzy * OVER_TRUEING_FADE);
  // A bunt is a soft DOWNWARD tap (low chopper in front of the plate), not the loft
  // that bottom contact would otherwise impart.
  const launchY = isBunt ? -0.1 : clamp(lerp(baseLaunch, 0.0, trueing), -1, 1);

  // SPRAY is the CONTACT POINT, and it's intuitive: meeting the ball's LEFT side
  // (dzx < 0) sends it to RIGHT field (+x); its right side goes to left field. The
  // pitch's own location is only a minor nudge, and TIMING does NOT steer direction
  // (it bled into POWER above — an early swing goes short, still toward your aim).
  // A small ±jitter is added in physics so identical swings don't plot on a grid.
  const spray = clamp(pitch.plateX * 0.2 - dzx * SPRAY_GAIN, -1.3, 1.3);

  const battedBall = makeBattedBall(power, launchY, spray, seed);

  if (contactQ < FOUL_QUALITY || battedBall.isFoul) {
    return { result: "foul", quality: t.quality, contactQuality: contactQ, battedBall };
  }
  return { result: "inPlay", quality: t.quality, contactQuality: contactQ, battedBall };
}

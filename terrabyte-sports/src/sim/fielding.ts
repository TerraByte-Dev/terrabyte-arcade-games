/**
 * Fielding & scoring — the user's signature mechanic, as a pure resolver.
 *
 * On contact the defender becomes a fielder and it's a footrace:
 *  - Reach the landing point while the ball is airborne (+ a grace window) → fly-out.
 *  - Otherwise the ball drops; securing it ends the live-ball window.
 *  - Runners advance at RUNNER_SPEED the whole time; "distance from base" + how
 *    fast it was fielded decide how many bases/runs the hit was worth.
 *
 * The live tick-sim (game.ts) computes WHEN the fielder catches/secures from
 * actual steering; these pure functions turn that timing into the outcome, and
 * are fully unit-testable against the design's relationships.
 */

import { dist, type Vec2 } from "./math";
import type { Bases, BattedBall, FieldingResult, HitKind } from "./types";
import {
  BASE_DISTANCE,
  CATCH_WINDOW_MS,
  FIELDER_SPEED,
  RUNNER_SPEED,
  SECURE_TIME_MS
} from "./constants";

/** Straight-line travel time (ms) for a fielder from `from` to `to`. */
export const fielderReachMs = (from: Vec2, to: Vec2, speedMps = FIELDER_SPEED): number =>
  (dist(from, to) / speedMps) * 1000;

/** A fly-out happens iff the fielder reaches the landing point in time. */
export const isFlyOut = (reachMs: number, hangMs: number): boolean =>
  reachMs <= hangMs + CATCH_WINDOW_MS;

/** When the ball is secured (ms from contact): must wait for it to land, then pick up. */
export const secureMsFromReach = (reachMs: number, hangMs: number): number =>
  Math.max(reachMs, hangMs) + SECURE_TIME_MS;

/** Bases from RUNNER PHYSICS: how many bags the batter-runner rounds (at
 *  RUNNER_SPEED) by the time the ball is secured (`secureMs` = how long it stayed
 *  live). Min a single (any non-caught ball), max 4 = an inside-the-park home run
 *  (the runner circled before the defense corralled a loose ball). This matches the
 *  visible runner exactly — no abstract time bands, no auto-double. */
export function basesFromLiveMs(secureMs: number): number {
  const bags = Math.floor((RUNNER_SPEED * (secureMs / 1000)) / BASE_DISTANCE);
  return Math.max(1, Math.min(4, bags));
}

export const hitKindForBases = (bases: number): HitKind =>
  bases <= 0 ? "out" : bases === 1 ? "single" : bases === 2 ? "double" : bases === 3 ? "triple" : "homeRun";

/**
 * Advance the batter (from home) and all existing runners by `bases`. Returns
 * the new base state and runs scored. v1 advances everyone the same number of
 * bases (clean & readable); forced-runner subtleties are a polish-layer extra.
 */
export function advanceRunners(bases: number, before: Bases): { basesAfter: Bases; runs: number } {
  const basesAfter: Bases = [false, false, false];
  let runs = 0;

  const place = (fromBaseIndex: number) => {
    // fromBaseIndex: 0 = batter at home; 1=first,2=second,3=third for runners.
    const dest = fromBaseIndex + bases;
    if (dest >= 4) runs += 1;
    else basesAfter[dest - 1] = true; // dest 1..3 → index 0..2
  };

  place(0); // the batter
  for (let b = 1; b <= 3; b += 1) {
    if (before[b - 1]) place(b);
  }
  return { basesAfter, runs };
}

/** A walk: batter to first; runners advance only when forced behind them. */
export function applyWalk(before: Bases): { basesAfter: Bases; runs: number } {
  const basesAfter: Bases = [...before] as Bases;
  let runs = 0;
  // Force chain: first must take the batter; second is forced only if first was
  // occupied; third only if first AND second were.
  if (basesAfter[0]) {
    if (basesAfter[1]) {
      if (basesAfter[2]) {
        runs += 1; // bases loaded → forced run
      }
      basesAfter[2] = true;
    }
    basesAfter[1] = true;
  }
  basesAfter[0] = true;
  return { basesAfter, runs };
}

/**
 * Turn a resolved live-ball outcome into the scoring result. `caught` short-
 * circuits to an out (runners hold; tag-ups are a polish-layer extra). A home
 * run scores the batter + every runner.
 */
export function scoreOutcome(
  bb: BattedBall,
  outcome: { caught: boolean; secureMs: number },
  before: Bases
): FieldingResult {
  if (bb.isHomeRun) {
    const { runs } = advanceRunners(4, before);
    return { caught: false, hitKind: "homeRun", batterBases: 4, outs: 0, runsScored: runs, basesAfter: [false, false, false] };
  }
  if (outcome.caught) {
    return { caught: true, hitKind: "out", batterBases: 0, outs: 1, runsScored: 0, basesAfter: before };
  }
  // Bases = how far the runner got (1..4; 4 = inside-the-park HR). No distance gate.
  const batterBases = basesFromLiveMs(outcome.secureMs);
  const { basesAfter, runs } = advanceRunners(batterBases, before);
  return {
    caught: false,
    hitKind: hitKindForBases(batterBases),
    batterBases,
    outs: 0,
    runsScored: runs,
    basesAfter
  };
}

/**
 * Convenience resolver: a fielder starting at `fielderStart` runs straight at
 * the ball at FIELDER_SPEED. Used by the AI default field and by tests against
 * the design's worked relationships (deep+can't-reach = hit, lazy fly = out).
 */
export function straightFieldOutcome(bb: BattedBall, fielderStart: Vec2, before: Bases): FieldingResult {
  if (bb.isHomeRun) return scoreOutcome(bb, { caught: false, secureMs: 0 }, before);
  const reachMs = fielderReachMs(fielderStart, bb.landing);
  const caught = isFlyOut(reachMs, bb.hangMs);
  const secureMs = caught ? 0 : secureMsFromReach(reachMs, bb.hangMs);
  return scoreOutcome(bb, { caught, secureMs }, before);
}

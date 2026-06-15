/**
 * Necrobyte Rivals — baseline wave schedule (the escalating undead stream).
 *
 * DETERMINISTIC by design: the stream is a pure function of (round, spawn index),
 * so both lanes receive an IDENTICAL mirrored stream — the match is fair, and the
 * schedule is exactly unit-testable. Difficulty escalates by round: spawn gaps
 * shrink, creep HP ramps, the composition shifts toward armored/regen/camo/swarm,
 * and bosses punctuate. Opponent SENDS are injected on top of this (engine.ts).
 */

import { HP_RAMP_PER_ROUND, ROUND_SECS, SPAWN_GAP_DECAY, SPAWN_GAP_MIN, SPAWN_GAP_START } from "../constants";

export function roundOf(elapsedMs: number): number {
  return Math.floor(elapsedMs / 1000 / ROUND_SECS);
}

/** Seconds between baseline spawns at a given round (shrinks as rounds climb). */
export function spawnGap(round: number): number {
  return Math.max(SPAWN_GAP_MIN, SPAWN_GAP_START * Math.pow(SPAWN_GAP_DECAY, round));
}

/** Compounding HP multiplier applied to baseline creeps (and bosses) by round. */
export function baselineHpScale(round: number): number {
  return Math.pow(1 + HP_RAMP_PER_ROUND, round);
}

// The per-round "menu". A spawn picks menu[index % menu.length], so the stream is
// varied yet fully deterministic. Composition teaches counters as rounds climb.
function roundMenu(round: number): string[] {
  if (round <= 0) return ["crawler", "crawler", "ghoul"];
  if (round === 1) return ["crawler", "ghoul", "houndskull", "ghoul"];
  if (round === 2) return ["ghoul", "houndskull", "carrion_bat", "ghoul", "crawler"];
  if (round === 3) return ["houndskull", "bonebrute", "carrion_bat", "ghoul", "wight"];
  if (round === 4) return ["bonebrute", "wight", "rothulk", "carrion_bat", "houndskull"];
  if (round === 5) return ["bonebrute", "rothulk", "plaguebeast", "wight", "carrion_bat"];
  if (round === 6) return ["plaguebeast", "bonebrute", "rothulk", "wight", "carrion_bat", "houndskull"];
  // round 7+: relentless heavy mix
  return ["bonebrute", "rothulk", "plaguebeast", "wight", "carrion_bat", "bonebrute", "houndskull", "wight"];
}

/** The undead spawned for the n-th baseline body of a round. */
export function baselineCreepFor(round: number, n: number): string {
  const menu = roundMenu(round);
  return menu[((n % menu.length) + menu.length) % menu.length];
}

/** A boss to drop at the start of `round`, or null. Behemoth every 6th round,
 *  mini-boss every 3rd. */
export function bossForRound(round: number): string | null {
  if (round <= 0) return null;
  if (round % 6 === 0) return "bonewyrm";
  if (round % 3 === 0) return "marrowhulk";
  return null;
}

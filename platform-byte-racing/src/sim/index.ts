/**
 * Platform Byte Racing — sim public API (DOM-free).
 *
 * The whole movement core in three calls:
 *   createSim(level, stats) -> SimState
 *   stepSim(state, input)            advance exactly one fixed tick
 *   replay(level, stats, inputs[])   run a recorded input stream to the end
 *
 * Both the authoritative server and the browser client import THIS module, so a
 * recorded input stream replays byte-identically everywhere — which is what
 * makes ghosts, leaderboards, and netcode reconciliation exact.
 */

import type { InputState, Level, Player, SimState, Stats } from "./types";
import { BODY_W, BODY_H, AIR_JUMPS } from "./constants";
import { stepPlayer } from "./player";
import { digestState, serializeState } from "./hash";

export * from "./types";
export * from "./constants";
export { makeFeelGarden, parseAscii, tileAt, isSolid, levelToAscii } from "./level";
export { TRACKS, getTrack, makeGauntletDemo, type TrackDef } from "./tracks";
export { hazardClock, crusherHeadDepth, type HazardClock, type HazardState } from "./hazards";
export { serializeState, digestState, fnv1a } from "./hash";

export function defaultStats(): Stats {
  return { speed: 50, accel: 50, jump: 50 };
}

export function createPlayer(level: Level): Player {
  return {
    x: level.spawnX,
    y: level.spawnY,
    w: BODY_W,
    h: BODY_H,
    vx: 0,
    vy: 0,
    grounded: false,
    onIce: false,
    onWall: 0,
    facing: 1,
    coyote: 0,
    jumpBuffer: 0,
    jumpHeld: false,
    cutDone: false,
    airJumps: AIR_JUMPS,
    charging: false,
    charge: 0,
    flow: 0,
    flowActive: false,
    flowCooldown: 0,
    sliding: false,
    canDash: true,
    dashTimer: 0,
    lastCpX: level.spawnX,
    lastCpY: level.spawnY,
    finished: false,
    finishTick: -1,
    prevUp: false,
    prevDash: false
  };
}

export function createSim(level: Level, stats: Stats): SimState {
  return {
    tick: 0,
    level,
    stats,
    player: createPlayer(level),
    events: []
  };
}

/** Advance exactly one fixed tick. */
export function stepSim(state: SimState, input: InputState): void {
  state.events = [];
  stepPlayer(state, input);
  state.tick += 1;
}

export interface ReplayResult {
  state: SimState;
  digest: string;
  finishTick: number;
}

/** Run a recorded input stream from spawn to its end; return final state + digest. */
export function replay(level: Level, stats: Stats, inputs: InputState[]): ReplayResult {
  const state = createSim(level, stats);
  let digest = "0";
  for (const input of inputs) {
    stepSim(state, input);
    digest = digestState(digest, state);
  }
  // touch serializeState so the symbol is exercised by the bundler too
  void serializeState;
  return { state, digest, finishTick: state.player.finishTick };
}

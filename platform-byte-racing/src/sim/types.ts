/**
 * Platform Byte Racing — sim types (DOM-free, shared by server + client).
 *
 * Everything here is plain data so the movement sim can run identically in Node
 * (authoritative server, golden-replay harness) and in the browser (prediction,
 * ghosts). No DOM, no classes with behavior tied to the environment.
 */

/** The 3-stat build. Each 0..100; default 50/50/50. Redistributed before a race. */
export interface Stats {
  speed: number;
  accel: number;
  jump: number;
}

/** One tick of player intent. Sampled by the client, authoritative on the server. */
export interface InputState {
  left: boolean;
  right: boolean;
  up: boolean; // jump
  down: boolean; // crouch / charge super-jump / slide
  dash: boolean;
  flow: boolean;
}

export function emptyInput(): InputState {
  return { left: false, right: false, up: false, down: false, dash: false, flow: false };
}

/** Tile ids (row-major Uint8Array in Level). */
export const Tile = {
  Empty: 0,
  Solid: 1,
  Ice: 2,
  Checkpoint: 3,
  Finish: 4,
  Spawn: 5,
  Pad: 6, // boost pad (vertical) — additive impulse, the STACK showcase
  // lethal traps (owner feedback #5). Non-solid: touching a live one respawns
  // you at your last checkpoint (death = time, not elimination). Spike + Saw are
  // always lethal; Laser + Crusher pulse on a deterministic tick clock.
  Spike: 7, // static floor/wall spikes — always lethal
  Saw: 8, // static spinning sawblade — always lethal (spin is cosmetic only)
  Laser: 9, // strobing beam cell — lethal only during its ON window
  Crusher: 10 // Thwomp hammer — slams down through the cells below on a cycle
} as const;
export type TileId = (typeof Tile)[keyof typeof Tile];

/** A Thwomp/crusher anchor + the column of cells it can slam through (precomputed
 * at parse time, clamped to the first solid below it). Render + lethality both
 * derive the live head depth from the deterministic hazard clock. */
export interface Crusher {
  col: number;
  topRow: number; // the Crusher tile's row (the head's resting position)
  depth: number; // how many cells below it the head reaches (≥1)
}

/** Target times (seconds) for a track: author < gold < silver. */
export interface Medals {
  author: number;
  gold: number;
  silver: number;
}

export interface Level {
  name: string;
  cols: number;
  rows: number;
  tiles: Uint8Array; // row-major, length cols*rows
  spawnX: number; // player top-left at spawn (px)
  spawnY: number;
  killY: number; // fall past this y (px) → respawn at last checkpoint
  medals: Medals;
  /** Precomputed Thwomp/crusher columns (empty on hazard-free tracks). Derived
   * data — NOT part of the replay hash. */
  crushers: Crusher[];
}

export interface Player {
  x: number;
  y: number;
  w: number;
  h: number;
  vx: number;
  vy: number;
  grounded: boolean;
  onIce: boolean;
  onWall: -1 | 0 | 1; // wall touching: -1 left, +1 right, 0 none
  facing: -1 | 1;

  // jump feel
  coyote: number; // ticks of post-ledge grace remaining
  jumpBuffer: number; // ticks a buffered jump press stays live
  jumpHeld: boolean;
  cutDone: boolean; // variable-height jump-cut already applied this jump
  airJumps: number; // mid-air (double) jumps remaining; refreshed on ground/wall

  // charged super-jump
  charging: boolean;
  charge: number; // 0..1

  // FLOW (momentum-as-resource)
  flow: number; // 0..1 meter
  flowActive: boolean;
  flowCooldown: number; // ticks of post-use lockout remaining (0 = ready to arm)

  // slide
  sliding: boolean;

  // mid-air dash
  canDash: boolean;
  dashTimer: number; // ticks of active dash remaining

  // progress
  lastCpX: number;
  lastCpY: number;
  finished: boolean;
  finishTick: number;

  // input edge-detection (prev tick)
  prevUp: boolean;
  prevDash: boolean;
}

export type SimEventType =
  | "jump"
  | "doublejump"
  | "superjump"
  | "land"
  | "dash"
  | "walljump"
  | "slide"
  | "flow"
  | "pad"
  | "checkpoint"
  | "finish"
  | "respawn"
  | "death" // killed by a lethal trap (hazard) — harsher VFX than a plain fall
  | "bonk";

export interface SimState {
  tick: number;
  level: Level;
  stats: Stats;
  player: Player;
  /** Derived this tick for VFX/feedback (deterministic, but NOT part of the hash). */
  events: SimEventType[];
}

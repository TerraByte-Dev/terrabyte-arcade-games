/**
 * Pure simulation domain types. ZERO Phaser / DOM imports — runs headless on
 * the server and in vitest. Network wire types live separately in
 * shared/protocol.ts; game.ts bridges the two by building a snapshot.
 *
 * v2 — the duel: pitching is selection + location + accuracy; batting is a
 * ZONE (PCI) reticle the hitter places where they read the pitch, plus a swing
 * type and timing. Contact quality = how well the zone covers the ball × timing.
 */

import type { Vec2 } from "./math";
import type { AiDifficulty } from "./constants";

export type Seat = 0 | 1;
export type Half = "top" | "bottom";

/** Pitch arsenal (speed / break / a deception "tell" differ per type). */
export type PitchType = "fastball" | "curve" | "slider" | "changeup";

/** How the batter committed: bigger zone vs more pop, with a tighter window. */
export type SwingType = "contact" | "normal" | "power";

/** Contact-timing verdict. */
export type SwingQuality = "perfect" | "good" | "early" | "late" | "whiff";

export type HitKind = "out" | "single" | "double" | "triple" | "homeRun";

export type Phase =
  | "lobby"
  | "windup" // pitcher choosing type + aiming
  | "pitch" // ball traveling plate-ward; batter reads + swings
  | "inPlay" // ball is live; fielders pursue, runners run
  | "betweenPlays"
  | "inningBreak"
  | "gameOver";

// --- inputs -----------------------------------------------------------------

export interface PitchInput {
  /** Target over the strike zone, normalized −1.4..1.4 (±1 = zone edge). */
  targetX: number;
  targetY: number;
  type: PitchType;
  /** 0..1 release accuracy — high = lands near the target, low = misses. */
  accuracy: number;
  /** Velocity pick: RMB/fast = the type's quick variant, LMB/slow (default) = its
   *  slow variant. The knuckleball (the secret "changeup" slot) ignores this. */
  fast?: boolean;
}

export interface SwingInput {
  /** PCI/zone reticle center the batter placed (plate-normalized, ±1 = edge). */
  zoneX: number;
  zoneY: number;
  swingType: SwingType;
  /** Signed ms: (swing trigger − ideal contact). 0 = perfect. */
  timingMs: number;
}

export interface FieldInput {
  targetX: number;
  targetY: number;
}

// --- derived structures -----------------------------------------------------

export interface Pitch {
  type: PitchType;
  /** Where the ball appears to start (plate-normalized) — the apparent line. */
  releaseX: number;
  releaseY: number;
  /** Where it actually crosses the plate after break (plate-normalized). */
  plateX: number;
  plateY: number;
  /** Break swept across flight (plate-normalized), signed. */
  breakX: number;
  breakY: number;
  /** Break-curve exponent: higher = breaks later (sliders). */
  breakLate: number;
  flightMs: number;
  /** Deception tell: true = quick arm (fastball/slider/change), false = slow (curve). */
  armFast: boolean;
  /** The secret knuckleball — floats with an erratic, seeded mid-air wobble. */
  knuckle: boolean;
  /** Depth-approach easing (1 = linear; the changeup's >1 reads slow→fast). */
  ease: number;
  /** Peak radar speed (mph) this pitch actually reaches — derived from flightMs
   *  (with the ±luck baked in), so the gun's lingering "reached" readout matches
   *  the real velocity. */
  peakMph: number;
  inZone: boolean;
  seed: number;
}

export interface BattedBall {
  distance: number;
  hangMs: number;
  landing: Vec2;
  sprayAngle: number;
  apex: number;
  exitPower: number;
  isHomeRun: boolean;
  isFoul: boolean;
  seed: number;
}

export interface Count {
  balls: number;
  strikes: number;
}

/** Base occupancy: index 0=first, 1=second, 2=third. true = a runner is there. */
export type Bases = [boolean, boolean, boolean];

export interface FieldingResult {
  caught: boolean;
  hitKind: HitKind;
  batterBases: number;
  outs: number;
  runsScored: number;
  basesAfter: Bases;
}

export interface GameSettings {
  innings: number;
  difficulty: AiDifficulty;
}

/** A runner animating along the basepaths during a live ball (for render). */
export interface Runner {
  /** Base the runner started from (0=home/batter, 1=first, 2=second, 3=third). */
  from: number;
  /** Continuous progress in "bases" from `from` (e.g. 1.5 = halfway home→… no, from+progress). */
  progress: number;
  /** Final base they will hold at (set on resolve; <0 = scored, used for snap). */
  dest: number;
}

/** Side-effect notifications (sound/fx/HUD). */
export type SimEvent =
  | { kind: "countdownTick"; n: number }
  | { kind: "playBall" }
  | { kind: "pitchThrown"; pitch: PitchType; seat: Seat }
  | { kind: "swing"; quality: SwingQuality; swingType: SwingType; seat: Seat }
  | { kind: "whiff"; seat: Seat }
  | { kind: "calledStrike" }
  | { kind: "ball" }
  | { kind: "foul" }
  | { kind: "contact"; quality: SwingQuality; power: number; distance: number }
  | { kind: "battedLanded"; x: number; y: number }
  | { kind: "flyOut"; seat: Seat }
  | { kind: "dive"; seat: Seat }
  | { kind: "secured" }
  | { kind: "hit"; hitKind: HitKind; bases: number; runs: number }
  | { kind: "homeRun"; runs: number; distanceFt: number }
  | { kind: "strikeout"; seat: Seat }
  | { kind: "walk" }
  | { kind: "run"; scoringSeat: Seat; total: number }
  | { kind: "sideChange"; battingSeat: Seat; half: Half; inning: number }
  | { kind: "inningChange"; inning: number }
  | { kind: "gameOver"; winner: Seat | null };

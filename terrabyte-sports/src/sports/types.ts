/**
 * The multi-sport SEAM. A `Sport` module owns everything sport-specific (its
 * authoritative Sim, its fair Bot, its lobby setting + seat count); the shell
 * (room, sources, channel, lobby, presence, session FSM) is sport-agnostic and
 * drives the Sim through this interface. Pure — ZERO Phaser/DOM, so the server
 * tsconfig compiles it. The CLIENT-side render seam (draw-by-sport) lives in
 * main.ts; this file is only the authoritative half.
 *
 * Baseball is the first module (`./baseball`); Tennis is the second (M1). Adding
 * a sport means: a Sim, a Bot, and a SportSim registration — NO edits to the
 * shell, which is the whole point of doing this seam (M0) before any tennis code.
 */

import type { AiDifficulty } from "../sim/constants";
import type { GameEventData, GameEventKind, GameInput, SportId, SportView } from "../../shared/protocol";

/** How many seats a sport fields. Baseball {2,2,2}; Tennis up to {2,4,2} (1v1 → 2v2). */
export interface SeatSpec {
  min: number;
  max: number;
  /** Number of sides (Baseball 2, Tennis 2). Seats are split across sides. */
  teams: number;
}

export interface SportMeta {
  id: SportId;
  name: string;
  /** Lobby match-setting label — "Innings" (baseball), "First to" (tennis). */
  settingLabel: string;
  /** Selectable values the lobby cycles through. */
  settingOptions: number[];
  settingDefault: number;
  seats: SeatSpec;
}

/** What the room/sources pass when they spin up a fresh match. */
export interface SportConfig {
  setting: number;
  difficulty: AiDifficulty;
  seed: number;
  /** Active seat count (e.g. Tennis 2 = singles, 4 = doubles). Sports that don't
   *  vary by player count (Baseball) ignore it. */
  players?: number;
}

/** The minimal event shape the shell needs: every Sim event has a `kind`. The
 *  sport maps these to network/sound events via `SportSim.mapEvent`. */
export interface SimEventLike {
  kind: string;
}

/** A mapped network/sound event (the wire `event` payload). */
export interface NetEventOut {
  kind: GameEventKind;
  data?: GameEventData;
}

/**
 * The authoritative, deterministic, headless simulation the room (or the offline
 * LocalGame) drives. One per match. `applyInput` is seat-gated INSIDE the sim, so
 * the shell just forwards (seat, input) without knowing the sport's roles.
 */
export interface Sim {
  start(): void;
  step(dtMs: number): void;
  /** Apply a seat's input. The sim validates the seat may make it (role/phase). */
  applyInput(seat: number, input: GameInput): void;
  view(): SportView;
  /** Sport-raw events since the last call (the room maps + broadcasts them). */
  drainEvents(): SimEventLike[];
  readonly isGameOver: boolean;
  /** Winning side (0/1), or null (tie / not over). */
  readonly winner: number | null;
  /** Apply lobby settings (match length + difficulty). */
  setConfig(cfg: { setting?: number; difficulty?: AiDifficulty }): void;
}

/** A fair AI that drives a Sim through the SAME inputs a human would. */
export interface SportBot {
  step(sim: Sim, dtMs: number): void;
  setDifficulty(d: AiDifficulty): void;
}

/** A sport's authoritative-side registration (pure). */
export interface SportSim {
  meta: SportMeta;
  createSim(cfg: SportConfig): Sim;
  createBot(seat: number, difficulty: AiDifficulty, seed?: number): SportBot;
  /** Map a sport-raw Sim event to a network/sound event (null = swallow). */
  mapEvent(ev: SimEventLike): NetEventOut | null;
  /** Raw Sim event kinds that open a SAFE join boundary (the room seats pending
   *  spectators then). Baseball: a half-inning change ("sideChange"). */
  joinBoundaryKinds: string[];
}

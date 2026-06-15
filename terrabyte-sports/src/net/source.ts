/**
 * GameSource — the single surface main.ts renders + inputs through, so the
 * scene code is identical whether we're playing offline vs the AI (LocalGame)
 * or online vs a friend over WebSocket (NetClient). The renderer never branches
 * on "am I networked"; it just reads view()/session()/role() and calls inputs.
 */

import type { AiDifficulty } from "../sim/constants";
import type {
  AvatarConfig,
  GameEventData,
  GameEventKind,
  GameInput,
  GameView,
  PlayerView,
  RoomMode,
  SpectatorView,
  SportId,
  SportView
} from "../../shared/protocol";

export type Role = "pitch" | "bat" | "field" | "watch";

export interface NetEvent {
  kind: GameEventKind;
  data?: GameEventData;
}

export interface SessionInfo {
  mode: RoomMode;
  players: PlayerView[];
  /** Connected-but-unseated watchers (name + avatar) — rendered in the stands. */
  spectators: SpectatorView[];
  /** Our seat; −1 = spectator. */
  slot: number;
  countdown?: number;
  /** The sport this match runs (drives render-by-sport + the lobby label). */
  sport: SportId;
  /** The sport's lobby match-setting value (baseball: innings). */
  setting: number;
  difficulty: AiDifficulty;
  botFill: boolean;
  joinPending: boolean;
  connected: boolean;
}

export interface GameSource {
  readonly kind: "local" | "net";
  /** Advance local sim / net bookkeeping by dt. */
  update(dtMs: number): void;
  /** Latest authoritative render state, or null before the first snapshot. */
  view(): SportView | null;
  /** The sport this match runs (the renderer dispatches draws on it). */
  sport(): SportId;
  /** Gameplay events since the last call (sound/fx). */
  drainEvents(): NetEvent[];
  session(): SessionInfo;
  /** What the local player can do RIGHT NOW. */
  role(): Role;

  // session controls
  ready(on: boolean): void;
  setBots(on: boolean): void;
  setDifficulty(d: AiDifficulty): void;
  /** Cycle the sport's lobby match-setting (baseball: innings). */
  setSetting(n: number): void;
  join(): void;
  setName(name: string): void;
  /** Update our Byte avatar (sent to the room so spectators + players see our look). */
  setAvatar(avatar: AvatarConfig): void;
  /** Report our durable PvP win-loss so the matchup/lobby can show it. */
  reportRecord(wins: number, losses: number): void;

  /** Submit a sport-tagged gameplay input (the renderer builds these per sport;
   *  the sim seat-gates + clamps). Replaces the old per-action methods. */
  sendInput(input: GameInput): void;

  dispose(): void;
}

/** Role the seat `slot` holds given the current view (shared by both sources). */
export function computeRole(view: GameView | null, slot: number): Role {
  if (!view || slot < 0) return "watch";
  const fielding = view.battingSeat === 0 ? 1 : 0;
  switch (view.phase) {
    case "windup":
      return slot === fielding ? "pitch" : "watch";
    case "pitch":
      return slot === view.battingSeat ? "bat" : "watch";
    case "inPlay":
      return slot === fielding ? "field" : "watch";
    default:
      return "watch";
  }
}

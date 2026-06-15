/**
 * Terrabyte Sports — networked WIRE PROTOCOL. Single source of truth, imported
 * by BOTH server (server/**) and client (src/net/**). Compiles under the
 * DOM-free server tsconfig (it only pulls pure sim types).
 *
 * Session layer is the universal arcade flow (forked from four-ponq):
 *   - Connecting mid-match seats you as a SPECTATOR (welcome.slot === -1).
 *   - A spectator sends {t:"join"}; seated immediately on the ready screen, or
 *     {t:"joinPending"} then {t:"seated"} at the next inning boundary mid-match.
 *   - Between games everyone lands on a READY screen; when all humans are ready
 *     a 3-2-1 countdown (mode "countdown") starts the game. Un-ready/disconnect
 *     during countdown cancels it. {t:"start"} === {t:"ready",on:true}.
 */

import { SIM_HZ, SNAP_HZ, MAX_PLAYERS } from "../src/sim/constants";
import type { AiDifficulty } from "../src/sim/constants";
import type { Half, HitKind, Phase, PitchType, SwingQuality, SwingType } from "../src/sim/types";

export { SIM_HZ, SNAP_HZ, MAX_PLAYERS };
export const COUNTDOWN_SECONDS = 3;

// ---------------------------------------------------------------------------
// Multi-sport seam — sport id + the tagged INPUT union (the tagged VIEW union
// SportView is below, next to GameView). The shell is sport-agnostic; everything
// sport-specific (sim, inputs, view, render) keys off SportId.
// ---------------------------------------------------------------------------

/** Which sport a room/match is running. */
export type SportId = "baseball" | "tennis";

/** Baseball's gameplay inputs — the old per-action ClientMsgs, now sport-tagged
 *  so the room can route them to the right Sim via `Sim.applyInput`. `g` is the
 *  sport discriminant (the wire envelope already owns `t`). */
export type BaseballInput =
  | { g: "baseball"; t: "pitchAim"; targetX: number; targetY: number; pitchType: PitchType }
  | { g: "baseball"; t: "throwPitch"; accuracy: number; fast?: boolean }
  | { g: "baseball"; t: "swing"; zoneX: number; zoneY: number; swingType: SwingType; timingMs: number }
  | { g: "baseball"; t: "take" }
  | { g: "baseball"; t: "field"; dirX: number; dirY: number }
  | { g: "baseball"; t: "dive" };

/** Tennis swing flavor — LMB normal · RMB power (faster, riskier) · Shift slice (soft/short). */
export type TennisSwing = "normal" | "power" | "slice";

/** Tennis gameplay inputs. `move` steers your Byte (WASD nudge over auto-track);
 *  `aim` is the continuous mouse target (serve placement / return direction); `swing`
 *  commits a hit — or, in the serve phase, the serve (its `accuracy` is the serve
 *  timing-meter value, ignored on a rally hit where timing comes from ball arrival). */
export type TennisInput =
  | { g: "tennis"; t: "move"; dirX: number; dirY: number }
  | { g: "tennis"; t: "aim"; targetX: number; targetY: number }
  | { g: "tennis"; t: "swing"; swingType: TennisSwing; accuracy?: number };

/** Every sport's gameplay inputs, discriminated by `g`. */
export type GameInput = BaseballInput | TennisInput;

// ---------------------------------------------------------------------------
// Client → Server
// ---------------------------------------------------------------------------

export type ClientMsg =
  | { t: "hello"; name: string; avatar?: AvatarConfig }
  | { t: "setName"; name: string }
  | { t: "setAvatar"; avatar: AvatarConfig }
  /** Ready toggle on the ready screen. */
  | { t: "ready"; on: boolean }
  /** Legacy alias for {t:"ready", on:true}. */
  | { t: "start" }
  /** Spectator asks for a seat. Seated now, or at the next inning boundary. */
  | { t: "join" }
  | { t: "setBots"; on: boolean }
  | { t: "setDifficulty"; difficulty: AiDifficulty }
  /** Cycle the sport's lobby match-setting (Baseball: innings; Tennis: first-to). */
  | { t: "setSetting"; value: number }
  /** Choose the sport the (single) room runs — only honored from a lobby/matchOver. */
  | { t: "setSport"; sport: SportId }
  /** Report our durable PvP win-loss (from arcade-api) so the room shows it. */
  | { t: "record"; wins: number; losses: number }
  /** A sport-tagged gameplay input (replaces the old per-action messages). */
  | { t: "input"; input: GameInput };

// ---------------------------------------------------------------------------
// Shared view types
// ---------------------------------------------------------------------------

/** A "Byte" avatar — stateless, encoded in hello so a look survives reconnects. */
export interface AvatarConfig {
  /** Palette index into the team-accent set. */
  color: number;
  /** Primitive-cap index. */
  cap: number;
  /** Skin-tone index. */
  skin: number;
}

/** A connected-but-unseated watcher's identity — broadcast so seated clients can
 *  render their Byte "pfp" in the stands (the spectator feature). */
export interface SpectatorView {
  name: string;
  avatar: AvatarConfig;
}

export interface PlayerView {
  slot: number;
  name: string;
  isBot: boolean;
  connected: boolean;
  ready: boolean;
  avatar: AvatarConfig;
  /** The player's durable PvP win-loss (reported by the client from arcade-api). */
  record?: { wins: number; losses: number };
}

export type RoomMode = "lobby" | "countdown" | "playing" | "matchOver";

/** One occupant in the lightweight presence roster (for a game-select detail
 *  panel). Not the full PlayerView — just enough to show WHO is in the room. */
export interface PresenceRosterEntry {
  name: string;
  isBot: boolean;
  ready: boolean;
  record?: { wins: number; losses: number };
}

export interface PresenceInfo {
  id: string;
  humans: number;
  bots: number;
  mode: RoomMode;
  joinable: boolean;
  /** The sport the room is currently running (so a channel tile shows its own roster). */
  sport?: SportId;
  /** Seated occupants (humans + bots), for a "who's in this game" detail panel.
   *  Optional so the hub's badge poller (reads only humans/bots/mode/joinable)
   *  and any older client are unaffected. */
  roster?: PresenceRosterEntry[];
  /** Connected-but-unseated watchers. */
  spectators?: number;
}

/**
 * The full render/snapshot state the server computes and broadcasts. The client
 * renders straight from this (the server is authoritative for every outcome),
 * so no client-side recompute of pitches or batted balls is required.
 * All positions are in field meters unless noted.
 */
export interface GameView {
  phase: Phase;
  inning: number;
  half: Half;
  outs: number;
  balls: number;
  strikes: number;
  bases: [boolean, boolean, boolean];
  scoreAway: number;
  scoreHome: number;
  /** Seat currently batting (0 = away, 1 = home). */
  battingSeat: 0 | 1;
  innings: number;
  /** Incoming pitch, while one is in flight (the batter reads this). */
  pitch: {
    type: PitchType;
    /** Current ball position in plate space (x left/right, y high/low). */
    bx: number;
    by: number;
    /** Depth 0 (release/far) → 1 (plate/near) — render scale + the timing read. */
    u: number;
    /** Elapsed flight ms. */
    t: number;
    flightMs: number;
    /** Deception tell: quick arm (looks fast). */
    armFast: boolean;
    inZone: boolean;
    /** Live radar reading (mph) — tracks instantaneous plate-ward speed, so a
     *  changeup visibly rises slow→fast instead of reading one flat number. */
    mph: number;
    /** This pitch's peak (top) mph — the gun lingers on it after the pitch. */
    peakMph: number;
  } | null;
  /** Live batted ball + fielder + running runners, during the inPlay phase. */
  live: {
    bx: number;
    by: number;
    bh: number;
    fx: number;
    fy: number;
    /** Landing point (the visible ground-shadow / "where will it land" read). */
    lx: number;
    ly: number;
    landed: boolean;
    secured: boolean;
    /** True once the ball is past the fence (home-run telegraph). */
    gone: boolean;
    /** True while this live ball is a FOUL (only a catch matters — a foul-out). */
    foul: boolean;
    /** True while the outfielder is mid-dive (lunge pose / streak). */
    diving: boolean;
    /** True when a dive is available (recharges over live balls) — for the ready pip. */
    diveReady: boolean;
    /** Runners currently on the basepaths (field meters), for animation. */
    runners: { x: number; y: number }[];
  } | null;
  /** The defending seat's outfielder position (field meters) — present in every
   *  phase so the minimap shows it even while pitching. */
  fielderPos: { x: number; y: number };
  /** The pitcher's position (field meters) — the 2nd defender, near the mound. */
  pitcherPos: { x: number; y: number };
  gameOverWinner: 0 | 1 | null;
  /** Short human-readable last outcome, for the HUD ("Strike 2", "Triple!"). */
  lastResult: string;
  /** Peak mph of the most recent pitch — kept after the pitch so the radar gun
   *  lingers showing the speed it reached (between-call buffer + post-pitch). */
  lastPitchMph: number | null;
}

// --- Tennis view (top-down Wii-Tennis) --------------------------------------

export type TennisPhase = "warmup" | "serve" | "rally" | "pointBreak" | "gameOver";

export interface TennisPlayerView {
  seat: number;
  /** Court side: 0 = near (baseline y<0), 1 = far (y>0). */
  side: 0 | 1;
  /** Position in court meters (net at y=0; x across; +y toward the far baseline). */
  x: number;
  y: number;
  /** Swing animation pulse 0..1 (1 = just swung), for the render. */
  swing: number;
  /** Reach radius (m) — how close the Byte must be to the ball to hit it. */
  reach: number;
  /** Prepped swing side: the world-x sign of the way the player last moved (−1 left,
   *  +1 right, 0 neutral). Full reach only when the ball is on this side (feedback #27). */
  faceX: number;
}

export interface TennisView {
  phase: TennisPhase;
  /** Rally-point score per side (table-tennis style). */
  scoreA: number;
  scoreB: number;
  /** First-to target (win by 2). */
  setting: number;
  /** Seat currently serving + which baseline side (deuce = right, ad = left). */
  serverSeat: number;
  serveSide: "deuce" | "ad";
  serveAttempt: 1 | 2;
  /** The live ball (court meters + height z), or null between points. */
  ball: { x: number; y: number; z: number; vx: number; vy: number; spin: number } | null;
  /** Where the live ball will next bounce (the "read" reticle), or null. */
  bounceTarget: { x: number; y: number } | null;
  /** Will the live shot clear the net where it crosses? true = clears, false = into
   *  the net, null = no net read (already past it / bounces first). For the height bar. */
  netClear: boolean | null;
  players: TennisPlayerView[];
  lastResult: string;
  pointWinner: 0 | 1 | null;
  gameOverWinner: 0 | 1 | null;
  /** Court dims (m) so the renderer is fully data-driven. */
  court: { halfLen: number; halfWidth: number; serviceLen: number };
}

/** The per-sport render/snapshot state, selected by the snapshot's `sport`. The
 *  client narrows via the envelope (`source.sport()`), then casts. */
export type SportView = GameView | TennisView;

// ---------------------------------------------------------------------------
// Server → Client
// ---------------------------------------------------------------------------

export type ServerMsg =
  | { t: "welcome"; clientId: string; slot: number; snapHz: number }
  | {
      t: "room";
      players: PlayerView[];
      mode: RoomMode;
      botFill: boolean;
      countdown?: number;
      /** The sport this room is running (chosen when the match is set up). */
      sport: SportId;
      /** The sport's lobby match-setting value (Baseball: innings). */
      setting: number;
      difficulty: AiDifficulty;
      /** Connected-but-unseated watchers (name + avatar) — rendered as "pfp" chips
       *  in the stands. Optional + backward-compatible. */
      spectators?: SpectatorView[];
    }
  | { t: "joinPending"; reason: "nextInning" }
  | { t: "seated"; slot: number }
  | { t: "snap"; tick: number; sport: SportId; view: SportView }
  /** Fire-and-forget gameplay event for client sound/fx. */
  | { t: "event"; kind: GameEventKind; data?: GameEventData }
  | { t: "error"; code: string; message: string };

export type GameEventKind =
  | "countdownTick"
  | "playBall"
  | "pitchThrown"
  | "swing"
  | "whiff"
  | "calledStrike"
  | "ball"
  | "foul"
  | "contact"
  | "battedLanded"
  | "flyOut"
  | "dive"
  | "secured"
  | "hit"
  | "homeRun"
  | "strikeout"
  | "walk"
  | "run"
  | "sideChange"
  | "inningChange"
  // --- tennis ---
  | "serveHit"
  | "ballHit"
  | "ballBounce"
  | "faultCall"
  | "pointWon"
  | "gameOver";

/** Loose bag of optional fields carried by gameplay events (sound/fx hints). */
export interface GameEventData {
  seat?: number;
  quality?: SwingQuality;
  swingType?: SwingType;
  power?: number;
  distance?: number;
  pitch?: PitchType;
  hitKind?: HitKind;
  bases?: number;
  runs?: number;
  n?: number;
  x?: number;
  y?: number;
  winner?: number | null;
  inning?: number;
}

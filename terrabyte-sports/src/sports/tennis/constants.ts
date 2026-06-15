/**
 * Tennis tuning constants — pure, shared by sim + bot + tests + (some) render.
 *
 * Top-down Wii-Tennis: the court is a rectangle with the NET at y=0. The near
 * side (seat side 0) is y<0, the far side (side 1) is y>0; x runs across. All
 * distances are METERS in a scaled arcade court, times in MS. The hit model
 * mirrors Baseball's read→place→time: aim sets WHERE (the ball lands at your
 * target), timing/contact sets PACE, swing type sets SPIN (+ risk).
 */

import type { AiDifficulty } from "../../sim/constants";
import type { TennisSwing } from "../../../shared/protocol";

// --- court geometry (meters; net at y=0) ------------------------------------
export const COURT_HALF_LEN = 11; // baseline at y = ±11
export const COURT_HALF_WIDTH_SINGLES = 4.1; // singles sideline
export const COURT_HALF_WIDTH_DOUBLES = 5.0; // doubles sideline (M1.5)
export const SERVICE_LEN = 5.5; // service line (render + future strict serve)
/** The ball must clear this height (m) where it crosses the net plane. */
export const NET_HEIGHT = 0.95;

// --- players ----------------------------------------------------------------
/** Horizontal reach (m) to make contact with the ball — when the ball is on your
 *  PREPPED side (the way you last moved L/R). */
export const PLAYER_REACH = 2.4;
/** Reach (m) when the ball is on your WRONG side (you moved/are facing the other
 *  way): you can only stab a ball that's right on top of you, otherwise you whiff.
 *  This makes a good swing need timing AND being on the correct side (feedback #27). */
export const WRONG_SIDE_REACH = 1.05;
/** A ball above this height (m) can't be hit (out of reach overhead). */
export const HIT_HEIGHT_MAX = 3.2;
export const MOVE_SPEED = 11.5; // m/s — pure WASD control (no auto-track; position yourself or miss)
/** A move command keeps the Byte going this long (dead-man's switch, like the
 *  baseball fielder; the net client re-sends a held dir on a heartbeat). */
export const MOVE_INPUT_FRESH_MS = 250;
/** How far inside the baseline (m) a player waits when the ball is away. */
export const READY_INSET = 1.2;

// --- ball physics -----------------------------------------------------------
export const GRAVITY = 18; // m/s² (arcade arc over the ~22 m court)
export const BOUNCE_REST = 0.6; // vertical restitution on bounce
export const BOUNCE_FRICTION = 0.78; // horizontal speed kept on bounce
export const AIR_DRAG = 0.05; // per-second horizontal damping (light)
/** Sidespin → lateral curve accel (m/s² per spin unit). */
export const SIDE_CURVE = 2.0;
/** Topspin → extra downward accel (dives), backspin (negative) floats. */
export const TOPSPIN_DIP = 1.1;
/** Topspin skids the bounce forward by up to this fraction; backspin checks it. */
export const SPIN_SKID = 0.28;
/** Minimum upward launch (m/s) so every hit arcs (too much pace → it sails long). */
export const MIN_LOFT = 1.9;

// --- hit model --------------------------------------------------------------
/** Horizontal launch PACE (m/s) by swing type: power is fast/risky, slice is soft. */
export const SWING_SPEED: Record<TennisSwing, number> = { normal: 17, power: 22, slice: 12.5 };
/** Topspin imparted by swing type (power tops, slice slices/backspin). */
export const SWING_SPIN_TOP: Record<TennisSwing, number> = { normal: 0.5, power: 1.0, slice: -0.7 };
/** Within this gap (m) from the Byte center, contact is PERFECT (quality 1). */
export const PERFECT_GAP = 0.7;
/** Worst-quality contact scatters the target by up to this (m). */
export const AIM_ERROR_MAX = 2.4;
/** Worst-quality contact saps pace by up to this fraction. */
export const SPEED_QUALITY_GAIN = 0.34;
/** Sidespin from a cross-court aim offset (per meter of lateral aim), capped. */
export const SIDESPIN_FROM_AIM = 0.18;
export const SIDESPIN_MAX = 1.2;

// --- serve ------------------------------------------------------------------
export const SERVE_HEIGHT = 2.7; // contact/toss height (m)
export const SERVE_ATTEMPTS = 2; // fault → 2nd serve; double fault → receiver point
/** Serve pace floor/scale: accuracy (the timing meter) scales the type's pace. */
export const SERVE_SPEED: Record<TennisSwing, number> = { normal: 19, power: 24, slice: 15 };
/** A low-accuracy serve scatters its target by up to this (m). */
export const SERVE_AIM_ERROR = 3.0;
/** How far behind the baseline (m) the server contacts. */
export const SERVE_BASELINE_INSET = 0.6;

// --- scoring (table-tennis: rally-point, first to N, win by 2) ---------------
export const POINTS_OPTIONS = [7, 11, 21];
export const POINTS_DEFAULT = 11;
export const WIN_BY = 2;
/** Serve switches every this-many points (every 1 once both are at deuce). */
export const SERVE_ROTATE = 2;

// --- phase timers (ms) ------------------------------------------------------
export const POINT_BREAK_MS = 1500;
/** AFK-only fallback: the game NEVER serves FOR you (feedback #26) — you must swing
 *  to serve. The bot serves via its own reaction long before this fires; this only
 *  stops a truly idle human from hard-stalling the match. */
export const SERVE_WAIT_MS = 25000;

// --- AI ---------------------------------------------------------------------
/** Reaction latency (ms) before the bot acts on a new ball. */
export const AI_REACT_MS: Record<AiDifficulty, number> = { easy: 320, medium: 200, hard: 120 };
/** Bot move/positioning error (m) — bigger = worse coverage, more open court. */
export const AI_MOVE_ERR: Record<AiDifficulty, number> = { easy: 2.8, medium: 1.4, hard: 0.55 };
/** Gaussian σ (m) on the bot's aim target — bigger = sprays more / more errors. */
export const AI_AIM_SIGMA: Record<AiDifficulty, number> = { easy: 2.1, medium: 1.15, hard: 0.55 };
/** Chance the bot mistimes/whiffs a reachable ball (per swing). */
export const AI_WHIFF: Record<AiDifficulty, number> = { easy: 0.2, medium: 0.08, hard: 0.025 };
/** Serve accuracy (the meter value the bot "hits") by difficulty. */
export const AI_SERVE_ACCURACY: Record<AiDifficulty, number> = { easy: 0.6, medium: 0.78, hard: 0.9 };

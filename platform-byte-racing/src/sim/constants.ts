/**
 * Platform Byte Racing — feel constants (THE tuning surface).
 *
 * Everything that shapes how movement *feels* lives here, in one place, so feel
 * iteration is a one-file edit + redeploy. All values are deterministic floats
 * (no trig / no RNG in the sim), expressed in pixels and seconds; the sim
 * integrates at a fixed TICK_RATE.
 *
 * The thesis (DESIGN §2): high top-speed ceiling, tall jumps, strong air
 * control, and **Acceleration IS the friction knob** — low Accel = ice-slide /
 * momentum-heavy, high Accel = snappy. Slipperiness is the player's *choice*.
 *
 * Momentum model (locked decision): **STACK with guardrails** — boosts are
 * additive impulses that compound earned momentum, bounded by a soft speed cap
 * (overspeed bleeds off via OVERSPEED_DRAG, never hard-clips) + swept collision.
 */

import type { Stats } from "./types";

export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;

export const TILE = 32;

// ---- player body ----
export const BODY_W = 22;
export const BODY_H = 30;
export const SLIDE_H = 16; // ducked profile (slide under 1-tile gaps)

// ---- gravity / fall ----
export const GRAVITY_RISE = 1900; // px/s² while moving up (held jump)
export const GRAVITY_FALL = 2350; // px/s² while falling (snappier descent)
export const MAX_FALL = 1400; // terminal fall speed
export const JUMP_CUT = 0.45; // vy *= this when jump released while rising (short-hop)

// ---- run / Acceleration-as-friction (lerped by stats) ----
// Speed stat → top run speed.
export const RUN_TOP_MIN = 300; // Speed 0   (~9.4 tiles/s)
export const RUN_TOP_MAX = 820; // Speed 100 (~25.6 tiles/s)
// Accel stat → how fast you reach top / how hard you stop / how snappy you turn.
export const GROUND_ACC_MIN = 950; // Accel 0  (slidey: slow ramp)
export const GROUND_ACC_MAX = 6200; // Accel 100 (snappy)
export const GROUND_FRIC_MIN = 320; // Accel 0  (long skid when no input)
export const GROUND_FRIC_MAX = 5200; // Accel 100 (near-instant stop)
export const TURN_MULT = 1.85; // extra accel when input opposes current velocity
export const AIR_CONTROL = 0.68; // air accel = ground accel * this (strong air control)
export const AIR_FRIC_MULT = 0.12; // air keeps momentum (tiny friction)

// ---- ice ----
export const ICE_FRIC_MULT = 0.07;
export const ICE_ACC_MULT = 0.5;

// ---- jump (lerped by Jump stat) ----
export const JUMP_VEL_MIN = 480; // Jump 0   (~1.9 tiles)
export const JUMP_VEL_MAX = 925; // Jump 100 (~7 tiles)
export const COYOTE_TICKS = 6; // grace after leaving a ledge (0.10s)
export const JUMP_BUFFER_TICKS = 6; // press-before-landing grace (0.10s)

// ---- double jump (owner feedback: jump-height variation + better maps) ----
// One extra mid-air jump, refreshed on ground/wall contact. Scaled off the
// build's jumpVel so a high-Jump build double-jumps higher too (build-flavoured).
// The variable-height jump-cut still applies, so a tapped double jump is short.
export const AIR_JUMPS = 1; // extra jumps available between ground/wall contacts
export const DOUBLE_JUMP_MULT = 0.9; // double-jump velocity = jumpVel * this

// ---- charged super-jump (the signature verb) ----
export const CHARGE_TICKS = 60; // ticks held (rooted) to reach full charge (1.0s)
export const SUPERJUMP_VEL_MAX = 1500; // px/s at full charge (~18.5 tiles)
export const SUPERJUMP_VEL_MIN_MULT = 1.12; // a tap-release ≈ 1.12× a normal jump
export const CHARGE_ROOT_FRIC = 7000; // strong decel that roots you while charging

// ---- FLOW (momentum-as-resource; Build = baseline, FLOW = ceiling) ----
export const FLOW_FILL = 0.5; // /s while sustaining > FLOW_FILL_SPEED_FRAC of top
export const FLOW_FILL_SPEED_FRAC = 0.6;
export const FLOW_DRAIN_IDLE = 0.14; // /s leak when slow
export const FLOW_DRAIN_ACTIVE = 0.62; // /s while spending (full meter ≈ 1.6s)
export const FLOW_TOP_MULT = 1.5; // raises the effective top-speed cap while active
export const FLOW_PUSH = 1500; // extra accel toward the raised cap (the surge)
// anti-spam (owner feedback): you must charge the meter to ≥ 50% to *start* a
// surge, and after a surge ends there's a lockout before it can fire again.
export const FLOW_ACTIVATE_MIN = 0.5; // meter fraction required to (re)arm FLOW
export const FLOW_COOLDOWN_TICKS = 90; // post-use lockout (1.5s) before it can fire again

// ---- mid-air dash (additive burst, STACK-consistent) ----
export const DASH_IMPULSE = 640; // added in the dash direction
export const DASH_MIN_SPEED = 790; // guaranteed minimum burst speed in dash dir
export const DASH_TICKS = 9; // active window (0.15s): reduced gravity, no drag
export const DASH_GRAVITY_MULT = 0.18;

// ---- wall slide / wall jump ----
export const WALL_SLIDE_SPEED = 190; // clamp downward vy while wall-sliding
// Horizontal push-off: lowered 520 -> 380 (feedback #6 — the old value flung you
// dramatically away from the wall by default; this keeps a clean kick-off + chain
// without the cross-screen launch). Vertical (WALLJUMP_Y) unchanged so height holds.
export const WALLJUMP_X = 380;
export const WALLJUMP_Y = 770;
export const WALL_STICK_TICKS = 0; // (reserved) keep 0 for now

// ---- slide ----
export const SLIDE_ENTER_SPEED = 250; // min |vx| to start a slide
export const SLIDE_EXIT_SPEED = 120; // drop below → stand up
export const SLIDE_FRIC_MULT = 0.22; // slides carry momentum
export const SLIDE_BOOST = 1.1; // small kick on entering a slide

// ---- boost pad (vertical) ----
export const PAD_IMPULSE = 980; // additive upward impulse (stacks with your vy)

// ---- lethal hazards (owner feedback #5: spikes / saws / lasers / Thwomp hammers) ----
// Timed hazards pulse on a shared, deterministic clock derived purely from the
// sim tick (no RNG, no trig) so every client + the golden harness agree to the
// bit. Static hazards (spike, saw) are simply always lethal. Each hazard
// telegraphs (a WARN window) before it turns lethal so fast play stays fair
// (DESIGN §7: "telegraphed + rhythmic = solvable patterns to thread").
export const HAZARD_CYCLE = 168; // full pulse period for every timed hazard (2.8s)
// laser: lethal at the top of the cycle; warns just before it re-fires
export const LASER_ON_TICKS = 54; // lethal window (0.9s)
export const LASER_WARN_TICKS = 30; // telegraph before lethal (0.5s)
// crusher / Thwomp: slams mid-cycle, reaching down through its column
export const CRUSHER_SLAM_AT = 92; // phase tick at which the slam turns lethal
export const CRUSHER_ON_TICKS = 38; // lethal slam+hold window (~0.63s)
export const CRUSHER_WARN_TICKS = 26; // telegraph before the slam (0.43s)
export const CRUSHER_SLAM_RAMP = 0.42; // fraction of the ON window spent descending (then it holds)
export const CRUSHER_REACH = 4; // default cells a hammer threatens below itself

// ---- overspeed soft cap (the STACK guardrail) ----
// Speed ABOVE the current effective top bleeds off at this rate — earned
// overspeed is real and felt, but self-limiting (never an instant clip).
export const OVERSPEED_DRAG = 720; // px/s²

// ---- collision swept-substep budget ----
export const SUBSTEP_MAX_PX = TILE * 0.4; // never advance more than this per substep

function clamp01(t: number): number {
  return t < 0 ? 0 : t > 1 ? 1 : t;
}
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * clamp01(t);
}

/** Per-stat derived movement params (the lerped feel for a given build). */
export interface Derived {
  runTop: number;
  groundAcc: number;
  groundFric: number;
  jumpVel: number;
}

export function deriveMovement(stats: Stats): Derived {
  return {
    runTop: lerp(RUN_TOP_MIN, RUN_TOP_MAX, stats.speed / 100),
    groundAcc: lerp(GROUND_ACC_MIN, GROUND_ACC_MAX, stats.accel / 100),
    groundFric: lerp(GROUND_FRIC_MIN, GROUND_FRIC_MAX, stats.accel / 100),
    jumpVel: lerp(JUMP_VEL_MIN, JUMP_VEL_MAX, stats.jump / 100)
  };
}

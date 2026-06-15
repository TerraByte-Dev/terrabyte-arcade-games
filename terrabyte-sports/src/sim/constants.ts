/**
 * Gameplay tuning constants — pure, shared by client + server + tests.
 *
 * v2 of the duel: pitching = selection + location + accuracy; batting = place a
 * ZONE (PCI) where you read the pitch, pick a swing type, and TIME it. Contact
 * quality = zone coverage × timing. Hit type emerges from the pitch location and
 * timing (high pitch → fly, low → grounder; early → pull, late → oppo).
 *
 * Units: distances in METERS (scaled diorama), times in MS, plate coords are
 * normalized so |x|,|y| ≤ 1 is the strike zone.
 */

import type { PitchType, SwingType } from "./types";

// --- network / loop ---------------------------------------------------------
export const SIM_HZ = 60;
export const SNAP_HZ = 30;
export const MAX_PLAYERS = 2;

// --- strike zone ------------------------------------------------------------
/** |plateX|,|plateY| ≤ this is a strike. */
export const STRIKE_ZONE_HALF = 1.0;

// --- pitch arsenal ----------------------------------------------------------
export interface PitchKind {
  /** Velocity pick: LMB throws the SLOW variant, RMB the FAST one (same break). */
  slowMs: number;
  fastMs: number;
  /** Break magnitude swept across flight (plate units): lateral + vertical(+down). */
  breakX: number;
  breakY: number;
  /** Break-curve exponent — higher breaks LATER (the turn snaps near the plate, ≈
   *  when the batter commits — that's the late "sudden turn" players asked for). */
  breakLate: number;
  /** Deception tell: quick arm (looks fast). */
  armFast: boolean;
  /** Depth-approach easing (1 = linear). The changeup uses >1 so it reads "slow
   *  intro → fast finish" — looks slow, then the ball rushes the plate late. */
  ease?: number;
}
export const PITCH_CONFIG: Record<PitchType, PitchKind> = {
  // CARTOONISHLY dramatic break — the ball sweeps 1.5–2.5 zone-widths and snaps
  // LATE (high breakLate) so it looks like one pitch then violently becomes another.
  // These are meant to be HARD to read. Break is in plate units (1 = half the zone);
  // values >1 mean the ball starts well OUTSIDE the zone and whips in (the render
  // clamps it on-screen). LMB slow vs RMB fast is the big speed lever.
  //
  // Straight gas with a touch of rise — the speed pitch.
  fastball: { slowMs: 1050, fastMs: 720, breakX: 0.06, breakY: -0.1, breakLate: 1.0, armFast: true },
  // MASSIVE 12-to-6 hammer that falls off a table late.
  curve: { slowMs: 1600, fastMs: 1240, breakX: 0.6, breakY: 2.4, breakLate: 2.6, armFast: false },
  // A HUGE frisbee sweep that darts very late — looks like a middle strike, then gone.
  slider: { slowMs: 1240, fastMs: 980, breakX: 1.9, breakY: 0.45, breakLate: 3.0, armFast: true },
  // Changeup: looks like a fastball (quick arm) but SLOW, with a "slow intro → fast
  // finish" approach (ease) + a big late sink — a timing lie. One speed (thrown on LMB).
  // Holding RMB on the changeup secretly turns it into a KNUCKLEBALL (see makePitch).
  changeup: { slowMs: 1480, fastMs: 1480, breakX: 0.2, breakY: 0.7, breakLate: 1.6, armFast: true, ease: 1.7 }
};
/** The SECRET knuckleball: RMB on a changeup throw. The game never advertises it.
 *  One floaty speed, a RANDOM per-pitch break up to this magnitude, + a seeded
 *  two-axis wobble that GROWS toward the plate (unreadable late). */
export const KNUCKLE_FLIGHT_MS = 1320;
export const KNUCKLE_BREAK_LATE = 1.6;
export const KNUCKLE_BREAK_MAX = 1.5;
export const KNUCKLE_WOBBLE_AMP = 0.45;
export const KNUCKLE_WOBBLE_FREQ = 10;
/** A 0-accuracy pitch can miss the target by this many plate units. */
export const PITCH_MISS_MAX = 0.72;
/** How TRUE the break is to the graphic, scaled by release accuracy (the green
 *  timing bar): perfect timing → the full shown break, worst timing → only this
 *  near-zero fraction of it (a curve thrown badly barely curves). The trueness
 *  curve is NONLINEAR (acc^EXP) so the nasty break concentrates at near-perfect
 *  timing — player feedback: exaggerate the high end, near-zero movement at worst. */
export const BREAK_TRUENESS_MIN = 0.05;
export const BREAK_TRUENESS_EXP = 1.6;
/** Worst-timing (accuracy 0) multiplies a pitch's flight time by this — a mis-timed
 *  release floats in SLOWER (easier to hit); perfect timing (accuracy 1) keeps the
 *  base slow/fast flight time (the "true ripper"). Speed now tracks the green bar. */
export const PITCH_SLOWDOWN_MAX = 1.45;

// --- batting (zone + swing type + timing) -----------------------------------
/** PCI reticle radius (plate units) by swing type — bigger = easier contact. The
 *  bat surfaces are SMALL across the board (player feedback #22: precision batting):
 *  contact is the widest (the "protect" swing), power the tightest (red, hardest).
 *  The render shows ALL three color-coded by default and collapses to the held
 *  swing's ring when a modifier (Shift = contact, RMB = power) is down. */
export const PCI_RADIUS: Record<SwingType, number> = { contact: 0.74, normal: 0.5, power: 0.32 };
/** Power ceiling by swing type. */
export const SWING_POWER: Record<SwingType, number> = { contact: 0.6, normal: 0.82, power: 1.0 };
/** Timing-floor of exit power by swing type — the fraction of the ceiling a
 *  badly-TIMED (but in-zone) swing still delivers. CONTACT is high (feedback #23:
 *  a contact swing should be a reliable SOFT hit, never a bunt-distance dribble
 *  unless it's deliberately nicked bottom-center — see the BUNT_* carve-out). */
export const POWER_FLOOR: Record<SwingType, number> = { contact: 0.5, normal: 0.28, power: 0.28 };
/** The ONLY path to a true bunt: a CONTACT swing that nicks the ball's bottom
 *  (dzy ≥ MIN), near-center (|dzx| ≤ DZX), with soft/late timing (score ≤ TIMING).
 *  Such a hit is capped to BUNT_POWER (a short dead tap in front of the plate). */
export const BUNT_DZY_MIN = 0.35;
export const BUNT_DZX_MAX = 0.3;
export const BUNT_TIMING_MAX = 0.55;
export const BUNT_POWER_CAP = 0.13;
/** PERFECT timing half-window (ms) by swing type — power is the tightest. */
export const TIMING_PERFECT_MS: Record<SwingType, number> = { contact: 70, normal: 55, power: 42 };
/** GOOD timing half-window (ms). */
export const TIMING_GOOD_MS: Record<SwingType, number> = { contact: 150, normal: 120, power: 95 };
/** Beyond this you whiff outright. */
export const TIMING_WHIFF_MS: Record<SwingType, number> = { contact: 235, normal: 205, power: 170 };
/** Contact quality = ZONE_WEIGHT·zoneCover + TIMING_WEIGHT·timingScore (both matter). */
export const ZONE_WEIGHT = 0.55;
export const TIMING_WEIGHT = 0.45;
/** Below this combined quality a swing just fouls/dribbles. */
export const FOUL_QUALITY = 0.34;
/** Max |timingMs| the server trusts from a client (anti-cheat clamp). */
export const TIMING_CLAMP_MS = 600;
/** Horizontal CONTACT POINT → spray (the batter's primary aim lever): meeting the
 *  ball's LEFT side sends it to right field (+x), its right side to left field. Bumped
 *  to compensate for the SMALLER bat surfaces (#22): the contact-point range shrank,
 *  so the gain rises to keep full-field directional control (a normal swing can still
 *  pull/push, only the extreme edge sprays foul). */
export const SPRAY_GAIN = 1.8;
/** Small spray scatter (plate units) so identical swings don't plot on a grid. */
export const SPRAY_JITTER = 0.05;
/** A barrel "trues" launch toward a flat line drive; the pull scales with contact
 *  quality. Target is 0 (flat), NOT +loft, so a clean hit doesn't auto-loft. */
export const BARREL_PULL_GAIN = 0.4;
/** How fast the barrel's truing FADES as you meet the ball's upper half (dzy<0): the
 *  more you top it, the less a barrel can rescue the launch, so a topped ball stays a
 *  grounder. Truing hits zero at dzy ≈ −1/this (≈−0.4). Player feedback #18. */
export const OVER_TRUEING_FADE = 2.5;
/** Topping the ball (meeting its UPPER half, dzy<0) is a weak chopper — it loses up to
 *  this fraction of exit power at a full top (dzy=−1), linearly to none at square
 *  contact. So an over-the-top hit is a weak grounder, not "clobbered." Feedback #18. */
export const TOP_CONTACT_PENALTY = 0.6;

// --- counts / structure -----------------------------------------------------
export const STRIKES_PER_OUT = 3;
export const BALLS_PER_WALK = 4;
export const OUTS_PER_HALF = 3;
export const INNINGS_DEFAULT = 3;
export const INNINGS_OPTIONS = [1, 3, 5, 7] as const;

// --- batted ball ------------------------------------------------------------
export const HIT_DISTANCE_MIN = 12;
// A well-barreled ball carries past the fence (58) with margin, so a clean power
// swing earns a HR — but only a clean one (distance falls off fast off-barrel).
export const HIT_DISTANCE_MAX = 72;
/** Sim-meters → display "feet" for the HR distance readout (fence ~58m ≈ 354ft). */
export const FT_PER_M = 6.1;
// Shorter hang ⇒ the ball gets to the outfield QUICKER (player feedback: it felt
// slow in the air). Still scales with loft (a pop-up hangs, a liner doesn't).
export const HANG_MIN_MS = 850;
export const HANG_MAX_MS = 2300;
// The fence is the ONE wall constant: the HR line (physics.isHomeRun) and the
// drawn wall (main.ts fencePoints) BOTH use it, so a ball is a home run iff it
// truly clears the rendered fence — no more "landed in the park but it's a HR".
// Farther fence + only a near-barreled ball reaches it ⇒ home runs are earned.
export const FENCE_DISTANCE = 58;
export const FOUL_HALF_ANGLE = Math.PI / 4;
// Less jitter ⇒ where the ball goes tracks placement + timing, not luck.
export const HIT_DISTANCE_JITTER = 0.7;
export const HANG_JITTER_MS = 55;

// --- bases / fielding -------------------------------------------------------
export const BASE_DISTANCE = 18; // m, home→first
// The batter-runner's pace DECIDES the hit: bases = how many bags they've rounded
// when the ball is secured (4 = an inside-the-park HR). A brisk arcade sprint:
// circling all four bags takes ~6.5s (just under the MAX_LIVE backstop), so a quick
// play is a single, a gapper a double/triple, and ONLY a loose ball the defense
// genuinely can't get to becomes the rare, earned inside-the-park HR. (Verified in
// bot-vs-bot: ~0.5 inside-park HR per game; the rest is singles/doubles.)
export const RUNNER_SPEED = 11; // m/s
export const FIELDER_SPEED = 8.6; // m/s — fielders ALWAYS pursue, so plays resolve
/** A steer command keeps the outfielder moving for this long (a dead-man's switch:
 *  the fielder coasts to a stop shortly after input STOPS arriving, so a dropped
 *  connection never leaves it sprinting forever). The HELD-key case is kept alive by
 *  the net client re-sending the direction on a heartbeat WELL inside this window
 *  (see NetClient.field); a release sends (0,0), which stops the fielder instantly
 *  regardless of this timer. The bot re-commands every tick so it never expires. */
export const FIELD_INPUT_FRESH_MS = 350;
export const CATCH_WINDOW_MS = 350;
export const CATCH_RADIUS = 2.0;
/** A fly is only catchable once the ball is below glove reach (m) AND still in the
 *  AIR (a bounced ball can't be caught for an out — it's a hit). A touch higher so
 *  a clean descending fly is still catchable now that post-landing catches are gone. */
export const CATCH_HEIGHT_MAX = 4.5;
export const SECURE_RADIUS = 2.0;
export const SECURE_TIME_MS = 320;
/** Ball ground friction (m/s² decel) after it lands — it rolls, never freezes. */
export const BALL_ROLL_DECEL = 9.0;
/** Hard cap on a live ball — long enough that a truly un-fielded ball lets the
 *  runner circle the bases (an inside-the-park HR) before this backstop fires. */
export const MAX_LIVE_MS = 9000;
/** The pitcher is the 2nd infielder: he STARTS AT 2ND BASE and now ALWAYS creeps
 *  SLOWLY toward the live ball (player feedback #24) — covering ground over the play
 *  so he isn't stuck on the bag, but SO slow he rarely robs an out; a generous leash
 *  keeps him from wandering to the wall. Corners/lines/deep drops still beat him to
 *  the outfielder, who is much faster. */
export const PITCHER_POS = { x: 0, y: BASE_DISTANCE * Math.SQRT2 }; // 2nd base (≈25.5m)
export const PITCHER_GRAB_RADIUS = 5.5; // legacy; superseded by RANGE/REACH below
export const PITCHER_SPEED = 2.6; // m/s — "super slow" creep (vs the outfielder's 8.6)
export const PITCHER_RANGE = 16; // m — leash from 2nd so the slow creep can't reach the wall
export const PITCHER_REACH = 2.2; // m — catch/secure radius at the pitcher
/** A foul ball with at least this much apex (m) is a catchable foul fly; below it
 *  is a weak foul dribbler → an immediate foul strike (no live ball). */
export const FOUL_CATCH_MIN_APEX = 2.6;

// --- outfielder dive --------------------------------------------------------
/** A burst LUNGE the defender triggers (Space / the bot) to make up ground: for
 *  DIVE_DURATION_MS the outfielder rockets at DIVE_SPEED in its current heading
 *  (covering ~DIVE_SPEED·DIVE_DURATION ≈ 6 m), then must wait out the cooldown.
 *  The normal catch/secure proximity checks still apply, so a dive can rob a hit
 *  or smother a roller. */
export const DIVE_SPEED = 18; // m/s — ~2× FIELDER_SPEED for the lunge window
export const DIVE_DURATION_MS = 340; // ≈ 6.1 m of ground per dive
/** A dive recharges on a simple 2-second timer (player feedback: with the flight
 *  physics this good, a quick reusable dive feels right). */
export const DIVE_COOLDOWN_MS = 2000;

// Bases are no longer time-band thresholds — they come from RUNNER PHYSICS (how
// far the batter-runner got at RUNNER_SPEED by the time the ball was secured). See
// fielding.basesFromLiveMs. 4 bags = an inside-the-park home run; min is a single.

// --- phase timers (ms) ------------------------------------------------------
export const BETWEEN_PLAYS_MS = 1500;
export const INNING_BREAK_MS = 2400;
/** A short BUFFER (not a cooldown) after every mid-at-bat call (ball/strike/foul)
 *  before the next pitch can be thrown — the result + radar peak linger, there's
 *  breathing room for animation, and a batter can't spam swings to rapid-fire
 *  strike themselves out (player feedback #21). The pitcher (human OR bot) can't
 *  release while this is counting down. */
export const PITCH_BUFFER_MS = 900;
/** AFK-only fallback: the game NEVER pitches FOR you (feedback #26) — a human
 *  pitcher must release. The bot pitches via its own reaction latency long before
 *  this fires, so this only stops a truly idle human from hard-stalling the match. */
export const WINDUP_TIMEOUT_MS = 25000;
/** Grace after the ball passes the plate to count a missing swing as a take. */
export const SWING_GRACE_MS = 200;
/** Radar-gun anchors: flight time (ms) → believable MPH, shared by sim + client so
 *  the displayed speed and the ±luck stay consistent. RMB-perfect (≈720ms) reads
 *  ~110 ("true ripper"); the slowest fastball (≈1522ms) reads the 68 floor. */
export const RADAR_FAST_MS = 720;
export const RADAR_SLOW_MS = 1522;
export const RADAR_MIN_MPH = 68;
export const RADAR_MAX_MPH = 110;
/** ±luck (mph) applied to every pitch's ACTUAL speed (seeded) so velocity varies a
 *  little throw-to-throw — you can reach a touch above/below what you aimed for, and
 *  the gun reads it honestly (feedback #25). */
export const SPEED_LUCK_MPH = 5;

// --- juice ------------------------------------------------------------------
export const HITSTOP_MIN_MS = 40;
export const HITSTOP_MAX_MS = 80;

// --- AI ---------------------------------------------------------------------
export type AiDifficulty = "easy" | "medium" | "hard";
/** Reaction latency before the bot acts. */
export const AI_REACT_MS: Record<AiDifficulty, number> = { easy: 300, medium: 200, hard: 130 };
/** Gaussian σ on the bot's swing timing (ms). */
export const AI_TIMING_SIGMA_MS: Record<AiDifficulty, number> = { easy: 105, medium: 60, hard: 32 };
/** Gaussian σ on the bot's zone placement + pitch aim (plate units). */
export const AI_AIM_SIGMA: Record<AiDifficulty, number> = { easy: 0.5, medium: 0.3, hard: 0.16 };
/** How well the bot reads pitch type (chance it mis-reads → bad timing/zone). */
export const AI_READ_SKILL: Record<AiDifficulty, number> = { easy: 0.5, medium: 0.72, hard: 0.9 };
/** Gaussian σ (m) on the bot fielder's READ of where the ball is going — its route
 *  error. Bigger = worse jumps/angles, so a weak CPU lets gappers drop. The bot
 *  fields through the SAME setFieldDir inputs as a human (no extra speed). */
export const AI_FIELD_SIGMA: Record<AiDifficulty, number> = { easy: 6, medium: 3.2, hard: 1.4 };
/** Chance the bot ATTEMPTS a dive when the ball is just out of reach (per play). */
export const AI_DIVE_SKILL: Record<AiDifficulty, number> = { easy: 0.2, medium: 0.45, hard: 0.72 };

/**
 * GameSim — the authoritative Baseball state machine. Pure (no Phaser / DOM):
 * the server owns one per room; the offline client runs its own for zero-latency
 * play. Same code, both places.
 *
 * v2 duel: windup (pitcher picks type + aims) → pitch (ball travels + breaks;
 * batter places a zone, picks a swing type, times it) → inPlay (fielders
 * AUTO-pursue a rolling ball, runners animate; bounded so it never freezes) →
 * betweenPlays → next batter / sideChange → inningBreak → … → gameOver.
 */

import { add, clamp, dist, hashSeed, len, lerp, normalizeVec, scale, sub, type Vec2 } from "./math";
import {
  BALLS_PER_WALK,
  BASE_DISTANCE,
  BETWEEN_PLAYS_MS,
  CATCH_HEIGHT_MAX,
  CATCH_RADIUS,
  CATCH_WINDOW_MS,
  DIVE_COOLDOWN_MS,
  DIVE_DURATION_MS,
  DIVE_SPEED,
  FENCE_DISTANCE,
  FIELDER_SPEED,
  FIELD_INPUT_FRESH_MS,
  FOUL_CATCH_MIN_APEX,
  FT_PER_M,
  INNINGS_DEFAULT,
  INNING_BREAK_MS,
  MAX_LIVE_MS,
  OUTS_PER_HALF,
  PITCH_BUFFER_MS,
  PITCHER_POS,
  PITCHER_RANGE,
  PITCHER_REACH,
  PITCHER_SPEED,
  RUNNER_SPEED,
  SECURE_RADIUS,
  SECURE_TIME_MS,
  STRIKES_PER_OUT,
  SWING_GRACE_MS,
  WINDUP_TIMEOUT_MS,
  type AiDifficulty
} from "./constants";
import type { Bases, Half, Phase, Pitch, PitchInput, PitchType, Seat, SimEvent, SwingInput } from "./types";
import { instantPitchMph, makePitch, pitchAt } from "./pitch";
import { ballRestPoint, battedBallAt } from "./physics";
import { resolveSwing } from "./swing";
import { advanceRunners, applyWalk, scoreOutcome } from "./fielding";
import type { GameInput, GameView } from "../../shared/protocol";
import type { Sim } from "../sports/types";

/** Field-meter coords of the four bases (0 home, 1 first, 2 second, 3 third). */
const DIAG = BASE_DISTANCE * Math.SQRT1_2;
const BASE_COORDS: Vec2[] = [
  { x: 0, y: 0 },
  { x: DIAG, y: DIAG },
  { x: 0, y: BASE_DISTANCE * Math.SQRT2 },
  { x: -DIAG, y: DIAG }
];
const LOOP = BASE_DISTANCE * 4;
/** Position along the basepath loop at absolute distance s (m). */
function pathAt(s: number): Vec2 {
  const m = ((s % LOOP) + LOOP) % LOOP;
  const seg = Math.floor(m / BASE_DISTANCE) % 4;
  const f = (m - seg * BASE_DISTANCE) / BASE_DISTANCE;
  const a = BASE_COORDS[seg];
  const b = BASE_COORDS[(seg + 1) % 4];
  return { x: lerp(a.x, b.x, f), y: lerp(a.y, b.y, f) };
}

/** Outfielder's ready spot — shallow center, behind the pitcher (who now holds 2nd
 *  base at y≈25.5), so the two defenders don't overlap and the OF plays the gaps. */
const FIELDER_HOME: Vec2 = { x: 0, y: 34 };

interface RunnerState {
  s: number; // absolute distance along the basepath loop (m)
  destS: number | null; // set on resolve; the runner settles here
}

interface LiveState {
  battedBall: NonNullable<ReturnType<typeof resolveSwing>["battedBall"]>;
  liveMs: number;
  landed: boolean;
  gone: boolean;
  reachedAt: number | null;
  resolved: boolean;
  runners: RunnerState[];
  /** True while this is a FOUL ball in flight — only a catch (foul-out) matters;
   *  if it lands uncaught it resolves as a foul (strike), runners hold. */
  foul: boolean;
  /** Pitcher's secure timer (ms) once he's on a rolling ball near the mound. */
  pitcherReachedAt: number | null;
}

export interface GameState {
  phase: Phase;
  inning: number;
  half: Half;
  outs: number;
  balls: number;
  strikes: number;
  bases: Bases;
  score: [number, number];
  battingSeat: Seat;
  innings: number;
  difficulty: AiDifficulty;
  gameOverWinner: Seat | null;
  lastResult: string;
}

export class GameSim implements Sim {
  readonly state: GameState;

  private events: SimEvent[] = [];
  private timer = 0;
  private baseSeed: number;
  private seedCounter = 0;

  // pending pitch aim (set continuously before the throw)
  private aimX = 0;
  private aimY = 0;
  private aimType: PitchType = "fastball";

  private pitch: Pitch | null = null;
  private pitchMs = 0;
  private resolvingPitch = false;
  /** Post-call BUFFER (feedback #21): counts down in `windup` before the next pitch
   *  can be thrown, so every ball/strike/foul gets a beat (result + radar peak linger,
   *  no spam-strikeout). The pitcher — human OR bot — can't release while it's > 0. */
  private windupHoldMs = 0;
  /** The peak radar speed (mph) of the most recent pitch — kept after the pitch
   *  resolves so the gun lingers showing the speed it "reached" (feedback #21/#25). */
  private lastPitchMph: number | null = null;

  private live: LiveState | null = null;

  /** The outfielder the defending seat steers (WASD); persists across plays so the
   *  minimap can show it even while pitching. */
  private outfielder: Vec2 = { ...FIELDER_HOME };
  private fieldDirX = 0;
  private fieldDirY = 0;
  private fieldFreshMs = 0;

  /** Dive (burst lunge) state: time left in the lunge + the locked heading + a simple
   *  2-second recharge timer (diveCooldownMs ticks down every step). */
  private diveMs = 0;
  private diveDirX = 0;
  private diveDirY = 0;
  private diveCooldownMs = 0;

  /** The 2nd defender: the pitcher, near the mound. Chases SLOWLY within a small
   *  range so only balls hit close to him get fielded; rendered every live ball. */
  private pitcherPos: Vec2 = { ...PITCHER_POS };

  constructor(opts: { innings?: number; difficulty?: AiDifficulty; seed?: number } = {}) {
    this.baseSeed = (opts.seed ?? 0x5eed1234) >>> 0;
    this.state = {
      phase: "lobby",
      inning: 1,
      half: "top",
      outs: 0,
      balls: 0,
      strikes: 0,
      bases: [false, false, false],
      score: [0, 0],
      battingSeat: 0,
      innings: opts.innings ?? INNINGS_DEFAULT,
      difficulty: opts.difficulty ?? "medium",
      gameOverWinner: null,
      lastResult: ""
    };
  }

  // --- settings ------------------------------------------------------------

  setInnings(n: number): void {
    if (this.state.phase === "lobby") this.state.innings = n;
  }
  setDifficulty(d: AiDifficulty): void {
    this.state.difficulty = d;
  }

  /** Seam (Sim): apply lobby settings. `setting` is the sport-generic match length
   *  (= innings for baseball). */
  setConfig(cfg: { setting?: number; difficulty?: AiDifficulty }): void {
    if (cfg.setting != null) this.setInnings(cfg.setting);
    if (cfg.difficulty != null) this.setDifficulty(cfg.difficulty);
  }

  // --- lifecycle -----------------------------------------------------------

  start(): void {
    const s = this.state;
    s.inning = 1;
    s.half = "top";
    s.battingSeat = 0;
    s.outs = 0;
    s.score = [0, 0];
    s.gameOverWinner = null;
    this.seedCounter = 0;
    this.outfielder = { ...FIELDER_HOME };
    this.emit({ kind: "playBall" });
    this.startAtBat();
  }

  get isGameOver(): boolean {
    return this.state.phase === "gameOver";
  }
  /** Seam (Sim): the winning side, or null (none yet / tie). */
  get winner(): number | null {
    return this.state.gameOverWinner;
  }
  get fieldingSeat(): Seat {
    return this.state.battingSeat === 0 ? 1 : 0;
  }
  /** The live pitch (for the AI to read with skill-gated error). */
  get currentPitch(): Pitch | null {
    return this.pitch;
  }
  get pitchElapsedMs(): number {
    return this.pitchMs;
  }

  // --- inputs --------------------------------------------------------------

  /** Seam (Sim): route a seat's gameplay input. Seat→action authorization lives
   *  HERE (the fielding seat pitches/fields; the batting seat swings/takes), so
   *  the shell just forwards (seat, input) — exactly the gating the room used to do
   *  with isPitcher/isBatter. Numeric fields are NaN-guarded (the underlying
   *  methods clamp ranges); malformed wire data is harmless. */
  applyInput(seat: number, input: GameInput): void {
    if (input.g !== "baseball") return;
    const fielding = this.fieldingSeat;
    const batting = this.state.battingSeat;
    switch (input.t) {
      case "pitchAim":
        if (seat === fielding) this.setPitchAim(num(input.targetX), num(input.targetY), input.pitchType);
        break;
      case "throwPitch":
        if (seat === fielding) this.throwPitch(num(input.accuracy), !!input.fast);
        break;
      case "swing":
        if (seat === batting)
          this.submitSwing({ zoneX: num(input.zoneX), zoneY: num(input.zoneY), swingType: input.swingType, timingMs: num(input.timingMs) });
        break;
      case "take":
        if (seat === batting) this.takePitch();
        break;
      case "field":
        if (seat === fielding) this.setFieldDir(num(input.dirX), num(input.dirY));
        break;
      case "dive":
        if (seat === fielding) this.fielderDive();
        break;
    }
  }

  /** Pitcher: choose type + aim a target over the zone (continuous, pre-throw). */
  setPitchAim(targetX: number, targetY: number, type: PitchType): void {
    this.aimX = clamp(targetX, -1.5, 1.5);
    this.aimY = clamp(targetY, -1.5, 1.5);
    this.aimType = type;
  }

  /** Commit the pitch with a release accuracy (0..1) and a velocity pick
   *  (fast = RMB/quick variant, slow = LMB/default). */
  throwPitch(accuracy: number, fast = false): void {
    if (this.state.phase !== "windup" || this.windupHoldMs > 0) return; // honor the post-call buffer
    const pitchInput: PitchInput = { targetX: this.aimX, targetY: this.aimY, type: this.aimType, accuracy: clamp(accuracy, 0, 1), fast };
    this.pitch = makePitch(pitchInput, this.nextSeed());
    this.lastPitchMph = this.pitch.peakMph;
    this.pitchMs = 0;
    this.resolvingPitch = false;
    this.state.phase = "pitch";
    this.emit({ kind: "pitchThrown", pitch: this.pitch.type, seat: this.fieldingSeat });
  }

  /** True when a pitch can actually be released right now — the pitcher (human or
   *  the fair bot) waits out the post-call buffer before delivering (feedback #21). */
  get windupReady(): boolean {
    return this.state.phase === "windup" && this.windupHoldMs <= 0;
  }

  /** Batter: swing with a placed zone + swing type + timing. */
  submitSwing(swing: SwingInput): void {
    if (this.state.phase !== "pitch" || !this.pitch || this.resolvingPitch) return;
    this.resolvingPitch = true;

    const res = resolveSwing(swing, this.pitch, this.nextSeed());
    this.emit({ kind: "swing", quality: res.quality, swingType: swing.swingType, seat: this.state.battingSeat });

    if (res.result === "whiff") {
      this.emit({ kind: "whiff", seat: this.state.battingSeat });
      this.onStrike();
      return;
    }
    if (res.result === "foul") {
      this.emit({ kind: "foul" });
      const fb = res.battedBall;
      // A poppable foul fly goes LIVE so the defense can catch it (a foul-out);
      // a weak dribbler is just an immediate foul strike, no live ball.
      if (fb && fb.apex >= FOUL_CATCH_MIN_APEX) this.startLiveBall(fb, true);
      else this.onFoul();
      return;
    }
    const bb = res.battedBall!;
    this.emit({ kind: "contact", quality: res.quality, power: res.contactQuality, distance: bb.distance });
    this.startLiveBall(bb, false);
  }

  /** Put a batted ball in play. `foul` balls only resolve as a foul-out (catch)
   *  or a foul (uncaught); runners hold. The pitcher resets to the mound. */
  private startLiveBall(bb: LiveState["battedBall"], foul: boolean): void {
    this.pitcherPos = { ...PITCHER_POS };
    this.diveMs = 0; // no carry-over of an in-progress dive (the 2s cooldown persists)
    this.live = {
      battedBall: bb,
      liveMs: 0,
      landed: false,
      gone: false,
      reachedAt: null,
      resolved: false,
      runners: foul ? [] : this.makeRunners(),
      foul,
      pitcherReachedAt: null
    };
    this.state.phase = "inPlay";
  }

  /** Let the pitch go by (auto-called when flight + grace elapses). */
  takePitch(): void {
    if (this.state.phase !== "pitch" || !this.pitch || this.resolvingPitch) return;
    this.resolvingPitch = true;
    if (this.pitch.inZone) {
      this.emit({ kind: "calledStrike" });
      this.onStrike();
    } else {
      this.emit({ kind: "ball" });
      this.onBall();
    }
  }

  /** Defending seat steers the outfielder with a WASD direction (−1..1 each).
   *  Works during the pitch (pre-position) and the live ball (chase). */
  setFieldDir(dirX: number, dirY: number): void {
    this.fieldDirX = clamp(dirX, -1, 1);
    this.fieldDirY = clamp(dirY, -1, 1);
    if (Math.abs(this.fieldDirX) > 0.01 || Math.abs(this.fieldDirY) > 0.01) this.fieldFreshMs = FIELD_INPUT_FRESH_MS;
  }

  /** Trigger a dive: a burst lunge in the current heading (the held WASD dir, or —
   *  if standing still — straight at the live ball). Ignored while already diving
   *  or recharging. Can catch/secure mid-dive via the usual proximity checks. */
  fielderDive(): void {
    if (!this.canDive) return; // mid-dive, recharging (< 2 live balls), or no live ball
    const live = this.live!;
    let dx = this.fieldDirX;
    let dy = this.fieldDirY;
    if (Math.hypot(dx, dy) < 0.05) {
      // No steer input — lunge toward where the ball is / will be.
      const s = battedBallAt(live.battedBall, live.liveMs);
      const target = s.landed ? s.pos : live.battedBall.landing;
      dx = target.x - this.outfielder.x;
      dy = target.y - this.outfielder.y;
    }
    const m = Math.hypot(dx, dy) || 1;
    this.diveDirX = dx / m;
    this.diveDirY = dy / m;
    this.diveMs = DIVE_DURATION_MS;
    this.diveCooldownMs = DIVE_COOLDOWN_MS; // 2-second recharge
    this.emit({ kind: "dive", seat: this.fieldingSeat });
  }

  /** Move the steered outfielder. A dive (burst lunge) overrides normal speed for
   *  its window; otherwise the outfielder moves ONLY by a fresh WASD direction —
   *  there is NO auto-pursue, so a human standing still does NOT field the ball
   *  (that was the "auto-trail" players hated). CPU defense comes from the bot
   *  issuing the same setFieldDir/fielderDive inputs. */
  private moveOutfielder(dtMs: number): void {
    if (this.diveMs > 0) {
      this.diveMs -= dtMs;
      const dspeed = (DIVE_SPEED * dtMs) / 1000;
      this.outfielder = {
        x: clamp(this.outfielder.x + this.diveDirX * dspeed, -42, 42),
        y: clamp(this.outfielder.y + this.diveDirY * dspeed, 1, 60)
      };
      return;
    }
    if (this.fieldFreshMs > 0) {
      this.fieldFreshMs -= dtMs;
      const mag = Math.hypot(this.fieldDirX, this.fieldDirY);
      if (mag > 0.01) {
        const speed = (FIELDER_SPEED * dtMs) / 1000;
        this.outfielder = {
          x: clamp(this.outfielder.x + (this.fieldDirX / mag) * speed, -42, 42),
          y: clamp(this.outfielder.y + (this.fieldDirY / mag) * speed, 1, 60)
        };
      }
    }
  }

  /** Where a fielder should run to right now (the visible landing spot while the
   *  ball is airborne, the rolling ball once it's down), or null if there's no
   *  catchable live ball. `landed` lets the bot apply a big read-error on its jump
   *  but home in on the actual roller once the ball is down. */
  fielderAimPoint(): { x: number; y: number; landed: boolean } | null {
    if (!this.live || this.live.resolved) return null;
    const s = battedBallAt(this.live.battedBall, this.live.liveMs);
    // Airborne → run to the landing spot (the visible shadow). Once down → run to
    // where the ball will REST (intercept the roll-out) instead of chasing it.
    const p = s.landed ? ballRestPoint(this.live.battedBall) : this.live.battedBall.landing;
    return { x: p.x, y: p.y, landed: s.landed };
  }

  /** The steered outfielder's position (for the bot to aim its WASD inputs). */
  get outfielderPos(): Vec2 {
    return { ...this.outfielder };
  }
  /** True while the outfielder is mid-dive — the single source for the render flag. */
  get isDiving(): boolean {
    return this.diveMs > 0;
  }
  /** True when a dive can be triggered right now: a live ball is in play, we're not
   *  already diving, and the live-ball recharge has elapsed. */
  get canDive(): boolean {
    return !!this.live && !this.live.resolved && this.diveMs <= 0 && this.diveCooldownMs <= 0;
  }

  /** The pitcher now ALWAYS creeps SLOWLY toward the live ball (feedback #24) — he
   *  covers ground instead of camping the bag, but at PITCHER_SPEED he rarely robs an
   *  out, and a PITCHER_RANGE leash from 2nd keeps the slow creep off the warning
   *  track. Anything hit hard to the corners/lines still beats him to the outfielder. */
  private movePitcher(dtMs: number, ballPos: Vec2): void {
    const speed = (PITCHER_SPEED * dtMs) / 1000;
    const target = ballPos; // always head toward the ball, however slowly
    const to = sub(target, this.pitcherPos);
    const d = len(to);
    if (d <= 0.001) return;
    let next = d <= speed ? { ...target } : add(this.pitcherPos, scale(normalizeVec(to), speed));
    const fromMound = sub(next, PITCHER_POS);
    if (len(fromMound) > PITCHER_RANGE) next = add(PITCHER_POS, scale(normalizeVec(fromMound), PITCHER_RANGE));
    this.pitcherPos = next;
  }

  // --- main loop -----------------------------------------------------------

  step(dtMs: number): void {
    if (this.diveCooldownMs > 0) this.diveCooldownMs = Math.max(0, this.diveCooldownMs - dtMs); // 2s dive recharge (all phases)
    switch (this.state.phase) {
      case "windup":
        this.moveOutfielder(dtMs); // pre-position your outfielder while you pitch
        if (this.windupHoldMs > 0) {
          // Post-call buffer: hold the result + radar on screen, no pitch yet, and
          // freeze the AFK timer so the breather doesn't burn the idle countdown.
          this.windupHoldMs -= dtMs;
          break;
        }
        this.timer -= dtMs;
        if (this.timer <= 0) {
          this.setPitchAim(0, 0, "fastball");
          this.throwPitch(0.7);
        }
        break;
      case "pitch":
        this.moveOutfielder(dtMs);
        if (!this.pitch) break;
        this.pitchMs += dtMs;
        if (!this.resolvingPitch && this.pitchMs >= this.pitch.flightMs + SWING_GRACE_MS) this.takePitch();
        break;
      case "inPlay":
        this.stepInPlay(dtMs);
        break;
      case "betweenPlays":
        if (this.live) this.advanceRunnerAnim(dtMs); // let runners finish to their bases
        this.timer -= dtMs;
        if (this.timer <= 0) this.afterPlay();
        break;
      case "inningBreak":
        this.timer -= dtMs;
        if (this.timer <= 0) this.startAtBat();
        break;
      default:
        break;
    }
  }

  private stepInPlay(dtMs: number): void {
    const live = this.live;
    if (!live || live.resolved) return;
    const bb = live.battedBall;
    live.liveMs += dtMs;

    if (!live.foul) this.advanceRunnerAnim(dtMs);

    const sample = battedBallAt(bb, live.liveMs);
    // Defenders: the outfielder is steered by the human (WASD/dive) or the bot —
    // no auto-pursue. The pitcher still chases slowly near the mound (his design).
    this.moveOutfielder(dtMs);
    this.movePitcher(dtMs, sample.pos);

    if (bb.isHomeRun) {
      if (live.liveMs >= bb.hangMs * 0.5) live.gone = true;
      if (live.liveMs >= Math.min(bb.hangMs, 850)) this.resolveHomeRun();
      return;
    }

    if (!live.landed && sample.landed) {
      live.landed = true;
      this.emit({ kind: "battedLanded", x: sample.pos.x, y: sample.pos.y });
    }

    // CATCH (fly-out): a defender must be AT the catch point with the ball LOW
    // (descending into the glove) AND STILL IN THE AIR — a ball that has BOUNCED
    // can never be a fly-out (it's a hit; player feedback). Outfielder catches at
    // the landing spot; the pitcher catches a comebacker right at himself.
    if (!sample.landed && sample.height <= CATCH_HEIGHT_MAX) {
      const ofAtLanding = dist(this.outfielder, bb.landing) <= CATCH_RADIUS;
      const pAtBall = dist(this.pitcherPos, sample.pos) <= PITCHER_REACH;
      if (ofAtLanding || pAtBall) {
        this.resolveCatch(live.foul);
        return;
      }
    }

    // A FOUL fly that isn't caught is just a foul (strike); runners never moved.
    if (live.foul) {
      if ((sample.landed && live.liveMs > bb.hangMs + CATCH_WINDOW_MS) || live.liveMs >= MAX_LIVE_MS) {
        this.resolveFoulBall();
      }
      return;
    }

    // SECURE (a hit): once the ball is rolling, a defender picking it up ends the
    // live window — longer live ⇒ more bases. Either defender can secure it.
    if (sample.landed) {
      if (len(sub(this.outfielder, sample.pos)) <= SECURE_RADIUS) {
        if (live.reachedAt === null) live.reachedAt = live.liveMs;
        if (live.liveMs >= live.reachedAt + SECURE_TIME_MS) return this.resolveSecure(live.liveMs);
      } else {
        live.reachedAt = null;
      }
      if (dist(this.pitcherPos, sample.pos) <= PITCHER_REACH) {
        if (live.pitcherReachedAt === null) live.pitcherReachedAt = live.liveMs;
        if (live.liveMs >= live.pitcherReachedAt + SECURE_TIME_MS) return this.resolveSecure(live.liveMs);
      } else {
        live.pitcherReachedAt = null;
      }
    }

    // Inside-the-park HR: the batter-runner rounded all 4 bags before the defense
    // got the loose ball — resolve the instant they cross the plate.
    if (live.runners[0] && live.runners[0].s >= 4 * BASE_DISTANCE) return this.resolveSecure(live.liveMs);
    if (live.liveMs >= MAX_LIVE_MS) this.resolveSecure(live.liveMs);
  }

  // --- runner animation ----------------------------------------------------

  private makeRunners(): RunnerState[] {
    const out: RunnerState[] = [{ s: 0, destS: null }]; // batter from home
    for (let b = 1; b <= 3; b += 1) if (this.state.bases[b - 1]) out.push({ s: b * BASE_DISTANCE, destS: null });
    return out;
  }

  private advanceRunnerAnim(dtMs: number): void {
    if (!this.live) return;
    const step = (RUNNER_SPEED * dtMs) / 1000;
    for (const r of this.live.runners) {
      if (r.destS === null) r.s += step;
      else if (r.s < r.destS) r.s = Math.min(r.destS, r.s + step);
    }
  }

  private settleRunners(batterBases: number, caught: boolean): void {
    if (!this.live) return;
    // batter is runner[0]; existing runners follow. On a catch the batter is out
    // and runners hold; otherwise everyone advances batterBases.
    this.live.runners.forEach((r, i) => {
      const startBase = i === 0 ? 0 : Math.round(r.s / BASE_DISTANCE);
      if (caught && i === 0) {
        r.destS = r.s; // batter out — stop in place (will be hidden after the beat)
        return;
      }
      const adv = caught ? 0 : batterBases;
      r.destS = (startBase + adv) * BASE_DISTANCE; // may exceed home (scored)
    });
  }

  // --- play resolution -----------------------------------------------------

  private resolveHomeRun(): void {
    const live = this.live!;
    live.resolved = true;
    const result = scoreOutcome(live.battedBall, { caught: false, secureMs: 0 }, this.state.bases);
    const distanceFt = Math.round(live.battedBall.distance * FT_PER_M);
    this.emit({ kind: "homeRun", runs: result.runsScored, distanceFt });
    this.bankRuns(result.runsScored);
    this.state.bases = result.basesAfter;
    this.state.lastResult = `Home Run! — ${distanceFt} ft`;
    this.settleRunners(4, false);
    if (this.maybeWalkOff()) return;
    this.endPlateAppearance();
  }

  private resolveCatch(foul = false): void {
    const live = this.live!;
    live.resolved = true;
    this.emit({ kind: "secured" });
    this.emit({ kind: "flyOut", seat: this.state.battingSeat });
    this.state.outs += 1;
    this.state.lastResult = foul ? "Foul Out" : "Fly Out";
    this.settleRunners(0, true);
    this.endPlateAppearance();
  }

  /** A foul fly nobody caught: a foul (strike unless it'd be strike 3); runners
   *  hold (they never advanced), and it's back to the next pitch. */
  private resolveFoulBall(): void {
    this.live!.resolved = true;
    this.live = null;
    this.onFoul();
  }

  private resolveSecure(secureMs: number): void {
    const live = this.live!;
    live.resolved = true;
    this.emit({ kind: "secured" });
    const result = scoreOutcome(live.battedBall, { caught: false, secureMs }, this.state.bases);
    this.bankRuns(result.runsScored);
    this.state.bases = result.basesAfter;
    if (result.hitKind === "homeRun") {
      // INSIDE-THE-PARK HR — the runner circled all 4 bags before the defense
      // corralled a loose ball (bases come from runner physics now).
      const distanceFt = Math.round(live.battedBall.distance * FT_PER_M);
      this.emit({ kind: "homeRun", runs: result.runsScored, distanceFt });
      this.state.lastResult = "Inside-the-park HR!";
    } else {
      this.emit({ kind: "hit", hitKind: result.hitKind, bases: result.batterBases, runs: result.runsScored });
      this.state.lastResult = HIT_LABEL[result.hitKind];
    }
    this.settleRunners(result.batterBases, false);
    if (this.maybeWalkOff()) return;
    this.endPlateAppearance();
  }

  // --- count outcomes ------------------------------------------------------

  private onStrike(): void {
    this.state.strikes += 1;
    if (this.state.strikes >= STRIKES_PER_OUT) {
      this.state.outs += 1;
      this.emit({ kind: "strikeout", seat: this.state.battingSeat });
      this.state.lastResult = "Strikeout";
      this.endPlateAppearance();
    } else {
      this.state.lastResult = `Strike ${this.state.strikes}`;
      this.nextPitch();
    }
  }

  private onFoul(): void {
    if (this.state.strikes < STRIKES_PER_OUT - 1) this.state.strikes += 1;
    this.state.lastResult = "Foul";
    this.nextPitch();
  }

  private onBall(): void {
    this.state.balls += 1;
    if (this.state.balls >= BALLS_PER_WALK) {
      const { basesAfter, runs } = applyWalk(this.state.bases);
      this.state.bases = basesAfter;
      this.bankRuns(runs);
      this.emit({ kind: "walk" });
      this.state.lastResult = "Walk";
      if (this.maybeWalkOff()) return;
      this.endPlateAppearance();
    } else {
      this.state.lastResult = `Ball ${this.state.balls}`;
      this.nextPitch();
    }
  }

  // --- transitions ---------------------------------------------------------

  private bankRuns(runs: number): void {
    if (runs <= 0) return;
    this.state.score[this.state.battingSeat] += runs;
    for (let i = 0; i < runs; i += 1) {
      this.emit({ kind: "run", scoringSeat: this.state.battingSeat, total: this.state.score[this.state.battingSeat] });
    }
  }

  private nextPitch(): void {
    this.pitch = null;
    this.pitchMs = 0;
    this.resolvingPitch = false;
    this.state.phase = "windup";
    this.timer = WINDUP_TIMEOUT_MS;
    this.windupHoldMs = PITCH_BUFFER_MS; // breather between calls (feedback #21)
  }

  private startAtBat(): void {
    this.state.battingSeat = this.state.half === "top" ? 0 : 1;
    this.state.balls = 0;
    this.state.strikes = 0;
    this.pitch = null;
    this.pitchMs = 0;
    this.resolvingPitch = false;
    this.lastPitchMph = null; // fresh batter — no prior pitch to linger
    this.windupHoldMs = 0; // the between-plays pause already gave the beat
    this.live = null;
    this.state.phase = "windup";
    this.timer = WINDUP_TIMEOUT_MS;
  }

  private endPlateAppearance(): void {
    this.pitch = null;
    this.state.phase = "betweenPlays";
    this.timer = BETWEEN_PLAYS_MS;
  }

  private afterPlay(): void {
    this.live = null;
    if (this.state.outs >= OUTS_PER_HALF) this.endHalf();
    else this.startAtBat();
  }

  private endHalf(): void {
    const endedHalf = this.state.half;
    const endedInning = this.state.inning;
    const reg = this.state.innings;
    const [away, home] = this.state.score;

    if (endedHalf === "top") {
      if (endedInning >= reg && home > away) {
        this.gameOver(1);
        return;
      }
    } else if (endedInning >= reg && away !== home) {
      this.gameOver(away > home ? 0 : 1);
      return;
    }

    this.state.outs = 0;
    this.state.balls = 0;
    this.state.strikes = 0;
    this.state.bases = [false, false, false];
    this.outfielder = { ...FIELDER_HOME }; // new defense takes the field
    if (endedHalf === "top") {
      this.state.half = "bottom";
    } else {
      this.state.half = "top";
      this.state.inning += 1;
      this.emit({ kind: "inningChange", inning: this.state.inning });
    }
    this.state.battingSeat = this.state.half === "top" ? 0 : 1;
    this.emit({ kind: "sideChange", battingSeat: this.state.battingSeat, half: this.state.half, inning: this.state.inning });
    this.state.phase = "inningBreak";
    this.timer = INNING_BREAK_MS;
  }

  private maybeWalkOff(): boolean {
    const s = this.state;
    if (s.half === "bottom" && s.inning >= s.innings && s.score[1] > s.score[0]) {
      this.state.lastResult = "Walk-off!";
      this.gameOver(1);
      return true;
    }
    return false;
  }

  private gameOver(winner: Seat): void {
    this.state.phase = "gameOver";
    this.state.gameOverWinner = winner;
    this.live = null;
    this.pitch = null;
    this.emit({ kind: "gameOver", winner });
  }

  // --- events + view -------------------------------------------------------

  private emit(e: SimEvent): void {
    this.events.push(e);
  }
  drainEvents(): SimEvent[] {
    if (this.events.length === 0) return [];
    const out = this.events;
    this.events = [];
    return out;
  }
  private nextSeed(): number {
    return hashSeed(this.baseSeed, this.seedCounter++);
  }

  view(): GameView {
    const s = this.state;

    let pitchView: GameView["pitch"] = null;
    if (s.phase === "pitch" && this.pitch) {
      const p = pitchAt(this.pitch, this.pitchMs);
      pitchView = {
        type: this.pitch.type,
        bx: p.x,
        by: p.y,
        u: p.u,
        t: this.pitchMs,
        flightMs: this.pitch.flightMs,
        armFast: this.pitch.armFast,
        inZone: this.pitch.inZone,
        mph: instantPitchMph(this.pitch, this.pitchMs),
        peakMph: this.pitch.peakMph
      };
    }

    let liveView: GameView["live"] = null;
    if (this.live) {
      const bb = this.live.battedBall;
      const sample = battedBallAt(bb, this.live.liveMs);
      liveView = {
        bx: sample.pos.x,
        by: sample.pos.y,
        bh: sample.height,
        fx: this.outfielder.x,
        fy: this.outfielder.y,
        lx: bb.landing.x,
        ly: bb.landing.y,
        landed: sample.landed,
        secured: this.live.resolved,
        gone: this.live.gone,
        foul: this.live.foul,
        diving: this.isDiving,
        diveReady: this.canDive,
        runners: this.live.runners.filter((r) => r.s < LOOP - 0.01).map((r) => pathAt(r.s))
      };
    }

    return {
      phase: s.phase,
      inning: s.inning,
      half: s.half,
      outs: s.outs,
      balls: s.balls,
      strikes: s.strikes,
      bases: [...s.bases] as Bases,
      scoreAway: s.score[0],
      scoreHome: s.score[1],
      battingSeat: s.battingSeat,
      innings: s.innings,
      pitch: pitchView,
      live: liveView,
      fielderPos: { x: this.outfielder.x, y: this.outfielder.y },
      pitcherPos: { x: this.pitcherPos.x, y: this.pitcherPos.y },
      gameOverWinner: s.gameOverWinner,
      lastResult: s.lastResult,
      lastPitchMph: this.lastPitchMph
    };
  }
}

/** NaN-safe numeric coercion for untrusted wire input (mirrors the server's old
 *  `num`); the sim methods clamp the value ranges. */
const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const HIT_LABEL: Record<string, string> = {
  single: "Single",
  double: "Double",
  triple: "Triple",
  homeRun: "Home Run!",
  out: "Out"
};

export { FENCE_DISTANCE, advanceRunners };

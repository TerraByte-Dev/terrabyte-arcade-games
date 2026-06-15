/**
 * TennisSim — the authoritative, pure, headless Tennis state machine (implements
 * the Sport-seam `Sim`). Top-down Wii-Tennis for 2 SIDES of 1–2 players (1v1 in
 * M1; doubles in M1.5). The skill model mirrors Baseball's read→place→time:
 *   - AIM (mouse) sets WHERE the ball lands (it launches to land at your target),
 *   - CONTACT quality (how centered the ball is in your reach) sets PACE + error,
 *   - SWING TYPE sets SPIN + risk (LMB normal · RMB power/flat/risky · Shift slice).
 * Scoring is table-tennis: rally-point, first to `setting`, win by 2; the serve
 * rotates every 2 points (every point once both reach deuce).
 *
 * FSM: warmup → serve (held ball, server commits) → rally (ball live, players
 * move + return) → pointBreak → next serve / gameOver. Pure — ZERO Phaser/DOM.
 */

import { clamp, clamp01, mulberry32, type Rng } from "../../sim/math";
import type { AiDifficulty } from "../../sim/constants";
import type {
  GameEventData,
  GameEventKind,
  GameInput,
  SportView,
  TennisPhase,
  TennisPlayerView,
  TennisSwing,
  TennisView
} from "../../../shared/protocol";
import type { Sim, SimEventLike } from "../types";
import { advanceBall, launchBall, predictBounce, predictNetCrossing, type BallState } from "./ball";
import * as C from "./constants";

type Side = 0 | 1;

interface PlayerState {
  seat: number;
  side: Side;
  x: number;
  y: number;
  moveX: number;
  moveY: number;
  freshMs: number;
  aimX: number;
  aimY: number;
  swingAnim: number;
  /** The side you're PREPPED to swing on: the world-x sign of the way you last moved
   *  (−1 left, +1 right; persists when standing still). A swing only gets full reach
   *  when the ball is on this side — else WRONG_SIDE_REACH (feedback #27). 0 = neutral
   *  (before your first move → full reach, no early punish). */
  faceX: number;
}

interface BallMeta {
  lastHitterSide: Side;
  lastHitterSeat: number;
  bounces: number;
  isServe: boolean;
  serveValidated: boolean;
  landingX: number;
  landingY: number;
}

const otherSide = (s: Side): Side => (s === 0 ? 1 : 0);
/** Court direction of a side: near (0) is −y, far (1) is +y. */
const sideSign = (s: Side): number => (s === 0 ? -1 : 1);

export class TennisSim implements Sim {
  private phase: TennisPhase = "warmup";
  private score: [number, number] = [0, 0];
  private setting: number;
  private rng: Rng;

  private players: PlayerState[];
  private ball: BallState | null = null;
  private meta: BallMeta | null = null;
  private readonly halfWidth: number;
  // NB: AI difficulty lives in the bot, not the sim — the sim is difficulty-agnostic.

  private serverIndex: Side = 0;
  private serverSeat = 0;
  private serveSide: "deuce" | "ad" = "deuce";
  private serveAttempt: 1 | 2 = 1;

  private pointWinner: Side | null = null;
  private gameOverWinner: Side | null = null;
  private lastResult = "";

  private timer = 0; // phase timer (pointBreak)
  private serveTimer = 0; // auto-serve timeout
  private events: { kind: GameEventKind; data?: GameEventData }[] = [];

  constructor(opts: { setting?: number; difficulty?: AiDifficulty; seed?: number; players?: number } = {}) {
    this.setting = opts.setting ?? C.POINTS_DEFAULT;
    this.rng = mulberry32((opts.seed ?? 0x7e1) >>> 0);
    const n = Math.max(2, opts.players ?? 2);
    this.halfWidth = n > 2 ? C.COURT_HALF_WIDTH_DOUBLES : C.COURT_HALF_WIDTH_SINGLES;
    this.players = Array.from({ length: n }, (_, seat) => this.freshPlayer(seat, (seat % 2) as Side));
  }

  private freshPlayer(seat: number, side: Side): PlayerState {
    const sgn = sideSign(side);
    return {
      seat,
      side,
      x: 0,
      y: sgn * (C.COURT_HALF_LEN - C.READY_INSET),
      moveX: 0,
      moveY: 0,
      freshMs: 0,
      aimX: 0,
      aimY: -sgn * C.SERVICE_LEN,
      swingAnim: 0,
      faceX: 0
    };
  }

  // --- Sim interface -------------------------------------------------------

  setConfig(cfg: { setting?: number; difficulty?: AiDifficulty }): void {
    if (cfg.setting != null && this.phase === "warmup") this.setting = cfg.setting;
    // difficulty is the bot's concern (the sim is difficulty-agnostic) — ignored here.
  }

  start(): void {
    this.score = [0, 0];
    this.gameOverWinner = null;
    this.pointWinner = null;
    this.emit("playBall");
    this.startPoint();
  }

  get isGameOver(): boolean {
    return this.phase === "gameOver";
  }
  get winner(): number | null {
    return this.gameOverWinner;
  }

  drainEvents(): SimEventLike[] {
    if (this.events.length === 0) return [];
    const out = this.events;
    this.events = [];
    return out;
  }

  applyInput(seat: number, input: GameInput): void {
    if (input.g !== "tennis") return;
    const p = this.players[seat];
    if (!p) return;
    switch (input.t) {
      case "move":
        p.moveX = clamp(num(input.dirX), -1, 1);
        p.moveY = clamp(num(input.dirY), -1, 1);
        if (Math.abs(p.moveX) > 0.01 || Math.abs(p.moveY) > 0.01) p.freshMs = C.MOVE_INPUT_FRESH_MS;
        // Remember which side you're prepping on (the way you last moved L/R); a
        // purely vertical move leaves the prep where it was (feedback #27).
        if (Math.abs(p.moveX) > 0.2) p.faceX = Math.sign(p.moveX);
        break;
      case "aim":
        this.setAim(p, num(input.targetX), num(input.targetY));
        break;
      case "swing":
        this.onSwing(seat, input.swingType, input.accuracy);
        break;
    }
  }

  // --- inputs --------------------------------------------------------------

  private setAim(p: PlayerState, tx: number, ty: number): void {
    // Literal aim — the ball goes where you point, even out of bounds / the wrong way.
    // Only a generous sanity clamp so the physics stays well-behaved.
    p.aimX = clamp(tx, -this.halfWidth * 2.2, this.halfWidth * 2.2);
    p.aimY = clamp(ty, -C.COURT_HALF_LEN * 1.4, C.COURT_HALF_LEN * 1.4);
  }

  private onSwing(seat: number, swingType: TennisSwing, accuracy?: number): void {
    const p = this.players[seat];
    p.swingAnim = 220;
    if (this.phase === "serve" && seat === this.serverSeat) {
      this.doServe(p, swingType, clamp01(accuracy ?? 0.8));
    } else if (this.phase === "rally" && this.ball && this.meta) {
      this.attemptHit(p, swingType);
    }
  }

  private doServe(server: PlayerState, swingType: TennisSwing, accuracy: number): void {
    const contact = { x: server.x, y: server.y, z: C.SERVE_HEIGHT };
    const scatter = C.SERVE_AIM_ERROR * (1 - accuracy);
    const tx = clamp(server.aimX + jit(this.rng, scatter), -this.halfWidth * 2.2, this.halfWidth * 2.2);
    const ty = clamp(server.aimY + jit(this.rng, scatter), -C.COURT_HALF_LEN * 1.4, C.COURT_HALF_LEN * 1.4);
    const speed = C.SERVE_SPEED[swingType] * (0.8 + 0.35 * accuracy);
    const spinTop = C.SWING_SPIN_TOP[swingType];
    const spinSide = clamp((tx - contact.x) * C.SIDESPIN_FROM_AIM, -C.SIDESPIN_MAX, C.SIDESPIN_MAX);
    this.ball = launchBall(contact, { x: tx, y: ty }, speed, spinTop, spinSide);
    this.meta = { lastHitterSide: server.side, lastHitterSeat: server.seat, bounces: 0, isServe: true, serveValidated: false, landingX: tx, landingY: ty };
    this.phase = "rally";
    this.emit("serveHit", { seat: server.seat });
  }

  private attemptHit(p: PlayerState, swingType: TennisSwing): void {
    const ball = this.ball!;
    const meta = this.meta!;
    // Can't hit your own shot, can't volley a serve in flight, can't reach it / too high.
    if (p.side === meta.lastHitterSide || meta.isServe) return;
    // Directional prep (feedback #27): full reach only when the ball is on the side you
    // last moved toward; on the WRONG side you can only stab a ball right on top of you.
    // (World-space sign comparison, so it's correct under the per-client camera flip.)
    const ballSide = Math.sign(ball.x - p.x);
    const prepped = p.faceX === 0 || ballSide === 0 || ballSide === p.faceX;
    const reach = prepped ? C.PLAYER_REACH : C.WRONG_SIDE_REACH;
    const gap = Math.hypot(p.x - ball.x, p.y - ball.y);
    if (gap > reach || ball.z > C.HIT_HEIGHT_MAX) return; // whiff (anim only)

    const quality = clamp01(1 - Math.max(0, gap - C.PERFECT_GAP) / Math.max(0.1, reach - C.PERFECT_GAP));
    const contact = { x: ball.x, y: ball.y, z: Math.max(0.06, ball.z) };
    const scatter = C.AIM_ERROR_MAX * (1 - quality);
    // The ball goes to your literal aim (+ a contact-quality scatter). Aim out of bounds
    // or the wrong way and it really goes there — and you lose the point.
    const tx = clamp(p.aimX + jit(this.rng, scatter), -this.halfWidth * 2.2, this.halfWidth * 2.2);
    const ty = clamp(p.aimY + jit(this.rng, scatter), -C.COURT_HALF_LEN * 1.4, C.COURT_HALF_LEN * 1.4);
    const speed = C.SWING_SPEED[swingType] * (1 - C.SPEED_QUALITY_GAIN * (1 - quality));
    const spinTop = C.SWING_SPIN_TOP[swingType];
    const spinSide = clamp((tx - contact.x) * C.SIDESPIN_FROM_AIM, -C.SIDESPIN_MAX, C.SIDESPIN_MAX);
    this.ball = launchBall(contact, { x: tx, y: ty }, speed, spinTop, spinSide);
    this.meta = { lastHitterSide: p.side, lastHitterSeat: p.seat, bounces: 0, isServe: false, serveValidated: false, landingX: tx, landingY: ty };
    this.emit("ballHit", { seat: p.seat, x: contact.x, y: contact.y });
  }

  // --- main loop -----------------------------------------------------------

  step(dtMs: number): void {
    for (const p of this.players) p.swingAnim = Math.max(0, p.swingAnim - dtMs);

    switch (this.phase) {
      case "serve":
        this.movePlayers(dtMs);
        this.serveTimer -= dtMs;
        if (this.serveTimer <= 0) this.doServe(this.players[this.serverSeat], "normal", 0.7); // auto-serve a stalling server
        break;
      case "rally":
        this.movePlayers(dtMs);
        this.stepBall(dtMs);
        break;
      case "pointBreak":
        this.movePlayers(dtMs);
        this.timer -= dtMs;
        if (this.timer <= 0) {
          if (this.gameOverWinner != null) this.phase = "gameOver";
          else this.startPoint();
        }
        break;
      default:
        break;
    }
  }

  private stepBall(dtMs: number): void {
    if (!this.ball || !this.meta) return;
    const ev = advanceBall(this.ball, dtMs);
    if (ev.crossedNet && Math.abs(ev.netX) <= this.halfWidth + 0.3 && ev.netZ <= C.NET_HEIGHT) {
      this.handleFault("Into the net");
      return;
    }
    if (ev.bounced) this.handleBounce(ev.bounceX, ev.bounceY);
  }

  private handleBounce(bx: number, by: number): void {
    const meta = this.meta!;
    meta.bounces += 1;
    const bounceSide: Side = by < 0 ? 0 : 1;
    const inCourt = Math.abs(bx) <= this.halfWidth && Math.abs(by) <= C.COURT_HALF_LEN;

    if (meta.bounces === 1) {
      if (bounceSide === meta.lastHitterSide) {
        // landed on the hitter's own side — didn't make it over
        this.handleFault(meta.isServe ? "Fault" : "Into the net");
        return;
      }
      if (!inCourt) {
        this.handleFault("Out");
        return;
      }
      // good first bounce on the receiver's side
      this.emit("ballBounce", { x: bx, y: by });
      if (meta.isServe) {
        meta.isServe = false; // a validated serve is now a live rally ball
        meta.serveValidated = true;
      }
      return;
    }
    // second bounce → the receiving side failed to return → the hitter wins the point
    this.resolvePoint(meta.lastHitterSide, "Winner");
  }

  private handleFault(reason: string): void {
    const meta = this.meta!;
    if (meta.isServe) {
      if (this.serveAttempt === 1) {
        this.serveAttempt = 2;
        this.lastResult = "Fault";
        this.emit("faultCall", { seat: this.serverSeat });
        this.reServe();
      } else {
        this.resolvePoint(otherSide(meta.lastHitterSide), "Double Fault");
      }
      return;
    }
    this.resolvePoint(otherSide(meta.lastHitterSide), reason);
  }

  private resolvePoint(winnerSide: Side, reason: string): void {
    this.score[winnerSide] += 1;
    this.pointWinner = winnerSide;
    this.lastResult = reason;
    this.ball = null;
    this.meta = null;
    this.emit("pointWon", { seat: winnerSide, winner: winnerSide });
    const loser = otherSide(winnerSide);
    if (this.score[winnerSide] >= this.setting && this.score[winnerSide] - this.score[loser] >= C.WIN_BY) {
      this.gameOverWinner = winnerSide;
      this.lastResult = "Game!";
      this.emit("gameOver", { winner: winnerSide });
    }
    this.phase = "pointBreak";
    this.timer = C.POINT_BREAK_MS;
  }

  // --- serve setup ---------------------------------------------------------

  private startPoint(): void {
    const total = this.score[0] + this.score[1];
    const deuce = this.score[0] >= this.setting - 1 && this.score[1] >= this.setting - 1;
    const rotations = deuce ? total : Math.floor(total / C.SERVE_ROTATE);
    this.serverIndex = (rotations % 2) as Side;
    const sideSeats = this.players.filter((p) => p.side === this.serverIndex).map((p) => p.seat);
    this.serverSeat = sideSeats[Math.floor(rotations / 2) % sideSeats.length] ?? sideSeats[0] ?? this.serverIndex;
    this.serveSide = this.score[this.serverIndex] % 2 === 0 ? "deuce" : "ad";
    this.serveAttempt = 1;
    this.pointWinner = null;
    this.positionForServe();
    this.placeHeldBall();
    this.phase = "serve";
    this.serveTimer = C.SERVE_WAIT_MS;
  }

  private positionForServe(): void {
    const sgn = sideSign(this.serverIndex);
    const corner = this.halfWidth * 0.5;
    const rightSign = this.serverIndex === 0 ? 1 : -1; // "deuce court" is the server's right
    const placed: [number, number] = [0, 0]; // non-server players already placed per side
    for (const p of this.players) {
      if (p.seat === this.serverSeat) {
        p.x = (this.serveSide === "deuce" ? rightSign : -rightSign) * corner;
        p.y = sgn * (C.COURT_HALF_LEN - C.SERVE_BASELINE_INSET);
        // default serve aim: cross-court into the opponent's service area
        const oppSgn = -sgn;
        p.aimX = -(p.x >= 0 ? 1 : -1) * this.halfWidth * 0.45;
        p.aimY = oppSgn * C.SERVICE_LEN * 0.75;
      } else {
        // Spread same-side players so doubles partners don't stack at one ready spot:
        // 1 per side → center; 2 → opposite half-court thirds.
        const sideTotal = this.players.filter((q) => q.side === p.side).length;
        const idx = placed[p.side];
        placed[p.side] += 1;
        p.x = sideTotal > 1 ? (idx === 0 ? -1 : 1) * this.halfWidth * 0.55 : 0;
        p.y = sideSign(p.side) * (C.COURT_HALF_LEN - C.READY_INSET);
      }
    }
  }

  private placeHeldBall(): void {
    const s = this.players[this.serverSeat];
    this.ball = { x: s.x, y: s.y, z: C.SERVE_HEIGHT, vx: 0, vy: 0, vz: 0, spinTop: 0, spinSide: 0 };
    this.meta = null;
  }

  private reServe(): void {
    this.placeHeldBall();
    this.phase = "serve";
    this.serveTimer = C.SERVE_WAIT_MS;
  }

  // --- movement ------------------------------------------------------------

  private movePlayers(dtMs: number): void {
    const dtSec = dtMs / 1000;
    for (const p of this.players) {
      p.freshMs = Math.max(0, p.freshMs - dtMs);
      if (this.phase === "serve" && p.seat === this.serverSeat) continue; // server stands to serve
      // PURE manual control — NO auto-track. If you don't steer with WASD you stay put
      // (and miss). Fast tempo = positioning is the skill. The bot moves via the same
      // move input, so it's on the exact same footing.
      if (p.freshMs > 0 && (Math.abs(p.moveX) > 0.01 || Math.abs(p.moveY) > 0.01)) {
        const mag = Math.hypot(p.moveX, p.moveY) || 1;
        p.x += (p.moveX / mag) * C.MOVE_SPEED * dtSec;
        p.y += (p.moveY / mag) * C.MOVE_SPEED * dtSec;
      }
      this.clampToSide(p);
    }
  }

  private clampSideY(side: Side, y: number): number {
    return side === 0 ? clamp(y, -(C.COURT_HALF_LEN + 2.5), -0.4) : clamp(y, 0.4, C.COURT_HALF_LEN + 2.5);
  }

  private clampToSide(p: PlayerState): void {
    p.x = clamp(p.x, -this.halfWidth - 2.5, this.halfWidth + 2.5);
    p.y = this.clampSideY(p.side, p.y);
  }

  // --- events + view -------------------------------------------------------

  private emit(kind: GameEventKind, data?: GameEventData): void {
    this.events.push(data ? { kind, data } : { kind });
  }

  view(): SportView {
    const ball = this.ball
      ? { x: this.ball.x, y: this.ball.y, z: this.ball.z, vx: this.ball.vx, vy: this.ball.vy, spin: this.ball.spinSide }
      : null;
    let bounceTarget: { x: number; y: number } | null = null;
    let netClear: boolean | null = null;
    if (this.ball && this.meta && this.ball.z > 0.05) {
      bounceTarget = predictBounce(this.ball) ?? { x: this.meta.landingX, y: this.meta.landingY };
      // Will this shot clear the net where it crosses? null = it won't reach the net
      // (already past it / bounces first) → no net read to show (feedback #28).
      const netZ = predictNetCrossing(this.ball);
      if (netZ != null) netClear = netZ > C.NET_HEIGHT;
    }
    const players: TennisPlayerView[] = this.players.map((p) => ({
      seat: p.seat,
      side: p.side,
      x: p.x,
      y: p.y,
      swing: clamp01(p.swingAnim / 220),
      reach: C.PLAYER_REACH,
      faceX: p.faceX
    }));
    const out: TennisView = {
      phase: this.phase,
      scoreA: this.score[0],
      scoreB: this.score[1],
      setting: this.setting,
      serverSeat: this.serverSeat,
      serveSide: this.serveSide,
      serveAttempt: this.serveAttempt,
      ball,
      bounceTarget,
      netClear,
      players,
      lastResult: this.lastResult,
      pointWinner: this.pointWinner,
      gameOverWinner: this.gameOverWinner,
      court: { halfLen: C.COURT_HALF_LEN, halfWidth: this.halfWidth, serviceLen: C.SERVICE_LEN }
    };
    return out;
  }

  // --- read-only accessors for the fair bot (same module) ------------------

  get phaseName(): TennisPhase {
    return this.phase;
  }
  get liveBall(): BallState | null {
    return this.ball;
  }
  get ballMeta(): { lastHitterSide: Side; isServe: boolean; serveValidated: boolean } | null {
    return this.meta ? { lastHitterSide: this.meta.lastHitterSide, isServe: this.meta.isServe, serveValidated: this.meta.serveValidated } : null;
  }
  get serverSeatId(): number {
    return this.serverSeat;
  }
  get courtHalfWidth(): number {
    return this.halfWidth;
  }
  playerPos(seat: number): { x: number; y: number; side: Side; faceX: number } | null {
    const p = this.players[seat];
    return p ? { x: p.x, y: p.y, side: p.side, faceX: p.faceX } : null;
  }
}

/** Symmetric jitter in [−mag, mag] from the sim rng (deterministic). */
const jit = (rng: Rng, mag: number): number => (rng() * 2 - 1) * mag;

/** NaN-safe coercion for untrusted wire input (the sim clamps ranges). */
const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

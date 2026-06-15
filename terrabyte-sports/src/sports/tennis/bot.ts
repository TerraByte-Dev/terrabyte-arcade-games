/**
 * Fair Tennis AI — drives the TennisSim through the SAME move/aim/swing inputs a
 * human uses (no sim privileges). It's beatable by reaction LATENCY, a positioning
 * ERROR cone (weak bots take bad angles → open court), AIM scatter, and an
 * occasional WHIFF — all scaled by difficulty. It serves, then rallies: anticipate
 * the bounce, slide there (imperfectly), aim at the open court, and swing in reach.
 */

import { clamp, gaussian, mulberry32, type Rng } from "../../sim/math";
import type { AiDifficulty } from "../../sim/constants";
import type { TennisPhase, TennisSwing } from "../../../shared/protocol";
import type { Sim, SportBot } from "../types";
import { predictBounce } from "./ball";
import { TennisSim } from "./sim";
import * as C from "./constants";

type Side = 0 | 1;
const otherSide = (s: Side): Side => (s === 0 ? 1 : 0);
const sideSign = (s: Side): number => (s === 0 ? -1 : 1);

export class TennisBot implements SportBot {
  private rng: Rng;
  private react = 0;
  private served = false;
  private planned = false;
  private aimX = 0;
  private aimY = 0;
  private moveErrX = 0;
  private moveErrY = 0;
  private whiff = false;
  private swingType: TennisSwing = "normal";
  private lastPhase: TennisPhase | "none" = "none";

  constructor(
    private readonly seat: number,
    private difficulty: AiDifficulty,
    seed = 0xb0b
  ) {
    this.rng = mulberry32((seed ^ ((seat + 1) * 0x9e37)) >>> 0);
  }

  setDifficulty(d: AiDifficulty): void {
    this.difficulty = d;
  }

  step(sim: Sim, dtMs: number): void {
    const s = sim as unknown as TennisSim;
    const phase = s.phaseName;
    if (phase !== this.lastPhase) {
      this.react = C.AI_REACT_MS[this.difficulty] * (0.8 + this.rng() * 0.4);
      this.served = false;
      this.planned = false;
      this.lastPhase = phase;
    }
    if (phase === "serve" && s.serverSeatId === this.seat) this.stepServe(s, dtMs);
    else if (phase === "rally") this.stepRally(s, dtMs);
  }

  // --- serving -------------------------------------------------------------

  private stepServe(s: TennisSim, dtMs: number): void {
    if (this.served) return;
    this.react -= dtMs;
    if (this.react > 0) return;
    this.served = true;

    const me = s.playerPos(this.seat);
    if (!me) return;
    const hw = s.courtHalfWidth;
    const oppSgn = -sideSign(me.side);
    const sigma = C.AI_AIM_SIGMA[this.difficulty];
    // Cross-court serve into the opponent's service area, with difficulty scatter.
    const tx = clamp(-(me.x >= 0 ? 1 : -1) * hw * 0.4 + gaussian(this.rng, 0, sigma), -hw, hw);
    const ty = oppSgn * C.SERVICE_LEN * (0.7 + this.rng() * 0.15);
    s.applyInput(this.seat, { g: "tennis", t: "aim", targetX: tx, targetY: ty });
    const accuracy = clamp(C.AI_SERVE_ACCURACY[this.difficulty] + gaussian(this.rng, 0, 0.06), 0.2, 1);
    s.applyInput(this.seat, { g: "tennis", t: "swing", swingType: "normal", accuracy });
  }

  // --- rallying ------------------------------------------------------------

  private stepRally(s: TennisSim, dtMs: number): void {
    const meta = s.ballMeta;
    const ball = s.liveBall;
    const me = s.playerPos(this.seat);
    if (!ball || !me) return;
    const mySide = me.side as Side;

    if (!meta || meta.lastHitterSide === mySide) {
      // I just hit (or no live shot yet) — recover toward coverage (let the sim
      // auto-track me by sending no move), and re-arm for the next incoming ball.
      this.planned = false;
      return;
    }

    // Incoming ball (the opponent hit / is serving). Plan a return once.
    if (!this.planned) {
      this.planReturn(s, mySide);
      this.planned = true;
      this.react = C.AI_REACT_MS[this.difficulty] * (0.7 + this.rng() * 0.5);
    }
    this.react -= dtMs;
    if (this.react > 0) return;

    // Slide toward the predicted bounce (+ a coherent positioning error).
    const pb = predictBounce(ball);
    const tx = (pb ? pb.x : ball.x) + this.moveErrX;
    const ty = (pb ? pb.y : ball.y) + this.moveErrY;
    const dx = tx - me.x;
    const dy = ty - me.y;
    const d = Math.hypot(dx, dy);
    if (d > 0.2) s.applyInput(this.seat, { g: "tennis", t: "move", dirX: dx / d, dirY: dy / d });

    // Aim at the chosen open spot.
    s.applyInput(this.seat, { g: "tennis", t: "aim", targetX: this.aimX, targetY: this.aimY });

    // Swing when the ball is in reach + hittable (and it's a live rally ball, not a
    // serve still in flight). Respect the directional-prep rule (feedback #27): full
    // reach only when the ball is on the side the bot last moved toward, else it must
    // first step toward the ball's side to re-prep (so it doesn't whiff itself).
    const gap = Math.hypot(me.x - ball.x, me.y - ball.y);
    const ballSide = Math.sign(ball.x - me.x);
    const prepped = me.faceX === 0 || ballSide === 0 || ballSide === me.faceX;
    const effReach = prepped ? C.PLAYER_REACH : C.WRONG_SIDE_REACH;
    const hittable = !this.whiff && !meta.isServe && ball.z <= C.HIT_HEIGHT_MAX && ball.z >= 0;
    if (hittable && gap <= effReach * 0.95) {
      s.applyInput(this.seat, { g: "tennis", t: "swing", swingType: this.swingType });
    } else if (hittable && !prepped && gap <= C.PLAYER_REACH * 1.1 && ballSide !== 0) {
      // close but on the wrong side — step toward the ball to get prepped, don't swing yet
      s.applyInput(this.seat, { g: "tennis", t: "move", dirX: ballSide, dirY: 0 });
    }
  }

  private planReturn(s: TennisSim, mySide: Side): void {
    const hw = s.courtHalfWidth;
    const oppSgn = sideSign(otherSide(mySide));
    const sigma = C.AI_AIM_SIGMA[this.difficulty];
    // Aim to an open spot: a corner-ish target with difficulty scatter.
    const corner = (this.rng() < 0.5 ? -1 : 1) * hw * (0.45 + this.rng() * 0.4);
    this.aimX = clamp(corner + gaussian(this.rng, 0, sigma), -hw, hw);
    this.aimY = oppSgn * C.COURT_HALF_LEN * (0.5 + this.rng() * 0.35);
    const moveSigma = C.AI_MOVE_ERR[this.difficulty];
    this.moveErrX = gaussian(this.rng, 0, moveSigma);
    this.moveErrY = gaussian(this.rng, 0, moveSigma * 0.6);
    this.whiff = this.rng() < C.AI_WHIFF[this.difficulty];
    const r = this.rng();
    this.swingType = r < 0.18 ? "power" : r < 0.28 ? "slice" : "normal";
  }
}

/**
 * Fair AI — human-shaped error, never stat inflation. The bot acts through the
 * SAME inputs and judge as a human; it is beatable by reaction LATENCY, a
 * Gaussian ERROR CONE, and — the new part — imperfect pitch READING. A changeup
 * (quick arm, slow ball) fools the bot's timing exactly like it fools a person.
 *
 * As a PITCHER it sequences types (changing speeds) and paints locations with
 * accuracy scaled by difficulty. As a BATTER it reads the pitch (sometimes
 * wrong), places its zone where it thinks the ball goes, picks a swing type, and
 * times the swing. Fielding is automatic, so the bot never fields.
 */

import { clamp, gaussian, mulberry32, type Rng } from "./math";
import {
  AI_AIM_SIGMA,
  AI_DIVE_SKILL,
  AI_FIELD_SIGMA,
  AI_READ_SKILL,
  AI_REACT_MS,
  AI_TIMING_SIGMA_MS,
  PITCH_CONFIG,
  STRIKE_ZONE_HALF,
  type AiDifficulty
} from "./constants";
import type { Phase, PitchType, Seat, SwingType } from "./types";
import type { GameSim } from "./game";

const PITCH_TYPES: PitchType[] = ["fastball", "curve", "slider", "changeup"];
const PITCHER_ACCURACY: Record<AiDifficulty, number> = { easy: 0.52, medium: 0.72, hard: 0.88 };

export class Bot {
  private rng: Rng;
  private lastPhase: Phase | "none" = "none";
  private react = 0;
  private acted = false;
  private lastPitch: PitchType = "fastball";

  // batting plan (decided when the bot first reads the pitch)
  private willSwing = false;
  private swingAtMs = 0;
  private zoneX = 0;
  private zoneY = 0;
  private swingType: SwingType = "normal";
  private misread = false;

  // fielding plan (decided when a ball goes live): a coherent route-error offset
  // (the bot runs to where it THINKS the ball lands) + whether it'll dive this play.
  private fieldErrX = 0;
  private fieldErrY = 0;
  private willDive = false;
  private dove = false;

  constructor(
    private readonly seat: Seat,
    private difficulty: AiDifficulty,
    seed = 0xb07
  ) {
    this.rng = mulberry32((seed ^ (seat + 1) * 0x9e37) >>> 0);
  }

  setDifficulty(d: AiDifficulty): void {
    this.difficulty = d;
  }

  step(sim: GameSim, dtMs: number): void {
    const phase = sim.state.phase;
    if (phase !== this.lastPhase) {
      this.onPhaseChange(sim);
      this.lastPhase = phase;
    }
    if (phase === "windup" && sim.fieldingSeat === this.seat) this.stepPitch(sim, dtMs);
    else if (phase === "pitch" && sim.state.battingSeat === this.seat) this.stepBat(sim, dtMs);
    else if (phase === "inPlay" && sim.fieldingSeat === this.seat) this.stepField(sim, dtMs);
  }

  private onPhaseChange(sim: GameSim): void {
    this.acted = false;
    this.react = AI_REACT_MS[this.difficulty] * (0.8 + this.rng() * 0.4);

    if (sim.state.phase === "pitch") this.planSwing(sim);
    else if (sim.state.phase === "inPlay") this.planField();
  }

  // --- pitching ------------------------------------------------------------

  private stepPitch(sim: GameSim, dtMs: number): void {
    if (this.acted) return;
    if (!sim.windupReady) return; // wait out the post-call buffer (feedback #21)
    this.react -= dtMs;
    if (this.react > 0) return;
    this.acted = true;

    // Sequence: usually change type from the last pitch (mix speeds to disrupt).
    let type = PITCH_TYPES[Math.floor(this.rng() * PITCH_TYPES.length)];
    if (type === this.lastPitch && this.rng() < 0.65) {
      type = PITCH_TYPES[(PITCH_TYPES.indexOf(type) + 1 + Math.floor(this.rng() * 3)) % PITCH_TYPES.length];
    }
    this.lastPitch = type;

    // Paint a corner; with two strikes, chase out of the zone to bait a swing.
    const aggressive = sim.state.strikes >= 2 && this.rng() < 0.5;
    const cornerX = (this.rng() < 0.5 ? -1 : 1) * STRIKE_ZONE_HALF * (aggressive ? 1.25 : 0.75);
    const cornerY = (this.rng() < 0.5 ? -1 : 1) * STRIKE_ZONE_HALF * (aggressive ? 1.1 : 0.65);
    sim.setPitchAim(cornerX, cornerY, type);

    const accuracy = clamp(gaussian(this.rng, PITCHER_ACCURACY[this.difficulty], 0.08), 0.15, 1);
    const fast = this.rng() < 0.5; // mix velocities (LMB-slow vs RMB-fast); moot for the knuckle
    sim.throwPitch(accuracy, fast);
  }

  // --- batting -------------------------------------------------------------

  private planSwing(sim: GameSim): void {
    const pitch = sim.currentPitch;
    if (!pitch) {
      this.willSwing = false;
      return;
    }
    // Reading: a skill check. A miss-read mis-places the zone AND, if the pitch
    // has a quick arm (changeup!), the bot expects fastball timing → swings early.
    this.misread = this.rng() > AI_READ_SKILL[this.difficulty];
    const aimSigma = AI_AIM_SIGMA[this.difficulty] * (this.misread ? 2.4 : 1);

    this.zoneX = pitch.plateX + gaussian(this.rng, 0, aimSigma);
    this.zoneY = pitch.plateY + gaussian(this.rng, 0, aimSigma);

    // Plate discipline: swing at strikes; chase a bit (more on easy / 2 strikes).
    const perceivedStrike = Math.abs(this.zoneX) <= 1.15 && Math.abs(this.zoneY) <= 1.15;
    const chase = (this.difficulty === "easy" ? 0.4 : this.difficulty === "medium" ? 0.28 : 0.16) + (sim.state.strikes >= 2 ? 0.25 : 0);
    this.willSwing = perceivedStrike ? this.rng() < 0.92 : this.rng() < chase;

    // Swing type: protect with two strikes (contact), sit on a hittable pitch (power).
    if (sim.state.strikes >= 2) this.swingType = "contact";
    else if (perceivedStrike && this.rng() < 0.4) this.swingType = "power";
    else this.swingType = "normal";

    // When to pull the trigger — at the PERCEIVED contact time. A mis-read of a
    // quick-arm slow pitch (changeup) makes the bot trigger early.
    const perceivedFlight = this.misread && pitch.armFast ? PITCH_CONFIG.fastball.fastMs : pitch.flightMs;
    this.swingAtMs = perceivedFlight * (0.96 + this.rng() * 0.06);
  }

  private stepBat(sim: GameSim, dtMs: number): void {
    if (this.acted) return;
    this.react -= dtMs;
    if (!this.willSwing) return; // let it pass — the sim auto-takes
    if (sim.pitchElapsedMs < this.swingAtMs) return;
    this.acted = true;

    const pitch = sim.currentPitch;
    const realFlight = pitch ? pitch.flightMs : sim.pitchElapsedMs;
    const timingSigma = AI_TIMING_SIGMA_MS[this.difficulty] * (this.misread ? 1.6 : 1);
    // Honest timing: trigger time vs the REAL contact instant (+ human jitter).
    const timingMs = sim.pitchElapsedMs - realFlight + gaussian(this.rng, 0, timingSigma);

    sim.submitSwing({ zoneX: this.zoneX, zoneY: this.zoneY, swingType: this.swingType, timingMs });
  }

  // --- fielding ------------------------------------------------------------

  /** Decide this play's fielding read: a coherent route-error offset (so a weak
   *  bot takes a bad angle and lets gappers drop) and whether it'll go for a dive. */
  private planField(): void {
    const sigma = AI_FIELD_SIGMA[this.difficulty];
    this.fieldErrX = gaussian(this.rng, 0, sigma);
    this.fieldErrY = gaussian(this.rng, 0, sigma);
    this.willDive = this.rng() < AI_DIVE_SKILL[this.difficulty];
    this.dove = false;
  }

  /** Chase the ball through the SAME inputs a human uses: steer toward the bot's
   *  (mis)read of the landing spot every tick, and — once per play — dive when the
   *  ball is just out of reach. No speed bonus; the handicap is reaction + bad reads. */
  private stepField(sim: GameSim, dtMs: number): void {
    this.react -= dtMs;
    if (this.react > 0) return; // reaction latency before it breaks on the ball
    const aim = sim.fielderAimPoint();
    if (!aim) return;
    const of = sim.outfielderPos;
    // Route error: enough to misjudge the jump (a bad angle on a deep fly = it
    // drops) but tight enough that a REACHABLE fly is converged on at the landing
    // for an in-air catch (since post-bounce catches are gone, the bot has to
    // actually get under it). Once the ball is DOWN it homes in to secure.
    const k = aim.landed ? 0.3 : 0.55;
    // Route to the bot's (mis)read of the ball — a bad angle costs TIME (so gappers
    // become doubles/triples). But the read error must NOT strand the fielder next
    // to a dead ball forever: once it's closing on the ACTUAL ball, drop the error
    // and beeline to grab it (a fielder picks up a ball at its feet). Only a ball it
    // genuinely can't get to in time stays loose for the rare inside-the-park HR.
    const trueGap = Math.hypot(aim.x - of.x, aim.y - of.y);
    const finalApproach = aim.landed && trueGap < 6;
    const tx = finalApproach ? aim.x : aim.x + this.fieldErrX * k;
    const ty = finalApproach ? aim.y : aim.y + this.fieldErrY * k;
    const dx = tx - of.x;
    const dy = ty - of.y;
    const gap = Math.hypot(dx, dy);
    if (gap > 0.001) sim.setFieldDir(dx / gap, dy / gap);
    // A dive only helps to close a "just out of reach" gap — and only once per play.
    if (this.willDive && !this.dove && gap >= 3.5 && gap <= 9) {
      this.dove = true;
      sim.fielderDive();
    }
  }
}

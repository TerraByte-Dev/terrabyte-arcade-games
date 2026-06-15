/**
 * Gauntlet of the Mad Byte — Canvas2D bullet STRESS SCENE (the renderer gate).
 *
 * The spec gates the renderer choice on this: hold 400 live client-side bullets
 * with glow + telegraphs at 60fps in Canvas2D BEFORE building the pattern VM. If
 * it holds, Canvas2D wins and we never reach for pixi. Deliberately
 * SELF-CONTAINED — its own bullet spawner, not the pattern VM — so it validates
 * the renderer independently (the VM is exercised separately by the patterns
 * demo + the headless determinism check).
 *
 * Every bullet obeys the hard rule: speed <= BULLET_MAX_SPEED (= run speed).
 * This is render-only (client), so Math.random for spawn variety is fine — it is
 * NOT the deterministic sim.
 */

import { BULLET_MAX_SPEED } from "../sim/constants";
import { drawGlowBullet } from "./glow";
import {
  aimedDiamond,
  fixedCircle,
  groundHatch,
  laserLine,
  windupFlash
} from "./telegraphs";

interface StressBullet {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  color: string;
}

const BULLET_COLORS = ["#66e0ff", "#ff5bd0", "#ffd23b", "#7dff9e", "#c08bff"];

export class StressScene {
  private bullets: StressBullet[] = [];
  private target = 400;
  private turretAngle = 0;
  private elapsed = 0;

  // Rolling FPS estimate.
  private frameTimes: number[] = [];
  private fps = 60;
  private worstFps = 60;

  setTarget(n: number): void {
    this.target = Math.max(0, n);
  }

  get bulletCount(): number {
    return this.bullets.length;
  }
  get fpsAvg(): number {
    return this.fps;
  }
  get fpsWorst(): number {
    return this.worstFps;
  }

  update(dt: number, w: number, h: number): void {
    this.elapsed += dt;
    this.turretAngle += dt * 1.1;

    // Move + cull.
    const margin = 40;
    const next: StressBullet[] = [];
    for (const b of this.bullets) {
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      if (b.x >= -margin && b.x <= w + margin && b.y >= -margin && b.y <= h + margin) {
        next.push(b);
      }
    }
    this.bullets = next;

    // Top up toward target by firing rings from a few rotating turrets.
    const turrets = [
      { x: w * 0.5, y: h * 0.5 },
      { x: w * 0.22, y: h * 0.3 },
      { x: w * 0.78, y: h * 0.3 }
    ];
    let ti = 0;
    while (this.bullets.length < this.target) {
      const turret = turrets[ti % turrets.length];
      ti += 1;
      const count = 18;
      const phase = this.turretAngle + ti * 0.7;
      const color = BULLET_COLORS[ti % BULLET_COLORS.length];
      const speed = 130 + Math.random() * (BULLET_MAX_SPEED - 130); // <= cap, always
      for (let i = 0; i < count && this.bullets.length < this.target; i += 1) {
        const a = phase + (i / count) * Math.PI * 2;
        this.bullets.push({
          x: turret.x,
          y: turret.y,
          vx: Math.cos(a) * speed,
          vy: Math.sin(a) * speed,
          r: 5,
          color
        });
      }
      if (ti > 200) {
        break; // safety
      }
    }
  }

  /** Call once per rAF with the real frame delta to track FPS honestly. */
  sampleFrame(frameMs: number): void {
    if (frameMs <= 0 || frameMs > 1000) {
      return;
    }
    this.frameTimes.push(frameMs);
    if (this.frameTimes.length > 45) {
      this.frameTimes.shift();
    }
    const avg = this.frameTimes.reduce((s, v) => s + v, 0) / this.frameTimes.length;
    this.fps = 1000 / avg;
    const worst = Math.max(...this.frameTimes);
    this.worstFps = 1000 / worst;
  }

  render(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    // Backdrop.
    ctx.fillStyle = "#05060d";
    ctx.fillRect(0, 0, w, h);

    // --- a sampler of the telegraph grammar (exercises their per-frame cost) ---
    const tp = (Math.sin(this.elapsed * 1.5) + 1) / 2; // 0..1 oscillating progress
    aimedDiamond(ctx, w * 0.5, h * 0.18, this.turretAngle, 26, tp);
    fixedCircle(ctx, w * 0.3, h * 0.7, 70, tp);
    groundHatch(ctx, w * 0.7, h * 0.72, 60, tp);
    laserLine(ctx, w * 0.5, h * 0.5, w * 0.5 + Math.cos(this.turretAngle) * 400, h * 0.5 + Math.sin(this.turretAngle) * 400, tp);
    windupFlash(ctx, w * 0.85, h * 0.2, 44, tp);

    // --- the bullet batch: additive glow, one drawImage per bullet ---
    ctx.globalCompositeOperation = "lighter";
    for (const b of this.bullets) {
      drawGlowBullet(ctx, b.x, b.y, b.color, b.r);
    }
    ctx.globalCompositeOperation = "source-over";

    // --- verdict HUD ---
    const ok = this.fps >= 58 && this.fpsWorst >= 45;
    ctx.fillStyle = "rgba(0,0,0,0.55)";
    ctx.fillRect(10, 10, 268, 92);
    ctx.font = "13px monospace";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillStyle = "#9fb0d0";
    ctx.fillText("STRESS SCENE · Canvas2D", 20, 18);
    ctx.fillStyle = "#e8edf6";
    ctx.fillText(`bullets: ${this.bullets.length}`, 20, 38);
    ctx.fillStyle = ok ? "#7dff9e" : "#ffb454";
    ctx.fillText(`fps avg: ${this.fps.toFixed(0)}   worst: ${this.fpsWorst.toFixed(0)}`, 20, 56);
    ctx.fillStyle = ok ? "#7dff9e" : "#ffb454";
    ctx.fillText(ok ? "VERDICT: Canvas2D holds — ship it" : "VERDICT: chugging — consider pixi", 20, 76);
  }
}

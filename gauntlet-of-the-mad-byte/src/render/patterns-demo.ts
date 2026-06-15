/**
 * Gauntlet of the Mad Byte — pattern-VM demo (the shared module, on screen).
 *
 * Unlike the stress scene (its own self-contained spawner), this drives the
 * renderer from the REAL shared src/sim/patterns module via the deterministic
 * dummy turret. It's the visual proof of the netcode split: the same
 * unfoldPattern()/bulletPosition() the server validates hits against is what
 * paints the bullets here. Integer-tick clock; events unfolded ONCE on arrival
 * (deterministic) then re-positioned each frame.
 */

import { TICK_DT } from "../sim/constants";
import {
  bulletAlive,
  bulletPosition,
  dummyTurretEvents,
  unfoldPattern,
  DEFAULT_BULLET_LIFETIME_TICKS,
  type BulletSpec,
  type PatternEvent
} from "../sim/patterns";
import { drawGlowBullet } from "./glow";

interface ActiveVolley {
  ev: PatternEvent;
  specs: BulletSpec[];
  color: string;
}

const VOLLEY_COLORS: Record<string, string> = {
  radialBurst: "#66e0ff",
  aimedShotgun: "#ffd23b",
  waveSweep: "#ff5bd0"
};

export class PatternsDemo {
  private readonly seed = 0x1234abcd;
  private elapsedTicks = 0; // fractional accumulator
  private lastTick = 0;
  private active: ActiveVolley[] = [];

  get bulletCount(): number {
    return this.live;
  }
  private live = 0;

  private origin(w: number, h: number): { x: number; y: number } {
    return { x: w * 0.5, y: h * 0.28 };
  }

  update(dt: number, w: number, h: number, aimAt?: { x: number; y: number }): void {
    this.elapsedTicks += dt / TICK_DT;
    const tick = Math.floor(this.elapsedTicks);
    if (tick > this.lastTick) {
      const origin = this.origin(w, h);
      const events = dummyTurretEvents(this.lastTick, tick, this.seed, origin, aimAt);
      for (const ev of events) {
        this.active.push({ ev, specs: unfoldPattern(ev), color: VOLLEY_COLORS[ev.type] ?? "#ffffff" });
      }
      this.lastTick = tick;
    }
    // Prune fully-expired volleys.
    this.active = this.active.filter((v) => tick - v.ev.tick0 < DEFAULT_BULLET_LIFETIME_TICKS + 64);
  }

  render(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    ctx.fillStyle = "#05060d";
    ctx.fillRect(0, 0, w, h);

    const tick = this.lastTick;
    let live = 0;
    ctx.globalCompositeOperation = "lighter";
    for (const v of this.active) {
      for (const spec of v.specs) {
        if (!bulletAlive(spec, v.ev.origin, tick, w, h)) {
          continue;
        }
        const p = bulletPosition(spec, v.ev.origin, tick);
        drawGlowBullet(ctx, p.x, p.y, v.color, spec.radius);
        live += 1;
      }
    }
    ctx.globalCompositeOperation = "source-over";
    this.live = live;

    // The turret.
    const o = this.origin(w, h);
    ctx.fillStyle = "#39507a";
    ctx.beginPath();
    ctx.arc(o.x, o.y, 12, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "rgba(0,0,0,0.55)";
    ctx.fillRect(10, 10, 268, 56);
    ctx.font = "13px monospace";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillStyle = "#9fb0d0";
    ctx.fillText("PATTERN VM DEMO · shared module", 20, 18);
    ctx.fillStyle = "#e8edf6";
    ctx.fillText(`live bullets: ${live}   volleys: ${this.active.length}`, 20, 40);
  }
}

/**
 * Necrobyte Rivals — placeholder render primitives.
 *
 * Until real art exists, every tower is a CATEGORY-COLORED TOKEN SHAPE with the
 * tower's glyph letter; creeps are colored dots with an HP pip and a ring on sent
 * troops. These are the design-bible placeholders (triangle/square/diamond/star/
 * circle per category). Swap in sprites later without touching the sim.
 */

import type { DamageType } from "../sim/types";
import type { ShapeToken } from "../sim/content";

export const DMG_COLOR: Record<DamageType, string> = {
  physical: "#d9d2b8",
  pierce: "#f1c40f",
  arcane: "#4dabf7",
  holy: "#ffe066",
  fire: "#ff6b35",
  cold: "#74c0fc",
  lightning: "#b197fc",
  poison: "#82c91e",
  true: "#ffffff"
};

function shapePath(ctx: CanvasRenderingContext2D, shape: ShapeToken, cx: number, cy: number, r: number): void {
  ctx.beginPath();
  switch (shape) {
    case "triangle": {
      for (let i = 0; i < 3; i += 1) {
        const a = -Math.PI / 2 + (i * 2 * Math.PI) / 3;
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r;
        i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      ctx.closePath();
      break;
    }
    case "square":
      ctx.rect(cx - r * 0.86, cy - r * 0.86, r * 1.72, r * 1.72);
      break;
    case "diamond":
      ctx.moveTo(cx, cy - r);
      ctx.lineTo(cx + r, cy);
      ctx.lineTo(cx, cy + r);
      ctx.lineTo(cx - r, cy);
      ctx.closePath();
      break;
    case "star": {
      for (let i = 0; i < 10; i += 1) {
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        const rad = i % 2 === 0 ? r : r * 0.46;
        const x = cx + Math.cos(a) * rad;
        const y = cy + Math.sin(a) * rad;
        i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      ctx.closePath();
      break;
    }
    case "circle":
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      break;
  }
}

/** Draw a category token: filled shape + glyph. `dim` for opponent/disabled. */
export function drawToken(
  ctx: CanvasRenderingContext2D,
  shape: ShapeToken,
  cx: number,
  cy: number,
  r: number,
  color: string,
  glyph: string,
  opts: { dim?: boolean; ring?: boolean; rangeFacing?: number } = {}
): void {
  ctx.save();
  if (opts.dim) ctx.globalAlpha = 0.55;
  shapePath(ctx, shape, cx, cy, r);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = Math.max(1, r * 0.12);
  ctx.strokeStyle = "rgba(0,0,0,0.55)";
  ctx.stroke();
  if (opts.ring) {
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.35, 0, Math.PI * 2);
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = Math.max(1, r * 0.1);
    ctx.stroke();
  }
  // glyph
  ctx.fillStyle = "rgba(8,8,14,0.92)";
  ctx.font = `bold ${Math.round(r * 1.15)}px ui-monospace, monospace`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(glyph, cx, cy + r * 0.04);
  ctx.restore();
}

/** A small HORIZONTAL HP bar just below a unit (scales with its on-screen size, so it stays
 *  readable when you zoom in) + a subtle sent-troop marker. Replaces the old circular HP arc +
 *  identity ring, which crowded the troop art. Bar only shows while damaged. */
export function drawHpBar(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, hpFrac: number, sent: boolean): void {
  ctx.save();
  // sent-troop marker: a small violet down-chevron above the unit (it's an enemy RAID)
  if (sent) {
    const ty = cy - r - Math.max(2, r * 0.3);
    const w = Math.max(2.5, r * 0.42);
    ctx.fillStyle = "rgba(157,107,255,0.9)";
    ctx.beginPath();
    ctx.moveTo(cx - w, ty);
    ctx.lineTo(cx + w, ty);
    ctx.lineTo(cx, ty + w);
    ctx.closePath();
    ctx.fill();
  }
  if (hpFrac < 1) {
    const bw = r * 1.8;
    const bh = Math.max(2, r * 0.22);
    const bx = cx - bw / 2;
    const by = cy + r + Math.max(2, r * 0.3);
    ctx.fillStyle = "rgba(0,0,0,0.6)"; // track
    ctx.fillRect(bx - 1, by - 1, bw + 2, bh + 2);
    ctx.fillStyle = hpFrac > 0.5 ? "#3ddc97" : hpFrac > 0.25 ? "#ffd23b" : "#ff4d6d"; // green→amber→red
    ctx.fillRect(bx, by, bw * Math.max(0, hpFrac), bh);
  }
  ctx.restore();
}

/** Placeholder creep body (colored dot) + its HP bar — drawn when no sprite is loaded. */
export function drawCreep(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  color: string,
  hpFrac: number,
  sent: boolean,
  boss: boolean
): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  if (boss) {
    ctx.lineWidth = Math.max(1.2, r * 0.2);
    ctx.strokeStyle = "rgba(0,0,0,0.6)";
    ctx.stroke();
  }
  ctx.restore();
  drawHpBar(ctx, cx, cy, r, hpFrac, sent);
}

/** Creep HP/identity overlay drawn on top of a SPRITE body — just the HP bar + sent marker. */
export function drawCreepFx(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, hpFrac: number, sent: boolean): void {
  drawHpBar(ctx, cx, cy, r, hpFrac, sent);
}

export function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

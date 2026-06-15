/**
 * Gauntlet of the Mad Byte — procedural telegraph grammar (drawn, never sprites).
 *
 * The arcade-wide, colorblind-safe vocabulary fixed BEFORE boss #2 (spec):
 *   - aimed         -> RED diamonds
 *   - fixed geometry -> WHITE/CYAN circles
 *   - ground hazard -> PURPLE hatched, 0.8s pre-telegraph
 *   - laser         -> a line drawn 1.0s ahead
 *   - lethal hit    -> 0.6-1.0s windup pulse
 * Shape redundancy (diamond vs circle vs hatch) is deliberate so the read never
 * depends on color alone. Every fn takes progress 0..1 (telegraph start -> fire)
 * and intensifies toward 1 — these are the same primitives a boss phase will
 * drive; the stress scene exercises their per-frame cost alongside the bullets.
 */

export const TELE = {
  aimed: "#ff3b3b",
  fixed: "#66e0ff",
  ground: "#b066ff",
  laser: "#ff5bd0",
  lethal: "#ffd23b"
} as const;

function ease(p: number): number {
  return p < 0 ? 0 : p > 1 ? 1 : p * p;
}

/** RED diamond pointing along `angle` — aimed attacks. */
export function aimedDiamond(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  size: number,
  progress: number
): void {
  const a = 0.25 + 0.6 * ease(progress);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(size, 0);
  ctx.lineTo(0, size * 0.6);
  ctx.lineTo(-size * 0.5, 0);
  ctx.lineTo(0, -size * 0.6);
  ctx.closePath();
  ctx.fillStyle = withAlpha(TELE.aimed, a * 0.4);
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = withAlpha(TELE.aimed, a);
  ctx.stroke();
  ctx.restore();
}

/** WHITE/CYAN ring closing inward — fixed-geometry attacks. */
export function fixedCircle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  progress: number
): void {
  const p = ease(progress);
  const a = 0.25 + 0.65 * p;
  ctx.save();
  ctx.strokeStyle = withAlpha(TELE.fixed, a);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.stroke();
  // Inner shrinking ring telegraphs the timing.
  ctx.strokeStyle = withAlpha("#ffffff", a);
  ctx.beginPath();
  ctx.arc(x, y, radius * (1 - 0.85 * p), 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

/** PURPLE hatched disc — ground hazard (0.8s pre-telegraph). */
export function groundHatch(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  progress: number
): void {
  const a = 0.18 + 0.5 * ease(progress);
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = withAlpha(TELE.ground, a * 0.5);
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  ctx.strokeStyle = withAlpha(TELE.ground, a);
  ctx.lineWidth = 2;
  const step = 8;
  for (let o = -radius * 2; o < radius * 2; o += step) {
    ctx.beginPath();
    ctx.moveTo(x - radius + o, y - radius);
    ctx.lineTo(x - radius + o + radius * 2, y + radius);
    ctx.stroke();
  }
  ctx.restore();
  ctx.save();
  ctx.strokeStyle = withAlpha(TELE.ground, a + 0.2);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

/** A laser line drawn ~1.0s ahead, thin -> full as progress rises. */
export function laserLine(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  progress: number,
  maxWidth = 14
): void {
  const p = ease(progress);
  ctx.save();
  // Faint full-width guide.
  ctx.strokeStyle = withAlpha(TELE.laser, 0.18 + 0.2 * p);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  // Charging core.
  ctx.globalCompositeOperation = "lighter";
  ctx.strokeStyle = withAlpha(TELE.laser, 0.5 * p);
  ctx.lineWidth = Math.max(1, maxWidth * p);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.restore();
}

/** A lethal-hit windup pulse (0.6-1.0s) — concentric warning ring. */
export function windupFlash(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  progress: number
): void {
  const p = ease(progress);
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.strokeStyle = withAlpha(TELE.lethal, 0.3 + 0.6 * p);
  ctx.lineWidth = 2 + 3 * p;
  ctx.beginPath();
  ctx.arc(x, y, radius * (0.4 + 0.6 * p), 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function withAlpha(hex: string, alpha: number): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

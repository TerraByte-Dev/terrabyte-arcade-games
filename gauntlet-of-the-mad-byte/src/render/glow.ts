/**
 * Gauntlet of the Mad Byte — pre-rendered additive glow sprites.
 *
 * THE Canvas2D danmaku performance trick, and the reason the spec gates the
 * renderer choice on a 400-bullet stress scene: per-bullet createRadialGradient
 * is far too slow at 400x/60fps, but a cached offscreen glow disc blitted with
 * globalCompositeOperation = "lighter" (additive) is cheap and overlaps into
 * believable bloom for free. Build each (color, radius) glow ONCE, then
 * drawImage it for every bullet that frame. If this holds 60fps, Canvas2D wins
 * and we never reach for pixi.
 */

const cache = new Map<string, HTMLCanvasElement>();

/** An offscreen glow disc: bright tinted core fading to transparent halo. */
export function glowSprite(color: string, radius: number): HTMLCanvasElement {
  const r = Math.max(1, Math.round(radius));
  const key = `${color}@${r}`;
  const hit = cache.get(key);
  if (hit) {
    return hit;
  }
  // Halo extends ~2.4x the core radius; pad to the full sprite box.
  const halo = Math.ceil(r * 2.4);
  const size = halo * 2;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const cx = halo;
  const cy = halo;
  const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, halo);
  grad.addColorStop(0, "rgba(255,255,255,0.95)");
  grad.addColorStop(0.28, color);
  grad.addColorStop(0.55, withAlpha(color, 0.55));
  grad.addColorStop(1, withAlpha(color, 0));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  cache.set(key, canvas);
  return canvas;
}

/**
 * Draw one glowing bullet centered at (x, y). Caller should set
 * ctx.globalCompositeOperation = "lighter" once around the whole bullet batch.
 */
export function drawGlowBullet(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  color: string,
  radius: number
): void {
  const s = glowSprite(color, radius);
  ctx.drawImage(s, x - s.width / 2, y - s.height / 2);
}

/** Accept #rrggbb or rgb()/rgba() and return the same color at a given alpha. */
function withAlpha(color: string, alpha: number): string {
  if (color.startsWith("#") && (color.length === 7 || color.length === 4)) {
    let r: number;
    let g: number;
    let b: number;
    if (color.length === 7) {
      r = parseInt(color.slice(1, 3), 16);
      g = parseInt(color.slice(3, 5), 16);
      b = parseInt(color.slice(5, 7), 16);
    } else {
      r = parseInt(color[1] + color[1], 16);
      g = parseInt(color[2] + color[2], 16);
      b = parseInt(color[3] + color[3], 16);
    }
    return `rgba(${r},${g},${b},${alpha})`;
  }
  const m = color.match(/rgba?\(([^)]+)\)/);
  if (m) {
    const parts = m[1].split(",").map((p) => p.trim());
    return `rgba(${parts[0]},${parts[1]},${parts[2]},${alpha})`;
  }
  return color;
}

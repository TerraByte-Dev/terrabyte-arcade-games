/**
 * Necrobyte Rivals — sprite loader (drop-in art).
 *
 * Lazily loads PNGs named in sprite-manifest.ts from vite's publicDir. Until a
 * file exists (or while it loads), drawSprite() returns false and the caller
 * draws its geometric placeholder — so the game is fully playable with zero art,
 * and each forged sprite lights up on the next reload. Aspect-preserved, crisp
 * (image smoothing off). Browser-only (the render layer never runs server-side).
 */

import { SPRITES, type SpriteDef } from "./sprite-manifest";

interface Loaded {
  def: SpriteDef;
  img: HTMLImageElement;
  ok: boolean;
  failed: boolean;
}

const cache = new Map<string, Loaded | null>();

/** Synthesize a def for keys that follow a uniform convention, so the manifest stays lean.
 *  Shop-card headshots `portrait-<key>` are a uniform 256×256 fantasy-realism PNG. */
function synthDef(id: string): SpriteDef | undefined {
  if (id.startsWith("portrait-")) return { file: `sprites/${id}.png`, w: 256, h: 256, smooth: true };
  if (id.startsWith("icon-")) return { file: `sprites/${id}.png`, w: 48, h: 48, smooth: true }; // troop-type indicators
  if (id.startsWith("tower-") && /-[abc]$/.test(id)) return { file: `sprites/${id}.png`, w: 208, h: 208 }; // per-path tower variant
  return undefined;
}

function get(id: string): Loaded | null {
  if (cache.has(id)) return cache.get(id)!;
  const def = SPRITES[id] ?? synthDef(id);
  if (!def) {
    cache.set(id, null);
    return null;
  }
  const img = new Image();
  const entry: Loaded = { def, img, ok: false, failed: false };
  img.onload = () => {
    entry.ok = true;
  };
  img.onerror = () => {
    entry.failed = true;
  };
  img.src = `/${def.file}`;
  cache.set(id, entry);
  return entry;
}

/** True once the sprite PNG has actually loaded (so a caller can decide to rotate it). */
export function spriteReady(id: string): boolean {
  const e = get(id);
  return !!(e && e.ok && e.img.complete && e.img.naturalWidth > 0);
}

/**
 * Draw a sprite centered at (cx,cy), scaled so its longer side = `size`,
 * preserving aspect. `rot` (radians) rotates it about its center. Returns false if
 * the sprite isn't available yet (caller should draw its placeholder instead).
 */
export function drawSprite(ctx: CanvasRenderingContext2D, id: string, cx: number, cy: number, size: number, alpha = 1, rot = 0): boolean {
  const e = get(id);
  if (!e || !e.ok || !e.img.complete || e.img.naturalWidth === 0) return false;
  const scale = size / Math.max(e.def.w, e.def.h);
  const dw = e.def.w * scale;
  const dh = e.def.h * scale;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.imageSmoothingEnabled = e.def.smooth !== false; // all art is fantasy-realism now → smooth (opt out with smooth:false)
  if (rot) {
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    ctx.drawImage(e.img, -dw / 2, -dh / 2, dw, dh);
  } else {
    ctx.drawImage(e.img, cx - dw / 2, cy - dh / 2, dw, dh);
  }
  ctx.restore();
  return true;
}

export { towerSpriteId, portraitSpriteId, towerVariantId } from "./sprite-manifest";

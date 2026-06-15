/**
 * Platform Byte Racing — canvas sprite loader with a PRIMITIVE fallback.
 *
 * ART PIPELINE CONTRACT (see art/SPRITE-SPEC.md): real sprites are generated
 * externally (the Codex sprite forge) from the spec and dropped into
 * `art/sprites/` by filename. A small vite plugin (vite.config.ts) serves that
 * folder at `/sprites/*` in dev and copies it to `dist/sprites/` on build, so
 * the Node server ships them in prod — a dropped-in PNG needs ZERO code change.
 *
 * The fallback is the GAME'S CURRENT PROCEDURAL DRAW: main.ts asks `has(key)`
 * and only blits when a real texture loaded, otherwise it runs the existing
 * neon-vector draw. So with zero PNGs the game looks exactly as it does today;
 * each dropped-in sprite upgrades that one element with no regression in between.
 * (No emoji fallbacks anywhere — the owner forges PNGs or we stay vector.)
 *
 * Image smoothing is OFF (crisp neon edges). The racer/peer sprites can be drawn
 * with a multiply `tint` so a near-white byte takes the player's chosen colour.
 */

export interface SpriteSpec {
  /** Logical key used in code (matches a row of art/SPRITE-SPEC.md). */
  key: string;
  /** Served path; `art/sprites/` is exposed at `/sprites/` by the vite plugin. */
  file: string;
  /** Native pixel size (authored 1:1, trimmed to the bounding box). */
  w: number;
  h: number;
}

export interface DrawOpts {
  flipX?: boolean;
  alpha?: number;
  rot?: number; // radians, about the draw-rect centre
  tint?: string; // multiply tint, clipped to the sprite's own alpha
}

export class Sprites {
  private specs = new Map<string, SpriteSpec>();
  private img = new Map<string, HTMLImageElement>();
  private ready = new Set<string>();
  private tintCache = new Map<string, HTMLCanvasElement>();

  constructor(all: SpriteSpec[]) {
    for (const s of all) {
      this.specs.set(s.key, s);
      const im = new Image();
      im.decoding = "async";
      // A missing file (the normal state until art is dropped in) fires onerror
      // and simply never marks the key ready → main.ts keeps the procedural draw.
      im.onload = () => this.ready.add(s.key);
      im.onerror = () => {};
      im.src = s.file;
      this.img.set(s.key, im);
    }
  }

  /** True once a REAL texture for `key` has loaded (vs. the procedural fallback). */
  has(key: string): boolean {
    return this.ready.has(key);
  }

  /**
   * Blit `key` into the rect (x,y,w,h) (top-left origin), smoothing OFF. Returns
   * false if the sprite isn't loaded so the caller can run its primitive draw.
   */
  draw(ctx: CanvasRenderingContext2D, key: string, x: number, y: number, w: number, h: number, opts: DrawOpts = {}): boolean {
    if (!this.ready.has(key)) return false;
    const base = this.img.get(key);
    if (!base) return false;
    const src = opts.tint ? this.tinted(key, opts.tint) : base;
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    if (opts.alpha != null) ctx.globalAlpha = opts.alpha;
    ctx.translate(x + w / 2, y + h / 2);
    if (opts.rot) ctx.rotate(opts.rot);
    if (opts.flipX) ctx.scale(-1, 1);
    ctx.drawImage(src, -w / 2, -h / 2, w, h);
    ctx.restore();
    return true;
  }

  /** Pre-composite a colour-multiplied copy (cached per key+colour). Tints only
   * the sprite's opaque pixels, so a near-white byte becomes the chosen colour. */
  private tinted(key: string, color: string): HTMLImageElement | HTMLCanvasElement {
    const ck = key + "|" + color;
    const cached = this.tintCache.get(ck);
    if (cached) return cached;
    const base = this.img.get(key)!;
    const spec = this.specs.get(key)!;
    const c = document.createElement("canvas");
    c.width = spec.w;
    c.height = spec.h;
    const g = c.getContext("2d");
    if (!g) return base;
    g.imageSmoothingEnabled = false;
    g.drawImage(base, 0, 0, spec.w, spec.h);
    g.globalCompositeOperation = "multiply";
    g.fillStyle = color;
    g.fillRect(0, 0, spec.w, spec.h);
    g.globalCompositeOperation = "destination-in"; // clip the tint to the sprite alpha
    g.drawImage(base, 0, 0, spec.w, spec.h);
    this.tintCache.set(ck, c);
    return c;
  }
}

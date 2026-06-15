/**
 * Gauntlet of the Mad Byte — sprite loader with solid-color placeholder fallback.
 *
 * ART PIPELINE CONTRACT (see art/SPRITE-SPEC.md): real sprites are generated
 * externally (the Codex sprite forge) from the spec and dropped into art/ by
 * filename. art/ is vite's publicDir, so each file is served at its root path.
 * This loader requests that path; until a real PNG exists it 404s and we draw a
 * correctly-sized solid-color placeholder instead — so a dropped-in PNG needs
 * ZERO code change, and the game is fully playable with placeholders today.
 *
 * Bullets, telegraphs, and HUD are NEVER sprites — they're drawn procedurally
 * (see glow.ts / telegraphs.ts) per the spec's telegraph grammar.
 */

export interface SpriteSpec {
  /** Logical key used in code. */
  key: string;
  /** Served path (relative to the web root; art/ is the vite publicDir). */
  file: string;
  /** Native pixel size — the placeholder matches this exactly. */
  w: number;
  h: number;
  /** Placeholder fill (the eventual sprite's dominant hue). */
  color: string;
  /** Short label drawn on the placeholder so it's identifiable in playtests. */
  label: string;
}

export class Sprite {
  readonly spec: SpriteSpec;
  private image: HTMLImageElement | null = null;
  private placeholder: HTMLCanvasElement;
  ready = false;
  /** True once a REAL png loaded (vs. the procedural placeholder). */
  real = false;

  constructor(spec: SpriteSpec) {
    this.spec = spec;
    this.placeholder = buildPlaceholder(spec);
    this.ready = true; // placeholder is always drawable immediately
    this.tryLoad();
  }

  private tryLoad(): void {
    const img = new Image();
    img.onload = () => {
      this.image = img;
      this.real = true;
    };
    img.onerror = () => {
      // Expected in local dev / before art is generated — keep the placeholder.
      this.image = null;
    };
    img.src = this.spec.file;
  }

  /** The drawable source (real image if loaded, else the placeholder) — for tiling. */
  source(): CanvasImageSource {
    return this.image ?? this.placeholder;
  }

  /** Draw centered at (x,y), scaled to `size` px (longest side), rotated `rot` rad. */
  draw(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    size: number,
    rot = 0,
    alpha = 1
  ): void {
    const src: CanvasImageSource = this.image ?? this.placeholder;
    const sw = this.spec.w;
    const sh = this.spec.h;
    const scale = size / Math.max(sw, sh);
    const dw = sw * scale;
    const dh = sh * scale;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x, y);
    if (rot) {
      ctx.rotate(rot);
    }
    ctx.imageSmoothingEnabled = false; // crisp pixel art when real sprites land
    ctx.drawImage(src, -dw / 2, -dh / 2, dw, dh);
    ctx.restore();
  }
}

function buildPlaceholder(spec: SpriteSpec): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = spec.w;
  c.height = spec.h;
  const ctx = c.getContext("2d")!;
  // Solid fill + inset darker border so the silhouette/size reads at a glance.
  ctx.fillStyle = spec.color;
  ctx.fillRect(0, 0, spec.w, spec.h);
  ctx.strokeStyle = "rgba(0,0,0,0.55)";
  ctx.lineWidth = Math.max(1, Math.round(Math.min(spec.w, spec.h) * 0.06));
  ctx.strokeRect(ctx.lineWidth / 2, ctx.lineWidth / 2, spec.w - ctx.lineWidth, spec.h - ctx.lineWidth);
  // Tiny label (only legible at native size; fine — it's a dev placeholder).
  const fontPx = Math.max(6, Math.round(spec.h * 0.22));
  ctx.fillStyle = "rgba(255,255,255,0.85)";
  ctx.font = `${fontPx}px monospace`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(spec.label.slice(0, 6), spec.w / 2, spec.h / 2);
  return c;
}

/** Load a whole manifest of sprites up front. */
export function loadSprites(specs: SpriteSpec[]): Map<string, Sprite> {
  const map = new Map<string, Sprite>();
  for (const spec of specs) {
    map.set(spec.key, new Sprite(spec));
  }
  return map;
}

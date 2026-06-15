/**
 * Terrabyte Sports — sprite loader with a PRIMITIVE fallback.
 *
 * ART PIPELINE CONTRACT (see art/SPRITE-SPEC.md): real sprites are generated
 * externally (the Codex sprite forge) from the spec and dropped into
 * `art/sprites/` by filename. A small vite plugin (vite.config.ts) serves that
 * folder at `/sprites/*` in dev and copies it to `dist/sprites/` on build, so
 * the Node server ships them in prod — a dropped-in PNG needs ZERO code change.
 *
 * Unlike a placeholder-box loader, the fallback here is the GAME'S CURRENT
 * PRIMITIVE DRAW: main.ts asks `has(key)` and only blits when a real texture
 * loaded, otherwise it runs the existing Phaser Graphics primitive. So with
 * zero PNGs the game looks exactly as it does today; each dropped-in sprite
 * upgrades that one element with no visual regression in between.
 *
 * The strike-zone grid, PCI reticle, contact ring, bat swing-arc, minimap, HUD
 * panels/buttons and the sky gradient are NEVER sprites — they stay procedural.
 */

import type Phaser from "phaser";

export type SpriteAnchor = "feet" | "center";

export interface SpriteSpec {
  /** Logical key used in code (matches a "wired today" row of SPRITE-SPEC.md). */
  key: string;
  /** Served path; `art/sprites/` is exposed at `/sprites/` by the vite plugin. */
  file: string;
  /** Native pixel size (authored 1:1, trimmed to the bounding box). */
  w: number;
  h: number;
  /**
   * Where (x,y) lands on the sprite: `"feet"` = bottom-center (actors stand on
   * the point, matching the primitive's ground line), `"center"` = middle (the
   * ball).
   */
  anchor: SpriteAnchor;
}

/**
 * Loads a manifest of sprites through Phaser's loader and blits the loaded ones
 * via a small pooled-Image layer (mirrors main.ts's TextPool): `begin()` each
 * frame, `draw()` the ones you want, `end()` hides the rest. This makes
 * retained-mode Phaser Image objects behave immediate-mode, so sprites slot
 * cleanly into the clear-every-frame Graphics render loop.
 */
export class Sprites {
  private scene: Phaser.Scene | null = null;
  private specs = new Map<string, SpriteSpec>();
  private loaded = new Set<string>();
  private pool: Phaser.GameObjects.Image[] = [];
  private used = 0;
  /** Masked TileSprites for area fills (turf/dirt) — keyed, created lazily. */
  private tiles = new Map<string, { ts: Phaser.GameObjects.TileSprite; mask: Phaser.GameObjects.Graphics }>();
  private tilesUsed = new Set<string>();

  constructor(
    private all: SpriteSpec[],
    /** Default blit depth — above the field Graphics (5), below particles (20)/HUD (40). */
    private depth = 10,
    /** Coverage rect for tile fills (the canvas); masks clip within it. */
    private coverW = 1024,
    private coverH = 1024
  ) {
    for (const s of all) this.specs.set(s.key, s);
  }

  /**
   * Queue every manifest entry in the scene's `preload`. Missing files (the
   * normal state until art is dropped in) fire `loaderror` and simply never
   * mark the key loaded — main.ts keeps the primitive fallback. Successful
   * loads flip `has(key)` to true on the next reload, no rebuild needed in dev.
   */
  preload(scene: Phaser.Scene): void {
    this.scene = scene;
    for (const s of this.all) scene.load.image(s.key, s.file);
    scene.load.on("filecomplete", (key: string, type: string) => {
      if (type === "image" && this.specs.has(key)) this.loaded.add(key);
    });
    // Expected before art exists — swallow so it doesn't read as a real failure.
    scene.load.on("loaderror", () => {});
  }

  /** True once a REAL texture for `key` loaded (vs. the primitive fallback). */
  has(key: string): boolean {
    return this.loaded.has(key);
  }

  /** Reset the pool cursor — call once per frame before any draw()/fill(). */
  begin(): void {
    this.used = 0;
    this.tilesUsed.clear();
  }

  /**
   * Blit `key` standing/centered at (x,y), sized so its LONGEST side is `sizePx`
   * (aspect preserved). Optional multiply `tint` (e.g. a team color over a
   * neutral jersey), `rot` (radians), and `depth` (layer; defaults to the pool
   * depth). No-op if the sprite isn't loaded — callers guard with has().
   */
  draw(key: string, x: number, y: number, sizePx: number, tint?: number, rot = 0, depth = this.depth): void {
    const spec = this.specs.get(key);
    if (!spec || !this.scene || !this.loaded.has(key)) return;
    const img = this.obtain(this.scene);
    const scale = sizePx / Math.max(spec.w, spec.h);
    img
      .setTexture(key)
      .setOrigin(0.5, spec.anchor === "feet" ? 1 : 0.5)
      .setPosition(x, y)
      .setScale(scale)
      .setRotation(rot)
      .setDepth(depth)
      .setVisible(true);
    if (tint === undefined) img.clearTint();
    else img.setTint(tint);
  }

  /**
   * Fill an arbitrary shape with the tileable texture `key` at `depth`. The
   * caller draws the shape into the mask graphics (fillPoints/fillRect/
   * fillEllipse — no need to set a fill style). Returns true if textured (so the
   * caller can skip its flat-fill fallback), false if `key` isn't loaded.
   */
  fill(key: string, depth: number, drawMask: (g: Phaser.GameObjects.Graphics) => void): boolean {
    if (!this.scene || !this.loaded.has(key)) return false;
    let entry = this.tiles.get(key);
    if (!entry) {
      const ts = this.scene.add.tileSprite(0, 0, this.coverW, this.coverH, key).setOrigin(0, 0);
      const mask = this.scene.make.graphics();
      ts.setMask(mask.createGeometryMask());
      entry = { ts, mask };
      this.tiles.set(key, entry);
    }
    entry.mask.clear();
    entry.mask.fillStyle(0xffffff, 1);
    drawMask(entry.mask);
    entry.ts.setDepth(depth).setVisible(true);
    this.tilesUsed.add(key);
    return true;
  }

  /** Hide any pooled images / tiles not used this frame — call after the last draw(). */
  end(): void {
    for (let i = this.used; i < this.pool.length; i += 1) this.pool[i].setVisible(false);
    for (const [key, entry] of this.tiles) if (!this.tilesUsed.has(key)) entry.ts.setVisible(false);
  }

  private obtain(scene: Phaser.Scene): Phaser.GameObjects.Image {
    let img = this.pool[this.used];
    if (!img) {
      img = scene.add.image(0, 0, "__DEFAULT").setDepth(this.depth);
      this.pool.push(img);
    }
    this.used += 1;
    return img;
  }
}

/**
 * Gauntlet of the Mad Byte — the RotMG camera.
 *
 * The player is always at the center of the VIEW region (the canvas minus the
 * right-side inventory panel). The world rotates by -angle around the player and
 * scales by zoom — so W always moves "up on screen," and Q/E spin the world.
 * worldToScreen / screenToWorld are exact inverses so aim (cursor → world) and
 * movement (screen WASD → world, server-side) stay consistent.
 */

import { CAMERA } from "../sim/constants";

/**
 * World units shown across the view's HEIGHT at zoom 1. Smaller = closer.
 * Lowered 720 → 580 → 500 (player feedback: "players and enemies should be
 * bigger, I should at least be able to see them"). Fewer world units across the
 * view = every entity/bullet is a larger fraction of the screen. Purely visual
 * (only scales ppw); no hitbox/sim change. The view is resolution-independent
 * (always this many world units tall), and players can fine-tune with O/P zoom
 * (persisted), so this is just the default.
 */
const VIEW_WORLD_HEIGHT = 500;

export class Camera {
  angle = 0;
  zoom = CAMERA.zoomDefault;
  /**
   * DPR + viewport aware UI scale, refreshed each frame from the canvas size.
   * Only the right-side panel and the canvas-drawn HUD multiply by this — the
   * WORLD render stays governed by ppw() so zoom is unaffected. This is the fix
   * for the "UI is tiny on HiDPI" bug: the backing store is DPR-scaled but the
   * HUD literals were raw device px, so they rendered half-size on a 2x display.
   */
  uiScale = 1;
  /** Base inventory-panel width (before uiScale). Narrowed 300 → 256 so the centered
   *  inventory grids fill the panel with small symmetric padding instead of leaving a
   *  big dead strip on the right; still wide enough for the fixed minimap + button row
   *  down to ~0.85 UI scale. (The per-frame panel height-fit keeps nothing clipped.) */
  private basePanelW = 256;

  /** Width of the right-side inventory panel (the view excludes it). */
  get panelW(): number {
    return Math.round(this.basePanelW * this.uiScale);
  }

  setUiScale(s: number): void {
    this.uiScale = Number.isFinite(s) && s > 0 ? s : 1;
  }

  // --- screen shake (world only; the panel/HUD never shake) ---
  private shakeMag = 0;
  private shakeX = 0;
  private shakeY = 0;
  /** Settings toggle (M menu): when off, kicks are ignored (no screen shake). */
  shakeEnabled = true;
  /** Punch the view by `mag` px (takes the max with any in-flight shake). */
  kick(mag: number): void {
    if (!this.shakeEnabled) return;
    this.shakeMag = Math.max(this.shakeMag, mag);
  }
  /** Decay + re-jitter the shake offset; call once per frame. */
  updateShake(dt: number): void {
    if (this.shakeMag > 0.3) {
      this.shakeX = (Math.random() * 2 - 1) * this.shakeMag;
      this.shakeY = (Math.random() * 2 - 1) * this.shakeMag;
      this.shakeMag = Math.max(0, this.shakeMag - 45 * dt);
    } else {
      this.shakeMag = this.shakeX = this.shakeY = 0;
    }
  }

  /** Center of the view region (player is pinned here). */
  center(canvasW: number, canvasH: number): { cx: number; cy: number } {
    return { cx: (canvasW - this.panelW) / 2 + this.shakeX, cy: canvasH / 2 + this.shakeY };
  }
  /** Pixels per world unit at the current zoom. */
  ppw(canvasH: number): number {
    return (canvasH / VIEW_WORLD_HEIGHT) * this.zoom;
  }

  rotate(dir: number, dt: number): void {
    if (dir !== 0) this.angle += dir * CAMERA.rotateSpeed * dt;
  }
  zoomBy(factor: number): void {
    this.zoom = Math.max(CAMERA.zoomMin, Math.min(CAMERA.zoomMax, this.zoom * factor));
  }

  worldToScreen(wx: number, wy: number, selfX: number, selfY: number, canvasW: number, canvasH: number): { x: number; y: number } {
    const { cx, cy } = this.center(canvasW, canvasH);
    const ppw = this.ppw(canvasH);
    const dx = wx - selfX;
    const dy = wy - selfY;
    const ca = Math.cos(this.angle);
    const sa = Math.sin(this.angle);
    // rotate by -angle
    const rx = dx * ca + dy * sa;
    const ry = -dx * sa + dy * ca;
    return { x: cx + rx * ppw, y: cy + ry * ppw };
  }
  screenToWorld(sx: number, sy: number, selfX: number, selfY: number, canvasW: number, canvasH: number): { x: number; y: number } {
    const { cx, cy } = this.center(canvasW, canvasH);
    const ppw = this.ppw(canvasH);
    const rx = (sx - cx) / ppw;
    const ry = (sy - cy) / ppw;
    const ca = Math.cos(this.angle);
    const sa = Math.sin(this.angle);
    // rotate by +angle (inverse)
    const dx = rx * ca - ry * sa;
    const dy = rx * sa + ry * ca;
    return { x: selfX + dx, y: selfY + dy };
  }
}

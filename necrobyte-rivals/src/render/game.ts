/**
 * Necrobyte Rivals — canvas renderer + immediate-mode UI (revamp).
 *
 * Layout: the dual-lane battle owns the center; the SHOP docks the far-left rail,
 * the SEND docks the far-right rail, resource bars cap each lane, tips live in the
 * ESC menu (no hint bar). Vibrant Bloons-style theme + juice (glow tracers, kill
 * pops, +$ popups, leak shake, round banners). Progression-aware: locked towers
 * grey out in the shop, the ARMORY spends XP to unlock + master.
 *
 * Pure rendering + transient FX; no net, no sim mutation. main.ts calls pick() to
 * turn a click into an Action, and onEvent() to spawn juice from sim cues.
 */

import { LANE_W, LANE_H } from "../sim/constants";
import {
  CATEGORY_META,
  CATEGORY_ORDER,
  DEFAULT_THEME,
  MAPS,
  MAP_LIST,
  SENDS,
  SEND_LIST,
  TOWERS,
  computeTowerStats,
  geometryOf,
  getCreepDef,
  getTower,
  isPlaceable,
  maxTierOf,
  towerDmgType,
  towersByCategory
} from "../sim/content";
import { canUpgrade, nextUpgradeCost, towerTotalCost } from "../sim/economy";
import { SELL_REFUND, ECO_TICK_MS } from "../sim/constants";
import type { MapTheme, SendDef, TargetMode } from "../sim/types";
import type { RoomSummary } from "../../shared/protocol";
import type { Frame, RenderSide } from "../net/client";
import { type Profile, isUnlocked, masteryTier as mt, maxBuyableTier, unlockCost, levelProgress, MASTERY_COST } from "../net/account";
import { drawCreep, drawCreepFx, drawToken, roundRect } from "./shapes";
import { drawSprite, towerSpriteId, towerVariantId, portraitSpriteId, spriteReady } from "./sprites";
import * as T from "./theme";

export interface UIState {
  placing: string | null;
  selected: number | null;
}
export interface RenderOpts {
  ui: UIState;
  profile: Profile;
  pointer: { x: number; y: number };
  slot: number;
  mapKey: string;
  escOpen: boolean;
  howto: boolean;
  armory: boolean;
  paused: boolean;
  dt: number;
  now: number;
  screen: "lobby" | "room"; // lobby BROWSER vs inside a room
  lobby: RoomSummary[]; // the live room list (when screen === "lobby")
}

export type Action =
  | { kind: "palette"; tower: string }
  | { kind: "shopLocked"; tower: string }
  | { kind: "tower"; id: number }
  | { kind: "up"; path: number }
  | { kind: "sell" }
  | { kind: "target" }
  | { kind: "send"; send: string }
  | { kind: "ready" }
  | { kind: "rematch" }
  | { kind: "lobbyCreate"; map: string }
  | { kind: "lobbyJoin"; roomId: string }
  | { kind: "lobbyQuick" }
  | { kind: "lobbyLeave" }
  | { kind: "armory" }
  | { kind: "armoryClose" }
  | { kind: "armoryUnlock"; tower: string }
  | { kind: "armoryMastery"; tower: string }
  | { kind: "esc" }
  | { kind: "resume" }
  | { kind: "howto" }
  | { kind: "hub" }
  | { kind: "cancel" };

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
  action: Action;
}
interface Particle { x: number; y: number; vx: number; vy: number; life: number; max: number; color: string; r: number; side: number; }
interface Popup { x: number; y: number; text: string; color: string; life: number; max: number; side: number; rise: number; }
interface Box { x: number; y: number; w: number; h: number; }
/** A lane camera: maps lane space (LANE_W×LANE_H) onto a panel, zoomed + panned. */
interface LaneCam { panel: Box; s: number; fx: number; fy: number; }

const SHOP_ORDER = CATEGORY_ORDER.flatMap((c) => towersByCategory()[c]).map((d) => d.key);

// Camera: fill the panel (cover) then zoom in. BOTH lanes zoom + edge-scroll the
// way — RIGHT-CLICK + DRAG to pan a lane, SCROLL WHEEL to zoom it (toward the
// cursor). Each lane keeps its own zoom + focus. Cover-fit is the floor so the
// empty pillarbox bars never come back.
const DEFAULT_ZOOM = 1.55;
const MIN_ZOOM = 1.0; // cover-fit (fills the panel; no bars)
const MAX_ZOOM = 3.2;
const ZOOM_STEP = 1.12; // wheel notch multiplier

export class GameRenderer {
  private regions: Rect[] = [];
  private u = 1;
  private mapKey = "serpentine";
  private theme: MapTheme = DEFAULT_THEME;

  // per-lane camera: focus (lane space) + zoom. Right-drag pans, wheel zooms.
  private camFx = LANE_W / 2;
  private camFy = LANE_H / 2;
  private camZoom = DEFAULT_ZOOM;
  private oppFx = LANE_W / 2;
  private oppFy = LANE_H / 2;
  private oppZoom = DEFAULT_ZOOM;
  private blankCam: LaneCam = { panel: { x: 0, y: 0, w: 0, h: 0 }, s: 1, fx: LANE_W / 2, fy: LANE_H / 2 };
  private yourCam: LaneCam = this.blankCam;
  private oppCam: LaneCam = this.blankCam;
  private panDrag: { lane: "your" | "opp"; lastX: number; lastY: number; moved: boolean } | null = null;
  private yourIdx = 0;
  private oppIdx = 1;

  // scrollable SHOP dock state (set each frame in drawShopDock)
  private shopScroll = 0;
  private shopMaxScroll = 0;
  private shopRect: Box = { x: 0, y: 0, w: 0, h: 0 };
  // scrollable SEND dock state (set each frame in drawSendDock) — troop cards scroll like the shop
  private sendScroll = 0;
  private sendMaxScroll = 0;
  private sendRect: Box = { x: 0, y: 0, w: 0, h: 0 };

  // transient FX
  private particles: Particle[] = [];
  private popups: Popup[] = [];
  private shake: Record<number, { mag: number; until: number }> = { 0: { mag: 0, until: 0 }, 1: { mag: 0, until: 0 } };
  private banner: { text: string; sub: string; color: string; until: number } | null = null;
  private nodeSparks: { side: number; x: number; y: number; life: number }[] = [];

  // ---- FX intake (called from main on sim events) ----
  onEvent(kind: string, data: Record<string, unknown>, mySide: number): void {
    if (kind === "kill") {
      const side = Number(data.side);
      const x = Number(data.x);
      const y = Number(data.y);
      const boss = !!data.boss;
      const n = boss ? 20 : 7;
      for (let i = 0; i < n; i += 1) {
        const a = (Math.PI * 2 * i) / n + Math.random();
        const sp = (boss ? 90 : 55) * (0.5 + Math.random());
        this.particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 20, life: 0, max: boss ? 0.55 : 0.35, color: i % 2 ? "#d9d2b8" : "#9be02a", r: boss ? 3 : 2, side });
      }
      if (this.particles.length > 240) this.particles.splice(0, this.particles.length - 240);
    } else if (kind === "round") {
      const r = Number(data.round);
      const boss = data.boss as string | null;
      this.banner = boss
        ? { text: `⚠ ${String(boss).toUpperCase()} INCOMING`, sub: `Round ${r}`, color: T.LOSE, until: this.nowMs() + 2600 }
        : { text: `ROUND ${r}`, sub: "", color: T.ROUND, until: this.nowMs() + 1400 };
    } else if (kind === "leak") {
      const side = Number(data.side);
      const boss = !!data.boss;
      this.shake[side] = { mag: boss ? 9 : 4, until: this.nowMs() + (boss ? 360 : 240) };
    }
  }
  /** +$ popup at a lane-space point (e.g. bounty on kill, eco at the bar). */
  popMoney(side: number, x: number, y: number, text: string, color = T.CASH): void {
    this.popups.push({ x, y, text, color, life: 0, max: 0.8, side, rise: 26 });
    if (this.popups.length > 60) this.popups.shift();
  }
  private nowMs(): number {
    return typeof performance !== "undefined" ? performance.now() : Date.now();
  }
  private tickFx(dt: number): void {
    for (const p of this.particles) {
      p.life += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 140 * dt;
    }
    this.particles = this.particles.filter((p) => p.life < p.max);
    for (const p of this.popups) {
      p.life += dt;
      p.y -= (p.rise / p.max) * dt;
    }
    this.popups = this.popups.filter((p) => p.life < p.max);
    this.nodeSparks.forEach((s) => (s.life += dt));
    this.nodeSparks = this.nodeSparks.filter((s) => s.life < 0.25);
  }
  addNodeSpark(side: number, x: number, y: number): void {
    this.nodeSparks.push({ side, x, y, life: 0 });
  }

  // ---- main render ----
  render(ctx: CanvasRenderingContext2D, w: number, h: number, frame: Frame | null, o: RenderOpts): void {
    this.regions = [];
    this.tickFx(o.dt);
    this.mapKey = o.mapKey;
    this.theme = MAPS[o.mapKey]?.theme ?? DEFAULT_THEME;
    const u = (this.u = clamp(Math.max(w / 1366, h / 768) * 0.92, 1.0, 2.4));

    // LOBBY BROWSER — the social server-list (pretty blurred backdrop + room cards + map picker).
    // Shown the moment you open the game, before you've joined a room. The Armory opens over it.
    if (o.screen === "lobby") {
      if (o.armory) this.drawArmory(ctx, w, h, o);
      else this.drawLobbyBrowser(ctx, w, h, o);
      return;
    }

    // background: vertical gradient + top bloom
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, T.BG_TOP);
    bg.addColorStop(0.45, T.BG_MID);
    bg.addColorStop(1, T.BG_BOT);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    const bloom = ctx.createRadialGradient(w / 2, -h * 0.1, 0, w / 2, -h * 0.1, h * 0.75);
    bloom.addColorStop(0, T.BLOOM);
    bloom.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = bloom;
    ctx.fillRect(0, 0, w, h);

    // regions
    const railW = clamp(0.1 * w, 88, 240);
    const resH = Math.max(0.08 * h, 46 * u);
    const ribbonH = Math.max(0.035 * h, 26 * u);
    const cx0 = railW;
    const centerW = w - railW * 2;
    const seamW = Math.max(0.012 * w, 12);
    const laneW = (centerW - seamW) / 2;
    const laneTop = resH;
    const laneH = h - resH - ribbonH;

    const slot = o.slot;
    this.yourIdx = slot >= 0 ? slot : 0;
    this.oppIdx = this.yourIdx === 0 ? 1 : 0;
    const yourLane: Box = { x: cx0, y: laneTop, w: laneW, h: laneH };
    const oppLane: Box = { x: cx0 + laneW + seamW, y: laneTop, w: laneW, h: laneH };
    // build the per-lane cameras from their zoom + focus (right-drag/wheel update those)
    const yourCam = this.makeCam(yourLane, this.camZoom, this.camFx, this.camFy);
    this.camFx = yourCam.fx; // store clamped focus back
    this.camFy = yourCam.fy;
    this.yourCam = yourCam;
    const oppCam = this.makeCam(oppLane, this.oppZoom, this.oppFx, this.oppFy);
    this.oppFx = oppCam.fx;
    this.oppFy = oppCam.fy;
    this.oppCam = oppCam;

    const yourSide = frame?.sides.find((s) => s.i === this.yourIdx) ?? null;
    const oppSide = frame?.sides.find((s) => s.i === this.oppIdx) ?? null;
    const cash = yourSide?.cash ?? -1;

    // resource bars
    this.drawResourceBar(ctx, { x: cx0, y: 0, w: laneW, h: resH }, yourSide, true, frame);
    this.drawResourceBar(ctx, { x: oppLane.x, y: 0, w: laneW, h: resH }, oppSide, false, frame);

    // lanes — your lane is interactive only if you actually hold a slot (spectators just watch)
    const isPlayer = o.slot >= 0;
    this.drawLane(ctx, yourLane, yourCam, this.yourIdx, yourSide, frame, o, isPlayer);
    this.drawLane(ctx, oppLane, oppCam, this.oppIdx, oppSide, frame, o, false);

    // VS seam
    this.drawSeam(ctx, cx0 + laneW, laneTop, seamW, laneH, frame);

    // your send queue, drawn in the CENTER where the lanes meet (feedback): front/deploying
    // chip at the TOP, end of queue at the bottom, shifting up as each send fires. Owner-only
    // (the rival's `q` is empty → nothing renders), so it stays a BTD-Battles hidden queue.
    if (frame && frame.mode === "playing" && yourSide) this.drawQueueColumn(ctx, cx0 + laneW + seamW / 2, laneTop, laneH, yourSide);

    // docks
    this.drawShopDock(ctx, { x: 0, y: 0, w: railW, h }, cash, o, frame);
    this.drawSendDock(ctx, { x: w - railW, y: 0, w: railW, h }, yourSide, cash, frame);

    // upgrade overlay (floats over the owning lane) — players only, not spectators
    if (isPlayer && frame && frame.mode === "playing") this.drawUpgradeOverlay(ctx, yourLane, yourSide, o, cash);

    // control ribbon: ESC button
    this.drawEscButton(ctx, cx0 + centerW / 2, h - ribbonH / 2);

    // banner
    this.drawBanner(ctx, w, laneTop + laneH * 0.18);

    // overlays
    if (o.armory) this.drawArmory(ctx, w, h, o);
    else if (o.escOpen) this.drawEscMenu(ctx, w, h, o);
    else if (frame) {
      if (frame.mode === "countdown") this.drawCenter(ctx, w, h / 2, `${frame.countdown || 1}`, "", T.MATCH, 96);
      else if (frame.mode === "lobby") this.drawLobby(ctx, w, h, o);
      else if (frame.mode === "over") this.drawOver(ctx, w, h, frame);
    } else this.drawCenter(ctx, w, h / 2, "connecting…", "", T.DIM, 24);

    if (o.paused && !o.escOpen && !o.armory) this.drawCenter(ctx, w, h / 2, "PAUSED", "match paused", T.CASH, 54);
  }

  // ---- lane camera ----
  private toScreen(cam: LaneCam, lx: number, ly: number): { x: number; y: number } {
    return {
      x: cam.panel.x + cam.panel.w / 2 + (lx - cam.fx) * cam.s,
      y: cam.panel.y + cam.panel.h / 2 + (ly - cam.fy) * cam.s
    };
  }

  /** Build a lane camera: cover-fit the panel, scaled by `zoom`, focused on (fx,fy)
   *  clamped so the view never shows past the lane edges. */
  private makeCam(panel: Box, zoom: number, fx: number, fy: number): LaneCam {
    const s = Math.max(panel.w / LANE_W, panel.h / LANE_H) * zoom;
    const halfW = panel.w / 2 / s;
    const halfH = panel.h / 2 / s;
    const cfx = LANE_W <= halfW * 2 ? LANE_W / 2 : clamp(fx, halfW, LANE_W - halfW);
    const cfy = LANE_H <= halfH * 2 ? LANE_H / 2 : clamp(fy, halfH, LANE_H - halfH);
    return { panel, s, fx: cfx, fy: cfy };
  }

  /** Which lane a screen point is over ("your" | "opp"), or null. */
  private laneUnder(px: number, py: number): "your" | "opp" | null {
    const inside = (b: Box) => px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h;
    if (inside(this.yourCam.panel)) return "your";
    if (inside(this.oppCam.panel)) return "opp";
    return null;
  }

  // --- camera input (called from main on right-drag / wheel) ---

  /** Begin a right-drag pan if the cursor is over a lane. Returns true if a pan started. */
  startPan(px: number, py: number): boolean {
    const lane = this.laneUnder(px, py);
    if (!lane) return false;
    this.panDrag = { lane, lastX: px, lastY: py, moved: false };
    return true;
  }

  /** Continue a right-drag pan: move the lane's focus opposite the drag (grab-the-world feel). */
  dragPan(px: number, py: number): void {
    const d = this.panDrag;
    if (!d) return;
    const cam = d.lane === "your" ? this.yourCam : this.oppCam;
    const dx = (px - d.lastX) / cam.s;
    const dy = (py - d.lastY) / cam.s;
    if (Math.abs(px - d.lastX) > 2 || Math.abs(py - d.lastY) > 2) d.moved = true;
    if (d.lane === "your") {
      this.camFx -= dx;
      this.camFy -= dy;
    } else {
      this.oppFx -= dx;
      this.oppFy -= dy;
    }
    d.lastX = px;
    d.lastY = py;
  }

  /** End a right-drag pan. Returns true if the drag actually moved (vs a bare right-click). */
  endPan(): boolean {
    const moved = this.panDrag?.moved ?? false;
    this.panDrag = null;
    return moved;
  }

  /** True while a right-drag pan is active (so main can route mousemove). */
  get panning(): boolean {
    return this.panDrag !== null;
  }

  /** Wheel-zoom the lane under the cursor, keeping the point under the cursor fixed. */
  zoomAt(px: number, py: number, deltaY: number): boolean {
    const lane = this.laneUnder(px, py);
    if (!lane) return false;
    const cam = lane === "your" ? this.yourCam : this.oppCam;
    const lx = cam.fx + (px - (cam.panel.x + cam.panel.w / 2)) / cam.s;
    const ly = cam.fy + (py - (cam.panel.y + cam.panel.h / 2)) / cam.s;
    const cur = lane === "your" ? this.camZoom : this.oppZoom;
    const next = clamp(deltaY < 0 ? cur * ZOOM_STEP : cur / ZOOM_STEP, MIN_ZOOM, MAX_ZOOM);
    const newS = Math.max(cam.panel.w / LANE_W, cam.panel.h / LANE_H) * next;
    const nfx = lx - (px - (cam.panel.x + cam.panel.w / 2)) / newS;
    const nfy = ly - (py - (cam.panel.y + cam.panel.h / 2)) / newS;
    if (lane === "your") {
      this.camZoom = next;
      this.camFx = nfx;
      this.camFy = nfy;
    } else {
      this.oppZoom = next;
      this.oppFx = nfx;
      this.oppFy = nfy;
    }
    return true;
  }

  private drawLane(ctx: CanvasRenderingContext2D, rect: Box, cam: LaneCam, sideIdx: number, side: RenderSide | null, frame: Frame | null, o: RenderOpts, interactive: boolean): void {
    const u = this.u;
    const th = this.theme;
    const map = MAPS[this.mapKey] ?? MAPS.serpentine;
    const sc = cam.s;

    // shake offset
    const sh = this.shake[sideIdx];
    let ox = 0;
    let oy = 0;
    if (sh && sh.until > this.nowMs()) {
      ox = (Math.random() - 0.5) * sh.mag;
      oy = (Math.random() - 0.5) * sh.mag;
    }
    ctx.save();
    ctx.translate(ox, oy);

    // panel + frame
    roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 12 * u);
    const lg = ctx.createLinearGradient(0, rect.y, 0, rect.y + rect.h);
    lg.addColorStop(0, th.bgTop);
    lg.addColorStop(1, th.bgBot);
    ctx.fillStyle = lg;
    ctx.fill();
    ctx.save();
    ctx.shadowColor = interactive ? T.LANE_FRAME_OWN_GLOW : T.LANE_FRAME_RIVAL_GLOW;
    ctx.shadowBlur = 16 * u;
    ctx.strokeStyle = interactive ? T.LANE_FRAME_OWN : T.LANE_FRAME_RIVAL;
    ctx.lineWidth = 2.5 * u;
    roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 12 * u);
    ctx.stroke();
    ctx.restore();

    ctx.save();
    roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 12 * u);
    ctx.clip();

    // optional forged backdrop, else themed gradient already painted (covers the lane via the camera)
    const bgC = this.toScreen(cam, LANE_W / 2, LANE_H / 2);
    drawSprite(ctx, `lane-bg-${this.mapKey}`, bgC.x, bgC.y, Math.max(LANE_W, LANE_H) * cam.s, 0.5);

    // track (double-stroke: dark casing then themed surface)
    const strokeTrack = (width: number, color: string) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width * sc;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.beginPath();
      map.path.forEach((p, i) => {
        const s = this.toScreen(cam, p.x, p.y);
        i === 0 ? ctx.moveTo(s.x, s.y) : ctx.lineTo(s.x, s.y);
      });
      ctx.stroke();
    };
    strokeTrack(22, th.trackEdge);
    strokeTrack(15, th.track);

    // entrance (maw) / exit (heart)
    const start = this.toScreen(cam, map.path[0].x, map.path[0].y);
    const end = this.toScreen(cam, map.path[map.path.length - 1].x, map.path[map.path.length - 1].y);
    glowDot(ctx, start.x, start.y, 11 * sc, T.ENTRANCE);
    glowDot(ctx, end.x, end.y, 11 * sc, T.EXIT);

    // free placement — no fixed nodes; `placing` gates the ghost preview below
    const placing = interactive && o.ui.placing && frame?.mode === "playing";

    // tracers — color by damage type; WIDTH + projectile head scale with the firing
    // tower's tier (tr.w), so upgrades visibly change the shot. The head is shaped
    // by damage type (dart / orb / shard / spark / ring) for per-category variety.
    if (frame && side) {
      for (const tr of frame.tracers) {
        if (tr.s !== side.i) continue;
        const a = this.toScreen(cam, tr.x0, tr.y0);
        const b = this.toScreen(cam, tr.x1, tr.y1);
        const tw = tr.w ?? 0;
        const glow = T.DMG_GLOW[tr.d as keyof typeof T.DMG_GLOW] ?? "#fff";
        const core = T.DMG_COLOR[tr.d as keyof typeof T.DMG_COLOR] ?? "#fff";
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        ctx.lineCap = "round";
        ctx.strokeStyle = glow;
        ctx.globalAlpha = 0.35;
        ctx.lineWidth = (4 + tw * 1.4) * u;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        ctx.globalAlpha = 0.95;
        ctx.strokeStyle = core;
        ctx.lineWidth = (1.6 + tw * 0.5) * u;
        ctx.stroke();
        projHead(ctx, b.x, b.y, (2.6 + tw * 1.0) * u, tr.d, ang, core);
        ctx.globalAlpha = 1;
      }
    }

    // creeps / sent troops
    if (side) {
      for (const cr of side.creeps) {
        const def = getCreepDef(cr.t);
        if (!def) continue;
        const s = this.toScreen(cam, cr.x, cr.y);
        const boss = def.props.includes("boss") || def.props.includes("behemoth");
        // bigger on-screen size, and BIG creeps/bosses scale up more (feedback). HP bar sits
        // below the sprite, so its reference radius is half the on-screen sprite size.
        const sizeMul = def.radius >= 18 ? 3.7 : 3.2;
        const drawR = def.radius * sizeMul * sc;
        // Creep/troop sprites are authored UPRIGHT (front-facing), not top-down, so rotating
        // them to follow the track looks wrong — draw them upright (no path rotation). Towers
        // ARE top-down, so they still rotate to aim (below). (feedback: monster orientation)
        const rot = 0;
        if (drawSprite(ctx, cr.t, s.x, s.y, drawR, 1, rot)) drawCreepFx(ctx, s.x, s.y, Math.max(6, drawR / 2), cr.h, cr.o === 1);
        else drawCreep(ctx, s.x, s.y, Math.max(5, def.radius * 1.3 * sc), def.color, cr.h, cr.o === 1, boss);
      }
    }

    // towers
    if (side) {
      for (const t of side.towers) {
        const def = getTower(t.d);
        if (!def) continue;
        const s = this.toScreen(cam, t.x, t.y); // free-placement position
        const meta = CATEGORY_META[def.category];
        const tier = Math.max(t.a, t.b, t.c);
        if (interactive && o.ui.selected === t.id) {
          const stats = computeTowerStats(def, [t.a, t.b, t.c]); // full fold only for the selected tower's range ring
          ctx.strokeStyle = "rgba(255,255,255,0.30)";
          ctx.fillStyle = "rgba(157,107,255,0.08)";
          ctx.lineWidth = 1.6 * u;
          ctx.beginPath();
          ctx.arc(s.x, s.y, stats.range * sc, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
        const r = Math.max(14 * u, 20 * sc); // scale towers with the lane zoom (bigger — easier to see)
        const elite = tier >= 3;
        // per-path sprite: the dominant upgrade path's form (shown at tier ≥2), falling back to
        // the generic elite then the base sprite until that path-variant PNG is forged. All art
        // is top-down → rotate whenever the chosen sprite is loaded; else aim-barrel + token.
        const variant = towerVariantId(def.key, t.a, t.b, t.c, t.lp);
        const sid = spriteReady(variant)
          ? variant
          : elite && spriteReady(towerSpriteId(def.key, true))
            ? towerSpriteId(def.key, true)
            : towerSpriteId(def.key, false);
        if (spriteReady(sid)) {
          drawSprite(ctx, sid, s.x, s.y, r * 2.8, interactive ? 1 : 0.62, t.f + Math.PI / 2);
        } else {
          this.drawAimBarrel(ctx, s.x, s.y, r, t.f, tier, towerDmgType(def, [t.a, t.b, t.c]), t.fl === 1, interactive);
          drawToken(ctx, meta.shape, s.x, s.y, r, meta.color, def.token, { dim: !interactive });
        }
        if (interactive && !o.ui.placing) this.regions.push({ x: s.x - r, y: s.y - r, w: r * 2, h: r * 2, action: { kind: "tower", id: t.id } });
      }
    }

    // node sparks + particles + popups (this side)
    for (const sp of this.nodeSparks) {
      if (sp.side !== sideIdx) continue;
      const s = this.toScreen(cam, sp.x, sp.y);
      ctx.beginPath();
      ctx.arc(s.x, s.y, 8 * u + sp.life * 80, 0, Math.PI * 2);
      ctx.strokeStyle = T.NODE_PLACE;
      ctx.globalAlpha = Math.max(0, 1 - sp.life / 0.25);
      ctx.lineWidth = 2 * u;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    for (const p of this.particles) {
      if (p.side !== sideIdx) continue;
      const s = this.toScreen(cam, p.x, p.y);
      ctx.globalAlpha = Math.max(0, 1 - p.life / p.max);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(s.x, s.y, p.r * u, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    for (const p of this.popups) {
      if (p.side !== sideIdx) continue;
      const s = this.toScreen(cam, p.x, p.y);
      ctx.globalAlpha = Math.max(0, 1 - p.life / p.max);
      ctx.fillStyle = p.color;
      ctx.font = `bold ${Math.round(13 * u)}px ui-monospace, monospace`;
      ctx.textAlign = "center";
      ctx.fillText(p.text, s.x, s.y);
    }
    ctx.globalAlpha = 1;

    // placing ghost — snap to the lane point under the cursor, tint by validity
    if (placing && o.ui.placing) {
      const def = getTower(o.ui.placing);
      const inLane =
        o.pointer.x >= cam.panel.x && o.pointer.x <= cam.panel.x + cam.panel.w &&
        o.pointer.y >= cam.panel.y && o.pointer.y <= cam.panel.y + cam.panel.h;
      if (def && inLane) {
        const meta = CATEGORY_META[def.category];
        const lx = cam.fx + (o.pointer.x - (cam.panel.x + cam.panel.w / 2)) / cam.s;
        const ly = cam.fy + (o.pointer.y - (cam.panel.y + cam.panel.h / 2)) / cam.s;
        const ok = isPlaceable(geometryOf(this.mapKey), side?.towers ?? [], lx, ly);
        const sp = this.toScreen(cam, lx, ly);
        const gr = Math.max(14 * u, 20 * cam.s);
        // range circle preview
        const stats = computeTowerStats(def, [0, 0, 0]);
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, stats.range * cam.s, 0, Math.PI * 2);
        ctx.fillStyle = ok ? "rgba(127,255,170,0.08)" : "rgba(255,90,110,0.10)";
        ctx.strokeStyle = ok ? "rgba(127,255,170,0.5)" : "rgba(255,90,110,0.5)";
        ctx.lineWidth = 1.5 * u;
        ctx.fill();
        ctx.stroke();
        // ghost tower + validity ring
        if (!drawSprite(ctx, towerSpriteId(def.key, false), sp.x, sp.y, gr * 2.8, ok ? 0.85 : 0.45))
          drawToken(ctx, meta.shape, sp.x, sp.y, gr, meta.color, def.token, { dim: true });
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, gr, 0, Math.PI * 2);
        ctx.strokeStyle = ok ? "#7fffaa" : "#ff5a6e";
        ctx.lineWidth = 2 * u;
        ctx.stroke();
      }
    }

    ctx.restore(); // clip
    ctx.restore(); // shake translate
  }

  /** A rotating turret barrel that points at the tower's current target (tower.facing).
   *  Color + girth + muzzle scale with damage type & tier, so an upgrade visibly re-arms
   *  it. Drawn under the body so only the protruding muzzle shows past the silhouette. */
  private drawAimBarrel(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, facing: number, tier: number, dmg: string, firing: boolean, interactive: boolean): void {
    const u = this.u;
    const col = T.DMG_COLOR[dmg as keyof typeof T.DMG_COLOR] ?? "#fff";
    const len = r * (1.12 + 0.14 * tier);
    const wdt = Math.max(2 * u, r * (0.2 + 0.05 * tier));
    const ex = x + Math.cos(facing) * len;
    const ey = y + Math.sin(facing) * len;
    ctx.save();
    ctx.globalAlpha = interactive ? 0.95 : 0.55;
    ctx.lineCap = "round";
    ctx.strokeStyle = "rgba(0,0,0,0.5)"; // dark casing
    ctx.lineWidth = wdt + 2 * u;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    ctx.strokeStyle = col; // barrel core, tinted by damage type
    ctx.lineWidth = wdt;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    if (firing) {
      ctx.shadowColor = col;
      ctx.shadowBlur = 9 * u;
    }
    projHead(ctx, ex, ey, wdt * (firing ? 1.2 : 0.85), dmg, facing, col); // muzzle bulb / projectile head
    ctx.restore();
  }

  private drawSeam(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, frame: Frame | null): void {
    const u = this.u;
    const g = ctx.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, "rgba(157,107,255,0.0)");
    g.addColorStop(0.5, "rgba(157,107,255,0.6)");
    g.addColorStop(1, "rgba(157,107,255,0.0)");
    ctx.fillStyle = g;
    ctx.fillRect(x + w / 2 - 1.5 * u, y, 3 * u, h);
    // VS chip
    ctx.fillStyle = "#1b1a3a";
    ctx.beginPath();
    ctx.arc(x + w / 2, y + h / 2, 16 * u, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = T.MATCH;
    ctx.lineWidth = 1.6 * u;
    ctx.stroke();
    ctx.fillStyle = T.INK;
    ctx.font = `bold ${Math.round(12 * u)}px ui-monospace, monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("VS", x + w / 2, y + h / 2 + 1);
  }

  // ---- center send-queue column (feedback: show the queue where the lanes meet) ----
  /** Render YOUR pending sends as a vertical stack centered on the seam: the FRONT (currently
   *  charging/deploying) chip at the top, the back of the queue lower down — the stack shifts up
   *  as each send fires. Owner-only data (`side.q`), so the rival never sees what you're queuing. */
  private drawQueueColumn(ctx: CanvasRenderingContext2D, cx: number, top: number, laneH: number, side: RenderSide): void {
    const u = this.u;
    const q = side.q ?? [];
    if (q.length === 0) return;
    const chip = 30 * u;
    const step = chip + 9 * u;
    // band: just under the resource bar, down to a clearance above the central VS chip
    const bandTop = top + 26 * u;
    const bandBot = top + laneH / 2 - 26 * u;
    const maxChips = Math.max(1, Math.floor((bandBot - bandTop) / step));
    const visible = Math.min(q.length, maxChips);
    const pulse = 0.5 + 0.5 * Math.sin(this.nowMs() / 180);

    ctx.fillStyle = T.DIM;
    ctx.font = `bold ${Math.round(8.5 * u)}px ui-monospace, monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.fillText("QUEUE", cx, bandTop - 7 * u);

    for (let i = 0; i < visible; i += 1) {
      const item = q[i];
      const send = SENDS[item.k];
      const cy = bandTop + chip / 2 + i * step;
      const front = i === 0;
      const eco = send ? send.ecoBump : 0;
      const accent = eco < 0 ? T.LOSE : T.ECO; // red border = power send (−eco) · green = eco send (+eco)
      // chip background
      roundRect(ctx, cx - chip / 2, cy - chip / 2, chip, chip, 7 * u);
      ctx.fillStyle = "#15132b";
      ctx.globalAlpha = front ? 1 : 0.9;
      ctx.fill();
      ctx.lineWidth = (front ? 2.2 : 1.2) * u;
      ctx.strokeStyle = front ? `rgba(157,107,255,${(0.55 + 0.45 * pulse).toFixed(3)})` : accent;
      ctx.stroke();
      ctx.globalAlpha = 1;
      // the real sent-troop sprite → fall back to its movement-type indicator glyph
      const drew = send ? drawSprite(ctx, send.creep, cx, cy, chip * 0.82) : false;
      if (!drew && send) drawIndicator(ctx, troopTypes(send.creep)[0] ?? "ground", cx, cy, 8 * u);
      // remaining-body badge
      if (item.n > 1) {
        ctx.fillStyle = accent;
        ctx.font = `bold ${Math.round(9 * u)}px ui-monospace, monospace`;
        ctx.textAlign = "right";
        ctx.textBaseline = "bottom";
        ctx.fillText(`×${item.n}`, cx + chip / 2 - 2 * u, cy + chip / 2 + 1 * u);
      }
      // front chip: an "up" cue — it's deploying and the stack shifts up behind it
      if (front) {
        ctx.fillStyle = `rgba(157,107,255,${(0.4 + 0.6 * pulse).toFixed(3)})`;
        ctx.font = `bold ${Math.round(11 * u)}px ui-monospace, monospace`;
        ctx.textAlign = "center";
        ctx.textBaseline = "bottom";
        ctx.fillText("▲", cx, cy - chip / 2 - 1 * u);
      }
    }
    // overflow marker when the queue is taller than the band (clamped to stay clear of the VS chip)
    if (q.length > visible) {
      const oy = Math.min(bandTop + chip / 2 + visible * step, bandBot - 4 * u);
      ctx.fillStyle = T.MATCH;
      ctx.font = `bold ${Math.round(10 * u)}px ui-monospace, monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(`+${q.length - visible}`, cx, oy);
    }
  }

  // ---- resource bar ----
  private drawResourceBar(ctx: CanvasRenderingContext2D, rect: Box, side: RenderSide | null, own: boolean, frame: Frame | null): void {
    const u = this.u;
    roundRect(ctx, rect.x + 2, rect.y + 4 * u, rect.w - 4, rect.h - 8 * u, 8 * u);
    ctx.fillStyle = own ? T.PANEL_HI : T.PANEL_LO;
    ctx.globalAlpha = own ? 1 : 0.82;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = own ? "rgba(61,220,151,0.4)" : "rgba(255,77,109,0.35)";
    ctx.lineWidth = 1.2 * u;
    ctx.stroke();

    const cy = rect.y + rect.h / 2 + 1;
    const big = `${Math.round(20 * u)}px`;
    ctx.textBaseline = "middle";
    if (!side) {
      ctx.fillStyle = T.DIM;
      ctx.font = `${Math.round(12 * u)}px ui-monospace, monospace`;
      ctx.textAlign = own ? "left" : "right";
      ctx.fillText(own ? "YOU" : "RIVAL", own ? rect.x + 14 * u : rect.x + rect.w - 14 * u, cy);
      return;
    }
    const chips: { t: string; c: string }[] = [];
    chips.push({ t: `♥${side.lives}`, c: side.lives <= 50 ? T.LIVES_LOW : T.LIVES_OK });
    chips.push({ t: `▲${(side.eco / (ECO_TICK_MS / 1000)).toFixed(1)}/s`, c: T.ECO }); // income/sec (eco paid every 4s)
    chips.push({ t: `R${frame?.round ?? 0}`, c: T.ROUND });
    if (side.incoming > 0) chips.push({ t: `⚠${side.incoming}`, c: T.LOSE });
    ctx.font = `bold ${big} ui-monospace, monospace`;
    if (own) {
      let bx = rect.x + 14 * u;
      if (side.cash >= 0) bx = drawPrice(ctx, bx, cy, Math.floor(side.cash), T.CASH, 18 * u) + 16 * u; // credit token + cash
      for (const ch of chips) {
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillStyle = ch.c;
        ctx.fillText(ch.t, bx, cy);
        bx += ctx.measureText(ch.t).width + 16 * u;
      }
    } else {
      let bx = rect.x + rect.w - 14 * u;
      for (const ch of chips) {
        ctx.textAlign = "right";
        ctx.fillStyle = ch.c;
        ctx.fillText(ch.t, bx, cy);
        bx -= ctx.measureText(ch.t).width + 16 * u;
      }
      // rival label far-right small
      ctx.textAlign = "right";
      ctx.fillStyle = T.DIM;
      ctx.font = `${Math.round(11 * u)}px ui-monospace, monospace`;
      ctx.fillText("RIVAL", rect.x + rect.w - 14 * u, rect.y + rect.h - 8 * u);
    }
  }

  // ---- shop dock ----
  private drawShopDock(ctx: CanvasRenderingContext2D, rect: Box, cash: number, o: RenderOpts, frame: Frame | null): void {
    const u = this.u;
    panel(ctx, rect, u);
    ctx.fillStyle = T.DIM;
    ctx.font = `bold ${Math.round(12 * u)}px ui-monospace, monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.fillText("SHOP", rect.x + rect.w / 2, rect.y + 18 * u);

    const chipH = 40 * u;
    const tileGap = 6 * u;
    const tileH2 = 60 * u; // taller card — room for a category-colour headshot + clean price
    const areaTop = rect.y + 28 * u;
    const areaBot = rect.y + rect.h - chipH - 10 * u;
    const areaH = areaBot - areaTop;
    const contentH = SHOP_ORDER.length * (tileH2 + tileGap) - tileGap;
    this.shopMaxScroll = Math.max(0, contentH - areaH);
    this.shopScroll = clamp(this.shopScroll, 0, this.shopMaxScroll);
    this.shopRect = { x: rect.x, y: areaTop, w: rect.w, h: areaH };

    ctx.save();
    roundRect(ctx, rect.x + 4 * u, areaTop - 2 * u, rect.w - 8 * u, areaH + 4 * u, 6 * u);
    ctx.clip();
    SHOP_ORDER.forEach((key, i) => {
      const y = areaTop + i * (tileH2 + tileGap) - this.shopScroll;
      if (y + tileH2 < areaTop - 4 * u || y > areaBot + 4 * u) return; // off-view: skip draw + region
      const def = TOWERS[key];
      const meta = CATEGORY_META[def.category];
      const x = rect.x + 6 * u;
      const w = rect.w - 12 * u;
      const unlocked = isUnlocked(o.profile, key);
      const afford = unlocked && cash >= def.cost;
      const armed = o.ui.placing === key;
      // card
      roundRect(ctx, x, y, w, tileH2, 7 * u);
      ctx.fillStyle = armed ? "#20283e" : "#161a28";
      ctx.fill();
      ctx.strokeStyle = armed ? meta.color : "#2a3146";
      ctx.lineWidth = armed ? 2 * u : 1 * u;
      ctx.stroke();
      // headshot square on a category-colour background (the "card portrait")
      const hs = tileH2 - 10 * u;
      const hx = x + 5 * u;
      const hy = y + 5 * u;
      ctx.save();
      roundRect(ctx, hx, hy, hs, hs, 5 * u);
      ctx.clip();
      ctx.globalAlpha = unlocked ? 1 : 0.4;
      ctx.fillStyle = meta.color;
      ctx.fillRect(hx, hy, hs, hs);
      const hg = ctx.createRadialGradient(hx + hs * 0.32, hy + hs * 0.26, hs * 0.1, hx + hs * 0.5, hy + hs * 0.55, hs * 0.85);
      hg.addColorStop(0, "rgba(255,255,255,0.26)");
      hg.addColorStop(1, "rgba(0,0,0,0.34)");
      ctx.fillStyle = hg;
      ctx.fillRect(hx, hy, hs, hs);
      ctx.globalAlpha = unlocked ? 1 : 0.5;
      const pcx = hx + hs / 2;
      const pcy = hy + hs / 2;
      // portrait headshot → fall back to the lane sprite → token glyph
      if (!drawSprite(ctx, portraitSpriteId(key, false), pcx, pcy, hs)) {
        if (!drawSprite(ctx, towerSpriteId(key, false), pcx, pcy, hs * 0.92)) {
          drawToken(ctx, meta.shape, pcx, pcy, hs * 0.3, "#ffffff", def.token);
        }
      }
      ctx.globalAlpha = 1;
      ctx.restore();
      // name + clean price to the right of the headshot
      const tx = hx + hs + 7 * u;
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      ctx.fillStyle = unlocked ? T.INK : T.DIM;
      ctx.font = `bold ${Math.round(11 * u)}px ui-monospace, monospace`;
      ctx.fillText(def.name.slice(0, 11), tx, y + tileH2 * 0.40);
      ctx.font = `${Math.round(11 * u)}px ui-monospace, monospace`;
      if (unlocked) {
        drawPrice(ctx, tx, y + tileH2 * 0.70, def.cost, afford ? "#9be07a" : T.LOSE, 13 * u);
      } else {
        ctx.fillStyle = T.DIM;
        ctx.textBaseline = "middle";
        ctx.fillText(`🔒 ⛬${unlockCost(key)}`, tx, y + tileH2 * 0.70);
        ctx.textBaseline = "alphabetic";
      }
      // clickable region, clamped to the visible band so off-band clicks don't register
      const ry = Math.max(y, areaTop);
      const rh = Math.min(y + tileH2, areaBot) - ry;
      if (rh > 10 * u) {
        this.regions.push({ x, y: ry, w, h: rh, action: unlocked ? { kind: "palette", tower: key } : { kind: "shopLocked", tower: key } });
      }
    });
    ctx.restore();

    // scrollbar thumb (only when the list overflows)
    if (this.shopMaxScroll > 0) {
      const thumbH = Math.max(20 * u, areaH * (areaH / contentH));
      const thumbY = areaTop + (areaH - thumbH) * (this.shopScroll / this.shopMaxScroll);
      roundRect(ctx, rect.x + rect.w - 6 * u, thumbY, 3 * u, thumbH, 1.5 * u);
      ctx.fillStyle = "rgba(157,107,255,0.55)";
      ctx.fill();
    }

    // account chip (also the ARMORY button)
    const cy = rect.y + rect.h - chipH - 4 * u;
    const lp = levelProgress(o.profile.lifetimeXp);
    roundRect(ctx, rect.x + 6 * u, cy, rect.w - 12 * u, chipH, 6 * u);
    ctx.fillStyle = "#1a1838";
    ctx.fill();
    ctx.strokeStyle = T.MATCH;
    ctx.lineWidth = 1.2 * u;
    ctx.stroke();
    ctx.fillStyle = T.INK;
    ctx.font = `bold ${Math.round(11 * u)}px ui-monospace, monospace`;
    ctx.textAlign = "left";
    ctx.fillText(`LV ${lp.level}  ⛬${o.profile.xp}`, rect.x + 12 * u, cy + 15 * u);
    // xp bar
    const bx = rect.x + 12 * u;
    const bw = rect.w - 24 * u;
    roundRect(ctx, bx, cy + 20 * u, bw, 5 * u, 2.5 * u);
    ctx.fillStyle = "#2a2850";
    ctx.fill();
    roundRect(ctx, bx, cy + 20 * u, bw * Math.max(0.02, lp.into / lp.need), 5 * u, 2.5 * u);
    ctx.fillStyle = T.MATCH;
    ctx.fill();
    ctx.fillStyle = T.DIM;
    ctx.font = `${Math.round(9 * u)}px ui-monospace, monospace`;
    ctx.fillText("ARMORY ▸", rect.x + 12 * u, cy + 34 * u);
    this.regions.push({ x: rect.x + 6 * u, y: cy, w: rect.w - 12 * u, h: chipH, action: { kind: "armory" } });
  }

  // ---- send dock ----
  private drawSendDock(ctx: CanvasRenderingContext2D, rect: Box, side: RenderSide | null, cash: number, frame: Frame | null): void {
    const u = this.u;
    panel(ctx, rect, u);
    ctx.fillStyle = T.DIM;
    ctx.font = `bold ${Math.round(12 * u)}px ui-monospace, monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.fillText("SEND ▸", rect.x + rect.w / 2, rect.y + 18 * u);

    // The dock is a SCROLLABLE shop-style list (like the tower shop) of every AVAILABLE send:
    // each owned tower's base troop + any PATH-UNLOCKED variant (rush/power/eco). The hidden queue
    // is shown in the center seam now (drawQueueColumn), so it isn't duplicated here.
    const sends = side ? availableSends(side) : [];
    const waveH = 44 * u; // reserved bottom WAVE chip
    const areaTop = rect.y + 26 * u;
    const areaBot = rect.y + rect.h - waveH;
    const areaH = areaBot - areaTop;
    const tileH = 58 * u;
    const gap = 6 * u;
    const contentH = sends.length * (tileH + gap) - gap;
    this.sendMaxScroll = Math.max(0, contentH - areaH);
    this.sendScroll = clamp(this.sendScroll, 0, this.sendMaxScroll);
    this.sendRect = { x: rect.x, y: areaTop, w: rect.w, h: areaH };

    if (sends.length === 0) {
      ctx.fillStyle = T.DIM;
      ctx.font = `${Math.round(10 * u)}px ui-monospace, monospace`;
      ctx.textAlign = "center";
      wrapText(ctx, "build towers to unlock their attack-troops", rect.x + rect.w / 2, areaTop + 16 * u, rect.w - 16 * u, 13 * u);
    }

    ctx.save();
    roundRect(ctx, rect.x + 4 * u, areaTop - 2 * u, rect.w - 8 * u, areaH + 4 * u, 6 * u);
    ctx.clip();
    sends.forEach((send, i) => {
      const y = areaTop + i * (tileH + gap) - this.sendScroll;
      if (y + tileH < areaTop - 4 * u || y > areaBot + 4 * u) return; // off-view: skip draw + region
      const x = rect.x + 6 * u;
      const w = rect.w - 12 * u;
      const afford = cash >= send.cost;
      const cat = getTower(send.fromTower)?.category ?? "marksmen";
      const meta = CATEGORY_META[cat];
      const accent = send.tag === "rush" ? "#ff5a4a" : send.ecoBump > 0 ? T.ECO : getCreepDef(send.creep)?.lifeGainOnLeak ? "#5fe0a0" : T.MATCH;
      // card
      roundRect(ctx, x, y, w, tileH, 7 * u);
      ctx.fillStyle = "#161226";
      ctx.globalAlpha = afford ? 1 : 0.5;
      ctx.fill();
      ctx.strokeStyle = accent;
      ctx.lineWidth = (send.tag === "rush" ? 2 : 1.3) * u;
      ctx.stroke();
      // troop headshot square on a category-colour background (mirrors the shop card)
      const hs = tileH - 10 * u;
      const hx = x + 5 * u;
      const hy = y + 5 * u;
      ctx.save();
      roundRect(ctx, hx, hy, hs, hs, 5 * u);
      ctx.clip();
      ctx.fillStyle = meta.color;
      ctx.fillRect(hx, hy, hs, hs);
      const hg = ctx.createRadialGradient(hx + hs * 0.32, hy + hs * 0.26, hs * 0.1, hx + hs * 0.5, hy + hs * 0.55, hs * 0.85);
      hg.addColorStop(0, "rgba(255,255,255,0.26)");
      hg.addColorStop(1, "rgba(0,0,0,0.34)");
      ctx.fillStyle = hg;
      ctx.fillRect(hx, hy, hs, hs);
      if (!drawSprite(ctx, send.creep, hx + hs / 2, hy + hs / 2, hs * 0.9)) {
        drawIndicator(ctx, troopTypes(send.creep)[0] ?? "ground", hx + hs / 2, hy + hs / 2, hs * 0.28);
      }
      ctx.restore();
      // name + indicators + price/eco to the right of the headshot
      const tx = hx + hs + 7 * u;
      ctx.textAlign = "left";
      ctx.fillStyle = afford ? T.INK : T.DIM;
      ctx.font = `bold ${Math.round(10 * u)}px ui-monospace, monospace`;
      ctx.fillText(send.name.slice(0, 12), tx, y + tileH * 0.32);
      // RUSH badge
      if (send.tag === "rush") {
        ctx.fillStyle = "#ff5a4a";
        ctx.font = `bold ${Math.round(8 * u)}px ui-monospace, monospace`;
        ctx.fillText("⚡RUSH", tx, y + tileH * 0.52);
      } else {
        const types = troopTypes(send.creep);
        let ix = tx + 6 * u;
        for (const ty of types) {
          drawIndicator(ctx, ty, ix, y + tileH * 0.50, 6 * u);
          ix += 16 * u;
        }
      }
      const ey = y + tileH * 0.78;
      ctx.font = `${Math.round(10 * u)}px ui-monospace, monospace`;
      drawPrice(ctx, tx, ey, send.cost, afford ? T.CASH : T.LOSE, 11 * u);
      ctx.textAlign = "right";
      const eb = send.ecoBump;
      ctx.fillStyle = eb < 0 ? T.LOSE : T.ECO; // ▲ grows eco · ▼ spends it for pressure
      ctx.fillText(eb < 0 ? `▼${Math.abs(eb).toFixed(1)}` : `▲${eb.toFixed(1)}`, x + w - 8 * u, ey);
      ctx.textAlign = "left";
      ctx.globalAlpha = 1;
      // clickable region clamped to the visible band
      const ry = Math.max(y, areaTop);
      const rh = Math.min(y + tileH, areaBot) - ry;
      if (rh > 10 * u && afford) this.regions.push({ x, y: ry, w, h: rh, action: { kind: "send", send: send.key } });
    });
    ctx.restore();

    // scrollbar thumb (only when the list overflows)
    if (this.sendMaxScroll > 0) {
      const thumbH = Math.max(20 * u, areaH * (areaH / contentH));
      const thumbY = areaTop + (areaH - thumbH) * (this.sendScroll / this.sendMaxScroll);
      roundRect(ctx, rect.x + rect.w - 6 * u, thumbY, 3 * u, thumbH, 1.5 * u);
      ctx.fillStyle = "rgba(157,107,255,0.55)";
      ctx.fill();
    }

    // wave chip bottom
    const cy = rect.y + rect.h - 40 * u;
    ctx.fillStyle = T.DIM;
    ctx.font = `bold ${Math.round(11 * u)}px ui-monospace, monospace`;
    ctx.textAlign = "center";
    ctx.fillText(`WAVE`, rect.x + rect.w / 2, cy + 15 * u);
    ctx.fillStyle = T.ROUND;
    ctx.font = `bold ${Math.round(18 * u)}px ui-monospace, monospace`;
    ctx.fillText(`${frame?.round ?? 0}`, rect.x + rect.w / 2, cy + 34 * u);
  }

  // ---- upgrade overlay ----
  private drawUpgradeOverlay(ctx: CanvasRenderingContext2D, lane: Box, side: RenderSide | null, o: RenderOpts, cash: number): void {
    const u = this.u;
    const tower = side && o.ui.selected != null ? side.towers.find((t) => t.id === o.ui.selected) : null;
    const def = tower ? getTower(tower.d) : null;
    if (!tower || !def) return;
    const meta = CATEGORY_META[def.category];
    const w = Math.min(lane.w * 0.94, 380 * u);
    const h = 212 * u;
    const x = lane.x + (lane.w - w) / 2;
    const y = lane.y + lane.h - h - 8 * u;
    roundRect(ctx, x, y, w, h, 10 * u);
    ctx.fillStyle = "rgba(18,18,42,0.94)";
    ctx.fill();
    ctx.strokeStyle = meta.color;
    ctx.lineWidth = 1.6 * u;
    ctx.stroke();

    ctx.fillStyle = meta.color;
    ctx.font = `bold ${Math.round(13 * u)}px ui-monospace, monospace`;
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(`${def.name}  ${tower.a}-${tower.b}-${tower.c}`, x + 12 * u, y + 18 * u);
    // sell + close
    const refund = Math.floor(towerTotalCost(def, [tower.a, tower.b, tower.c]) * SELL_REFUND);
    this.button(ctx, x + w - 150 * u, y + 6 * u, 96 * u, 18 * u, `SELL +${refund}`, "", { color: T.LOSE, action: { kind: "sell" } });
    this.button(ctx, x + w - 48 * u, y + 6 * u, 40 * u, 18 * u, "✕", "", { color: "#3a4670", action: { kind: "cancel" } });

    const tiers: [number, number, number] = [tower.a, tower.b, tower.c];
    const masteryMax = maxBuyableTier(o.profile, def.key); // 2/3/4
    const rowY = y + 28 * u;
    const slot = 48 * u;
    const bw = 130 * u;
    const bx = x + w - bw - 10 * u;
    const leftW = Math.max(60 * u, bx - (x + 12 * u) - 8 * u); // floor so narrow lanes don't collapse the desc
    for (let p = 0; p < 3; p += 1) {
      const ry = rowY + p * slot;
      const path = def.paths[p];
      const maxT = maxTierOf(def, p);
      // line 1: path name + investment pips
      ctx.fillStyle = T.INK;
      ctx.font = `bold ${Math.round(10 * u)}px ui-monospace, monospace`;
      ctx.textAlign = "left";
      const nm = path.name.slice(0, 16);
      ctx.fillText(nm, x + 12 * u, ry + 11 * u);
      let px = x + 12 * u + ctx.measureText(nm).width + 8 * u;
      for (let i = 0; i < maxT; i += 1) {
        ctx.beginPath();
        ctx.arc(px + i * 9 * u, ry + 8 * u, 3 * u, 0, Math.PI * 2);
        ctx.fillStyle = i < tiers[p] ? meta.color : "#2a3146";
        ctx.fill();
      }
      // line 2+: what the NEXT upgrade actually does (the "why pick this path")
      const next = tiers[p] < maxT ? path.tiers[tiers[p]] : null;
      ctx.fillStyle = T.DIM;
      ctx.font = `${Math.round(9 * u)}px ui-monospace, monospace`;
      ctx.textAlign = "left";
      // cap at 2 lines so a long desc can never spill over the TARGET row / panel edge
      wrapText(ctx, next ? next.desc : "Path fully upgraded.", x + 12 * u, ry + 25 * u, leftW, 11 * u, 2);

      const cost = nextUpgradeCost(def, tiers, p);
      const legal = canUpgrade(def, tiers, p);
      const nextTier = tiers[p] + 1;
      const by = ry + 4 * u;
      const bh = 30 * u;
      if (cost != null && legal && nextTier <= masteryMax) {
        this.button(ctx, bx, by, bw, bh, `▲ ${path.tiers[tiers[p]].name.slice(0, 13)}`, `${cost}`, { color: meta.color, disabled: cash < cost, action: { kind: "up", path: p } });
      } else {
        roundRect(ctx, bx, by, bw, bh, 5 * u);
        ctx.fillStyle = "#1a2030";
        ctx.fill();
        ctx.fillStyle = "#6b7497";
        ctx.font = `${Math.round(9 * u)}px ui-monospace, monospace`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const txt = tiers[p] >= maxT ? "MAX" : nextTier > masteryMax && legal ? "🔒 Master in Armory" : "—";
        ctx.fillText(txt, bx + bw / 2, by + bh / 2);
        ctx.textBaseline = "alphabetic";
      }
    }
    // target row
    const modes: TargetMode[] = ["first", "last", "strong", "close"];
    const cur = modes[tower.tg] ?? "first";
    this.button(ctx, x + 12 * u, y + h - 22 * u, 130 * u, 17 * u, `TARGET: ${cur.toUpperCase()}`, "", { color: "#3a4670", action: { kind: "target" } });
    // what this tower can HIT (feedback): ground always; + camo if it detects; + air if anti-air
    const tstats = computeTowerStats(def, [tower.a, tower.b, tower.c]);
    const hits = ["ground"];
    if (tstats.detect) hits.push("camo");
    if (tstats.antiAir) hits.push("fly");
    const hy = y + h - 13 * u;
    ctx.fillStyle = T.DIM;
    ctx.font = `${Math.round(9 * u)}px ui-monospace, monospace`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    let hx = x + w - 16 * u * hits.length - 40 * u;
    ctx.fillText("HITS", hx, hy);
    hx += 30 * u;
    for (const ht of hits) {
      drawIndicator(ctx, ht, hx, hy, 6 * u);
      hx += 16 * u;
    }
    ctx.textBaseline = "alphabetic";
  }

  // ---- ESC button + menu ----
  private drawEscButton(ctx: CanvasRenderingContext2D, cx: number, cy: number): void {
    const u = this.u;
    const w = 92 * u;
    const h = 22 * u;
    this.button(ctx, cx - w / 2, cy - h / 2, w, h, "⏸ MENU (M)", "", { color: T.MATCH, action: { kind: "esc" } });
  }
  private drawEscMenu(ctx: CanvasRenderingContext2D, w: number, h: number, o: RenderOpts): void {
    const u = this.u;
    ctx.fillStyle = "rgba(6,7,16,0.78)";
    ctx.fillRect(0, 0, w, h);
    const pw = Math.min(o.howto ? 380 * u : 340 * u, w - 32 * u); // wider for the troop key lines
    const ph = Math.min(o.howto ? 320 * u : 268 * u, h - 32 * u); // clamp to the viewport — never run off-screen
    const x = w / 2 - pw / 2;
    const y = Math.max(16 * u, h / 2 - ph / 2);
    panel(ctx, { x, y, w: pw, h: ph }, u);
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = T.MATCH;
    ctx.font = `bold ${Math.round(20 * u)}px ui-monospace, monospace`;
    ctx.fillText("NECROBYTE RIVALS", w / 2, y + 32 * u);
    if (!o.howto) {
      ctx.fillStyle = T.DIM;
      ctx.font = `${Math.round(10 * u)}px ui-monospace, monospace`;
      ctx.fillText("the match runs underneath — browse freely", w / 2, y + 50 * u);
    }
    if (o.howto) {
      ctx.textAlign = "left";
      ctx.fillStyle = T.INK;
      ctx.font = `${Math.round(11 * u)}px ui-monospace, monospace`;
      const tips = [
        "• BUILD: pick a tower (SHOP, left) → click a",
        "  spot on YOUR lane. UPGRADE: click it; each",
        "  path shows what its next tier does + the cost.",
        "• SEND (right): raid the rival. Sends QUEUE and",
        "  drip out — the rival can't see your queue.",
        "• TROOP KEY (shown on each send tile):",
        "   GND ground · FLY needs anti-air · CAMO needs",
        "   a detector · HVY armored · SPLIT spawns more",
        "   REGEN heals · JAM blocks detect · SWARM many",
        "• ECO: towers + ▲eco-sends grow income; ▼power",
        "  troops spend eco for pressure. No eco cap.",
        "• XP is credited LIVE per kill; unlock + master",
        "  towers in the ARMORY."
      ];
      tips.forEach((t, i) => ctx.fillText(t, x + 18 * u, y + 60 * u + i * 16 * u));
      this.button(ctx, w / 2 - 70 * u, y + ph - 38 * u, 140 * u, 26 * u, "◂ Back", "", { color: "#3a4670", action: { kind: "howto" } });
      return;
    }
    const items: { label: string; action: Action }[] = [
      { label: "▶ Resume", action: { kind: "resume" } },
      { label: "ⓘ How to Play", action: { kind: "howto" } },
      { label: "⛬ Armory", action: { kind: "armory" } },
      { label: "◂ Leave Game", action: { kind: "lobbyLeave" } },
      { label: "⌂ Back to Hub", action: { kind: "hub" } }
    ];
    items.forEach((it, i) => {
      this.button(ctx, w / 2 - 130 * u, y + 72 * u + i * 40 * u, 260 * u, 32 * u, it.label, "", { color: i === 0 ? T.LIVES_OK : "#3a4670", action: it.action });
    });
  }

  // ---- ARMORY store ----
  private drawArmory(ctx: CanvasRenderingContext2D, w: number, h: number, o: RenderOpts): void {
    const u = this.u;
    ctx.fillStyle = "rgba(6,7,16,0.93)";
    ctx.fillRect(0, 0, w, h);
    const p = o.profile;
    const lp = levelProgress(p.lifetimeXp);
    // header
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = T.MATCH;
    ctx.font = `bold ${Math.round(22 * u)}px ui-monospace, monospace`;
    ctx.fillText("⛬ ARMORY", w / 2, 30 * u);
    ctx.fillStyle = T.INK;
    ctx.font = `${Math.round(12 * u)}px ui-monospace, monospace`;
    ctx.fillText(`LV ${lp.level}   ⛬ ${p.xp} XP to spend   ·   unlock & master towers`, w / 2, 50 * u);
    this.button(ctx, w - 122 * u, 14 * u, 104 * u, 26 * u, "✕ Close", "", { color: "#3a4670", action: { kind: "armoryClose" } });

    // FIT-TO-VIEWPORT grid — pick the most columns that keep cards reasonably wide, derive the rows,
    // and clamp card HEIGHT to the available band so the grid NEVER runs off the bottom (it centers).
    const N = SHOP_ORDER.length;
    const top = 64 * u;
    const botMargin = 16 * u;
    const side = 22 * u;
    const gap = 9 * u;
    const availW = w - side * 2;
    const availH = h - top - botMargin;
    const cols = clamp(Math.floor((availW + gap) / (152 * u + gap)), 4, 8);
    const rows = Math.ceil(N / cols);
    const cardW = (availW - gap * (cols - 1)) / cols;
    const cardH = Math.min(150 * u, (availH - gap * (rows - 1)) / rows);
    const gridW = cols * cardW + gap * (cols - 1);
    const gridH = rows * cardH + gap * (rows - 1);
    const startX = (w - gridW) / 2;
    const startY = top + Math.max(0, (availH - gridH) / 2);

    SHOP_ORDER.forEach((key, i) => {
      const def = TOWERS[key];
      const meta = CATEGORY_META[def.category];
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = startX + col * (cardW + gap);
      const y = startY + row * (cardH + gap);
      const unlocked = isUnlocked(p, key);
      const tier = mt(p, key);
      roundRect(ctx, x, y, cardW, cardH, 9 * u);
      ctx.fillStyle = unlocked ? "#181734" : "#121024";
      ctx.fill();
      ctx.strokeStyle = unlocked ? meta.color : "#2a2a48";
      ctx.lineWidth = unlocked ? 2 * u : 1 * u;
      ctx.stroke();
      // headshot top-left: category-colour bg → portrait → lane sprite → token glyph
      const ihs = Math.min(52 * u, cardH * 0.42);
      const icx = x + 8 * u + ihs / 2;
      const icy = y + 8 * u + ihs / 2;
      ctx.save();
      roundRect(ctx, icx - ihs / 2, icy - ihs / 2, ihs, ihs, 5 * u);
      ctx.clip();
      ctx.globalAlpha = unlocked ? 1 : 0.35;
      ctx.fillStyle = meta.color;
      ctx.fillRect(icx - ihs / 2, icy - ihs / 2, ihs, ihs);
      const ig = ctx.createRadialGradient(icx - ihs * 0.18, icy - ihs * 0.2, ihs * 0.1, icx, icy, ihs * 0.7);
      ig.addColorStop(0, "rgba(255,255,255,0.24)");
      ig.addColorStop(1, "rgba(0,0,0,0.34)");
      ctx.fillStyle = ig;
      ctx.fillRect(icx - ihs / 2, icy - ihs / 2, ihs, ihs);
      if (!drawSprite(ctx, portraitSpriteId(key, tier >= 1), icx, icy, ihs)) {
        if (!drawSprite(ctx, towerSpriteId(key, tier >= 1), icx, icy, ihs * 0.92)) drawToken(ctx, meta.shape, icx, icy, 18 * u, "#ffffff", def.token);
      }
      ctx.globalAlpha = 1;
      ctx.restore();
      // name + category to the right of the headshot (truncated to fit the card)
      const tx = x + 8 * u + ihs + 7 * u;
      const textW = x + cardW - 8 * u - tx;
      ctx.textAlign = "left";
      ctx.fillStyle = unlocked ? T.INK : T.DIM;
      ctx.font = `bold ${Math.round(12 * u)}px ui-monospace, monospace`;
      ctx.fillText(ellipsize(ctx, def.name, textW), tx, y + 18 * u);
      ctx.fillStyle = meta.color;
      ctx.font = `${Math.round(9.5 * u)}px ui-monospace, monospace`;
      ctx.fillText(ellipsize(ctx, meta.label, textW), tx, y + 33 * u);
      // mastery label + a FULL-WIDTH action button pinned to the card bottom (always on-screen)
      const bx = x + 8 * u;
      const bw = cardW - 16 * u;
      const by = y + cardH - 28 * u;
      if (!unlocked) {
        const afford = p.xp >= unlockCost(key);
        this.button(ctx, bx, by, bw, 22 * u, `UNLOCK ⛬${unlockCost(key)}`, "", { color: afford ? T.LIVES_OK : "#3a4670", disabled: !afford, action: { kind: "armoryUnlock", tower: key } });
      } else {
        ctx.fillStyle = T.DIM;
        ctx.font = `${Math.round(9 * u)}px ui-monospace, monospace`;
        ctx.fillText(tier === 0 ? "Novice · T1-2" : tier === 1 ? "Adept · T3" : "Master · T4-5", tx, y + 48 * u);
        if (tier < 2) {
          const cost = MASTERY_COST[tier + 1];
          const afford = p.xp >= cost;
          this.button(ctx, bx, by, bw, 22 * u, tier === 0 ? `ADEPT ⛬${cost}` : `MASTER ⛬${cost}`, "", { color: afford ? T.CASH : "#3a4670", disabled: !afford, action: { kind: "armoryMastery", tower: key } });
        } else {
          ctx.fillStyle = T.CASH;
          ctx.textAlign = "center";
          ctx.font = `bold ${Math.round(11 * u)}px ui-monospace, monospace`;
          ctx.fillText("★ MASTERED", x + cardW / 2, by + 15 * u);
        }
      }
    });
  }

  // ---- LOBBY BROWSER (social server-list) ----
  /** Pre-blurred epic key art behind the menus, scale-to-COVER + a frost scrim. No RUNTIME blur
   *  (that renders black in headless) — the blur is baked into the forged `menu-bg` PNG. */
  private menuBackdrop(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const cover = Math.max(w, h * (1920 / 1080));
    if (!drawSprite(ctx, "menu-bg", w / 2, h / 2, cover)) {
      const g = ctx.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, "#221a44");
      g.addColorStop(0.5, "#120e28");
      g.addColorStop(1, "#08060f");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      const b = ctx.createRadialGradient(w / 2, -h * 0.05, 0, w / 2, -h * 0.05, h * 0.95);
      b.addColorStop(0, "rgba(157,107,255,0.20)");
      b.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = b;
      ctx.fillRect(0, 0, w, h);
    }
    ctx.fillStyle = "rgba(8,7,18,0.58)"; // frost scrim so the menus stay legible over any art
    ctx.fillRect(0, 0, w, h);
  }

  /** A small map preview: forged backdrop (cover) if present, else a themed gradient, with the
   *  actual track polyline traced in over it. */
  private mapThumb(ctx: CanvasRenderingContext2D, mapKey: string, x: number, y: number, w: number, h: number): void {
    const u = this.u;
    const def = MAPS[mapKey];
    const th = def?.theme ?? DEFAULT_THEME;
    ctx.save();
    roundRect(ctx, x, y, w, h, 4 * u);
    ctx.clip();
    const g = ctx.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, th.bgTop);
    g.addColorStop(1, th.bgBot);
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
    drawSprite(ctx, `lane-bg-${mapKey}`, x + w / 2, y + h / 2, Math.max(w, h));
    if (def) {
      ctx.strokeStyle = th.nodeTint;
      ctx.globalAlpha = 0.85;
      ctx.lineWidth = Math.max(1, 1.6 * u);
      ctx.lineJoin = "round";
      ctx.beginPath();
      def.path.forEach((p, i) => {
        const px = x + (p.x / LANE_W) * w;
        const py = y + (p.y / LANE_H) * h;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  private drawLobbyBrowser(ctx: CanvasRenderingContext2D, w: number, h: number, o: RenderOpts): void {
    const u = this.u;
    this.menuBackdrop(ctx, w, h);
    ctx.textBaseline = "alphabetic";

    // header
    ctx.textAlign = "center";
    ctx.font = `bold ${Math.round(34 * u)}px ui-monospace, monospace`;
    ctx.fillStyle = "rgba(0,0,0,0.55)";
    ctx.fillText("NECROBYTE RIVALS", w / 2 + 2 * u, 54 * u);
    ctx.fillStyle = T.MATCH;
    ctx.fillText("NECROBYTE RIVALS", w / 2, 52 * u);
    ctx.fillStyle = T.INK;
    ctx.font = `${Math.round(12 * u)}px ui-monospace, monospace`;
    ctx.fillText("1v1 tower defense — defend your lane, raid theirs", w / 2, 74 * u);

    const lp = levelProgress(o.profile.lifetimeXp);
    const losses = Math.max(0, o.profile.stats.matches - o.profile.stats.wins);
    ctx.textAlign = "right";
    ctx.fillStyle = T.DIM;
    ctx.font = `${Math.round(12 * u)}px ui-monospace, monospace`;
    ctx.fillText(`LV ${lp.level}     ${o.profile.stats.wins}W · ${losses}L`, w - 16 * u, 30 * u);
    this.button(ctx, 16 * u, 16 * u, 96 * u, 26 * u, "⌂ Hub", "", { color: "#3a4670", action: { kind: "hub" } });
    this.button(ctx, w - 134 * u, h - 40 * u, 118 * u, 28 * u, "⛬ Armory", "", { color: T.MATCH, action: { kind: "armory" } });

    // two columns
    const top = 92 * u;
    const side = 22 * u;
    const colGap = 16 * u;
    const botMargin = 56 * u;
    const colW = (w - side * 2 - colGap) / 2;
    const colH = h - top - botMargin;
    const leftX = side;
    const rightX = side + colW + colGap;

    // LEFT — active games
    panel(ctx, { x: leftX, y: top, w: colW, h: colH }, u);
    ctx.textAlign = "left";
    ctx.fillStyle = T.MATCH;
    ctx.font = `bold ${Math.round(13 * u)}px ui-monospace, monospace`;
    ctx.fillText("◉ ACTIVE GAMES", leftX + 14 * u, top + 22 * u);
    this.button(ctx, leftX + colW - 134 * u, top + 6 * u, 120 * u, 24 * u, "⚔ QUICK PLAY", "", { color: T.LIVES_OK, action: { kind: "lobbyQuick" } });

    const rooms = o.lobby;
    if (rooms.length === 0) {
      ctx.fillStyle = T.DIM;
      ctx.font = `${Math.round(11 * u)}px ui-monospace, monospace`;
      wrapText(ctx, "No games running yet. Pick a map → on the right to host one. Friends can JOIN or WATCH it, or you'll be matched with CPU when you ready up.", leftX + 14 * u, top + 54 * u, colW - 28 * u, 16 * u, 5);
    } else {
      const cardH = 54 * u;
      const gap = 8 * u;
      const listTop = top + 36 * u;
      const maxCards = Math.max(1, Math.floor((colH - 44 * u) / (cardH + gap)));
      rooms.slice(0, maxCards).forEach((r, i) => {
        const x = leftX + 10 * u;
        const y = listTop + i * (cardH + gap);
        const cw = colW - 20 * u;
        roundRect(ctx, x, y, cw, cardH, 8 * u);
        ctx.fillStyle = "#15132b";
        ctx.fill();
        ctx.strokeStyle = r.joinable ? T.LIVES_OK : r.spectatable ? T.MATCH : "#2a2a48";
        ctx.lineWidth = 1.4 * u;
        ctx.stroke();
        const th = cardH - 12 * u;
        this.mapThumb(ctx, r.map, x + 6 * u, y + 6 * u, th * 1.4, th);
        const tx = x + 6 * u + th * 1.4 + 8 * u;
        ctx.textAlign = "left";
        ctx.fillStyle = T.INK;
        ctx.font = `bold ${Math.round(12 * u)}px ui-monospace, monospace`;
        ctx.fillText(r.mapName, tx, y + 18 * u);
        ctx.fillStyle = T.DIM;
        ctx.font = `${Math.round(10 * u)}px ui-monospace, monospace`;
        const names = r.players.length ? r.players.map((p) => (p.bot ? `${p.name} (CPU)` : p.name)).join("  vs  ") : "empty";
        ctx.fillText(ellipsize(ctx, names, cw - th * 1.4 - 130 * u), tx, y + 34 * u);
        const live = r.mode === "playing" || r.mode === "countdown";
        ctx.fillStyle = live ? T.LOSE : T.CASH;
        ctx.font = `bold ${Math.round(9 * u)}px ui-monospace, monospace`;
        ctx.fillText(live ? "● LIVE" : r.mode === "over" ? "ended" : "waiting", tx, y + 47 * u);
        const bw = 94 * u;
        const bx = x + cw - bw - 8 * u;
        const by = y + cardH / 2 - 13 * u;
        if (r.joinable) this.button(ctx, bx, by, bw, 26 * u, "▶ JOIN", "", { color: T.LIVES_OK, action: { kind: "lobbyJoin", roomId: r.id } });
        else if (r.spectatable) this.button(ctx, bx, by, bw, 26 * u, "👁 WATCH", "", { color: T.MATCH, action: { kind: "lobbyJoin", roomId: r.id } });
        else {
          ctx.fillStyle = T.DIM;
          ctx.textAlign = "center";
          ctx.font = `${Math.round(10 * u)}px ui-monospace, monospace`;
          ctx.fillText("full", bx + bw / 2, by + 17 * u);
          ctx.textAlign = "left";
        }
      });
      if (rooms.length > maxCards) {
        ctx.fillStyle = T.DIM;
        ctx.textAlign = "center";
        ctx.font = `${Math.round(10 * u)}px ui-monospace, monospace`;
        ctx.fillText(`+${rooms.length - maxCards} more`, leftX + colW / 2, top + colH - 8 * u);
      }
    }

    // RIGHT — new game: pick a map (each map card hosts a room on click)
    panel(ctx, { x: rightX, y: top, w: colW, h: colH }, u);
    ctx.textAlign = "left";
    ctx.fillStyle = T.MATCH;
    ctx.font = `bold ${Math.round(13 * u)}px ui-monospace, monospace`;
    ctx.fillText("✦ NEW GAME — pick a map", rightX + 14 * u, top + 22 * u);
    ctx.fillStyle = T.DIM;
    ctx.font = `${Math.round(9.5 * u)}px ui-monospace, monospace`;
    ctx.fillText("hosts a room others can join or watch", rightX + 14 * u, top + 35 * u);
    const gTop = top + 44 * u;
    const gGap = 8 * u;
    const cols = 2;
    const gAvailH = colH - 44 * u - 8 * u;
    const cardW = (colW - 20 * u - gGap * (cols - 1)) / cols;
    const rows = Math.ceil(MAP_LIST.length / cols);
    const mCardH = Math.min(118 * u, (gAvailH - gGap * (rows - 1)) / rows);
    MAP_LIST.forEach((m, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = rightX + 10 * u + col * (cardW + gGap);
      const y = gTop + row * (mCardH + gGap);
      roundRect(ctx, x, y, cardW, mCardH, 8 * u);
      ctx.fillStyle = "#15132b";
      ctx.fill();
      ctx.strokeStyle = (m.theme ?? DEFAULT_THEME).nodeTint;
      ctx.lineWidth = 1.2 * u;
      ctx.stroke();
      this.mapThumb(ctx, m.key, x + 5 * u, y + 5 * u, cardW - 10 * u, mCardH - 26 * u);
      ctx.textAlign = "center";
      ctx.fillStyle = T.INK;
      ctx.font = `bold ${Math.round(11 * u)}px ui-monospace, monospace`;
      ctx.fillText(ellipsize(ctx, m.name, cardW - 12 * u), x + cardW / 2, y + mCardH - 8 * u);
      this.regions.push({ x, y, w: cardW, h: mCardH, action: { kind: "lobbyCreate", map: m.key } });
    });
  }

  // ---- lobby / over / banner / center ----
  private drawLobby(ctx: CanvasRenderingContext2D, w: number, h: number, o: RenderOpts): void {
    const u = this.u;
    const cy = h / 2;
    const mapName = MAPS[o.mapKey]?.name ?? o.mapKey;
    this.drawCenter(ctx, w, cy - 92 * u, "READY UP", `${mapName} — defend your lane, raid theirs`, T.MATCH, 30);
    this.button(ctx, w / 2 - 120 * u, cy - 22 * u, 240 * u, 46 * u, "READY", "play a friend, or CPU if you ready alone", { color: T.LIVES_OK, action: { kind: "ready" } });
    this.button(ctx, w / 2 - 120 * u, cy + 34 * u, 240 * u, 32 * u, "⛬ ARMORY", "unlock & master towers", { color: T.MATCH, action: { kind: "armory" } });
    this.button(ctx, w / 2 - 120 * u, cy + 72 * u, 240 * u, 30 * u, "◂ LOBBY", "back to the game browser", { color: "#3a4670", action: { kind: "lobbyLeave" } });
  }
  private drawOver(ctx: CanvasRenderingContext2D, w: number, h: number, frame: Frame): void {
    const u = this.u;
    const won = frame.winner === this.yourIdx || (this.yourIdx < 0 && frame.winner === 0);
    ctx.fillStyle = won ? "rgba(20,16,40,0.82)" : "rgba(20,8,14,0.82)";
    ctx.fillRect(0, 0, w, h);
    this.drawCenter(ctx, w, h / 2 - 30 * u, won ? "VICTORY" : "DEFEAT", won ? "their lives hit zero" : "your lane was overrun", won ? T.WIN : T.LOSE, 56);
    this.button(ctx, w / 2 - 110 * u, h / 2 + 30 * u, 220 * u, 42 * u, "REMATCH", "", { color: T.LIVES_OK, action: { kind: "rematch" } });
  }
  private drawBanner(ctx: CanvasRenderingContext2D, w: number, y: number): void {
    if (!this.banner || this.nowMs() >= this.banner.until) return;
    const u = this.u;
    const remain = this.banner.until - this.nowMs();
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, remain / 400));
    ctx.textAlign = "center";
    const pw = 360 * u;
    roundRect(ctx, w / 2 - pw / 2, y - 26 * u, pw, this.banner.sub ? 56 * u : 40 * u, 20 * u);
    ctx.fillStyle = "rgba(18,18,42,0.85)";
    ctx.fill();
    ctx.strokeStyle = this.banner.color;
    ctx.lineWidth = 1.5 * u;
    ctx.stroke();
    ctx.fillStyle = this.banner.color;
    ctx.font = `bold ${Math.round(20 * u)}px ui-monospace, monospace`;
    ctx.fillText(this.banner.text, w / 2, y - 2 * u);
    if (this.banner.sub) {
      ctx.fillStyle = T.DIM;
      ctx.font = `${Math.round(12 * u)}px ui-monospace, monospace`;
      ctx.fillText(this.banner.sub, w / 2, y + 18 * u);
    }
    ctx.restore();
  }
  private drawCenter(ctx: CanvasRenderingContext2D, w: number, cy: number, big: string, sub: string, color: string, size: number): void {
    const u = this.u;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = color;
    ctx.font = `bold ${Math.round(size * u)}px ui-monospace, monospace`;
    ctx.fillText(big, w / 2, cy);
    if (sub) {
      ctx.fillStyle = T.DIM;
      ctx.font = `${Math.round(15 * u)}px ui-monospace, monospace`;
      ctx.fillText(sub, w / 2, cy + size * 0.6 * u);
    }
  }

  // ---- button + picking ----
  private button(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, label: string, sub: string, opts: { color: string; disabled?: boolean; action: Action }): void {
    const u = this.u;
    ctx.save();
    ctx.globalAlpha = opts.disabled ? 0.4 : 1;
    roundRect(ctx, x, y, w, h, 6 * u);
    ctx.fillStyle = "#1a2133";
    ctx.fill();
    ctx.strokeStyle = opts.color;
    ctx.lineWidth = 1.4 * u;
    ctx.stroke();
    ctx.fillStyle = T.INK;
    ctx.textAlign = "center";
    ctx.textBaseline = sub ? "alphabetic" : "middle";
    ctx.font = `bold ${Math.round(Math.min(12, h * 0.5) * u)}px ui-monospace, monospace`;
    ctx.fillText(label, x + w / 2, sub ? y + h * 0.46 : y + h / 2 + 1);
    if (sub) {
      ctx.fillStyle = T.DIM;
      ctx.font = `${Math.round(9 * u)}px ui-monospace, monospace`;
      ctx.fillText(sub, x + w / 2, y + h * 0.84);
    }
    ctx.restore();
    if (!opts.disabled) this.regions.push({ x, y, w, h, action: opts.action });
  }

  pick(px: number, py: number): Action | null {
    for (let i = this.regions.length - 1; i >= 0; i -= 1) {
      const r = this.regions[i];
      if (px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h) return r.action;
    }
    return null;
  }
  inYourLane(px: number, py: number): boolean {
    const b = this.yourCam.panel;
    return px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h;
  }

  /** Screen point → canonical lane coords for YOUR lane, or null if outside it (for free placement). */
  laneAt(px: number, py: number): { x: number; y: number } | null {
    const cam = this.yourCam;
    const b = cam.panel;
    if (px < b.x || px > b.x + b.w || py < b.y || py > b.y + b.h) return null;
    return { x: cam.fx + (px - (b.x + b.w / 2)) / cam.s, y: cam.fy + (py - (b.y + b.h / 2)) / cam.s };
  }

  /** Scroll the SHOP tower list when the wheel is over the dock. Returns true if handled. */
  scrollShop(px: number, py: number, dy: number): boolean {
    const r = this.shopRect;
    if (this.shopMaxScroll <= 0 || px < r.x || px > r.x + r.w || py < r.y || py > r.y + r.h) return false;
    this.shopScroll = clamp(this.shopScroll + dy, 0, this.shopMaxScroll);
    return true;
  }

  /** Scroll the SEND troop list when the wheel is over the send dock. Returns true if handled. */
  scrollSend(px: number, py: number, dy: number): boolean {
    const r = this.sendRect;
    if (this.sendMaxScroll <= 0 || px < r.x || px > r.x + r.w || py < r.y || py > r.y + r.h) return false;
    this.sendScroll = clamp(this.sendScroll + dy, 0, this.sendMaxScroll);
    return true;
  }
}

/** Every send AVAILABLE to a side, in roster order: each owned tower's base troop + any path-unlocked
 *  VARIANT whose gate is met. Mirrors economy.sendAvailableTo but reads the client snapshot (d/a/b/c). */
function availableSends(side: RenderSide): SendDef[] {
  const out: SendDef[] = [];
  for (const send of SEND_LIST) {
    for (const t of side.towers) {
      if (t.d !== send.fromTower) continue;
      const tiers = [t.a, t.b, t.c];
      if (!send.unlock || (tiers[send.unlock.path] ?? 0) >= send.unlock.minTier) {
        out.push(send);
        break;
      }
    }
  }
  return out;
}

// ---- module helpers ----
/** The on-lane TYPE indicator keys for a sent troop (decoded from its CreepDef) — drawn
 *  as little icons in the send dock so the player knows what they're sending. */
function troopTypes(creepKey: string): string[] {
  const cd = getCreepDef(creepKey);
  if (!cd) return ["ground"];
  const has = (p: string) => (cd.props as string[]).includes(p);
  const out: string[] = [has("flying") ? "fly" : "ground"];
  if (has("camo")) out.push("camo");
  if (has("armored") || has("fortified")) out.push("armored");
  if (cd.splitInto) out.push("split");
  if (cd.regen > 0) out.push("regen");
  if (cd.sabotage === "jamDetection") out.push("jam");
  if (cd.lifeGainOnLeak && cd.lifeGainOnLeak > 0) out.push("gift");
  if (has("swarm") && out.length < 2) out.push("swarm");
  return out.slice(0, 4);
}

const INDICATOR_COLOR: Record<string, string> = {
  ground: "#9aa6cc", fly: "#74c0fc", camo: "#c8a8ff", armored: "#ffb05a",
  split: "#ffd23b", regen: "#3ddc97", jam: "#ff7a88", swarm: "#d9d2b8", gift: "#5fe0a0"
};

/** A troop/targeting TYPE indicator at (cx,cy), `r` radius — the forged `icon-<type>` PNG
 *  if present, else a clean procedural glyph (so it reads before the icons are forged). */
function drawIndicator(ctx: CanvasRenderingContext2D, type: string, cx: number, cy: number, r: number): void {
  if (drawSprite(ctx, `icon-${type}`, cx, cy, r * 2)) return;
  const col = INDICATOR_COLOR[type] ?? "#9aa6cc";
  ctx.save();
  ctx.fillStyle = col;
  ctx.strokeStyle = col;
  ctx.lineWidth = Math.max(1, r * 0.34);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  switch (type) {
    case "ground": // chevron over a baseline
      ctx.beginPath(); ctx.moveTo(cx - r * 0.7, cy + r * 0.15); ctx.lineTo(cx, cy - r * 0.6); ctx.lineTo(cx + r * 0.7, cy + r * 0.15); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(cx - r * 0.8, cy + r * 0.6); ctx.lineTo(cx + r * 0.8, cy + r * 0.6); ctx.stroke();
      break;
    case "fly": // body + two wings
      ctx.beginPath(); ctx.arc(cx, cy, r * 0.22, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.1, cy - r * 0.1); ctx.quadraticCurveTo(cx - r * 0.8, cy - r * 0.6, cx - r * 0.9, cy + r * 0.15);
      ctx.moveTo(cx + r * 0.1, cy - r * 0.1); ctx.quadraticCurveTo(cx + r * 0.8, cy - r * 0.6, cx + r * 0.9, cy + r * 0.15);
      ctx.stroke();
      break;
    case "camo": // an eye
      ctx.beginPath(); ctx.ellipse(cx, cy, r * 0.85, r * 0.5, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.arc(cx, cy, r * 0.26, 0, Math.PI * 2); ctx.fill();
      break;
    case "armored": // a shield
      ctx.beginPath();
      ctx.moveTo(cx, cy - r * 0.8); ctx.lineTo(cx + r * 0.7, cy - r * 0.45); ctx.lineTo(cx + r * 0.55, cy + r * 0.4);
      ctx.lineTo(cx, cy + r * 0.85); ctx.lineTo(cx - r * 0.55, cy + r * 0.4); ctx.lineTo(cx - r * 0.7, cy - r * 0.45);
      ctx.closePath(); ctx.fill();
      break;
    case "split": // two splitting circles
      ctx.beginPath(); ctx.arc(cx - r * 0.4, cy, r * 0.42, 0, Math.PI * 2); ctx.arc(cx + r * 0.4, cy, r * 0.42, 0, Math.PI * 2); ctx.fill();
      break;
    case "regen": // a plus
      ctx.beginPath(); ctx.moveTo(cx, cy - r * 0.75); ctx.lineTo(cx, cy + r * 0.75); ctx.moveTo(cx - r * 0.75, cy); ctx.lineTo(cx + r * 0.75, cy); ctx.stroke();
      break;
    case "jam": // circle + slash (blocks detection)
      ctx.beginPath(); ctx.arc(cx, cy, r * 0.7, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(cx - r * 0.5, cy + r * 0.5); ctx.lineTo(cx + r * 0.5, cy - r * 0.5); ctx.stroke();
      break;
    case "swarm": // three dots
      ctx.beginPath(); ctx.arc(cx, cy - r * 0.45, r * 0.28, 0, Math.PI * 2); ctx.arc(cx - r * 0.5, cy + r * 0.4, r * 0.28, 0, Math.PI * 2); ctx.arc(cx + r * 0.5, cy + r * 0.4, r * 0.28, 0, Math.PI * 2); ctx.fill();
      break;
    case "gift": // life GIFT (heals the sender on cross) — a heart
      ctx.beginPath();
      ctx.moveTo(cx, cy + r * 0.7);
      ctx.bezierCurveTo(cx - r, cy - r * 0.1, cx - r * 0.5, cy - r * 0.95, cx, cy - r * 0.35);
      ctx.bezierCurveTo(cx + r * 0.5, cy - r * 0.95, cx + r, cy - r * 0.1, cx, cy + r * 0.7);
      ctx.closePath();
      ctx.fill();
      break;
    default:
      ctx.beginPath(); ctx.arc(cx, cy, r * 0.6, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

/** The CREDIT currency token at (cx,cy), `size` across — the forged `ui-credit` PNG if
 *  present, else a procedural arcane coin (gold disc + violet gem). Replaces 💰/$. */
function drawCredit(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number): void {
  if (drawSprite(ctx, "ui-credit", cx, cy, size)) return;
  const r = size / 2;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  const g = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.3, r * 0.2, cx, cy, r);
  g.addColorStop(0, "#ffe9a0");
  g.addColorStop(1, "#d9a521");
  ctx.fillStyle = g;
  ctx.fill();
  ctx.lineWidth = Math.max(1, r * 0.18);
  ctx.strokeStyle = "rgba(80,45,0,0.55)";
  ctx.stroke();
  ctx.fillStyle = "#7048e8"; // violet gem
  ctx.beginPath();
  ctx.moveTo(cx, cy - r * 0.5);
  ctx.lineTo(cx + r * 0.4, cy);
  ctx.lineTo(cx, cy + r * 0.5);
  ctx.lineTo(cx - r * 0.4, cy);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/** Draw a CREDIT token + amount, left-aligned at (x, cyMid). Uses the current font for the
 *  number (set it first). Returns the end x. Replaces the old `💰${n}` strings. */
function drawPrice(ctx: CanvasRenderingContext2D, x: number, cyMid: number, amount: number, color: string, tokenPx: number): number {
  drawCredit(ctx, x + tokenPx / 2, cyMid, tokenPx);
  const tx = x + tokenPx + tokenPx * 0.2;
  const prevBase = ctx.textBaseline;
  ctx.fillStyle = color;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  const txt = `${amount}`;
  ctx.fillText(txt, tx, cyMid);
  ctx.textBaseline = prevBase;
  return tx + ctx.measureText(txt).width;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
function panel(ctx: CanvasRenderingContext2D, rect: Box, u: number): void {
  roundRect(ctx, rect.x + 2, rect.y + 2, rect.w - 4, rect.h - 4, 10 * u);
  const g = ctx.createLinearGradient(0, rect.y, 0, rect.y + rect.h);
  g.addColorStop(0, T.PANEL_HI);
  g.addColorStop(1, T.PANEL_LO);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = T.STROKE;
  ctx.lineWidth = 1 * u;
  ctx.stroke();
}
function glowDot(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string): void {
  ctx.save();
  ctx.shadowColor = color;
  ctx.shadowBlur = r * 1.6;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}
/** A small projectile/muzzle head shaped by damage type, oriented along `angle`. Shared
 *  by tower muzzles + tracer impact ends so each damage type reads as its own ammo. */
function projHead(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, dmg: string, angle: number, fill: string): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.fillStyle = fill;
  ctx.strokeStyle = fill;
  ctx.beginPath();
  switch (dmg) {
    case "pierce":
    case "true":
    case "physical": // sharp dart pointing forward
      ctx.moveTo(r * 1.5, 0);
      ctx.lineTo(-r * 0.6, r * 0.75);
      ctx.lineTo(-r * 0.2, 0);
      ctx.lineTo(-r * 0.6, -r * 0.75);
      ctx.closePath();
      ctx.fill();
      break;
    case "cold": // diamond shard
      ctx.moveTo(r * 1.3, 0);
      ctx.lineTo(0, r * 0.85);
      ctx.lineTo(-r * 1.3, 0);
      ctx.lineTo(0, -r * 0.85);
      ctx.closePath();
      ctx.fill();
      break;
    case "holy": // bright ring
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.lineWidth = Math.max(1, r * 0.5);
      ctx.stroke();
      break;
    case "lightning": { // 4-point spark
      for (let i = 0; i < 8; i += 1) {
        const a = (i * Math.PI) / 4;
        const rad = i % 2 === 0 ? r * 1.25 : r * 0.45;
        i === 0 ? ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad) : ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
      }
      ctx.closePath();
      ctx.fill();
      break;
    }
    default: // fire / arcane / poison → round orb
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
  }
  ctx.restore();
}
/** Truncate `text` to fit `maxW` at the current font, appending … if clipped (single line). */
function ellipsize(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (maxW <= 0 || ctx.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + "…").width > maxW) t = t.slice(0, -1);
  return t + "…";
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, cx: number, y: number, maxW: number, lh: number, maxLines = Infinity): void {
  const words = text.split(" ");
  let line = "";
  let yy = y;
  let lines = 1;
  for (const wd of words) {
    const test = line ? line + " " + wd : wd;
    if (ctx.measureText(test).width > maxW && line) {
      if (lines >= maxLines) {
        // out of room — ellipsize the current line and stop so it can't overflow
        let s = line;
        while (s && ctx.measureText(s + "…").width > maxW) s = s.slice(0, -1);
        ctx.fillText(s + "…", cx, yy);
        return;
      }
      ctx.fillText(line, cx, yy);
      line = wd;
      yy += lh;
      lines += 1;
    } else line = test;
  }
  if (line) ctx.fillText(line, cx, yy);
}

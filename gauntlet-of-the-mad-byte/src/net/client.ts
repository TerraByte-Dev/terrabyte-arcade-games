/**
 * Gauntlet of the Mad Byte — client (RotMG free-roam model).
 *
 * Interpolates other players + monsters ~100ms behind, predicts the local player
 * (screen-relative move rotated by the camera angle, matching the server), and
 * unfolds danmaku locally from {t:"pattern"}. Everything is WORLD-space; the
 * camera renderer (render/world.ts) transforms to screen (follow + rotate +
 * zoom). Hits are trust-the-client: own shots vs monsters → {enemyHit}; danmaku
 * vs own hitbox → {selfHit}.
 */

import type {
  BoardEntry,
  BossSnap,
  ClientMsg,
  HofEntry,
  ItemLoc,
  LootSnap,
  PlayerSnap,
  SelfSnap,
  ServerMsg,
  TradeSnap
} from "../../shared/protocol";
import { SNAP_HZ } from "../../shared/protocol";
import type { Account, ClassId } from "../../shared/account";
import { PLAYER_HITBOX_RADIUS } from "../sim/constants";
import { CLASS_DEFS, WEAPON_TYPES, defaultWeaponType, type ShotArc } from "../sim/classes";
import { weaponTypeOf, resolveShotIdentity, type ShotIdentity } from "../sim/items";
import { shotArcOffset, reflectVelocity } from "../sim/shots";
import { clamp01, dist, lerp, lerpAngle } from "../sim/math";
import { makePlayer, stepPlayer } from "../sim/world";
import { isWall, circleHitsWall, type WallGrid } from "../sim/maze";
import { generateDungeonMap } from "../sim/dungeon-map";
import { DUNGEON_DEFS, dungeonMapOpts } from "../sim/dungeons";
import type { PlayerInput, SimPlayer, ZoneId, ZoneKind } from "../sim/types";
import { bulletAlive, bulletPosition, unfoldPattern, DEFAULT_BULLET_LIFETIME_TICKS, type BulletSpec, type PatternEvent } from "../sim/patterns";

export type { SelfSnap, PlayerSnap, LootSnap, BoardEntry, HofEntry, TradeSnap, ItemLoc };

const INTERP_MS = 100;
const SNAP_BUFFER_MS = 1000;
const RECONCILE_RATE = 0.25;
const RECONCILE_EPS = 0.5;
const SIM_HZ = 60;

const BULLET_PALETTE: Record<string, string> = {
  radialBurst: "#ff5277",
  aimedShotgun: "#ff9f43",
  waveSweep: "#ff5bd0",
  rotatingSpokes: "#c08bff",
  spiralArms: "#ff5bd0",
  bulletWallWithGap: "#ff4d4d",
  delayedBloom: "#ffd23b"
};

/** When a shot carries a status effect, its bullets read by EFFECT color (not type)
 *  so a crowd is legible: amber=armorBreak, dark-red=bleed, yellow=paralyze,
 *  cyan=slow, violet=manaDrain, hot-red=heavy, steel=defIgnore. */
const EFFECT_PALETTE: Record<string, string> = {
  armorBreak: "#ffb000",
  defIgnore: "#cfd6ff",
  bleed: "#c21f3a",
  paralyze: "#ffe24d",
  slow: "#49d6ff",
  manaDrain: "#9a5bff",
  heavy: "#ff2a2a",
  sick: "#7dff5a",
  weakness: "#c98bff",
  dazed: "#ffd24d",
  blindness: "#3a4258"
};
/** Extra random spread (rad) added to each of YOUR bullets while DAZED (mirrors CONDITION_DEFS.dazed). */
const DAZE_SPREAD = 0.5;

export type ConnState = "connecting" | "open" | "closed" | "error";

interface BufSnap {
  clientTime: number;
  tick: number;
  zone: ZoneId;
  zoneKind: ZoneKind;
  zoneDef?: string;
  element?: string;
  zoneSize: { w: number; h: number };
  self: SelfSnap;
  players: PlayerSnap[];
  monsters: { id: number; type: string; x: number; y: number; hp: number; maxHp: number; radius: number; tel?: number; boss?: number }[];
  loot: LootSnap[];
  boss?: BossSnap;
  rift?: { x: number; y: number; r: number };
  dungeonSeed?: number;
  exit?: { x: number; y: number; r: number };
  bossExit?: { x: number; y: number; r: number };
}
interface ActivePattern {
  ev: PatternEvent;
  specs: BulletSpec[];
  consumed: Set<number>;
  color: string;
}
interface Shot {
  x: number;
  y: number;
  vx: number;
  vy: number;
  traveled: number;
  range: number;
  radius: number;
  weapon: "shot" | "spell";
  slot: number;
  isOwn: boolean;
  hit: Set<number>;
  // weapon IDENTITY (#23) — all 0/undefined for a plain straight shot (old behavior).
  pierce: number; // enemies this shot can still pass THROUGH before it's consumed
  bounce: number; // wall ricochets left
  arc?: ShotArc; // non-straight flight path
  arcAmp: number;
  arcFreq: number;
  baseAngle: number; // spine heading (updated on bounce) — the frame the arc offset is relative to
  segStart: number; // `traveled` at launch / last bounce — the arc segment origin
}

export interface WorldPlayer {
  slot: number;
  classId: ClassId;
  name: string;
  x: number;
  y: number;
  facing: number;
  hp: number;
  maxHp: number;
  level: number;
  ghosted: boolean;
  isSelf: boolean;
  /** Active debuff names → floating status icons above the head. */
  effects?: string[];
}
export interface WorldMonster {
  id: number;
  type: string;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  radius: number;
  /** 1 while showing a melee wind-up telegraph. */
  tel?: number;
  /** 1 if this monster is a boss (minimap diamond). */
  boss?: number;
}
export interface WorldBullet {
  x: number;
  y: number;
  radius: number;
  color: string;
}
export interface WorldShot {
  x: number;
  y: number;
  radius: number;
  weapon: "shot" | "spell";
}
export interface Frame {
  zone: ZoneId;
  zoneKind: ZoneKind;
  zoneDef?: string;
  /** dungeon room only: the room's element (floor tile + accent). */
  element?: string;
  zoneSize: { w: number; h: number };
  self: SelfSnap;
  selfX: number;
  selfY: number;
  players: WorldPlayer[];
  monsters: WorldMonster[];
  loot: LootSnap[];
  bullets: WorldBullet[];
  shots: WorldShot[];
  boss?: BossSnap;
  rift?: { x: number; y: number; r: number };
  /** dungeon only: the EXIT portal back to the realm (in the start room). */
  exit?: { x: number; y: number; r: number };
  /** dungeon only: a SECOND exit spawned at the boss on kill (#18). */
  bossExit?: { x: number; y: number; r: number };
  /** dungeon only: the whole-map WALL GRID (rooms + corridors + boss arena), re-derived
   *  from the snap descriptor — the renderer draws it; movement + shot occlusion use it. */
  walls?: WallGrid;
}

export interface NetOptions {
  name: string;
  onEvent?: (kind: string, data?: unknown) => void;
  onChange?: () => void;
  onBoard?: (entries: BoardEntry[]) => void;
  /** Live "alive glory" Hall-of-Fame push (top connected players). */
  onHof?: (alive: HofEntry[]) => void;
  /** Live trade-window state (null when a trade ends). */
  onTrade?: (trade: TradeSnap | null) => void;
  /** Authoritative account blob (characters + vault + currency) — persist to arcade-api. */
  onAccount?: (account: Account) => void;
  onSelfHurt?: () => void;
}

export class NetClient {
  private ws: WebSocket | null = null;
  private readonly opts: NetOptions;
  private _state: ConnState = "connecting";
  private _slot = -1;
  private _board: BoardEntry[] = [];
  private _hof: HofEntry[] = [];
  private _trade: TradeSnap | null = null;
  private _account: Account | null = null;

  private snaps: BufSnap[] = [];
  private lastSnapTick = 0;
  private lastSnapTime = 0;

  private localInput: PlayerInput = { up: false, down: false, left: false, right: false, interact: false };
  private lastSentInput: PlayerInput | null = null;
  private lastSentCam = 999;
  private lastSentAim = 999;

  private readonly pred: SimPlayer = makePlayer(0);
  private hasPred = false;

  private patterns: ActivePattern[] = [];
  private shots: Shot[] = [];
  private frameBullets: WorldBullet[] = [];
  private frameShots: WorldShot[] = [];
  /** Cached dungeon wall grid (re-derived from the latest snap's descriptor; rebuilt
   *  only when the room changes), shared by prediction, shot occlusion, and the render. */
  private wallGrid: WallGrid | null = null;
  private wallKey = "";

  constructor(opts: NetOptions) {
    this.opts = opts;
    this.pred.connected = true;
  }

  connect(): void {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    this.setState("connecting");
    try {
      this.ws = new WebSocket(`${proto}://${location.host}/ws`);
    } catch {
      this.setState("error");
      return;
    }
    this.ws.addEventListener("open", () => {
      // Send hello FIRST, then flip state — setState triggers onChange → the client
      // gossips its board/account, and those are dropped server-side (`if (!joined)`)
      // unless hello is already queued ahead of them on the wire.
      this.send({ t: "hello", name: this.opts.name });
      this.setState("open");
    });
    this.ws.addEventListener("message", (e) => this.onMessage(e));
    this.ws.addEventListener("close", () => this.setState("closed"));
    this.ws.addEventListener("error", () => this.setState("error"));
  }
  close(): void {
    this.ws?.close();
    this.ws = null;
  }
  /** Override the display name used in the `hello` (resolved from the Wii profile). */
  setName(name: string): void {
    if (name) this.opts.name = name;
  }

  // --- outbound ---
  sendInput(up: boolean, down: boolean, left: boolean, right: boolean, interact: boolean): void {
    this.localInput = { up, down, left, right, interact };
    const l = this.lastSentInput;
    if (l && l.up === up && l.down === down && l.left === left && l.right === right && l.interact === interact) return;
    this.lastSentInput = { up, down, left, right, interact };
    this.send({ t: "input", up, down, left, right, interact });
  }
  setCameraAngle(angle: number): void {
    this.pred.camAngle = angle;
    if (Math.abs(angle - this.lastSentCam) < 0.04) return;
    this.lastSentCam = angle;
    this.send({ t: "camera", angle });
  }
  sendAim(a: number): void {
    this.pred.aim = a;
    if (Math.abs(a - this.lastSentAim) < 0.05) return;
    this.lastSentAim = a;
    this.send({ t: "aim", a });
  }
  fireBasic(aim: number): void {
    const self = this.selfSnap();
    if (!self || !self.alive || self.ghosted || self.zone === "nexus") return;
    const w = WEAPON_TYPES[weaponTypeOf(self.inv.equip.weapon?.key) ?? defaultWeaponType(self.classId)];
    const count = w.count + (self.extraShots ?? 0);
    // resolve weapon identity locally (own-shot prediction) — IDENTICAL to the server's
    // resolveShotIdentity, so the predicted pierce/bounce/arc matches the broadcast echo.
    const id = resolveShotIdentity(self.inv.equip.weapon?.key, self.classId);
    const psp = self.projSpeedMult ?? 1; // enchant proj-speed/size — match the server broadcast
    const psz = self.projSizeMult ?? 1;
    this.spawnOwn(aim, count, count > 1 ? w.spread || 0.16 : 0, w.speed * psp, w.range, w.radius * psz, "shot", id);
    this.send({ t: "fire" });
  }
  fireSpell(aim: number): void {
    const self = this.selfSnap();
    if (!self || !self.alive || self.ghosted || self.zone === "nexus") return;
    const ab = CLASS_DEFS[self.classId].ability;
    if (self.mp < ab.mpCost) return;
    this.spawnOwn(aim, ab.count, ab.spread, ab.speed * (self.projSpeedMult ?? 1), ab.range, ab.radius * (self.projSizeMult ?? 1), "spell");
    this.send({ t: "ability" });
  }
  private spawnOwn(aim: number, count: number, spread: number, speed: number, range: number, radius: number, weapon: "shot" | "spell", id?: ShotIdentity): void {
    // DAZED: your shots fire WILDLY (extra random spread). Own-shot angles are client-reported
    // and already OUTSIDE the deterministic VM (this.shots, never this.patterns), so the jitter
    // can't drift the golden replay and there's nothing to sync. An honest dazed player just misses.
    const dazed = !!this.selfSnap()?.effects?.includes("dazed");
    for (let i = 0; i < count; i += 1) {
      const t = count === 1 ? 0 : i / (count - 1) - 0.5;
      let a = aim + t * spread;
      if (dazed) a += (Math.random() - 0.5) * DAZE_SPREAD;
      this.shots.push({
        x: this.pred.pos.x, y: this.pred.pos.y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed,
        traveled: 0, range, radius, weapon, slot: this._slot, isOwn: true, hit: new Set(),
        pierce: id?.pierce ?? 0, bounce: id?.bounce ?? 0, arc: id?.arc, arcAmp: id?.arcAmp ?? 0, arcFreq: id?.arcFreq ?? 0,
        baseAngle: a, segStart: 0
      });
    }
  }
  enterRealm(): void {
    this.send({ t: "enterRealm" });
  }
  returnNexus(): void {
    this.send({ t: "returnNexus" });
  }
  dropItem(from: ItemLoc): void {
    this.send({ t: "dropItem", from });
  }
  useQuick(index: number): void {
    this.send({ t: "useQuick", index });
  }
  moveItem(from: ItemLoc, to: ItemLoc): void {
    this.send({ t: "moveItem", from, to });
  }
  usePotion(loc: ItemLoc): void {
    this.send({ t: "usePotion", loc });
  }
  sendGhost(on: boolean): void {
    this.send({ t: "ghost", on });
  }
  sendBoard(entries: BoardEntry[]): void {
    this.send({ t: "board", entries });
  }
  /** Gossip the durable account blob (email + arcade-api save) after connect. */
  sendAccount(email: string, account: Account): void {
    this.send({ t: "account", email, account });
  }
  selectCharacter(index: number): void {
    this.send({ t: "selectCharacter", index });
  }
  createCharacter(index: number, classId: ClassId): void {
    this.send({ t: "createCharacter", index, classId });
  }
  buyVaultSlot(): void {
    this.send({ t: "buyVaultSlot" });
  }
  mysteryReroll(indices: number[]): void {
    this.send({ t: "mysteryReroll", indices });
  }
  sellItems(indices: number[]): void {
    this.send({ t: "sellItems", indices });
  }
  teleport(targetSlot: number): void {
    this.send({ t: "teleport", targetSlot });
  }
  whisper(targetSlot: number, text: string): void {
    this.send({ t: "whisper", targetSlot, text });
  }
  tradeRequest(targetSlot: number): void {
    this.send({ t: "tradeRequest", targetSlot });
  }
  tradeOffer(indices: number[]): void {
    this.send({ t: "tradeOffer", indices });
  }
  tradeConfirm(): void {
    this.send({ t: "tradeConfirm" });
  }
  tradeCancel(): void {
    this.send({ t: "tradeCancel" });
  }
  private send(msg: ClientMsg): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  // --- inbound ---
  private onMessage(e: MessageEvent): void {
    let msg: ServerMsg;
    try {
      msg = JSON.parse(typeof e.data === "string" ? e.data : "");
    } catch {
      return;
    }
    switch (msg.t) {
      case "welcome":
        this._slot = msg.slot;
        this.hasPred = false;
        this.opts.onChange?.();
        break;
      case "snap":
        this.ingest(msg);
        break;
      case "pattern":
        this.patterns.push({
          ev: msg.ev,
          specs: unfoldPattern(msg.ev),
          consumed: new Set(),
          color: (msg.ev.effect && EFFECT_PALETTE[msg.ev.effect]) || BULLET_PALETTE[msg.ev.type] || "#ff5277"
        });
        break;
      case "playerFire":
        if (msg.slot !== this._slot) this.spawnRemote(msg);
        break;
      case "board":
        this._board = msg.entries;
        this.opts.onBoard?.(msg.entries);
        break;
      case "hof":
        this._hof = msg.alive;
        this.opts.onHof?.(msg.alive);
        break;
      case "trade":
        this._trade = msg.trade;
        this.opts.onTrade?.(msg.trade);
        break;
      case "account":
        this._account = msg.account;
        this.opts.onAccount?.(msg.account);
        break;
      case "event":
        if (msg.kind === "enteredZone") this.patterns = []; // wipe danmaku on zone change
        this.opts.onEvent?.(msg.kind, msg.data);
        break;
      case "error":
        this.opts.onEvent?.("error", { code: msg.code, message: msg.message });
        break;
    }
  }
  private spawnRemote(m: Extract<ServerMsg, { t: "playerFire" }>): void {
    for (let i = 0; i < m.count; i += 1) {
      const t = m.count === 1 ? 0 : i / (m.count - 1) - 0.5;
      const a = m.aim + t * m.spread;
      this.shots.push({
        x: m.x, y: m.y, vx: Math.cos(a) * m.speed, vy: Math.sin(a) * m.speed,
        traveled: 0, range: m.range, radius: m.radius, weapon: m.weapon, slot: m.slot, isOwn: false, hit: new Set(),
        pierce: m.pierce ?? 0, bounce: m.bounce ?? 0, arc: m.arc as ShotArc | undefined, arcAmp: m.arcAmp ?? 0, arcFreq: m.arcFreq ?? 0,
        baseAngle: a, segStart: 0
      });
    }
  }
  private ingest(m: Extract<ServerMsg, { t: "snap" }>): void {
    const now = this.now();
    this.snaps.push({ clientTime: now, tick: m.tick, zone: m.zone, zoneKind: m.zoneKind, zoneDef: m.zoneDef, element: m.element, zoneSize: m.zoneSize, self: m.self, players: m.players, monsters: m.monsters, loot: m.loot, boss: m.boss, rift: m.rift, dungeonSeed: m.dungeonSeed, exit: m.exit, bossExit: m.bossExit });
    this.lastSnapTick = m.tick;
    this.lastSnapTime = now;
    const cut = now - SNAP_BUFFER_MS;
    while (this.snaps.length > 2 && this.snaps[0].clientTime < cut) this.snaps.shift();
    // reconcile own world pos + sync zone
    const s = m.self;
    const zoneChanged = this.pred.zone !== s.zone;
    this.pred.zone = s.zone;
    this.pred.alive = s.alive;
    this.pred.ghosted = s.ghosted;
    this.pred.moveScale = s.moveScale ?? 1; // mirror slow/paralyze so prediction matches the server
    if (!this.hasPred || zoneChanged) {
      // first fix, OR a room/zone change → hard teleport onto the authoritative position
      // (always wall-valid: spawn pads are carved clear). Never lerp across a DIFFERENT
      // room's wall grid — that's how a short back-portal hop used to rubber-band into a wall.
      this.pred.pos.x = s.x;
      this.pred.pos.y = s.y;
      this.hasPred = true;
    } else {
      const dx = s.x - this.pred.pos.x;
      const dy = s.y - this.pred.pos.y;
      const d = Math.hypot(dx, dy);
      if (d < RECONCILE_EPS || d > 240) {
        this.pred.pos.x = s.x;
        this.pred.pos.y = s.y;
      } else {
        const nx = this.pred.pos.x + dx * RECONCILE_RATE;
        const ny = this.pred.pos.y + dy * RECONCILE_RATE;
        // The partial correction ignores walls; if it would land the body INSIDE a wall
        // (common while sliding along cover, where slideMove can't then eject it), snap to
        // the authoritative server position (always valid) instead of freezing in the wall.
        const g = this.currentGrid();
        if (g && circleHitsWall(g, nx, ny, PLAYER_HITBOX_RADIUS)) {
          this.pred.pos.x = s.x;
          this.pred.pos.y = s.y;
        } else {
          this.pred.pos.x = nx;
          this.pred.pos.y = ny;
        }
      }
    }
  }

  /** The wall grid for the CURRENT (latest-snap) dungeon room, re-derived from its
   *  descriptor and cached until the room changes. Null outside a dungeon room. */
  private currentGrid(): WallGrid | null {
    if (this.snaps.length === 0) return null;
    const b = this.snaps[this.snaps.length - 1];
    const def = b.zoneDef ? DUNGEON_DEFS[b.zoneDef] : undefined;
    if (b.zoneKind !== "dungeon" || b.dungeonSeed === undefined || !def) {
      this.wallGrid = null;
      this.wallKey = "";
      return null;
    }
    const key = String(b.dungeonSeed);
    if (key !== this.wallKey || !this.wallGrid) {
      // re-derive the IDENTICAL continuous map the server built (only the seed was sent)
      this.wallGrid = generateDungeonMap(dungeonMapOpts(def), b.dungeonSeed).walls;
      this.wallKey = key;
    }
    return this.wallGrid;
  }

  // --- per-frame update (world space) ---
  update(dt: number, reportHits: boolean): void {
    if (this.snaps.length === 0) {
      this.frameBullets = [];
      this.frameShots = [];
      return;
    }
    const zsize = this.snaps[this.snaps.length - 1].zoneSize;
    const grid = this.currentGrid();
    if (this.hasPred) stepPlayer(this.pred, this.localInput, dt, zsize, grid);

    const tick = this.currentTick();
    const selfPos = this.pred.pos;
    const active = reportHits && this.hasPred && this.pred.alive && !this.pred.ghosted;
    const inCombatZone = this.snaps[this.snaps.length - 1].zoneKind !== "nexus";

    // danmaku — a bullet that enters a wall is ABSORBED (RotMG cover): dead forever,
    // never rendered, never a self-hit. Bullets are speed-capped below the 48px tile,
    // so a single point-test per tick never tunnels. CRUCIAL: pattern survival is
    // decoupled from per-frame wall culling — an UNBORN (staggered) spec keeps the
    // whole pattern alive, so a volley can't be discarded just because its currently-
    // visible bullets are all behind a wall this frame (which would silently delete its
    // later-spawning bullets). A volley FIRED from inside a wall (e.g. a boss sitting on
    // a block) is NOT occluded, so its burst still emerges instead of vanishing.
    this.frameBullets = [];
    const next: ActivePattern[] = [];
    for (const ap of this.patterns) {
      let live = false;
      const originInWall = grid ? isWall(grid, ap.ev.origin.x, ap.ev.origin.y) : false;
      for (let i = 0; i < ap.specs.length; i += 1) {
        if (ap.consumed.has(i)) continue;
        const spec = ap.specs[i];
        if (tick - spec.birthTick < 0) {
          live = true; // not born yet, but pending → keep the pattern alive
          continue;
        }
        if (!bulletAlive(spec, ap.ev.origin, tick, 99999, 99999, DEFAULT_BULLET_LIFETIME_TICKS)) continue; // expired
        const p = bulletPosition(spec, ap.ev.origin, tick);
        if (grid && !originInWall && isWall(grid, p.x, p.y)) {
          ap.consumed.add(i); // blocked by a wall → cull this bullet permanently
          continue;
        }
        live = true;
        this.frameBullets.push({ x: p.x, y: p.y, radius: spec.radius, color: ap.color });
        if (active && inCombatZone && dist(p, selfPos) <= spec.radius + PLAYER_HITBOX_RADIUS) {
          ap.consumed.add(i);
          this.send({ t: "selfHit", shotId: ap.ev.shotId });
          this.opts.onSelfHurt?.();
        }
      }
      if (live) next.push(ap);
    }
    this.patterns = next;

    // shots — your fire (and allies') is also absorbed by walls (no shooting through
    // cover, and enemies behind a wall are safe from you, exactly as you are from them).
    const monsters = this.interpMonsters();
    this.frameShots = [];
    const ns: Shot[] = [];
    for (const s of this.shots) {
      const speed = Math.hypot(s.vx, s.vy);
      const prevX = s.x;
      const prevY = s.y;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.traveled += speed * dt;
      if (s.traveled > s.range) continue;
      // ARC (#23): the visible/hit position is the straight spine + a perpendicular offset,
      // measured from the current segment (re-anchored on each bounce). Straight shots →
      // off 0 → hx/hy == spine (byte-identical to the old single-line behavior).
      const off = shotArcOffset(s.arc, s.arcAmp, s.arcFreq, s.range, s.traveled - s.segStart);
      const perp = s.baseAngle + Math.PI / 2;
      const hx = off !== 0 ? s.x + Math.cos(perp) * off : s.x;
      const hy = off !== 0 ? s.y + Math.sin(perp) * off : s.y;
      // Resolve monster hits FIRST (a shot grazing a wall-hugging enemy still deals its
      // damage). PIERCE passes through `pierce` enemies (s.hit blocks re-hitting one), then
      // the shot is consumed — the server raises the enemyHit cap by (1+pierce) to match.
      if (s.isOwn && reportHits) {
        let consumed = false;
        for (const m of monsters) {
          if (s.hit.has(m.id)) continue;
          if (dist({ x: hx, y: hy }, { x: m.x, y: m.y }) <= s.radius + m.radius) {
            s.hit.add(m.id);
            this.send({ t: "enemyHit", target: m.id, weapon: s.weapon });
            if (s.pierce > 0) {
              s.pierce -= 1;
              continue; // skewer onward to the next enemy
            }
            consumed = true;
            break;
          }
        }
        if (consumed) continue;
      }
      // WALLS: BOUNCE (ricochet) if budget remains, else ABSORB (cover). Test the spine point.
      if (grid && isWall(grid, s.x, s.y)) {
        if (s.bounce > 0) {
          const r = reflectVelocity(grid, s.x, s.y, prevX, prevY, s.vx, s.vy);
          s.vx = r.vx;
          s.vy = r.vy;
          s.x = prevX; // back off the wall
          s.y = prevY;
          s.bounce -= 1;
          s.baseAngle = Math.atan2(s.vy, s.vx);
          s.segStart = s.traveled; // re-anchor the arc to the bounce point (offset → 0)
        } else {
          continue; // absorbed
        }
      }
      // render at the (possibly arc-offset, possibly post-bounce) position
      const roff = shotArcOffset(s.arc, s.arcAmp, s.arcFreq, s.range, s.traveled - s.segStart);
      if (roff !== 0) {
        const rp = s.baseAngle + Math.PI / 2;
        this.frameShots.push({ x: s.x + Math.cos(rp) * roff, y: s.y + Math.sin(rp) * roff, radius: s.radius, weapon: s.weapon });
      } else {
        this.frameShots.push({ x: s.x, y: s.y, radius: s.radius, weapon: s.weapon });
      }
      ns.push(s);
    }
    this.shots = ns;
  }

  getFrame(): Frame | null {
    if (this.snaps.length === 0) return null;
    const b = this.snaps[this.snaps.length - 1];
    const players: WorldPlayer[] = [];
    const { a, c, t } = this.bracket(this.now() - INTERP_MS);
    // self
    players.push({ slot: this._slot, classId: b.self.classId, name: "you", x: this.pred.pos.x, y: this.pred.pos.y, facing: this.pred.aim, hp: b.self.hp, maxHp: b.self.maxHp, level: b.self.level, ghosted: b.self.ghosted, isSelf: true, effects: b.self.effects });
    // others (interp by slot)
    const prev = new Map(a.players.map((p) => [p.slot, p]));
    for (const p of c.players) {
      const q = prev.get(p.slot);
      players.push({ slot: p.slot, classId: p.classId, name: p.name, x: q ? lerp(q.x, p.x, t) : p.x, y: q ? lerp(q.y, p.y, t) : p.y, facing: q ? lerpAngle(q.facing, p.facing, t) : p.facing, hp: p.hp, maxHp: p.maxHp, level: p.level, ghosted: p.ghosted, isSelf: false, effects: p.effects });
    }
    return { zone: b.zone, zoneKind: b.zoneKind, zoneDef: b.zoneDef, element: b.element, zoneSize: b.zoneSize, self: b.self, selfX: this.pred.pos.x, selfY: this.pred.pos.y, players, monsters: this.interpMonsters(), loot: b.loot, bullets: this.frameBullets, shots: this.frameShots, boss: b.boss, rift: b.rift, exit: b.exit, bossExit: b.bossExit, walls: this.currentGrid() ?? undefined };
  }

  private interpMonsters(): WorldMonster[] {
    if (this.snaps.length === 0) return [];
    const { a, c, t } = this.bracket(this.now() - INTERP_MS);
    const prev = new Map(a.monsters.map((m) => [m.id, m]));
    return c.monsters.map((m) => {
      const q = prev.get(m.id);
      return { id: m.id, type: m.type, x: q ? lerp(q.x, m.x, t) : m.x, y: q ? lerp(q.y, m.y, t) : m.y, hp: m.hp, maxHp: m.maxHp, radius: m.radius, tel: m.tel, boss: m.boss };
    });
  }

  private bracket(time: number): { a: BufSnap; c: BufSnap; t: number } {
    const s = this.snaps;
    if (s.length === 1) return { a: s[0], c: s[0], t: 0 };
    if (time <= s[0].clientTime) return { a: s[0], c: s[1], t: 0 };
    const last = s[s.length - 1];
    if (time >= last.clientTime) return { a: s[s.length - 2], c: last, t: 1 };
    for (let i = 0; i < s.length - 1; i += 1) {
      if (time >= s[i].clientTime && time <= s[i + 1].clientTime) {
        const span = s[i + 1].clientTime - s[i].clientTime || 1;
        return { a: s[i], c: s[i + 1], t: clamp01((time - s[i].clientTime) / span) };
      }
    }
    return { a: s[s.length - 2], c: last, t: 1 };
  }
  private currentTick(): number {
    if (this.snaps.length === 0) return 0;
    return this.lastSnapTick + ((this.now() - this.lastSnapTime) / 1000) * SIM_HZ;
  }

  selfSnap(): SelfSnap | null {
    return this.snaps.length ? this.snaps[this.snaps.length - 1].self : null;
  }
  get state(): ConnState {
    return this._state;
  }
  get slot(): number {
    return this._slot;
  }
  get zone(): ZoneId {
    return this.snaps.length ? this.snaps[this.snaps.length - 1].zone : "nexus";
  }
  get board(): BoardEntry[] {
    return this._board;
  }
  get hof(): HofEntry[] {
    return this._hof;
  }
  get trade(): TradeSnap | null {
    return this._trade;
  }
  get account(): Account | null {
    return this._account;
  }
  get hasSnap(): boolean {
    return this.snaps.length > 0;
  }
  get snapHz(): number {
    return SNAP_HZ;
  }
  private setState(s: ConnState): void {
    if (this._state === s) return;
    this._state = s;
    this.opts.onChange?.();
  }
  private now(): number {
    return typeof performance !== "undefined" ? performance.now() : Date.now();
  }
}

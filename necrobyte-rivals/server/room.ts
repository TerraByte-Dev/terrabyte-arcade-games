/**
 * Necrobyte Rivals — one authoritative match ROOM (the RoomManager owns many).
 *
 * Holds ONE MatchState on ONE map. Slot i maps to side i (1v1 = 2 slots). Players
 * occupy slots; extra connections are SPECTATORS (slot -1) who receive snapshots and
 * can watch. The Room owns a fixed-step tick (the pure engine), fills an empty side
 * with a warm-up bot when a lone human readies (CPU backfill), and calls `onChange`
 * whenever its roster/mode shifts so the manager can refresh the lobby browser. An
 * empty room idles its loop (≈0 CPU) and is disposed by the manager.
 */

import * as C from "../src/sim/constants";
import { MAPS, geometryOf, pointAt, roundOf } from "../src/sim/content";
import {
  applyBuild,
  applySell,
  applySend,
  applySetTarget,
  applyUpgrade,
  createMatch,
  startCountdown,
  stepMatch
} from "../src/sim/engine";
import { bossForRound } from "../src/sim/content";
import { ecoIncome } from "../src/sim/economy";
import type { MatchState, TargetMode } from "../src/sim/types";
import {
  SNAP_HZ,
  type PlayerView,
  type RoomSummary,
  type ServerMsg,
  type SideSnap,
  type TowerSnap,
  type CreepSnap,
  type TracerSnap
} from "../shared/protocol";
import { freshBot, stepBot, type BotMemory } from "./bot";

const SNAP_EVERY = Math.max(1, Math.round(C.TICK_HZ / SNAP_HZ));
const SIDE_COUNT = 2; // 1v1
const TARGET_INDEX: Record<TargetMode, number> = { first: 0, last: 1, strong: 2, close: 3 };

export interface Connection {
  clientId: string;
  send(msg: ServerMsg): void;
}

interface Slot {
  clientId: string | null;
  ready: boolean;
  isBot: boolean;
  bot: BotMemory | null;
}

function r2(n: number): number {
  return Math.round(n * 100) / 100;
}
function sanitizeName(name: unknown): string {
  if (typeof name !== "string") return "";
  return name.replace(/[^ -~]/g, "").trim().slice(0, 12);
}

export class Room {
  readonly id: string;
  private m: MatchState;
  private readonly slots: Slot[];
  private readonly conns = new Map<string, Connection>();
  private readonly paused = new Set<number>();
  private readonly onChange: () => void;

  private timer: ReturnType<typeof setInterval> | null = null;
  private frame = 0;
  private lastMode: MatchState["mode"];

  constructor(id: string, mapKey: string, onChange: () => void = () => {}) {
    this.id = id;
    this.m = createMatch(mapKey, SIDE_COUNT, false);
    this.lastMode = this.m.mode;
    this.onChange = onChange;
    this.slots = this.m.sides.map(() => ({ clientId: null, ready: false, isBot: false, bot: null }));
  }

  // --- connection lifecycle ------------------------------------------------

  /** Join: take a free human slot, or (if full) join as a SPECTATOR (slot -1, watch-only). */
  connect(conn: Connection, name: string): number {
    this.conns.set(conn.clientId, conn);
    const slot = this.lowestFreeSlot();
    if (slot < 0) {
      // full → spectator: gets snapshots + roster, no controls.
      conn.send({ t: "welcome", clientId: conn.clientId, slot: -1, snapHz: SNAP_HZ, mapKey: this.m.mapKey, roomId: this.id });
      this.broadcastRoom();
      this.ensureLoop();
      this.onChange();
      return -1;
    }
    this.slots[slot].clientId = conn.clientId;
    this.slots[slot].ready = false;
    this.slots[slot].isBot = false;
    this.slots[slot].bot = null;
    const side = this.m.sides[slot];
    side.connected = true;
    side.name = sanitizeName(name) || `P${slot + 1}`;
    conn.send({ t: "welcome", clientId: conn.clientId, slot, snapHz: SNAP_HZ, mapKey: this.m.mapKey, roomId: this.id });
    this.broadcastRoom();
    this.recomputePause(); // a fresh, un-paused joiner is no longer unanimous → lifts any solo pause
    this.ensureLoop();
    this.onChange();
    return slot;
  }

  leave(clientId: string): void {
    this.conns.delete(clientId);
    const slot = this.slotOf(clientId);
    this.paused.delete(slot);
    if (slot >= 0) {
      this.slots[slot].clientId = null;
      this.slots[slot].ready = false;
      const side = this.m.sides[slot];
      side.connected = false;
      // mid-match: hand the abandoned side to a bot so the opponent can finish.
      if (this.m.mode === "playing" || this.m.mode === "countdown") {
        this.slots[slot].isBot = true;
        this.slots[slot].bot = freshBot();
      }
    }
    this.recomputePause(); // the leaver may have been holding the shared pause — clear it
    this.broadcastRoom();
    this.maybeIdle(); // an empty room idles its loop; the manager disposes it
    this.onChange();
  }

  isEmpty(): boolean {
    return this.conns.size === 0;
  }
  /** Stop the tick (called by the manager when it discards an empty room). */
  dispose(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  // --- lobby / start -------------------------------------------------------

  ready(clientId: string, on: boolean): void {
    const slot = this.slotOf(clientId);
    if (slot < 0) return;
    this.slots[slot].ready = on;
    this.tryStart();
    this.broadcastRoom();
    this.onChange();
  }

  rematch(clientId: string): void {
    if (this.slotOf(clientId) < 0) return;
    if (this.m.mode !== "over") return;
    for (const s of this.slots) s.ready = false;
    this.paused.clear();
    startCountdown(this.m);
    this.recomputePause();
    this.broadcastRoom();
    this.onChange();
  }

  private tryStart(): void {
    if (this.m.mode !== "lobby" && this.m.mode !== "over") return;
    const human = this.slots.map((s, i) => (s.clientId ? i : -1)).filter((i) => i >= 0);
    if (human.length === 0) return;
    const allReady = human.every((i) => this.slots[i].ready);
    // 2 humans both ready → PvP; a lone ready human → fill the rest with bots (CPU backfill).
    if (human.length >= 2 && allReady) {
      this.startMatch(false);
    } else if (human.length === 1 && this.slots[human[0]].ready) {
      this.startMatch(true);
    }
  }

  private startMatch(fillBots: boolean): void {
    for (let i = 0; i < this.slots.length; i += 1) {
      if (this.slots[i].clientId === null) {
        this.slots[i].isBot = fillBots;
        this.slots[i].bot = fillBots ? freshBot() : null;
      }
    }
    startCountdown(this.m);
  }

  // --- commands ------------------------------------------------------------

  build(clientId: string, tower: string, x: number, y: number): void {
    const slot = this.slotOf(clientId);
    if (slot >= 0) applyBuild(this.m, slot, tower, x, y);
  }
  upgrade(clientId: string, towerId: number, path: number): void {
    const slot = this.slotOf(clientId);
    if (slot >= 0) applyUpgrade(this.m, slot, towerId, path);
  }
  sell(clientId: string, towerId: number): void {
    const slot = this.slotOf(clientId);
    if (slot >= 0) applySell(this.m, slot, towerId);
  }
  setTarget(clientId: string, towerId: number, mode: TargetMode): void {
    const slot = this.slotOf(clientId);
    if (slot >= 0) applySetTarget(this.m, slot, towerId, mode);
  }
  send(clientId: string, sendKey: string): void {
    const slot = this.slotOf(clientId);
    if (slot >= 0) applySend(this.m, slot, sendKey);
  }
  pause(clientId: string, on: boolean): void {
    const slot = this.slotOf(clientId);
    if (slot < 0) return;
    if (on) this.paused.add(slot);
    else this.paused.delete(slot);
    this.recomputePause();
  }

  /** The shared match pauses ONLY when EVERY connected human has requested it (one player going to
   *  the Wii HOME / tabbing away must NOT freeze the opponent). Broadcasts only on a real change. */
  private recomputePause(): void {
    const humans = this.slots.map((s, i) => (s.clientId ? i : -1)).filter((i) => i >= 0);
    const next = humans.length > 0 && humans.every((i) => this.paused.has(i));
    if (next === this.m.paused) return;
    this.m.paused = next;
    this.broadcastEvent("pause", { on: next });
  }

  // --- tick ----------------------------------------------------------------

  private ensureLoop(): void {
    if (this.timer || this.conns.size === 0) return;
    this.timer = setInterval(() => this.step(), Math.round(1000 / C.TICK_HZ));
  }
  private maybeIdle(): void {
    if (this.conns.size === 0 && this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private step(): void {
    for (let i = 0; i < this.slots.length; i += 1) {
      const s = this.slots[i];
      if (s.isBot && s.bot) stepBot(this.m, i, s.bot, C.TICK_DT);
    }

    const events = stepMatch(this.m, C.TICK_DT);
    for (const e of events) {
      if (e.kind === "win") this.broadcastEvent("win", { winner: e.winner });
      else if (e.kind === "round") this.broadcastEvent("round", { round: e.round, boss: bossForRound(e.round) });
      else if (e.kind === "kill") this.broadcastEvent("kill", { side: e.side, x: Math.round(e.x), y: Math.round(e.y), boss: e.boss });
      else if (e.kind === "leak") this.broadcastEvent("leak", { side: e.side, amount: e.amount, boss: e.boss });
    }
    if (this.m.mode !== this.lastMode) {
      this.lastMode = this.m.mode; // countdown↔playing↔over → refresh the lobby browser badge
      this.onChange();
    }

    this.frame += 1;
    if (this.frame % SNAP_EVERY === 0) this.broadcastSnaps();
  }

  // --- snapshots (players see their own cash/queue; spectators see neither) ---

  private broadcastSnaps(): void {
    const geo = geometryOf(this.m.mapKey);
    const now = this.m.elapsed;
    const round = roundOf(this.m.elapsed);
    const tracers: TracerSnap[] = this.m.tracers.map((t) => ({
      s: t.side,
      x0: Math.round(t.fromX),
      y0: Math.round(t.fromY),
      x1: Math.round(t.toX),
      y1: Math.round(t.toY),
      d: t.dmgType,
      w: t.power
    }));

    for (const [clientId, conn] of this.conns) {
      const slot = this.slotOf(clientId); // -1 = spectator (no private info)
      const sides: SideSnap[] = this.m.sides.map((side) => {
        const towers: TowerSnap[] = side.towers.map((t) => ({
          id: t.id,
          d: t.def,
          x: r2(t.x),
          y: r2(t.y),
          a: t.tiers[0],
          b: t.tiers[1],
          c: t.tiers[2],
          lp: t.lastPath,
          f: r2(t.facing),
          fl: t.flashUntil > now ? 1 : 0,
          tg: TARGET_INDEX[t.target]
        }));
        const creeps: CreepSnap[] = side.creeps.map((c) => {
          const p = pointAt(geo, c.prog);
          return {
            id: c.id,
            t: c.type,
            x: Math.round(p.x),
            y: Math.round(p.y),
            h: c.hpMax > 0 ? Math.max(0, Math.min(1, c.hp / c.hpMax)) : 0,
            o: c.origin === "send" ? 1 : 0
          };
        });
        const mine = side.idx === slot;
        return {
          i: side.idx,
          lives: side.lives,
          eco: Math.round(ecoIncome(side)),
          cash: mine ? Math.floor(side.cash) : -1,
          jam: side.detectionJamUntil > now ? 1 : 0,
          incoming: side.creeps.reduce((n, c) => (c.origin === "send" ? n + 1 : n), 0),
          queue: mine ? side.sendQueue.length : 0,
          q: mine ? side.sendQueue.map((it) => ({ k: it.sendKey, n: it.remaining })) : [],
          towers,
          creeps
        };
      });
      conn.send({
        t: "snap",
        tick: this.m.tick,
        mode: this.m.mode,
        countdown: Math.max(0, Math.ceil(this.m.countdown)),
        round,
        winner: this.m.winner,
        sides,
        tracers
      });
    }
  }

  private roster(): PlayerView[] {
    return this.slots.map((s, i) => ({
      slot: i,
      name: this.m.sides[i].name,
      connected: s.clientId !== null,
      ready: s.ready,
      isBot: s.isBot
    }));
  }

  private broadcastRoom(): void {
    this.broadcast({ t: "room", players: this.roster(), mode: this.m.mode, mapKey: this.m.mapKey });
  }
  private broadcastEvent(kind: string, data?: unknown): void {
    this.broadcast({ t: "event", kind, data });
  }
  private broadcast(msg: ServerMsg): void {
    for (const conn of this.conns.values()) conn.send(msg);
  }

  // --- lobby browser summary + counts --------------------------------------

  humanCount(): number {
    return this.slots.reduce((n, s) => (s.clientId ? n + 1 : n), 0);
  }
  botCount(): number {
    return this.slots.reduce((n, s) => (s.isBot ? n + 1 : n), 0);
  }

  /** How this room appears in the lobby browser. */
  summary(): RoomSummary {
    const players = this.slots
      .map((s, i) => ({ s, i }))
      .filter(({ s }) => s.clientId !== null || s.isBot)
      .map(({ s, i }) => ({ name: this.m.sides[i].name, bot: s.isBot }));
    // a bot slot counts as OPEN once the match is over → an ended CPU-backfill room is re-joinable
    const open = this.slots.reduce((n, s) => (s.clientId === null && (!s.isBot || this.m.mode === "over") ? n + 1 : n), 0);
    const def = MAPS[this.m.mapKey];
    const live = this.m.mode === "playing" || this.m.mode === "countdown";
    return {
      id: this.id,
      map: this.m.mapKey,
      mapName: def?.name ?? this.m.mapKey,
      players,
      open,
      mode: this.m.mode,
      joinable: open > 0, // a human slot is free → you can play
      spectatable: live && open === 0 // a full match is live → you can watch
    };
  }

  // --- helpers -------------------------------------------------------------

  private slotOf(clientId: string): number {
    return this.slots.findIndex((s) => s.clientId === clientId);
  }
  private lowestFreeSlot(): number {
    // a human may take an empty slot, or a bot's slot once the match is over (connect() clears isBot)
    for (let i = 0; i < this.slots.length; i += 1) {
      const s = this.slots[i];
      if (s.clientId === null && (!s.isBot || this.m.mode === "over")) return i;
    }
    return -1;
  }
}

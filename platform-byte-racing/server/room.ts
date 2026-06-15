/**
 * Platform Byte Racing — PR2-style multi-lineup lobby (STEP 6).
 *
 * The server hosts a FIXED set of map lineups (rooms): one per curated track +
 * one host-picked "Custom" lineup. A player browses the grid, takes a 1-of-4
 * slot in a lineup, and readies; when everyone in that lineup is ready it races.
 * The movement sim stays a pure module both client and server import — each
 * client simulates only its own racer and broadcasts position, which the room
 * relays to the rest of its lineup.
 *
 * `Room` (the exported class) is the whole-lobby manager; `MapRoom` is one
 * lineup. The name `Room` is kept for the server entry + smoke test.
 */

import { GAME_ID } from "./meta";
import { makeGauntletDemo, levelToAscii, TRACKS, getTrack } from "../src/sim";
import { mapKey } from "../src/mapkey";
import {
  MAX_PLAYERS,
  TICK_RATE,
  COUNTDOWN_MS,
  RACE_TIMEOUT_MS,
  RESULTS_MS,
  PLAYER_COLORS,
  CUSTOM_ROOM_ID,
  type ServerMsg,
  type PresenceInfo,
  type RoomPhase,
  type PlayerView,
  type RoomView,
  type BoardEntry,
  type BoardStats
} from "../shared/protocol";

const BOARD_MAX_MAPS = 128; // cap distinct maps tracked (memory bound; disk-free)
const BOARD_TOP_N = 5; // rows per map sent to clients
const BOARD_KEY_RE = /^[a-z0-9-]{1,48}$/;

function clampStat(v: unknown): number {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 0;
}
function clampStats(s: unknown): BoardStats {
  const o = s && typeof s === "object" ? (s as Record<string, unknown>) : {};
  return { speed: clampStat(o.speed), accel: clampStat(o.accel), jump: clampStat(o.jump) };
}

export interface Connection {
  clientId: string;
  send(msg: ServerMsg): void;
}

const FINISH_GRACE_MS = 25000;

interface Member {
  clientId: string;
  conn: Connection;
  slot: number;
  name: string;
  color: string;
  ready: boolean;
  finished: boolean;
  finishTick: number;
}

class MapRoom {
  readonly id: string;
  readonly baseName: string;
  readonly custom: boolean; // a player-made map (gossiped) vs a built-in track
  phase: RoomPhase = "lobby";
  private members = new Map<string, Member>();
  private getBaseAscii: () => string[];
  private customAscii: string[] | null = null;
  private customName = "";
  private raceTimer: ReturnType<typeof setTimeout> | null = null;
  private graceTimer: ReturnType<typeof setTimeout> | null = null;
  private resultsTimer: ReturnType<typeof setTimeout> | null = null;
  private onChange: () => void;

  constructor(id: string, name: string, getBaseAscii: () => string[], onChange: () => void, custom = false) {
    this.id = id;
    this.baseName = name;
    this.getBaseAscii = getBaseAscii;
    this.onChange = onChange;
    this.custom = custom;
  }

  get mapName(): string {
    return this.id === CUSTOM_ROOM_ID && this.customName ? this.customName : this.baseName;
  }
  private ascii(): string[] {
    return this.customAscii ?? this.getBaseAscii();
  }
  get size(): number {
    return this.members.size;
  }
  has(clientId: string): boolean {
    return this.members.has(clientId);
  }
  private freeSlot(): number {
    const taken = new Set([...this.members.values()].map((m) => m.slot));
    for (let s = 0; s < MAX_PLAYERS; s++) if (!taken.has(s)) return s;
    return -1;
  }

  add(conn: Connection, name: string, color: string): boolean {
    if (this.phase !== "lobby" || this.members.size >= MAX_PLAYERS) return false;
    const slot = this.freeSlot();
    if (slot < 0) return false;
    this.members.set(conn.clientId, {
      clientId: conn.clientId,
      conn,
      slot,
      name,
      color: color || PLAYER_COLORS[slot % PLAYER_COLORS.length],
      ready: false,
      finished: false,
      finishTick: -1
    });
    return true;
  }
  remove(clientId: string): void {
    if (!this.members.delete(clientId)) return;
    if (this.members.size === 0) {
      this.toLobby();
    } else if (this.phase === "racing") {
      this.maybeEndRace();
    }
  }
  slotOf(clientId: string): number {
    return this.members.get(clientId)?.slot ?? -1;
  }
  updateLook(clientId: string, name: string, color: string): void {
    const m = this.members.get(clientId);
    if (!m) return;
    m.name = name;
    m.color = color;
  }
  setCustom(name: string, ascii: string[]): void {
    if (this.id !== CUSTOM_ROOM_ID || this.phase !== "lobby") return;
    this.customName = name;
    this.customAscii = ascii.slice();
  }

  setReady(clientId: string, on: boolean): void {
    const m = this.members.get(clientId);
    if (!m || this.phase !== "lobby") return;
    m.ready = on;
    this.onChange();
    this.maybeStart();
  }

  pos(clientId: string, d: { x: number; y: number; vx: number; vy: number; facing: number; flags: number }): void {
    const me = this.members.get(clientId);
    if (!me || this.phase !== "racing") return;
    const msg: ServerMsg = {
      t: "peer",
      slot: me.slot,
      x: d.x,
      y: d.y,
      vx: d.vx,
      vy: d.vy,
      facing: d.facing,
      flags: d.flags | 0,
      finished: me.finished,
      finishTick: me.finishTick
    };
    for (const [id, other] of this.members) if (id !== clientId) other.conn.send(msg);
  }

  finished(clientId: string, tick: number): void {
    const m = this.members.get(clientId);
    if (!m || this.phase !== "racing" || m.finished) return;
    m.finished = true;
    m.finishTick = Number.isFinite(tick) && tick >= 0 ? Math.floor(tick) : 0;
    this.onChange();
    if (!this.graceTimer) this.graceTimer = setTimeout(() => this.endRace(), FINISH_GRACE_MS);
    this.maybeEndRace();
  }

  private maybeStart(): void {
    if (this.phase !== "lobby") return;
    const ms = [...this.members.values()];
    if (ms.length >= 1 && ms.every((m) => m.ready)) this.startRace();
  }
  private startRace(): void {
    this.phase = "racing";
    for (const m of this.members.values()) {
      m.ready = false;
      m.finished = false;
      m.finishTick = -1;
    }
    this.clearTimers();
    const start: ServerMsg = {
      t: "start",
      roomId: this.id,
      mapName: this.mapName,
      ascii: this.ascii(),
      countdownMs: COUNTDOWN_MS
    };
    for (const m of this.members.values()) m.conn.send(start);
    this.onChange();
    this.raceTimer = setTimeout(() => this.endRace(), RACE_TIMEOUT_MS + COUNTDOWN_MS);
  }
  private maybeEndRace(): void {
    if (this.phase !== "racing") return;
    const ms = [...this.members.values()];
    if (ms.length === 0) {
      this.toLobby();
      return;
    }
    if (ms.every((m) => m.finished)) this.endRace();
  }
  private endRace(): void {
    if (this.phase !== "racing") return;
    this.clearTimers();
    this.phase = "results";
    // finishers only — a race ends in FINISH or QUIT, never "DNF" (#13).
    const standings = [...this.members.values()]
      .filter((m) => m.finished)
      .map((m) => ({ slot: m.slot, name: m.name, color: m.color, finishTick: m.finishTick }))
      .sort((a, b) => a.finishTick - b.finishTick);
    const msg: ServerMsg = { t: "results", roomId: this.id, standings };
    for (const m of this.members.values()) m.conn.send(msg);
    this.onChange();
    this.resultsTimer = setTimeout(() => this.toLobby(), RESULTS_MS);
  }
  private toLobby(): void {
    this.clearTimers();
    this.phase = "lobby";
    for (const m of this.members.values()) {
      m.ready = false;
      m.finished = false;
      m.finishTick = -1;
    }
    this.onChange();
  }
  private clearTimers(): void {
    if (this.raceTimer) clearTimeout(this.raceTimer);
    if (this.graceTimer) clearTimeout(this.graceTimer);
    if (this.resultsTimer) clearTimeout(this.resultsTimer);
    this.raceTimer = this.graceTimer = this.resultsTimer = null;
  }

  view(plays: number): RoomView {
    const players: PlayerView[] = [...this.members.values()]
      .sort((a, b) => a.slot - b.slot)
      .map((m) => ({
        slot: m.slot,
        name: m.name,
        color: m.color,
        ready: m.ready,
        finished: m.finished,
        finishTick: m.finishTick
      }));
    return { id: this.id, name: this.mapName, phase: this.phase, players, plays, custom: this.custom };
  }
}

interface ConnRec {
  conn: Connection;
  name: string;
  color: string;
  roomId: string; // "" = browsing
}

export class Room {
  private conns = new Map<string, ConnRec>();
  private rooms: MapRoom[] = [];
  // Live friends best-times board: mapKey -> clientId -> their best. Keyed by
  // clientId so a re-gossip auto-dedupes (a player only ever has one entry per
  // map). In-memory only (contract: no disk) — it rebuilds as friends connect.
  private bests = new Map<string, Map<string, { time: number; stats: BoardStats }>>();
  private boardTimer: ReturnType<typeof setTimeout> | null = null;
  // Play counts: mapKey -> stable browser pid -> that player's cumulative plays.
  // Keyed by pid (not the per-connection clientId) so reconnects don't double-count;
  // NOT purged on disconnect, so popular maps keep their rank within an uptime (and
  // rebuild as players reconnect + re-gossip their durable tallies). In-memory only.
  private plays = new Map<string, Map<string, number>>();
  private gridTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    const changed = () => this.broadcastGrid();
    // built-in maps (always present): the curated tracks + the Gauntlet Demo
    for (const t of TRACKS) this.rooms.push(new MapRoom(t.id, t.name, () => levelToAscii(getTrack(t.id)), changed));
    this.rooms.push(new MapRoom(mapKey("⚠ Gauntlet Demo"), "⚠ Gauntlet Demo", () => levelToAscii(makeGauntletDemo()), changed));
  }

  private totalPlays(roomId: string): number {
    let n = 0;
    const inner = this.plays.get(roomId);
    if (inner) for (const v of inner.values()) n += v;
    return n;
  }

  /** Rooms ordered for the hub grid: most-played first; new/0-play maps sink to the
   *  back (built-ins before custom on a tie) so the good maps naturally rise. */
  private orderedRooms(): MapRoom[] {
    return [...this.rooms].sort((a, b) => {
      const d = this.totalPlays(b.id) - this.totalPlays(a.id);
      if (d) return d;
      if (a.custom !== b.custom) return a.custom ? 1 : -1;
      return a.mapName.localeCompare(b.mapName);
    });
  }

  private room(id: string): MapRoom | undefined {
    return this.rooms.find((r) => r.id === id);
  }
  private roomOf(clientId: string): MapRoom | undefined {
    const rec = this.conns.get(clientId);
    return rec && rec.roomId ? this.room(rec.roomId) : undefined;
  }

  connect(conn: Connection, name: string, color = ""): void {
    this.conns.set(conn.clientId, { conn, name: cleanName(name), color: cleanColor(color), roomId: "" });
    conn.send({ t: "welcome", clientId: conn.clientId, tickRate: TICK_RATE });
    conn.send({ t: "board", boards: this.buildBoards() }); // current board for the newcomer
    this.broadcastGrid();
    this.broadcastPresence();
  }

  leave(clientId: string): void {
    const rec = this.conns.get(clientId);
    if (!rec) return;
    this.roomOf(clientId)?.remove(clientId);
    this.conns.delete(clientId);
    // purge this player from the live board (presence-scoped) and republish.
    // Drop a map's slot entirely once its last player leaves, so the
    // BOARD_MAX_MAPS budget is reclaimed (no empty-map leak / budget exhaustion).
    let purged = false;
    for (const [key, inner] of this.bests) {
      if (inner.delete(clientId)) {
        purged = true;
        if (inner.size === 0) this.bests.delete(key);
      }
    }
    this.broadcastGrid();
    this.broadcastPresence();
    if (purged) this.scheduleBoard();
  }

  /** Record a player's gossiped bests into the live board. Validated + clamped;
   *  keeps only the BETTER (smaller) time per (map, clientId) — auto-dedupe. */
  recordBests(clientId: string, items: unknown): void {
    if (!this.conns.has(clientId) || !Array.isArray(items)) return;
    let changed = false;
    for (const raw of items.slice(0, 64)) {
      if (!raw || typeof raw !== "object") continue;
      const it = raw as Record<string, unknown>;
      const key = typeof it.mapKey === "string" ? it.mapKey : "";
      if (!BOARD_KEY_RE.test(key)) continue;
      const time = Number(it.time);
      if (!Number.isFinite(time) || time <= 0 || time > 1e6) continue;
      if (!this.bests.has(key) && this.bests.size >= BOARD_MAX_MAPS) continue; // memory bound
      let inner = this.bests.get(key);
      if (!inner) {
        inner = new Map();
        this.bests.set(key, inner);
      }
      const prev = inner.get(clientId);
      if (!prev || time < prev.time) {
        inner.set(clientId, { time, stats: clampStats(it.stats) });
        changed = true;
      }
    }
    if (changed) this.scheduleBoard();
  }

  private buildBoards(): { [mapKey: string]: BoardEntry[] } {
    const boards: { [mapKey: string]: BoardEntry[] } = {};
    for (const [key, inner] of this.bests) {
      const rows: BoardEntry[] = [];
      for (const [cid, b] of inner) {
        const rec = this.conns.get(cid);
        if (!rec) continue; // only currently-connected players appear on the board
        rows.push({ name: rec.name || "Racer", color: rec.color || PLAYER_COLORS[0], time: b.time, stats: b.stats });
      }
      if (rows.length === 0) continue;
      rows.sort((a, b) => a.time - b.time);
      boards[key] = rows.slice(0, BOARD_TOP_N);
    }
    return boards;
  }

  private scheduleBoard(): void {
    if (this.boardTimer) return; // coalesce a burst of gossip into one broadcast
    this.boardTimer = setTimeout(() => {
      this.boardTimer = null;
      const msg: ServerMsg = { t: "board", boards: this.buildBoards() };
      for (const rec of this.conns.values()) rec.conn.send(msg);
    }, 120);
  }

  /** A client contributes its saved maps (added to the shared catalog) + its
   *  per-map play tallies (summed for ordering). Validated; casual trust model. */
  recordHubData(clientId: string, pid: unknown, maps: unknown, plays: unknown): void {
    if (!this.conns.has(clientId)) return;
    const key = typeof pid === "string" && pid.length > 0 && pid.length <= 64 ? pid : clientId;
    let changed = false;
    if (Array.isArray(maps)) {
      for (const raw of maps.slice(0, 64)) {
        if (!raw || typeof raw !== "object") continue;
        const m = raw as Record<string, unknown>;
        const name = cleanName(typeof m.name === "string" ? m.name : "");
        const ascii = m.ascii;
        if (!name || !Array.isArray(ascii) || ascii.length < 2 || ascii.length > 200) continue;
        if (!ascii.every((r) => typeof r === "string" && r.length > 0 && r.length <= 600)) continue;
        const id = mapKey(name);
        if (this.room(id)) continue; // already in the catalog (built-in or earlier gossip)
        if (this.rooms.length >= BOARD_MAX_MAPS) break; // bound the catalog
        const rows = (ascii as string[]).slice();
        this.rooms.push(new MapRoom(id, name, () => rows, () => this.broadcastGrid(), true));
        changed = true;
      }
    }
    if (plays && typeof plays === "object") {
      for (const [k, v] of Object.entries(plays as Record<string, unknown>)) {
        if (!BOARD_KEY_RE.test(k)) continue;
        const n = Number(v);
        if (!Number.isFinite(n) || n < 0 || n > 1e7) continue;
        let inner = this.plays.get(k);
        if (!inner) {
          if (this.plays.size >= BOARD_MAX_MAPS) continue;
          inner = new Map();
          this.plays.set(k, inner);
        }
        if (inner.get(key) !== Math.floor(n)) {
          inner.set(key, Math.floor(n));
          changed = true;
        }
      }
    }
    if (changed) this.scheduleGrid();
  }

  private scheduleGrid(): void {
    if (this.gridTimer) return; // coalesce a burst of gossip into one grid rebroadcast
    this.gridTimer = setTimeout(() => {
      this.gridTimer = null;
      this.broadcastGrid();
    }, 120);
  }

  joinMap(clientId: string, roomId: string): void {
    const rec = this.conns.get(clientId);
    if (!rec) return;
    const target = this.room(roomId);
    if (!target) return;
    if (target.has(clientId)) return;
    this.roomOf(clientId)?.remove(clientId); // leave current first
    rec.roomId = "";
    if (target.add(rec.conn, rec.name, rec.color)) rec.roomId = roomId;
    this.broadcastGrid();
  }
  leaveMap(clientId: string): void {
    const rec = this.conns.get(clientId);
    if (!rec) return;
    this.roomOf(clientId)?.remove(clientId);
    rec.roomId = "";
    this.broadcastGrid();
  }
  setReady(clientId: string, on: boolean): void {
    this.roomOf(clientId)?.setReady(clientId, on);
  }
  pickCustom(clientId: string, name: string, ascii: string[]): void {
    const rec = this.conns.get(clientId);
    if (!rec || rec.roomId !== CUSTOM_ROOM_ID) return;
    if (!Array.isArray(ascii) || ascii.length < 2 || ascii.length > 200) return;
    if (!ascii.every((r) => typeof r === "string" && r.length > 0 && r.length <= 600)) return;
    this.room(CUSTOM_ROOM_ID)?.setCustom(cleanName(name) || "Custom", ascii);
    this.broadcastGrid();
  }
  setLook(clientId: string, name: string | undefined, color: string | undefined): void {
    const rec = this.conns.get(clientId);
    if (!rec) return;
    if (typeof name === "string") rec.name = cleanName(name);
    if (typeof color === "string") rec.color = cleanColor(color);
    this.roomOf(clientId)?.updateLook(clientId, rec.name, rec.color);
    this.broadcastGrid();
  }
  pos(clientId: string, d: { x: number; y: number; vx: number; vy: number; facing: number; flags: number }): void {
    this.roomOf(clientId)?.pos(clientId, d);
  }
  finished(clientId: string, tick: number): void {
    this.roomOf(clientId)?.finished(clientId, tick);
  }
  ping(clientId: string, ts: number): void {
    this.conns.get(clientId)?.conn.send({ t: "pong", ts });
  }

  private broadcastGrid(): void {
    const rooms = this.orderedRooms().map((r) => r.view(this.totalPlays(r.id)));
    for (const rec of this.conns.values()) {
      const youSlot = rec.roomId ? this.room(rec.roomId)?.slotOf(rec.conn.clientId) ?? -1 : -1;
      rec.conn.send({ t: "lobby", rooms, youRoom: rec.roomId, youSlot });
    }
  }
  private broadcastPresence(): void {
    const players = this.conns.size;
    for (const rec of this.conns.values()) rec.conn.send({ t: "presence", players });
  }

  /** Live snapshot the hub polls (GET /presence) for the channel badge. */
  presence(): PresenceInfo {
    return { game: GAME_ID, players: this.conns.size, max: MAX_PLAYERS };
  }
}

function cleanName(name: string): string {
  return (name || "").replace(/[\r\n\t]/g, "").trim().slice(0, 14);
}
function cleanColor(color: string): string {
  return /^#[0-9a-fA-F]{6}$/.test(color || "") ? color : "";
}

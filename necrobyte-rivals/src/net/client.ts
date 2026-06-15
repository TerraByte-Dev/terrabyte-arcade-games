/**
 * Necrobyte Rivals — client netcode.
 *
 * Sends discrete COMMANDS (no per-frame input). Buffers `snap`s and renders the
 * world ~100ms behind, interpolating creep positions between snapshots so motion
 * is smooth despite 30Hz updates. Tower/stat state is read straight from the
 * latest snap (it changes rarely). wss is derived from `location` (works on
 * localhost and behind the arcade's HTTPS edge — same-origin so the Access cookie
 * rides along).
 */

import { lerp } from "../sim/math";
import type { MatchMode, TargetMode } from "../sim/types";
import type { ClientMsg, CreepSnap, PlayerView, RoomSummary, ServerMsg, SideSnap, TowerSnap, TracerSnap } from "../../shared/protocol";

const INTERP_MS = 100;
const SNAP_BUFFER_MS = 1000;

export interface RenderCreep {
  id: number;
  t: string;
  x: number;
  y: number;
  h: number;
  o: 0 | 1;
}
export interface RenderSide {
  i: number;
  lives: number;
  eco: number;
  cash: number;
  jam: 0 | 1;
  incoming: number;
  queue: number;
  q: { k: string; n: number }[]; // YOUR queue contents front→back (empty for the rival)
  towers: TowerSnap[];
  creeps: RenderCreep[];
}
export interface Frame {
  mode: MatchMode;
  countdown: number;
  round: number;
  winner: number;
  sides: RenderSide[];
  tracers: TracerSnap[];
}

export type ConnState = "connecting" | "open" | "closed" | "error";

interface BufSnap {
  clientTime: number;
  sides: SideSnap[];
}

export interface NetOptions {
  name: string;
  onChange?: () => void;
  onEvent?: (kind: string, data?: unknown) => void;
}

export class NetClient {
  private ws: WebSocket | null = null;
  private readonly opts: NetOptions;
  private _state: ConnState = "connecting";
  private _slot = -1;
  private _mapKey = "serpentine";
  private _players: PlayerView[] = [];
  private _roomMode: MatchMode = "lobby";
  private _screen: "lobby" | "room" = "lobby"; // lobby BROWSER vs inside a room
  private _lobby: RoomSummary[] = []; // the live room list (browser)
  private _roomId = "";

  private snaps: BufSnap[] = [];
  private last: { mode: MatchMode; countdown: number; round: number; winner: number; tracers: TracerSnap[] } = {
    mode: "lobby",
    countdown: 0,
    round: 0,
    winner: -1,
    tracers: []
  };

  constructor(opts: NetOptions) {
    this.opts = opts;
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
      this.setState("open");
      this.send({ t: "hello", name: this.opts.name });
    });
    this.ws.addEventListener("message", (e) => this.onMessage(e));
    this.ws.addEventListener("close", () => this.setState("closed"));
    this.ws.addEventListener("error", () => this.setState("error"));
  }
  close(): void {
    this.ws?.close();
    this.ws = null;
  }
  /** Set the name sent in the next `hello` (call before connect() to adopt the hub name). */
  setName(name: string): void {
    if (name) this.opts.name = name;
  }

  // --- lobby browser ---
  createRoom(map: string): void {
    this.send({ t: "create", map });
  }
  joinRoom(roomId: string): void {
    this.send({ t: "join", roomId });
  }
  quickplay(): void {
    this.send({ t: "quickplay" });
  }
  leaveRoom(): void {
    this.snaps = []; // drop the old match so the browser doesn't flash stale lanes
    this._screen = "lobby";
    this.send({ t: "leaveRoom" });
    this.opts.onChange?.();
  }

  // --- outbound commands ---
  ready(on: boolean): void {
    this.send({ t: "ready", on });
  }
  build(tower: string, x: number, y: number): void {
    this.send({ t: "build", tower, x, y });
  }
  upgrade(towerId: number, path: number): void {
    this.send({ t: "upgrade", towerId, path });
  }
  sell(towerId: number): void {
    this.send({ t: "sell", towerId });
  }
  setTarget(towerId: number, mode: TargetMode): void {
    this.send({ t: "target", towerId, mode });
  }
  sendTroop(send: string): void {
    this.send({ t: "send", send });
  }
  pause(on: boolean): void {
    this.send({ t: "pause", on });
  }
  rematch(): void {
    this.send({ t: "rematch" });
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
      case "lobby":
        this._lobby = msg.rooms;
        this._screen = "lobby";
        this._roomId = "";
        this.snaps = [];
        this.opts.onChange?.();
        break;
      case "welcome":
        this._slot = msg.slot;
        this._mapKey = msg.mapKey;
        this._roomId = msg.roomId;
        this._screen = "room";
        this.snaps = []; // fresh room — discard any prior match's snapshots
        this.opts.onChange?.();
        break;
      case "room":
        this._players = msg.players;
        this._roomMode = msg.mode;
        this._mapKey = msg.mapKey;
        this.opts.onChange?.();
        break;
      case "snap":
        this.ingest(msg);
        break;
      case "event":
        this.opts.onEvent?.(msg.kind, msg.data);
        break;
      case "error":
        this.opts.onEvent?.("error", { code: msg.code, message: msg.message });
        break;
    }
  }

  private ingest(m: Extract<ServerMsg, { t: "snap" }>): void {
    const now = this.now();
    this.snaps.push({ clientTime: now, sides: m.sides });
    const cut = now - SNAP_BUFFER_MS;
    while (this.snaps.length > 2 && this.snaps[0].clientTime < cut) this.snaps.shift();
    this.last = { mode: m.mode, countdown: m.countdown, round: m.round, winner: m.winner, tracers: m.tracers };
    if (m.mode !== this._roomMode) {
      this._roomMode = m.mode;
      this.opts.onChange?.();
    }
  }

  /** Interpolated render frame, or null before the first snapshot arrives. */
  getFrame(): Frame | null {
    if (this.snaps.length === 0) return null;
    const { a, c, t } = this.bracket(this.now() - INTERP_MS);
    const sides: RenderSide[] = c.sides.map((cs, idx) => {
      const as = a.sides[idx] ?? cs;
      const prev = new Map<number, CreepSnap>(as.creeps.map((cr) => [cr.id, cr]));
      const creeps: RenderCreep[] = cs.creeps.map((cr) => {
        const q = prev.get(cr.id);
        return {
          id: cr.id,
          t: cr.t,
          x: q ? lerp(q.x, cr.x, t) : cr.x,
          y: q ? lerp(q.y, cr.y, t) : cr.y,
          h: cr.h,
          o: cr.o
        };
      });
      return { i: cs.i, lives: cs.lives, eco: cs.eco, cash: cs.cash, jam: cs.jam, incoming: cs.incoming, queue: cs.queue, q: cs.q ?? [], towers: cs.towers, creeps };
    });
    return { mode: this.last.mode, countdown: this.last.countdown, round: this.last.round, winner: this.last.winner, sides, tracers: this.last.tracers };
  }

  /** The FRESHEST raw snapshot for a side (not the ~100ms-interpolated render frame) — used for
   *  exact, non-laggy reads like the Bank XP-aura multiplier on a kill/round event. */
  latestSide(slot: number): SideSnap | null {
    const s = this.snaps[this.snaps.length - 1];
    return s ? s.sides.find((x) => x.i === slot) ?? null : null;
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
        return { a: s[i], c: s[i + 1], t: Math.max(0, Math.min(1, (time - s[i].clientTime) / span)) };
      }
    }
    return { a: s[s.length - 2], c: last, t: 1 };
  }

  // --- accessors ---
  get state(): ConnState {
    return this._state;
  }
  get slot(): number {
    return this._slot;
  }
  get mapKey(): string {
    return this._mapKey;
  }
  get players(): PlayerView[] {
    return this._players;
  }
  get roomMode(): MatchMode {
    return this._roomMode;
  }
  get screen(): "lobby" | "room" {
    return this._screen;
  }
  get lobby(): RoomSummary[] {
    return this._lobby;
  }
  get roomId(): string {
    return this._roomId;
  }
  get hasSnap(): boolean {
    return this.snaps.length > 0;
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

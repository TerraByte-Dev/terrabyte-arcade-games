/**
 * Platform Byte Racing — multiplayer client (browser side), PR2 lineup model.
 *
 * Opens a same-origin /ws socket, mirrors the lobby grid (every lineup + its 1-4
 * slots), and exposes a smooth interpolated read of each PEER in YOUR lineup.
 * Each client simulates only itself (the approved local sim, zero added latency)
 * and broadcasts position; this client buffers the relayed peer snapshots and
 * renders them ~100ms behind for jitter-free motion.
 */

import type { ClientMsg, ServerMsg, RoomView, PlayerView, BestsItem, BoardEntry, HubMapItem } from "../shared/protocol";

const INTERP_DELAY_MS = 100;
const SNAP_BUFFER_MS = 1000;
const PEER_STALE_MS = 2500;

export type ConnState = "connecting" | "open" | "closed" | "error";

interface PeerSnap {
  clientTime: number;
  x: number;
  y: number;
  facing: number;
  flags: number;
  finished: boolean;
  finishTick: number;
}
export interface PeerState {
  x: number;
  y: number;
  facing: number;
  flags: number;
  finished: boolean;
  finishTick: number;
}
export interface StartInfo {
  roomId: string;
  mapName: string;
  ascii: string[];
  countdownMs: number;
}
export interface NetOptions {
  name: string;
  color: string;
  onChange?: () => void;
  onStart?: (info: StartInfo) => void;
  onResults?: (standings: { slot: number; name: string; color: string; finishTick: number }[]) => void;
  /** Gossip the player's full durable bests on (re)connect, for the friends board. */
  allMyBests?: () => BestsItem[];
  /** Gossip the player's saved maps + play tallies on (re)connect, for the hub grid. */
  hubData?: () => { pid: string; maps: HubMapItem[]; plays: Record<string, number> };
}

export class NetClient {
  private ws: WebSocket | null = null;
  private opts: NetOptions;
  private _state: ConnState = "closed";
  private _clientId = "";
  private _rooms: RoomView[] = [];
  private _youRoom = "";
  private _youSlot = -1;
  private _board: { [mapKey: string]: BoardEntry[] } = {};
  private peers = new Map<number, PeerSnap[]>();
  private lastPosSent = 0;

  constructor(opts: NetOptions) {
    this.opts = opts;
  }

  // --- lifecycle ---
  connect(): void {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) return;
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
      this.send({ t: "hello", name: this.opts.name, color: this.opts.color });
      const mine = this.opts.allMyBests?.();
      if (mine && mine.length) this.send({ t: "bests", items: mine }); // gossip for the friends board
      const hub = this.opts.hubData?.();
      if (hub) this.send({ t: "hubData", pid: hub.pid, maps: hub.maps, plays: hub.plays }); // catalog + play counts
    });
    this.ws.addEventListener("message", (ev) => this.onMessage(ev));
    this.ws.addEventListener("close", () => this.setState("closed"));
    this.ws.addEventListener("error", () => this.setState("error"));
  }
  close(): void {
    this.ws?.close();
    this.ws = null;
    this.setState("closed");
  }

  // --- outbound ---
  joinMap(roomId: string): void {
    this.send({ t: "joinMap", roomId });
  }
  leaveMap(): void {
    this.peers.clear();
    this.send({ t: "leaveMap" });
  }
  sendReady(on: boolean): void {
    this.send({ t: "ready", on });
  }
  pickCustom(name: string, ascii: string[]): void {
    this.send({ t: "pickCustom", name, ascii });
  }
  setLook(name: string, color: string): void {
    this.opts.name = name;
    this.opts.color = color;
    this.send({ t: "setLook", name, color });
  }
  /** Push one or more of my bests to the live friends board. */
  sendBests(items: BestsItem[]): void {
    if (items.length) this.send({ t: "bests", items });
  }
  /** Push my saved maps and/or play tallies to the shared hub catalog. */
  sendHubData(d: { pid: string; maps?: HubMapItem[]; plays?: Record<string, number> }): void {
    this.send({ t: "hubData", pid: d.pid, maps: d.maps, plays: d.plays });
  }
  sendPos(x: number, y: number, vx: number, vy: number, facing: number, flags: number): void {
    const now = this.now();
    if (now - this.lastPosSent < 48) return;
    this.lastPosSent = now;
    this.send({ t: "pos", x: round2(x), y: round2(y), vx: round2(vx), vy: round2(vy), facing, flags });
  }
  sendFinished(finishTick: number): void {
    this.send({ t: "finished", finishTick });
  }
  private send(msg: ClientMsg): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  // --- inbound ---
  private onMessage(ev: MessageEvent): void {
    let msg: ServerMsg;
    try {
      msg = JSON.parse(typeof ev.data === "string" ? ev.data : "") as ServerMsg;
    } catch {
      return;
    }
    switch (msg.t) {
      case "welcome":
        this._clientId = msg.clientId;
        this.opts.onChange?.();
        break;
      case "lobby":
        this._rooms = msg.rooms;
        this._youRoom = msg.youRoom;
        this._youSlot = msg.youSlot;
        this.opts.onChange?.();
        break;
      case "start":
        this.peers.clear();
        this.opts.onStart?.({ roomId: msg.roomId, mapName: msg.mapName, ascii: msg.ascii, countdownMs: msg.countdownMs });
        break;
      case "peer":
        this.ingestPeer(msg);
        break;
      case "board":
        this._board = msg.boards;
        this.opts.onChange?.();
        break;
      case "results":
        this.opts.onResults?.(msg.standings);
        break;
      case "error":
        this.opts.onChange?.();
        break;
    }
  }

  private ingestPeer(msg: Extract<ServerMsg, { t: "peer" }>): void {
    let buf = this.peers.get(msg.slot);
    if (!buf) {
      buf = [];
      this.peers.set(msg.slot, buf);
    }
    const now = this.now();
    buf.push({ clientTime: now, x: msg.x, y: msg.y, facing: msg.facing, flags: msg.flags, finished: msg.finished, finishTick: msg.finishTick });
    const cutoff = now - SNAP_BUFFER_MS;
    while (buf.length > 2 && buf[0].clientTime < cutoff) buf.shift();
  }

  readPeer(slot: number): PeerState | null {
    const buf = this.peers.get(slot);
    if (!buf || buf.length === 0) return null;
    const now = this.now();
    if (now - buf[buf.length - 1].clientTime > PEER_STALE_MS) return null;
    const target = now - INTERP_DELAY_MS;
    if (buf.length === 1 || target <= buf[0].clientTime) return view(buf[0]);
    const last = buf[buf.length - 1];
    if (target >= last.clientTime) return view(last);
    for (let i = 0; i < buf.length - 1; i++) {
      const a = buf[i];
      const b = buf[i + 1];
      if (target >= a.clientTime && target <= b.clientTime) {
        const span = b.clientTime - a.clientTime || 1;
        const t = (target - a.clientTime) / span;
        return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, facing: b.facing, flags: b.flags, finished: b.finished, finishTick: b.finishTick };
      }
    }
    return view(last);
  }

  // --- accessors ---
  get state(): ConnState {
    return this._state;
  }
  get rooms(): RoomView[] {
    return this._rooms;
  }
  get youRoom(): string {
    return this._youRoom;
  }
  /** The live friends best-times board (per-map top-N), or {} if none yet. */
  get board(): { [mapKey: string]: BoardEntry[] } {
    return this._board;
  }
  get slot(): number {
    return this._youSlot;
  }
  myRoom(): RoomView | undefined {
    return this._youRoom ? this._rooms.find((r) => r.id === this._youRoom) : undefined;
  }
  get phase(): "lobby" | "racing" | "results" {
    return this.myRoom()?.phase ?? "lobby";
  }
  get self(): PlayerView | undefined {
    return this.myRoom()?.players.find((p) => p.slot === this._youSlot);
  }
  /** Other players in YOUR lineup (for peer rendering + roster). */
  get peersRoster(): PlayerView[] {
    return this.myRoom()?.players.filter((p) => p.slot !== this._youSlot) ?? [];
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

function view(s: PeerSnap): PeerState {
  return { x: s.x, y: s.y, facing: s.facing, flags: s.flags, finished: s.finished, finishTick: s.finishTick };
}
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

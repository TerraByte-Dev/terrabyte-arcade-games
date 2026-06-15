/**
 * NetClient — online GameSource over the same-origin /ws endpoint. The server is
 * authoritative for every outcome and ships the full GameView each snapshot, so
 * the client is a thin renderer: it forwards inputs, keeps the newest view, and
 * queues gameplay events for sound/fx. main.ts smooths sprite motion toward the
 * view each frame, which is plenty for this event-driven (not pixel-twitch) game.
 */

import type { AiDifficulty } from "../sim/constants";
import type {
  AvatarConfig,
  ClientMsg,
  GameInput,
  GameView,
  PlayerView,
  RoomMode,
  ServerMsg,
  SpectatorView,
  SportId,
  SportView
} from "../../shared/protocol";
import { computeRole, type GameSource, type NetEvent, type Role, type SessionInfo } from "./source";

export class NetClient implements GameSource {
  readonly kind = "net" as const;
  private ws: WebSocket | null = null;

  private _slot = -1;
  private _players: PlayerView[] = [];
  private _spectators: SpectatorView[] = [];
  private _mode: RoomMode = "lobby";
  private _botFill = true;
  private _countdown: number | undefined;
  private _sport: SportId = "baseball";
  private _setting = 3;
  private _difficulty: AiDifficulty = "medium";
  private _joinPending = false;
  private _connected = false;

  private latest: SportView | null = null;
  private snapRecvAt = 0;
  private events: NetEvent[] = [];

  private lastAimKey = "";
  private lastFieldKey = "";
  private lastFieldSentAt = 0;
  private record = { wins: 0, losses: 0 };

  constructor(
    private name: string,
    private avatar: AvatarConfig,
    private onChange: () => void = () => {},
    /** The sport this client wants the room to run (sent on connect). */
    private desiredSport: SportId = "baseball"
  ) {}

  connect(): void {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    let ws: WebSocket;
    try {
      ws = new WebSocket(`${proto}://${location.host}/ws`);
    } catch {
      return;
    }
    this.ws = ws;
    ws.addEventListener("open", () => {
      this._connected = true;
      this.send({ t: "hello", name: this.name, avatar: this.avatar });
      this.send({ t: "record", wins: this.record.wins, losses: this.record.losses });
      // Ask the room to run our sport (no-op if it's already baseball / mid-match).
      if (this.desiredSport !== "baseball") this.send({ t: "setSport", sport: this.desiredSport });
      this.onChange();
    });
    ws.addEventListener("message", (ev) => this.onMessage(ev));
    ws.addEventListener("close", () => {
      this._connected = false;
      this.onChange();
    });
    ws.addEventListener("error", () => {
      this._connected = false;
      this.onChange();
    });
  }

  private onMessage(ev: MessageEvent): void {
    let msg: ServerMsg;
    try {
      msg = JSON.parse(typeof ev.data === "string" ? ev.data : "") as ServerMsg;
    } catch {
      return;
    }
    switch (msg.t) {
      case "welcome":
        this._slot = msg.slot;
        this._joinPending = false;
        this.onChange();
        break;
      case "room":
        this._players = msg.players;
        this._spectators = msg.spectators ?? [];
        this._mode = msg.mode;
        this._botFill = msg.botFill;
        this._sport = msg.sport;
        this._setting = msg.setting;
        this._difficulty = msg.difficulty;
        this._countdown = msg.mode === "countdown" ? msg.countdown : undefined;
        this.onChange();
        break;
      case "joinPending":
        this._joinPending = true;
        this.onChange();
        break;
      case "seated":
        this._slot = msg.slot;
        this._joinPending = false;
        this.onChange();
        break;
      case "snap":
        this._sport = msg.sport;
        this.latest = msg.view;
        this.snapRecvAt = nowMs();
        break;
      case "event":
        this.events.push({ kind: msg.kind, data: msg.data });
        break;
      case "error":
        // eslint-disable-next-line no-console
        console.warn(`[terrabyte-sports] server error: ${msg.code} ${msg.message}`);
        break;
    }
  }

  // --- GameSource ----------------------------------------------------------

  update(_dtMs: number): void {
    // Net bookkeeping is event-driven; nothing to tick.
  }

  view(): SportView | null {
    // Snapshots are ≤30 Hz, so view.pitch.t would be up to ~33 ms stale and
    // step-quantized — fatal against a ±50 ms swing window. Advance the pitch
    // clock by real time elapsed since the snapshot so timing reads a fresh,
    // smooth value (clamped so it never overshoots the contact instant by much).
    // Baseball-specific (its view carries `pitch`); other sports pass through.
    if (this._sport !== "baseball" || !this.latest) return this.latest;
    const bb = this.latest as GameView;
    if (!bb.pitch) return this.latest;
    const advanced = Math.min(bb.pitch.flightMs + 250, bb.pitch.t + (nowMs() - this.snapRecvAt));
    return { ...bb, pitch: { ...bb.pitch, t: advanced } };
  }

  drainEvents(): NetEvent[] {
    if (this.events.length === 0) return [];
    const out = this.events;
    this.events = [];
    return out;
  }

  session(): SessionInfo {
    return {
      mode: this._mode,
      players: this._players,
      spectators: this._spectators,
      slot: this._slot,
      countdown: this._countdown,
      sport: this._sport,
      setting: this._setting,
      difficulty: this._difficulty,
      botFill: this._botFill,
      joinPending: this._joinPending,
      connected: this._connected
    };
  }

  sport(): SportId {
    return this._sport;
  }

  role(): Role {
    // Baseball roles (pitch/bat/field) only; the tennis client reads its own view.
    return this._sport === "baseball" ? computeRole(this.latest as GameView, this._slot) : "watch";
  }

  ready(on: boolean): void {
    this.send({ t: "ready", on });
  }
  setBots(on: boolean): void {
    this.send({ t: "setBots", on });
  }
  setDifficulty(d: AiDifficulty): void {
    this.send({ t: "setDifficulty", difficulty: d });
  }
  setSetting(n: number): void {
    this.send({ t: "setSetting", value: n });
  }
  join(): void {
    if (!this._joinPending) this.send({ t: "join" });
  }
  setName(name: string): void {
    this.name = name;
    this.send({ t: "setName", name });
  }
  setAvatar(avatar: AvatarConfig): void {
    this.avatar = avatar;
    this.send({ t: "setAvatar", avatar });
  }
  reportRecord(wins: number, losses: number): void {
    this.record = { wins, losses };
    this.send({ t: "record", wins, losses });
  }

  /** Submit a sport-tagged gameplay input. Two baseball inputs keep the wire light:
   *  pitchAim is change-only (deduped), and a HELD field direction re-sends on a
   *  heartbeat (the tap-to-move fix) while any change/release sends instantly. Every
   *  other input is edge-triggered and forwarded as-is. */
  sendInput(input: GameInput): void {
    if (input.g === "baseball") {
      if (input.t === "pitchAim") {
        const key = `${input.targetX.toFixed(2)}|${input.targetY.toFixed(2)}|${input.pitchType}`;
        if (key === this.lastAimKey) return; // change-only, keeps the wire quiet
        this.lastAimKey = key;
      } else if (input.t === "field") {
        // Any CHANGE (incl. release → 0,0) sends immediately, so stopping is instant.
        // An UNCHANGED held direction re-sends on a heartbeat (well inside the server's
        // FIELD_INPUT_FRESH_MS window) so a held key keeps the fielder moving — without
        // that, the freshness window expired and you had to tap. A held ZERO never spams.
        if (this.heldDirThrottled(input.dirX, input.dirY)) return;
      }
    } else if (input.g === "tennis") {
      if (input.t === "aim") {
        const key = `${input.targetX.toFixed(2)}|${input.targetY.toFixed(2)}`;
        if (key === this.lastAimKey) return; // continuous aim → change-only
        this.lastAimKey = key;
      } else if (input.t === "move") {
        // Same dead-man's-switch heartbeat as baseball fielding (the tennis MOVE input
        // expires after MOVE_INPUT_FRESH_MS on the server).
        if (this.heldDirThrottled(input.dirX, input.dirY)) return;
      }
    }
    this.send({ t: "input", input });
  }

  /** Held-direction throttle shared by baseball `field` + tennis `move`: a CHANGE or a
   *  release sends instantly; an unchanged held NON-ZERO dir re-sends on the heartbeat;
   *  a held ZERO never re-sends. Returns true if THIS send should be suppressed. */
  private heldDirThrottled(dirX: number, dirY: number): boolean {
    const key = `${dirX.toFixed(2)}|${dirY.toFixed(2)}`;
    const moving = Math.abs(dirX) > 0.01 || Math.abs(dirY) > 0.01;
    const now = nowMs();
    if (key === this.lastFieldKey && (!moving || now - this.lastFieldSentAt < FIELD_HEARTBEAT_MS)) return true;
    this.lastFieldKey = key;
    this.lastFieldSentAt = now;
    return false;
  }

  dispose(): void {
    this.ws?.close();
    this.ws = null;
  }

  private send(msg: ClientMsg): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }
}

const nowMs = (): number => (typeof performance !== "undefined" ? performance.now() : Date.now());

/** How often a HELD field direction re-sends to the server. Must be comfortably
 *  below the server's FIELD_INPUT_FRESH_MS (350) so a couple of dropped/late frames
 *  still keep the steer alive; small enough that the wire stays light (~8 msg/s). */
const FIELD_HEARTBEAT_MS = 120;

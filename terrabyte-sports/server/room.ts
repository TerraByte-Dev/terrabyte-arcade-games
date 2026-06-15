/**
 * Terrabyte Sports — authoritative room (session layer + game loop).
 *
 * Session FSM forked from four-ponq: lobby → countdown → playing → matchOver,
 * ready flags, a 3-2-1 countdown that any un-ready/disconnect cancels,
 * spectator = slot −1, and a FIFO join queue seated at a clean boundary (here,
 * the next half-inning). The game itself is driven by one authoritative GameSim;
 * empty/abandoned seats are played by the fair Bot so a single human can always
 * play vs CPU and a mid-match disconnect never freezes the other player.
 */

import { DEFAULT_SPORT, SPORT_SIMS, sportSim } from "../src/sports";
import type { Sim, SimEventLike, SportBot, SportSim } from "../src/sports/types";
import type { AiDifficulty } from "../src/sim/constants";
import { SIM_HZ, SNAP_HZ } from "../src/sim/constants";
import {
  COUNTDOWN_SECONDS,
  type AvatarConfig,
  type GameEventData,
  type GameEventKind,
  type GameInput,
  type PlayerView,
  type PresenceInfo,
  type PresenceRosterEntry,
  type RoomMode,
  type ServerMsg,
  type SpectatorView,
  type SportId
} from "../shared/protocol";

export interface Connection {
  clientId: string;
  send(msg: ServerMsg): void;
}

type SeatKind = "empty" | "human" | "bot";

interface SeatState {
  kind: SeatKind;
  clientId: string | null;
  name: string;
  ready: boolean;
  avatar: AvatarConfig;
}

const TEAM_ACCENTS = 4;
const DT_MS = 1000 / SIM_HZ;
const SNAP_INTERVAL_MS = 1000 / SNAP_HZ;
/** Seats array size = the MAX across all sports (so a sport switch never resizes the
 *  array). The ACTIVE seat count (`seatCount`) is per-sport; seats past it stay empty
 *  and are ignored — so Baseball is exactly 2-seat even though the array holds 4. */
const MAX_SEATS = Math.max(2, ...Object.values(SPORT_SIMS).filter((s): s is SportSim => !!s).map((s) => s.meta.seats.max));

const defaultAvatar = (slot: number): AvatarConfig => ({ color: slot % TEAM_ACCENTS, cap: 0, skin: 0 });

export class Room {
  private conns = new Map<string, Connection>();
  /** slot per clientId; −1 = spectator. */
  private slotOf = new Map<string, number>();
  /** Durable PvP win-loss per clientId (reported by the client from arcade-api). */
  private records = new Map<string, { wins: number; losses: number }>();
  /** Name + avatar for EVERY connected client (seated or not), so SPECTATORS have an
   *  identity to render as a "pfp" in the stands. Keyed by clientId. */
  private profiles = new Map<string, { name: string; avatar: AvatarConfig }>();

  /** The sport this room runs (chosen when a match is set up; default baseball) +
   *  its authoritative registration. The SEAT COUNT is sport-driven (baseball 2,
   *  tennis up to 4) — declared before `seats` so the array sizes itself to it. */
  private sport: SportId = DEFAULT_SPORT;
  private sportDef: SportSim = sportSim(this.sport);
  private seatCount = this.sportDef.meta.seats.max;

  private seats: SeatState[] = Array.from({ length: MAX_SEATS }, (_, i) => ({
    kind: "empty" as SeatKind,
    clientId: null,
    name: "",
    ready: false,
    avatar: defaultAvatar(i)
  }));

  private bots: (SportBot | null)[] = Array.from({ length: MAX_SEATS }, () => null);

  private mode: RoomMode = "lobby";
  private botFill = true;
  /** The sport's lobby match-setting value (baseball: innings). */
  private setting = this.sportDef.meta.settingDefault;
  private difficulty: AiDifficulty = "medium";

  private sim: Sim | null = null;
  private pendingJoins: string[] = [];

  private countdown = COUNTDOWN_SECONDS;
  private countdownAccum = 0;
  private snapAccum = 0;
  private tick = 0;
  private loopHandle: ReturnType<typeof setInterval>;

  constructor() {
    this.loopHandle = setInterval(() => this.loop(), DT_MS);
  }

  /** Stop the room's tick loop (graceful shutdown). */
  dispose(): void {
    clearInterval(this.loopHandle);
  }

  // --- connection lifecycle ------------------------------------------------

  connect(conn: Connection, name: string, avatar?: AvatarConfig): void {
    this.conns.set(conn.clientId, conn);
    const cleanName = sanitizeName(name);
    // Remember every client's identity (even spectators) for the stands.
    this.profiles.set(conn.clientId, { name: cleanName, avatar: avatar ? clampAvatar(avatar) : { color: 0, cap: 0, skin: 0 } });

    let slot = -1;
    if (this.mode === "lobby" || this.mode === "matchOver") {
      // A new human takes an empty seat, or replaces a bot (human-vs-human).
      slot = this.firstAvailableSeat(true);
      if (slot >= 0) this.takeSeat(slot, conn.clientId, cleanName, avatar);
    }
    this.slotOf.set(conn.clientId, slot);
    this.ensureBotFill();

    conn.send({ t: "welcome", clientId: conn.clientId, slot, snapHz: SNAP_HZ });
    this.broadcastRoom();
  }

  leave(clientId: string): void {
    this.conns.delete(clientId);
    this.records.delete(clientId);
    this.profiles.delete(clientId);
    this.pendingJoins = this.pendingJoins.filter((id) => id !== clientId);
    const slot = this.slotOf.get(clientId);
    this.slotOf.delete(clientId);

    if (slot != null && slot >= 0 && this.seats[slot].clientId === clientId) {
      if (this.mode === "playing" || this.mode === "countdown") {
        // Keep the match alive: a bot takes over the abandoned seat.
        this.makeBotSeat(slot);
      } else {
        this.seats[slot] = { kind: "empty", clientId: null, name: "", ready: false, avatar: defaultAvatar(slot) };
        this.ensureBotFill();
      }
    }
    // Nobody left at all → reset to a clean lobby (don't keep simulating an abandoned
    // bot match; the next arrivals get a fresh room + can pick their sport).
    if (this.conns.size === 0) {
      this.resetRoom();
      return;
    }
    if (this.mode === "countdown" && !this.allHumansReady()) this.cancelCountdown();
    this.broadcastRoom();
  }

  /** Tear the room back down to a fresh default-sport lobby (called when it empties). */
  private resetRoom(): void {
    this.mode = "lobby";
    this.sim = null;
    this.pendingJoins = [];
    this.slotOf.clear();
    this.records.clear();
    this.profiles.clear();
    this.sport = DEFAULT_SPORT;
    this.sportDef = sportSim(this.sport);
    this.seatCount = this.sportDef.meta.seats.max;
    this.setting = this.sportDef.meta.settingDefault;
    this.seats = Array.from({ length: MAX_SEATS }, (_, i) => ({ kind: "empty", clientId: null, name: "", ready: false, avatar: defaultAvatar(i) }));
    this.bots = Array.from({ length: MAX_SEATS }, () => null);
    this.ensureBotFill();
  }

  setName(clientId: string, name: string): void {
    const clean = sanitizeName(name);
    const prof = this.profiles.get(clientId);
    if (prof) prof.name = clean; // keep the spectator identity current too
    const slot = this.slotOf.get(clientId);
    // Verify the seat actually belongs to this client (no spoofing a stale slot).
    if (slot != null && slot >= 0 && this.seats[slot].clientId === clientId) this.seats[slot].name = clean;
    this.broadcastRoom();
  }

  setAvatar(clientId: string, avatar: AvatarConfig): void {
    const clamped = clampAvatar(avatar);
    const prof = this.profiles.get(clientId);
    if (prof) prof.avatar = clamped;
    const slot = this.slotOf.get(clientId);
    if (slot != null && slot >= 0 && this.seats[slot].clientId === clientId) this.seats[slot].avatar = clamped;
    this.broadcastRoom();
  }

  /** The client reports its durable PvP win-loss (loaded from arcade-api). We just
   *  relay it in the room so both seats see each other's record at the matchup. */
  setRecord(clientId: string, wins: number, losses: number): void {
    this.records.set(clientId, { wins: Math.max(0, wins | 0), losses: Math.max(0, losses | 0) });
    this.broadcastRoom();
  }

  // --- ready / session controls --------------------------------------------

  ready(clientId: string, on: boolean): void {
    const slot = this.slotOf.get(clientId);
    if (slot == null || slot < 0) return;
    if (this.mode === "playing") return; // can't toggle ready mid-game
    this.seats[slot].ready = on;
    if (!on && this.mode === "countdown") {
      this.cancelCountdown(); // un-ready during the 3-2-1 aborts it
      return;
    }
    this.broadcastRoom();
    this.maybeStartCountdown();
  }

  setBots(on: boolean): void {
    this.botFill = on;
    if (this.mode === "lobby" || this.mode === "matchOver") this.ensureBotFill();
    this.broadcastRoom();
  }

  setDifficulty(d: AiDifficulty): void {
    this.difficulty = d;
    this.bots.forEach((b) => b?.setDifficulty(d));
    this.sim?.setConfig({ difficulty: d });
    this.broadcastRoom();
  }

  setSetting(value: number): void {
    if (!this.sportDef.meta.settingOptions.includes(value)) return;
    this.setting = value;
    if (this.mode === "lobby" || this.mode === "matchOver") this.sim?.setConfig({ setting: value });
    this.broadcastRoom();
  }

  /** Switch the (single) room to a sport — only between matches. The seats array is
   *  fixed at MAX_SEATS; this just changes the ACTIVE `seatCount` (+ evicts anyone in
   *  seats the new sport doesn't have), so it never resizes/conflicts. */
  setSport(sport: SportId): void {
    if (this.mode !== "lobby" && this.mode !== "matchOver") return; // not mid-match
    if (!SPORT_SIMS[sport] || sport === this.sport) return;
    this.sport = sport;
    this.sportDef = sportSim(sport);
    const newCount = this.sportDef.meta.seats.max;
    // Shrinking (e.g. tennis→baseball): occupants of now-gone seats become spectators.
    for (let i = newCount; i < MAX_SEATS; i += 1) {
      const s = this.seats[i];
      if (s.kind === "human" && s.clientId) this.slotOf.set(s.clientId, -1);
      this.seats[i] = { kind: "empty", clientId: null, name: "", ready: false, avatar: defaultAvatar(i) };
      this.bots[i] = null;
    }
    this.seatCount = newCount;
    this.setting = this.sportDef.meta.settingDefault; // each sport has its own default
    this.seats.forEach((s) => (s.ready = false)); // a sport change clears readiness
    this.ensureBotFill();
    this.broadcastRoom();
  }

  // --- spectator join ------------------------------------------------------

  requestSeat(clientId: string): void {
    const slot = this.slotOf.get(clientId);
    if (slot == null || slot >= 0) return; // already seated
    if (this.mode === "lobby" || this.mode === "matchOver") {
      const free = this.firstAvailableSeat(true);
      if (free >= 0) {
        this.takeSeat(free, clientId, this.nameFor(clientId), undefined);
        this.slotOf.set(clientId, free);
        this.send(clientId, { t: "seated", slot: free });
        this.broadcastRoom();
      }
    } else {
      // Mid-match: seat at the next half-inning boundary if there's a bot to replace.
      if (!this.pendingJoins.includes(clientId) && this.hasBotSeat()) {
        this.pendingJoins.push(clientId);
        this.send(clientId, { t: "joinPending", reason: "nextInning" });
      }
    }
  }

  // --- gameplay input routing (sport-agnostic; the sim seat-gates the action) -

  /** Forward a seat's gameplay input to the live sim. Seat→action authorization
   *  (who may pitch/swing/field) lives in `sim.applyInput`, so the room stays
   *  sport-agnostic; only a live match is heeded. */
  input(clientId: string, input: GameInput): void {
    if (this.mode !== "playing" || !this.sim) return;
    const seat = this.slotOf.get(clientId);
    if (seat == null || seat < 0) return;
    this.sim.applyInput(seat, input);
  }

  // --- presence ------------------------------------------------------------

  presence(): PresenceInfo {
    const humans = this.seats.filter((s) => s.kind === "human").length;
    const bots = this.seats.filter((s) => s.kind === "bot").length;
    const joinable = this.mode === "lobby" || this.mode === "matchOver" || this.hasBotSeat();
    // Seated occupants for a "who's in this game" detail panel; spectators are
    // connected clients that aren't holding a seat.
    const roster: PresenceRosterEntry[] = this.seats
      .filter((s) => s.kind !== "empty")
      .map((s) => ({
        name: s.kind === "bot" ? "CPU" : s.name || "Player",
        isBot: s.kind === "bot",
        ready: s.ready,
        record: s.kind === "human" && s.clientId ? this.records.get(s.clientId) : undefined
      }));
    const spectators = Math.max(0, this.conns.size - humans);
    return { id: "terrabyte-sports", humans, bots, mode: this.mode, joinable, sport: this.sport, roster, spectators };
  }

  // --- the loop ------------------------------------------------------------

  private loop(): void {
    if (this.mode === "countdown") {
      this.countdownAccum += DT_MS;
      while (this.countdownAccum >= 1000) {
        this.countdownAccum -= 1000;
        this.countdown -= 1;
        if (this.countdown > 0) {
          this.broadcastEvent("countdownTick", { n: this.countdown });
          this.broadcastRoom();
        } else {
          this.startGame();
          return;
        }
      }
      return;
    }

    if (this.mode === "playing" && this.sim) {
      for (let slot = 0; slot < this.seatCount; slot += 1) {
        if (this.seats[slot].kind === "bot") this.bots[slot]?.step(this.sim, DT_MS);
      }
      this.sim.step(DT_MS);

      for (const ev of this.sim.drainEvents()) this.handleSimEvent(ev);

      if (this.sim.isGameOver) {
        this.endGame();
        return;
      }

      this.snapAccum += DT_MS;
      if (this.snapAccum >= SNAP_INTERVAL_MS) {
        this.snapAccum -= SNAP_INTERVAL_MS;
        this.tick += 1;
        this.broadcast({ t: "snap", tick: this.tick, sport: this.sport, view: this.sim.view() });
      }
    }
  }

  private handleSimEvent(ev: SimEventLike): void {
    if (this.sportDef.joinBoundaryKinds.includes(ev.kind)) this.processPendingJoins();
    const mapped = this.sportDef.mapEvent(ev);
    if (mapped) this.broadcastEvent(mapped.kind, mapped.data);
  }

  // --- state transitions ---------------------------------------------------

  private maybeStartCountdown(): void {
    if (this.mode !== "lobby" && this.mode !== "matchOver") return;
    const humans = this.seats.filter((s) => s.kind === "human");
    if (humans.length === 0) return;
    if (!this.allHumansReady()) return;
    this.mode = "countdown";
    this.countdown = COUNTDOWN_SECONDS;
    this.countdownAccum = 0;
    this.broadcastEvent("countdownTick", { n: this.countdown });
    this.broadcastRoom();
  }

  private cancelCountdown(): void {
    this.mode = "matchOver"; // fall back to a ready screen
    this.seats.forEach((s) => (s.ready = false));
    this.broadcastRoom();
  }

  private startGame(): void {
    this.ensureBotFill();
    const seed = (Math.random() * 0x7fffffff) | 0;
    this.sim = this.sportDef.createSim({ setting: this.setting, difficulty: this.difficulty, seed, players: this.seatCount });
    this.bots = this.seats.map((s, slot) => (s.kind === "bot" ? this.sportDef.createBot(slot, this.difficulty, slot * 7919 + 13) : null));
    this.mode = "playing";
    this.seats.forEach((s) => (s.ready = false));
    this.snapAccum = 0;
    this.tick = 0;
    this.sim.start();
    this.broadcastEvent("playBall");
    this.broadcastRoom();
  }

  private endGame(): void {
    this.mode = "matchOver";
    this.seats.forEach((s) => (s.ready = false));
    this.broadcastRoom();
  }

  private processPendingJoins(): void {
    while (this.pendingJoins.length > 0) {
      const slot = this.seats.findIndex((s) => s.kind === "bot");
      if (slot < 0) break;
      const clientId = this.pendingJoins.shift()!;
      if (!this.conns.has(clientId)) continue; // disconnected while waiting
      this.takeSeat(slot, clientId, this.nameFor(clientId), undefined);
      this.bots[slot] = null;
      this.slotOf.set(clientId, slot);
      this.send(clientId, { t: "seated", slot });
    }
    this.broadcastRoom();
  }

  // --- seat helpers --------------------------------------------------------

  private firstAvailableSeat(replaceBot = false): number {
    // Only ACTIVE seats (0..seatCount) — so Baseball never seats into its inert 2–3.
    for (let i = 0; i < this.seatCount; i += 1) if (this.seats[i].kind === "empty") return i;
    if (replaceBot) for (let i = 0; i < this.seatCount; i += 1) if (this.seats[i].kind === "bot") return i;
    return -1;
  }

  private takeSeat(slot: number, clientId: string, name: string, avatar?: AvatarConfig): void {
    this.seats[slot] = {
      kind: "human",
      clientId,
      name: name || `Player ${slot + 1}`,
      ready: false,
      avatar: avatar ? clampAvatar(avatar) : defaultAvatar(slot)
    };
    this.bots[slot] = null;
  }

  private makeBotSeat(slot: number): void {
    this.seats[slot] = { kind: "bot", clientId: null, name: "CPU", ready: false, avatar: defaultAvatar(slot) };
    if (this.mode === "playing") this.bots[slot] = this.sportDef.createBot(slot, this.difficulty, slot * 7919 + 13);
  }

  private ensureBotFill(): void {
    for (let i = 0; i < this.seatCount; i += 1) {
      if (this.seats[i].kind === "empty" && this.botFill) {
        this.seats[i] = { kind: "bot", clientId: null, name: "CPU", ready: false, avatar: defaultAvatar(i) };
      } else if (this.seats[i].kind === "bot" && !this.botFill) {
        this.seats[i] = { kind: "empty", clientId: null, name: "", ready: false, avatar: defaultAvatar(i) };
      }
    }
  }

  private hasBotSeat(): boolean {
    return this.seats.some((s) => s.kind === "bot");
  }

  private allHumansReady(): boolean {
    const humans = this.seats.filter((s) => s.kind === "human");
    return humans.length > 0 && humans.every((s) => s.ready);
  }

  private nameFor(clientId: string): string {
    const slot = this.slotOf.get(clientId);
    if (slot != null && slot >= 0 && this.seats[slot].clientId === clientId) return this.seats[slot].name;
    return "";
  }

  // --- outbound ------------------------------------------------------------

  private broadcastRoom(): void {
    const players: PlayerView[] = this.seats
      .map((s, slot) => ({ s, slot }))
      .filter(({ s }) => s.kind !== "empty")
      .map(({ s, slot }) => ({
        slot,
        name: s.name,
        isBot: s.kind === "bot",
        connected: s.kind === "human",
        ready: s.ready,
        avatar: s.avatar,
        record: s.kind === "human" && s.clientId ? this.records.get(s.clientId) : undefined
      }));
    // Connected-but-unseated watchers (slot −1) → their Byte "pfp" identity for the
    // stands. Capped so a big crowd never bloats the broadcast.
    const spectators: SpectatorView[] = [];
    for (const id of this.conns.keys()) {
      if ((this.slotOf.get(id) ?? -1) >= 0) continue;
      const prof = this.profiles.get(id);
      if (prof) spectators.push({ name: prof.name || "Guest", avatar: prof.avatar });
      if (spectators.length >= 24) break;
    }
    const msg: ServerMsg = {
      t: "room",
      players,
      mode: this.mode,
      botFill: this.botFill,
      sport: this.sport,
      setting: this.setting,
      difficulty: this.difficulty,
      spectators,
      ...(this.mode === "countdown" ? { countdown: this.countdown } : {})
    };
    this.broadcast(msg);
  }

  private broadcastEvent(kind: GameEventKind, data?: GameEventData): void {
    this.broadcast({ t: "event", kind, data });
  }

  private broadcast(msg: ServerMsg): void {
    for (const conn of this.conns.values()) conn.send(msg);
  }

  private send(clientId: string, msg: ServerMsg): void {
    this.conns.get(clientId)?.send(msg);
  }
}

// --- helpers ---------------------------------------------------------------

function sanitizeName(name: string): string {
  return (name || "").replace(/[ -]/g, "").trim().slice(0, 12);
}

function clampAvatar(a: AvatarConfig): AvatarConfig {
  const c = (v: unknown, max: number) => Math.max(0, Math.min(max, Math.floor(Number(v) || 0)));
  return { color: c(a?.color, TEAM_ACCENTS - 1), cap: c(a?.cap, 9), skin: c(a?.skin, 5) };
}

/**
 * LocalGame — offline GameSource: the human is seat 0, a fair Bot plays seat 1,
 * and one local GameSim runs the whole match with ZERO latency. This is the
 * make-or-break "feel" path (and single-player vs CPU). Same renderer as online.
 */

import { DEFAULT_SPORT, sportSim } from "../sports";
import type { Sim, SportBot, SportSim } from "../sports/types";
import type { AiDifficulty } from "../sim/constants";
import type { AvatarConfig, GameInput, GameView, PlayerView, RoomMode, SportId } from "../../shared/protocol";
import { computeRole, type GameSource, type NetEvent, type Role, type SessionInfo } from "./source";

const HUMAN_SEAT = 0;
const BOT_SEAT = 1;

export class LocalGame implements GameSource {
  readonly kind = "local" as const;

  private readonly sportId: SportId;
  private readonly sportDef: SportSim;
  private sim: Sim;
  private bot: SportBot;
  private events: NetEvent[] = [];

  private mode: RoomMode = "lobby";
  private _ready = false;
  private countdown: number | undefined;
  private cdAccum = 0;

  private setting: number;
  private difficulty: AiDifficulty;
  private record = { wins: 0, losses: 0 };

  constructor(
    private name: string,
    private avatar: AvatarConfig,
    opts: { sport?: SportId; setting?: number; difficulty?: AiDifficulty } = {}
  ) {
    this.sportId = opts.sport ?? DEFAULT_SPORT;
    this.sportDef = sportSim(this.sportId);
    this.setting = opts.setting ?? this.sportDef.meta.settingDefault;
    this.difficulty = opts.difficulty ?? "medium";
    this.sim = this.freshSim();
    this.bot = this.sportDef.createBot(BOT_SEAT, this.difficulty, 4242);
  }

  private freshSim(): Sim {
    return this.sportDef.createSim({ setting: this.setting, difficulty: this.difficulty, seed: (Math.random() * 0x7fffffff) | 0 });
  }

  // --- loop ----------------------------------------------------------------

  update(dtMs: number): void {
    if (this.mode === "countdown") {
      this.cdAccum += dtMs;
      while (this.cdAccum >= 1000) {
        this.cdAccum -= 1000;
        this.countdown = (this.countdown ?? 1) - 1;
        if (this.countdown > 0) this.events.push({ kind: "countdownTick", data: { n: this.countdown } });
        else {
          this.startGame();
          return;
        }
      }
      return;
    }
    if (this.mode === "playing") {
      this.bot.step(this.sim, dtMs);
      this.sim.step(dtMs);
      for (const e of this.sim.drainEvents()) {
        const m = this.sportDef.mapEvent(e);
        if (m) this.events.push(m);
      }
      if (this.sim.isGameOver) this.mode = "matchOver";
    }
  }

  private startGame(): void {
    this.countdown = undefined;
    this.sim = this.freshSim();
    this.bot = this.sportDef.createBot(BOT_SEAT, this.difficulty, 4242);
    this.mode = "playing";
    this.sim.start();
    this.events.push({ kind: "playBall" });
  }

  // --- GameSource ----------------------------------------------------------

  view() {
    return this.sim.view();
  }

  sport(): SportId {
    return this.sportId;
  }

  drainEvents(): NetEvent[] {
    if (this.events.length === 0) return [];
    const out = this.events;
    this.events = [];
    return out;
  }

  session(): SessionInfo {
    const players: PlayerView[] = [
      { slot: 0, name: this.name || "You", isBot: false, connected: true, ready: this._ready, avatar: this.avatar, record: this.record },
      { slot: 1, name: "CPU", isBot: true, connected: false, ready: false, avatar: { color: 1, cap: 0, skin: 0 } }
    ];
    return {
      mode: this.mode,
      players,
      spectators: [],
      slot: HUMAN_SEAT,
      countdown: this.countdown,
      sport: this.sportId,
      setting: this.setting,
      difficulty: this.difficulty,
      botFill: true,
      joinPending: false,
      connected: true
    };
  }

  role(): Role {
    // Baseball roles only; tennis input/render reads the TennisView directly.
    if (this.mode !== "playing" || this.sportId !== "baseball") return "watch";
    return computeRole(this.sim.view() as GameView, HUMAN_SEAT);
  }

  ready(on: boolean): void {
    this._ready = on;
    if (on && (this.mode === "lobby" || this.mode === "matchOver")) {
      this.mode = "countdown";
      this.countdown = 3;
      this.cdAccum = 0;
      this.events.push({ kind: "countdownTick", data: { n: 3 } });
    }
  }

  setBots(_on: boolean): void {
    /* always vs CPU locally */
  }
  setDifficulty(d: AiDifficulty): void {
    this.difficulty = d;
    this.bot.setDifficulty(d);
    this.sim.setConfig({ difficulty: d });
  }
  setSetting(n: number): void {
    this.setting = n;
    if (this.mode === "lobby" || this.mode === "matchOver") this.sim.setConfig({ setting: n });
  }
  join(): void {
    /* n/a offline */
  }
  setName(name: string): void {
    this.name = name;
  }
  setAvatar(avatar: AvatarConfig): void {
    this.avatar = avatar;
  }
  reportRecord(wins: number, losses: number): void {
    this.record = { wins, losses };
  }

  /** Apply a gameplay input as the human seat. The sim seat-gates the action
   *  (the same pitch/swing/field/dive role rules a human had), so a no-op input
   *  for the current phase/role is simply ignored. */
  sendInput(input: GameInput): void {
    if (this.mode === "playing") this.sim.applyInput(HUMAN_SEAT, input);
  }

  dispose(): void {
    /* nothing to tear down */
  }
}

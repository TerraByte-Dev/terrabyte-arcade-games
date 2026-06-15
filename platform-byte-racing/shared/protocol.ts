/**
 * Platform Byte Racing — wire protocol (shared by client + server).
 *
 * STEP 6 multiplayer, PR2-style. The server hosts a fixed set of map "lineups"
 * (rooms): the curated tracks + one Custom slot. A player browses the grid,
 * takes a 1-of-4 slot in a lineup, and readies up; when everyone in that lineup
 * is ready it races. Each client simulates only ITS OWN racer with the approved
 * deterministic sim (zero added input latency) and broadcasts position; the
 * server relays peer positions within the lineup and clients interpolate ~100ms
 * behind (the four-ponq convention).
 */

export type RoomPhase = "lobby" | "racing" | "results";

export const TICK_RATE = 60;
export const MAX_PLAYERS = 4; // per lineup
export const SNAP_HZ = 20;
export const COUNTDOWN_MS = 3000;
export const RACE_TIMEOUT_MS = 150000;
export const RESULTS_MS = 7000;
/** Fallback per-slot colours (used until a player customizes). */
export const PLAYER_COLORS = ["#1fe0ff", "#ff2bd6", "#40ffa6", "#ffd23b"];
/** The base customization palette (always available, level 1). */
export const LOOK_COLORS = ["#1fe0ff", "#ff2bd6", "#40ffa6", "#ffd23b", "#ff5d7a", "#a98bff", "#ff9f1c", "#eafbff"];
/** Cosmetic colour unlocks — one per 5 levels (5…100). Purely cosmetic byte colours. */
export const UNLOCK_COLORS: { color: string; level: number }[] = [
  { color: "#ff4d4d", level: 5 },
  { color: "#4dff4d", level: 10 },
  { color: "#4d7bff", level: 15 },
  { color: "#ffec4d", level: 20 },
  { color: "#4dffff", level: 25 },
  { color: "#ff4dff", level: 30 },
  { color: "#ff8c4d", level: 35 },
  { color: "#8cff4d", level: 40 },
  { color: "#4d8cff", level: 45 },
  { color: "#ff4d8c", level: 50 },
  { color: "#b84dff", level: 55 },
  { color: "#4dffb8", level: 60 },
  { color: "#ffb000", level: 65 },
  { color: "#00ffd2", level: 70 },
  { color: "#d24dff", level: 75 },
  { color: "#ff6b6b", level: 80 },
  { color: "#6bffb3", level: 85 },
  { color: "#6bb3ff", level: 90 },
  { color: "#c0c8e0", level: 95 },
  { color: "#ffd700", level: 100 }
];
/** The id of the one host-picked Custom lineup. */
export const CUSTOM_ROOM_ID = "custom";

// anim flag bits (peer rendering flavour)
export const FLAG_GROUND = 1;
export const FLAG_SLIDE = 2;
export const FLAG_CHARGE = 4;
export const FLAG_DASH = 8;
export const FLAG_FLOW = 16;
export const FLAG_OVER = 32;

// ---- client → server ----
export interface HelloMsg {
  t: "hello";
  name?: string;
  color?: string;
}
export interface JoinMapMsg {
  t: "joinMap";
  roomId: string;
}
export interface LeaveMapMsg {
  t: "leaveMap";
}
export interface ReadyMsg {
  t: "ready";
  on: boolean;
}
/** Set the Custom lineup's map (only while in it, in lobby phase). */
export interface PickCustomMsg {
  t: "pickCustom";
  name: string;
  ascii: string[];
}
export interface SetLookMsg {
  t: "setLook";
  name?: string;
  color?: string;
}
export interface PosMsg {
  t: "pos";
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: number;
  flags: number;
}
export interface FinishedMsg {
  t: "finished";
  finishTick: number;
}
export interface PingMsg {
  t: "ping";
  ts: number;
}
/** The 215-pt build carried on a best-time row (sim-agnostic, so protocol stays lean). */
export interface BoardStats {
  speed: number;
  accel: number;
  jump: number;
}
export interface BestsItem {
  mapKey: string;
  time: number; // seconds
  stats: BoardStats;
}
/** Gossip your durable bests to the live friends board (on connect + each new PB). */
export interface BestsMsg {
  t: "bests";
  items: BestsItem[];
}
/** One custom (editor) map a client contributes to the shared hub catalog. */
export interface HubMapItem {
  name: string;
  ascii: string[];
}
/** Gossip the player's saved maps + per-map play tallies for the shared hub grid.
 *  `pid` = a stable per-browser key so play counts aggregate without double-counting
 *  across reconnects (each WS connection otherwise gets a fresh clientId). */
export interface HubDataMsg {
  t: "hubData";
  pid: string;
  maps?: HubMapItem[];
  plays?: { [mapKey: string]: number };
}
export type ClientMsg =
  | HelloMsg
  | JoinMapMsg
  | LeaveMapMsg
  | ReadyMsg
  | PickCustomMsg
  | SetLookMsg
  | PosMsg
  | FinishedMsg
  | PingMsg
  | BestsMsg
  | HubDataMsg;

// ---- server → client ----
export interface PlayerView {
  slot: number;
  name: string;
  color: string;
  ready: boolean;
  finished: boolean;
  finishTick: number;
}
export interface RoomView {
  id: string;
  name: string;
  phase: RoomPhase;
  players: PlayerView[];
  plays: number; // total play count (drives hub ordering + the card badge)
  custom?: boolean; // a player-made map (vs a built-in track)
}
export interface WelcomeMsg {
  t: "welcome";
  clientId: string;
  tickRate: number;
}
/** The whole lobby grid + where you are. Sent on any roster/phase change. */
export interface LobbyMsg {
  t: "lobby";
  rooms: RoomView[];
  youRoom: string; // "" = browsing (no slot)
  youSlot: number; // -1 = browsing
}
export interface StartMsg {
  t: "start";
  roomId: string;
  mapName: string;
  ascii: string[];
  countdownMs: number;
}
export interface PeerMsg {
  t: "peer";
  slot: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: number;
  flags: number;
  finished: boolean;
  finishTick: number;
}
export interface ResultsMsg {
  t: "results";
  roomId: string;
  standings: { slot: number; name: string; color: string; finishTick: number }[];
}
export interface PongMsg {
  t: "pong";
  ts: number;
}
export interface PresenceMsg {
  t: "presence";
  players: number;
}
export interface ErrorMsg {
  t: "error";
  code: string;
  message: string;
}
/** One row of a map's live best-times board. */
export interface BoardEntry {
  name: string;
  color: string;
  time: number;
  stats: BoardStats;
}
/** The whole live friends board (per-map top-N), aggregated in-memory by the room. */
export interface BoardMsg {
  t: "board";
  boards: { [mapKey: string]: BoardEntry[] };
}
export type ServerMsg = WelcomeMsg | LobbyMsg | StartMsg | PeerMsg | ResultsMsg | PongMsg | PresenceMsg | ErrorMsg | BoardMsg;

/** Shape served at GET /presence — the JSON the hub polls for the channel badge. */
export interface PresenceInfo {
  game: string;
  players: number;
  max: number;
}

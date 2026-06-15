/**
 * Necrobyte Rivals — wire protocol. SINGLE SOURCE OF TRUTH, imported by BOTH the
 * server and the client. Do not fork or redefine these types anywhere else.
 *
 * The sim is server-authoritative. Clients send discrete COMMANDS (build/upgrade/
 * send/…) — no per-frame input — and render from `snap`s. Each snap carries BOTH
 * lanes (you play your lane and watch your rival's). Continuous values (creep
 * positions) are interpolated client-side ~100ms behind; everything else is read
 * straight from the latest snap. Zero runtime deps so it compiles under both the
 * DOM-free server config and the browser config.
 */

import type { MatchMode, TargetMode } from "../src/sim/types";

export { TICK_HZ as SIM_HZ, SNAP_HZ, MAX_PLAYERS } from "../src/sim/constants";

// ── Client → Server ────────────────────────────────────────────────────────
export type ClientMsg =
  | { t: "hello"; name: string } // connect → enter the LOBBY browser (no room yet)
  | { t: "create"; map: string } // open a new room on `map` and join it as a player
  | { t: "join"; roomId: string } // join an existing room (player if a slot is free, else spectate)
  | { t: "quickplay" } // join the first joinable room, else create one on the default map
  | { t: "leaveRoom" } // leave your room → back to the lobby browser
  | { t: "ready"; on: boolean }
  | { t: "build"; tower: string; x: number; y: number }
  | { t: "upgrade"; towerId: number; path: number }
  | { t: "sell"; towerId: number }
  | { t: "target"; towerId: number; mode: TargetMode }
  | { t: "send"; send: string }
  | { t: "pause"; on: boolean }
  | { t: "rematch" };

// ── Shared view types ──────────────────────────────────────────────────────
export interface PlayerView {
  slot: number; // == side index
  name: string;
  connected: boolean;
  ready: boolean;
  isBot: boolean;
}

/** One active room as the LOBBY BROWSER sees it (the social server-list). */
export interface RoomSummary {
  id: string;
  map: string; // map key
  mapName: string; // display name
  players: { name: string; bot: boolean }[]; // occupied slots (humans + bots)
  open: number; // free HUMAN slots you could take
  mode: MatchMode; // lobby (waiting) · countdown · playing · over
  joinable: boolean; // a human slot is free → you can JOIN and play
  spectatable: boolean; // a match is live with no free slot → you can WATCH
}

/** A creep as the client sees it (compact; client resolves type → color/shape/props). */
export interface CreepSnap {
  id: number;
  t: string; // CreepDef key
  x: number; // lane-space px (rounded)
  y: number;
  h: number; // hp fraction 0..1
  o: 0 | 1; // origin: 0 wave, 1 sent troop
}

export interface TowerSnap {
  id: number;
  d: string; // TowerDef key
  x: number; // free-placement lane-space px (rounded)
  y: number;
  a: number; // path A tier
  b: number; // path B tier
  c: number; // path C tier
  lp: number; // last path upgraded (0/1/2; -1 none) — render picks the dominant path's sprite
  f: number; // facing (rad)
  fl: 0 | 1; // muzzle flash this snap
  tg: number; // target mode index: 0 first, 1 last, 2 strong, 3 close
}

export interface TracerSnap {
  s: number; // side
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  d: string; // damage type (color)
  w: number; // firing tower's top tier (0..4) — render scales width + projectile head by it
}

/** One entry in YOUR visible send queue (rendered in the center seam). Owner-only —
 *  the rival always receives an empty array (BTD-Battles: they can't see what you queue). */
export interface QueuedSendSnap {
  k: string; // SendDef key (→ troop type/icon)
  n: number; // bodies remaining to deploy
}

export interface SideSnap {
  i: number; // side index
  lives: number;
  eco: number; // full per-payout income: base + ecoRate + tower eco (visible for both — read tempo)
  cash: number; // your own cash; -1 for opponents (hidden)
  jam: 0 | 1; // detection currently jammed
  incoming: number; // pending sent troops inbound (already released — the defender sees these)
  queue: number; // YOUR pending send-queue depth (0 for the rival — hidden, BTD-Battles style)
  q: QueuedSendSnap[]; // YOUR queue CONTENTS front→back (empty for the rival) — drives the center-seam queue column
  towers: TowerSnap[];
  creeps: CreepSnap[];
}

// ── Server → Client ────────────────────────────────────────────────────────
export type ServerMsg =
  | { t: "lobby"; rooms: RoomSummary[] } // you're in the browser — the live list of active games
  | { t: "welcome"; clientId: string; slot: number; snapHz: number; mapKey: string; roomId: string } // you JOINED a room (slot -1 = spectator)
  | { t: "room"; players: PlayerView[]; mode: MatchMode; mapKey: string }
  | {
      t: "snap";
      tick: number;
      mode: MatchMode;
      countdown: number;
      round: number;
      winner: number;
      sides: SideSnap[];
      tracers: TracerSnap[];
    }
  | { t: "event"; kind: string; data?: unknown }
  | { t: "error"; code: string; message: string };

// ── Presence (hub badge) ───────────────────────────────────────────────────
export interface PresenceInfo {
  id: string;
  humans: number;
  bots: number;
  mode: string;
  joinable: boolean;
  detail?: string;
}

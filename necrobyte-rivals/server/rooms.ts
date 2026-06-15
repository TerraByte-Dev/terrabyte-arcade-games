/**
 * Necrobyte Rivals — RoomManager (the multiplayer LOBBY).
 *
 * One container hosts MANY concurrent match rooms. A client connects → lands in the
 * lobby BROWSER (gets the live list of active games) → then create(map) / join(id) /
 * quickplay / spectate. In-match commands (ready/build/send/…) are routed to the
 * client's current room. Empty rooms are disposed. `presence()` aggregates for the hub.
 */

import { DEFAULT_MAP, MAPS } from "../src/sim/content";
import { Room, type Connection } from "./room";
import { GAME_ID } from "./meta";
import type { PresenceInfo, RoomSummary } from "../shared/protocol";

export class RoomManager {
  private readonly rooms = new Map<string, Room>();
  private readonly conns = new Map<string, { conn: Connection; name: string }>();
  private readonly clientRoom = new Map<string, string>(); // clientId → roomId (only while in a room)
  private seq = 0;

  /** A new connection enters the lobby browser (no room yet). */
  enter(conn: Connection, name: string): void {
    this.conns.set(conn.clientId, { conn, name });
    this.sendLobby(conn);
  }

  /** Socket closed — drop from its room (if any) and from the lobby. */
  disconnect(clientId: string): void {
    const rid = this.clientRoom.get(clientId);
    if (rid) {
      this.rooms.get(rid)?.leave(clientId);
      this.clientRoom.delete(clientId);
      this.cleanup(rid);
    }
    this.conns.delete(clientId);
    this.broadcastLobby();
  }

  /** Open a NEW room on `map` and seat the client as P1. */
  create(clientId: string, mapKey: string): void {
    if (this.clientRoom.has(clientId) || !this.conns.has(clientId)) return;
    const map = MAPS[mapKey] ? mapKey : DEFAULT_MAP;
    const id = `r${++this.seq}`;
    this.rooms.set(id, new Room(id, map, () => this.broadcastLobby()));
    this.moveToRoom(clientId, id);
  }

  /** Join an existing room (player if a slot is free, else spectator). */
  join(clientId: string, roomId: string): void {
    if (this.clientRoom.has(clientId) || !this.conns.has(clientId)) return;
    if (!this.rooms.has(roomId)) {
      this.sendLobbyTo(clientId); // stale id → refresh their browser
      return;
    }
    this.moveToRoom(clientId, roomId);
  }

  /** Join the first joinable game, else open a fresh one on the default map. */
  quickplay(clientId: string): void {
    if (this.clientRoom.has(clientId) || !this.conns.has(clientId)) return;
    for (const [id, r] of this.rooms) {
      if (r.summary().joinable) {
        this.moveToRoom(clientId, id);
        return;
      }
    }
    this.create(clientId, DEFAULT_MAP);
  }

  /** Leave the current room → back to the lobby browser. */
  leaveRoom(clientId: string): void {
    const rid = this.clientRoom.get(clientId);
    if (!rid) return;
    this.rooms.get(rid)?.leave(clientId);
    this.clientRoom.delete(clientId);
    this.cleanup(rid);
    const c = this.conns.get(clientId);
    if (c) this.sendLobby(c.conn);
    this.broadcastLobby();
  }

  /** Route an in-match command to the client's current room. */
  command(clientId: string, fn: (room: Room) => void): void {
    const rid = this.clientRoom.get(clientId);
    const room = rid ? this.rooms.get(rid) : undefined;
    if (room) fn(room);
  }

  /** Aggregate presence for the hub badge (people online + active games). */
  presence(): PresenceInfo {
    let bots = 0;
    let live = 0;
    for (const r of this.rooms.values()) {
      bots += r.botCount();
      if (r.summary().mode === "playing") live += 1;
    }
    // every live socket = a person online (browsers + seated players + spectators). `conns` holds
    // exactly one entry per connected client, so its size is the true online count (spectators occupy
    // no slot, so summing humanCount() would drop them).
    const total = this.conns.size;
    return {
      id: GAME_ID,
      humans: total,
      bots,
      mode: live > 0 ? "playing" : "lobby",
      joinable: true, // you can always create or join a game from the lobby
      detail: total ? `${total} online · ${this.rooms.size} game${this.rooms.size === 1 ? "" : "s"}` : "idle"
    };
  }

  // --- internals -----------------------------------------------------------

  private moveToRoom(clientId: string, roomId: string): void {
    const c = this.conns.get(clientId);
    const room = this.rooms.get(roomId);
    if (!c || !room) return;
    this.clientRoom.set(clientId, roomId); // set first so broadcastLobby excludes the joiner
    room.connect(c.conn, c.name); // sends welcome + room + snapshots; onChange refreshes the browser
    this.broadcastLobby();
  }

  private cleanup(roomId: string): void {
    const r = this.rooms.get(roomId);
    if (!r) return;
    // Dispose a room with NO humans left (empty, or only spectators watching a now-abandoned match —
    // its tick + snapshots would otherwise run forever, and a lone spectator has no path to play).
    if (r.isEmpty() || r.humanCount() === 0) {
      for (const [cid, rid] of this.clientRoom) {
        if (rid !== roomId) continue;
        r.leave(cid); // evict any remaining spectator
        this.clientRoom.delete(cid);
        const c = this.conns.get(cid);
        if (c) this.sendLobby(c.conn); // back to the browser
      }
      r.dispose();
      this.rooms.delete(roomId);
      this.broadcastLobby();
    }
  }

  private summaries(): RoomSummary[] {
    return [...this.rooms.values()].map((r) => r.summary());
  }
  private sendLobby(conn: Connection): void {
    conn.send({ t: "lobby", rooms: this.summaries() });
  }
  private sendLobbyTo(clientId: string): void {
    const c = this.conns.get(clientId);
    if (c) this.sendLobby(c.conn);
  }
  /** Push the room list to everyone currently in the BROWSER (not seated in a room). */
  private broadcastLobby(): void {
    const rooms = this.summaries();
    for (const [cid, { conn }] of this.conns) if (!this.clientRoom.has(cid)) conn.send({ t: "lobby", rooms });
  }
}

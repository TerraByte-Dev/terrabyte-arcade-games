/**
 * Gauntlet of the Mad Byte — authoritative server (RotMG free-roam model).
 *
 * One container holds a NEXUS hub + a REALM. Players connect straight into the
 * Nexus, walk into the realm portal to enter the Realm (free-roam, scattered
 * monsters, no waves), fight, grab floor loot bags, and R back to the Nexus.
 * Perma-death returns you to the Nexus as a fresh level-1.
 *
 * Engine carried over from the boss-rush build: 60Hz sim / 30Hz snapshots /
 * client interpolation+prediction; the server NEVER instantiates danmaku (emits
 * {t:"pattern"}, clients unfold); hits are trust-the-client, server-validated
 * (shotDmg registry + fire-rate clamps); leaderboard is localStorage + gossip.
 *
 * Snapshots are PER-ZONE + per-recipient: you see your zone's players + monsters,
 * your own soulbound bags, and your own full state (hp/mp/xp/inventory).
 */

import { randomUUID } from "node:crypto";
import * as C from "../src/sim/constants";
import { GAME_ID } from "./meta";
import { dist } from "../src/sim/math";
import { mulberry32 } from "../src/sim/rng";
import { createSimState, enterZone, loadCharacter, regenPlayer, resetPlayer, stepPlayer } from "../src/sim/world";
import {
  activeConditions,
  applyDamageToPlayer,
  applyEffectToPlayer,
  applyShotToPlayer,
  effectiveFireRate,
  effectiveShotDamage,
  effectiveSpellDamage,
  grantXp,
  recomputeStats,
  tickConditions
} from "../src/sim/combat";
import { makeMonster, nearestPlayer, stepMonster } from "../src/sim/monsters";
import { BOSS_DEFS, bossDamageOpen, bossOnDamaged, makeBossRuntime, stepBoss, type BossKey } from "../src/sim/boss";
import { DUNGEON_DEFS, DUNGEON_KEYS, REALM_RIFT_KEYS, dungeonGloryCost, dungeonMapOpts, dungeonTierScale, hubPortalLayout, type DungeonDef } from "../src/sim/dungeons";
import { reachableFrom, floorPoints, circleHitsWall, isWall, tileAt } from "../src/sim/maze";
import { generateDungeonMap, TILE, type DungeonMap } from "../src/sim/dungeon-map";
import { healEffect, makeItem, nextRarity, potionEffect, resolveShotIdentity, rollItem, rollItemOfRarity, weaponTypeOf } from "../src/sim/items";
import { sanitizeEnch } from "../src/sim/enchants";
import { CLASS_DEFS, WEAPON_TYPES, classBase, classCaps, defaultWeaponType } from "../src/sim/classes";
import type { PatternEvent } from "../src/sim/patterns";
import { CONDITION_DEFS, type ShotEffect } from "../src/sim/conditions";
import type { Item, ItemSlot, LootBag, Monster, MonsterType, SimPlayer, SimState, ZoneId, ZoneState } from "../src/sim/types";
import {
  CHAR_SLOTS,
  CLASS_IDS,
  CURRENCY_CAP,
  GLORY_CAP,
  STAT_MIN,
  STAT_KEYS,
  VAULT_SLOTS_MAX,
  emptyAccount,
  freshChar,
  vaultSlotCost,
  type Account,
  type ClassId,
  type DiscoveredEntry,
  type Stat8,
  type StoredChar,
  type StoredItem,
  type StoredQuick
} from "../shared/account";
import {
  SIM_HZ,
  SNAP_HZ,
  type BoardEntry,
  type BossSnap,
  type HofEntry,
  type InvSnap,
  type ItemLoc,
  type ItemSnap,
  type LootSnap,
  type MonsterSnap,
  type PlayerSnap,
  type PresenceInfo,
  type SelfSnap,
  type ServerMsg,
  type TradeSnap
} from "../shared/protocol";

const MAX_PLAYERS = C.MAX_PLAYERS;
const SNAP_EVERY = Math.max(1, Math.round(SIM_HZ / SNAP_HZ));
const SHOTDMG_TTL_MS = 11000;
const ENEMY_HITS_PER_SEC_SLACK = 2.2;
const SELFHITS_PER_TICK_CAP = 5;
const MONSTER_SPAWN_EVERY = 18;
/** Continuous-dungeon snapshot view radius (px): only entities within this of the player are
 *  streamed (the whole roster lives in one big zone). Generous vs the ~500-unit view height. */
const SNAP_VIEW_RADIUS = 1600;

interface Slot {
  clientId: string | null;
  name: string;
  ghostTimer: ReturnType<typeof setTimeout> | null;
}
interface Combat {
  hitWindowStart: number;
  hitCount: number;
  /** hits this window PER target id — bounds single-target DPS so PIERCE (which raises the
   *  global cap) can't be funneled onto one boss for (1+pierce)x damage. */
  hitByTarget: Map<number, number>;
  selfHitTick: number;
  selfHitCount: number;
  lastHitBy: string;
}

/** One side of an active trade: the backpack indices offered + the confirm latch. */
interface TradeSide {
  indices: number[];
  confirmed: boolean;
}
/** A server-authoritative trade session between two Nexus slots (both map to it). */
interface TradeSession {
  a: number;
  b: number;
  sideA: TradeSide;
  sideB: TradeSide;
}

export interface Connection {
  clientId: string;
  send(msg: ServerMsg): void;
}

const rng = () => Math.random();

export class Room {
  private readonly sim: SimState;
  private readonly players: SimPlayer[];
  private readonly slots: Slot[];
  private readonly combat: Combat[];
  private readonly conns = new Map<string, Connection>();
  private readonly bySlot = new Map<number, Connection>();
  private readonly helloNames = new Map<string, string>();

  private tick = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private nextShotId = 1;
  private lastSpawnTick = 0;
  private readonly shotDmg = new Map<number, { dmg: number; expires: number; zone: ZoneId; effect?: ShotEffect }>();
  private board: BoardEntry[] = [];
  /** slot → elapsed-ms of the last teleport-to-player (per-player cooldown). */
  private readonly lastTeleportAt = new Map<number, number>();
  /** slot → its active trade session (both participants map to the SAME object). */
  private readonly trades = new Map<number, TradeSession>();
  /** slot → a pending outgoing trade request (mutual requests open a session). */
  private readonly tradeReq = new Map<number, { to: number; at: number }>();
  /** Last "alive glory" HoF we broadcast, for change-diffing (transient, not persisted). */
  private hofJson = "[]";
  /** elapsed-ms the next realm director event may fire at. */
  private nextRealmEventAt = 20000;
  /** The one active realm rift portal (→ ROOM 0 of a dungeon instance), or null. */
  private rift: { x: number; y: number; r: number; dungeonId: ZoneId } | null = null;
  private dungeonSeq = 1;
  /**
   * Live dungeon INSTANCES keyed by seq. Each is a PROCEDURAL room-tree: `rooms[k]`
   * is the ZoneId of generated room `graph[k]` (index 0 = entry). `graph` carries the
   * per-room doors + parent for navigation + the snap. Teardown is per-instance:
   * count occupants across ALL of an instance's rooms.
   */
  private readonly dungeons = new Map<number, { defKey: string; zoneId: ZoneId; expiresAt: number }>();
  /** slot → whether the dungeon EXIT portal has armed (the player must walk off the spawn
   *  area once before walking the exit fires — else you'd re-exit the instant you enter). */
  private readonly dungeonExitArmed = new Map<number, boolean>();
  /** slot → elapsed-ms the next element-HAZARD-floor tick may apply (per-slot cadence). */
  private readonly hazardNextAt = new Map<number, number>();
  /** slot → elapsed-ms of the last hub "too poor" nudge (anti-spam, broke-on-portal). */
  private readonly lastHubMsgAt = new Map<number, number>();
  /**
   * Durable per-player accounts held in RAM, keyed by the verified email. The
   * client gossips the blob (fetched from arcade-api, game-scoped) after `hello`;
   * the server re-validates it, hydrates the active character into the live
   * SimPlayer, and echoes it back for the client to persist. The CHARACTERS, the
   * VAULT, and the glory CURRENCY all live in this one blob (blueprint 07 — one
   * durable save per game). First sight this session hydrates from the client;
   * afterwards RAM is truth.
   */
  private readonly accounts = new Map<string, Account>();
  /** slot → verified email (the durable account key). */
  private readonly accountEmailOf = new Map<number, string>();
  /** slot → which of the 2 account character slots is live. */
  private readonly activeCharOf = new Map<number, number>();
  /** slot → last level we persisted, so a level-up triggers a save-back. */
  private readonly savedLevelOf = new Map<number, number>();

  constructor() {
    this.sim = createSimState();
    this.players = this.sim.players;
    this.slots = this.players.map((_, i) => ({ clientId: null, name: `P${i + 1}`, ghostTimer: null }));
    this.combat = this.players.map(() => freshCombat());
  }

  // --- connection lifecycle ------------------------------------------------

  connect(conn: Connection, name: string): number {
    this.conns.set(conn.clientId, conn);
    this.helloNames.set(conn.clientId, sanitizeName(name));
    const slot = this.lowestFreeSlot();
    if (slot < 0) {
      conn.send({ t: "welcome", clientId: conn.clientId, slot: -1, snapHz: SNAP_HZ });
      conn.send({ t: "error", code: "full", message: "the realm is full" });
      return -1;
    }
    this.slots[slot].clientId = conn.clientId;
    this.slots[slot].name = this.helloNames.get(conn.clientId) || `P${slot + 1}`;
    this.bySlot.set(slot, conn);
    this.combat[slot] = freshCombat();
    const p = this.players[slot];
    resetPlayer(p, randomUUID());
    p.name = this.slots[slot].name;
    p.connected = true;
    conn.send({ t: "welcome", clientId: conn.clientId, slot, snapHz: SNAP_HZ });
    conn.send({ t: "board", entries: this.board });
    conn.send({ t: "hof", alive: this.computeHof() });
    this.ensureLoop();
    return slot;
  }

  leave(clientId: string): void {
    this.conns.delete(clientId);
    this.helloNames.delete(clientId);
    const slot = this.slots.findIndex((s) => s.clientId === clientId);
    if (slot >= 0) {
      this.cancelTradeFor(slot); // a disconnect mid-trade voids it (no items move)
      // Bank the live character into the RAM account so a same-session reconnect
      // restores realm-acquired gear (the client already persisted the last echo).
      this.serializeIntoAccount(slot, false);
      this.clearGhostTimer(this.slots[slot]);
      this.slots[slot].clientId = null;
      this.slots[slot].name = `P${slot + 1}`;
      this.bySlot.delete(slot);
      this.players[slot].connected = false;
      this.players[slot].ghosted = false;
      this.accountEmailOf.delete(slot); // account stays in RAM, keyed by email
      this.activeCharOf.delete(slot);
      this.savedLevelOf.delete(slot);
      this.lastTeleportAt.delete(slot);
      this.dungeonExitArmed.delete(slot);
      this.hazardNextAt.delete(slot);
      this.lastHubMsgAt.delete(slot);
    }
    if (this.conns.size === 0) this.parkEmpty();
    this.maybeIdle();
  }

  private parkEmpty(): void {
    // Reset disconnected players + clear entities; delete dungeons (idle = ~0 CPU).
    for (let i = 0; i < this.players.length; i += 1) {
      this.clearGhostTimer(this.slots[i]);
      this.players[i].connected = false;
    }
    for (const [id, z] of this.sim.zones) {
      if (z.kind === "dungeon") {
        this.sim.zones.delete(id);
      } else {
        z.monsters = [];
        z.loot = [];
      }
    }
    this.rift = null;
    this.dungeons.clear();
    this.dungeonExitArmed.clear();
    this.hazardNextAt.clear();
    this.lastHubMsgAt.clear();
    this.shotDmg.clear();
  }

  // --- inputs --------------------------------------------------------------

  setInput(clientId: string, up: boolean, down: boolean, left: boolean, right: boolean, interact: boolean): void {
    const slot = this.slotOf(clientId);
    if (slot < 0) return;
    this.players[slot].input = { up: !!up, down: !!down, left: !!left, right: !!right, interact: !!interact };
  }
  setCamera(clientId: string, angle: number): void {
    const slot = this.slotOf(clientId);
    if (slot < 0 || !Number.isFinite(angle)) return;
    this.players[slot].camAngle = angle;
  }
  setAim(clientId: string, a: number): void {
    const slot = this.slotOf(clientId);
    if (slot < 0 || !Number.isFinite(a)) return;
    this.players[slot].aim = a;
  }

  enterRealm(clientId: string): void {
    const slot = this.slotOf(clientId);
    if (slot < 0) return;
    const p = this.players[slot];
    if (p.zone !== "nexus" || !p.alive) return;
    // Must be standing in the realm portal.
    if (dist(p.pos, C.NEXUS_REALM_PORTAL) <= C.NEXUS_REALM_PORTAL.r + C.PLAYER_HITBOX_RADIUS) {
      this.cancelTradeFor(slot); // leaving the Nexus voids any open trade
      enterZone(this.sim, p, "realm");
      this.sendTo(slot, { t: "event", kind: "enteredZone", data: { zone: "realm" } });
    }
  }
  returnNexus(clientId: string): void {
    const slot = this.slotOf(clientId);
    if (slot < 0) return;
    const p = this.players[slot];
    if (p.zone === "nexus" || !p.alive) return;
    enterZone(this.sim, p, "nexus");
    this.sendTo(slot, { t: "event", kind: "enteredZone", data: { zone: "nexus" } });
    this.bankActiveChar(slot); // returning to the Nexus banks gear/level/glory
  }

  ghost(clientId: string, on: boolean): void {
    const slot = this.slotOf(clientId);
    if (slot < 0) return;
    const s = this.slots[slot];
    const p = this.players[slot];
    if (on) {
      p.input = { up: false, down: false, left: false, right: false, interact: false };
      if (s.ghostTimer || p.ghosted) return;
      s.ghostTimer = setTimeout(() => {
        s.ghostTimer = null;
        p.ghosted = true;
      }, C.GHOST_GRACE_MS);
    } else {
      this.clearGhostTimer(s);
      p.ghosted = false;
    }
  }

  // --- social (P8): teleport-to-player + whisper ---------------------------

  /** Teleport to another player in the SAME zone (cooldown-gated, alive-only). */
  teleport(clientId: string, targetSlot: number): void {
    const slot = this.slotOf(clientId);
    if (slot < 0) return;
    const p = this.players[slot];
    if (!p.alive || p.ghosted) return;
    if (!Number.isInteger(targetSlot) || targetSlot < 0 || targetSlot >= this.players.length || targetSlot === slot) return;
    if (this.slots[targetSlot].clientId === null) return; // target must be connected
    const tgt = this.players[targetSlot];
    if (!tgt.alive || tgt.zone !== p.zone) {
      this.sendTo(slot, { t: "event", kind: "teleportFail", data: { reason: "unavailable" } });
      return;
    }
    const since = this.sim.elapsed - (this.lastTeleportAt.get(slot) ?? -1e9);
    if (since < C.TELEPORT_COOLDOWN_MS) {
      this.sendTo(slot, { t: "event", kind: "teleportCooldown", data: { ms: Math.ceil(C.TELEPORT_COOLDOWN_MS - since) } });
      return;
    }
    this.lastTeleportAt.set(slot, this.sim.elapsed);
    const z = this.sim.zones.get(p.zone);
    const w = z ? z.size : C.ZONE_SIZE.nexus;
    const r = C.PLAYER_HITBOX_RADIUS;
    let nx = Math.max(r, Math.min(w.w - r, tgt.pos.x + (rng() - 0.5) * 40));
    let ny = Math.max(r, Math.min(w.h - r, tgt.pos.y + (rng() - 0.5) * 40));
    // In a dungeon room the jittered landing could fall inside a wall — and slideMove
    // can't eject a body that already overlaps a wall (it would freeze). Snap onto the
    // teammate's exact position instead (a live player is always on wall-free floor).
    if (z?.walls && circleHitsWall(z.walls, nx, ny, r)) {
      nx = tgt.pos.x;
      ny = tgt.pos.y;
    }
    p.pos = { x: nx, y: ny };
    this.sendTo(slot, { t: "event", kind: "teleported", data: { name: tgt.name } });
  }

  /** Whisper a sanitized line to a single other connected player. */
  whisper(clientId: string, targetSlot: number, text: string): void {
    const slot = this.slotOf(clientId);
    if (slot < 0) return;
    if (!Number.isInteger(targetSlot) || targetSlot < 0 || targetSlot >= this.players.length || targetSlot === slot) return;
    if (this.slots[targetSlot].clientId === null) return;
    const clean = sanitizeChat(text);
    if (!clean) return;
    const from = this.slots[slot].name;
    const to = this.slots[targetSlot].name;
    this.sendTo(targetSlot, { t: "event", kind: "whisper", data: { from, text: clean } });
    this.sendTo(slot, { t: "event", kind: "whisperSent", data: { to, text: clean } });
  }

  /** Top connected players by current (alive) glory — the live HoF half. */
  private computeHof(): HofEntry[] {
    const alive: HofEntry[] = [];
    for (let i = 0; i < this.players.length; i += 1) {
      const p = this.players[i];
      if (this.slots[i].clientId === null || !p.alive) continue;
      alive.push({ slot: i, name: this.slots[i].name, glory: Math.round(p.glory), level: p.level, classId: p.classId });
    }
    alive.sort((a, b) => b.glory - a.glory);
    return alive.slice(0, 10);
  }

  /** Recompute the live HoF; broadcast only when it changed (cheap diff). */
  private broadcastHofIfChanged(): void {
    const top = this.computeHof();
    const json = JSON.stringify(top);
    if (json !== this.hofJson) {
      this.hofJson = json;
      this.broadcast({ t: "hof", alive: top });
    }
  }

  // --- trade (P9): server-authoritative offer -> confirm -> atomic swap ------
  // Nexus-only, alive-only, backpack-only. The inventory is FROZEN for both
  // participants while a session is open (moveItem/usePotion/buyVault reject), so
  // the offered backpack indices can't shift under the trade. Any offer change
  // resets BOTH confirm latches (anti-scam); the swap moves the SAME Item objects
  // (never clones), so total item count is conserved — the dupe firewall.

  /** Can this slot trade right now? (connected + alive + standing in the Nexus). */
  private canTrade(slot: number): boolean {
    return slot >= 0 && slot < this.players.length && this.slots[slot].clientId !== null && this.players[slot].alive && this.players[slot].zone === "nexus";
  }
  private tradeSideOf(s: TradeSession, slot: number): TradeSide {
    return s.a === slot ? s.sideA : s.sideB;
  }
  private tradePartnerOf(s: TradeSession, slot: number): number {
    return s.a === slot ? s.b : s.a;
  }

  /** Request a trade; a mutual (reciprocated) request opens the session. */
  tradeRequest(clientId: string, targetSlot: number): void {
    const slot = this.slotOf(clientId);
    if (slot < 0) return;
    if (!Number.isInteger(targetSlot) || targetSlot < 0 || targetSlot >= this.players.length || targetSlot === slot) return;
    if (!this.canTrade(slot)) return;
    if (this.trades.has(slot)) return; // already trading
    if (!this.canTrade(targetSlot) || this.trades.has(targetSlot)) {
      this.sendTo(slot, { t: "event", kind: "tradeUnavailable", data: {} });
      return;
    }
    const theirReq = this.tradeReq.get(targetSlot);
    if (theirReq && theirReq.to === slot) {
      // they already asked us → open the trade for both
      this.tradeReq.delete(targetSlot);
      this.tradeReq.delete(slot);
      this.openTrade(slot, targetSlot);
      return;
    }
    this.tradeReq.set(slot, { to: targetSlot, at: this.sim.elapsed });
    this.sendTo(targetSlot, { t: "event", kind: "tradeRequested", data: { from: this.slots[slot].name, slot } });
    this.sendTo(slot, { t: "event", kind: "tradeRequestSent", data: { to: this.slots[targetSlot].name } });
  }

  private openTrade(a: number, b: number): void {
    const session: TradeSession = { a, b, sideA: { indices: [], confirmed: false }, sideB: { indices: [], confirmed: false } };
    this.trades.set(a, session);
    this.trades.set(b, session);
    this.tradeReq.delete(a);
    this.tradeReq.delete(b);
    this.sendTradeState(a);
    this.sendTradeState(b);
  }

  /** Set the backpack indices you're offering (validated, deduped). Resets BOTH confirms. */
  tradeOffer(clientId: string, indices: unknown): void {
    const slot = this.slotOf(clientId);
    if (slot < 0) return;
    const session = this.trades.get(slot);
    if (!session) return;
    const p = this.players[slot];
    // The most a real offer can name is INVENTORY_SLOTS indices — cap the scan so a
    // crafted giant array can't burn the single-threaded sim loop (DoS amplification).
    const raw = Array.isArray(indices) ? indices.slice(0, C.INVENTORY_SLOTS) : [];
    const valid: number[] = [];
    const seen = new Set<number>();
    for (const v of raw) {
      const i = Number(v);
      if (Number.isInteger(i) && i >= 0 && i < C.INVENTORY_SLOTS && !seen.has(i) && p.inv.backpack[i]) {
        seen.add(i);
        valid.push(i);
      }
    }
    this.tradeSideOf(session, slot).indices = valid;
    // ANY offer change unlatches both confirmations (you must re-confirm what you see).
    session.sideA.confirmed = false;
    session.sideB.confirmed = false;
    this.sendTradeState(session.a);
    this.sendTradeState(session.b);
  }

  /** Confirm your current offer; when both sides are confirmed, swap atomically. */
  tradeConfirm(clientId: string): void {
    const slot = this.slotOf(clientId);
    if (slot < 0) return;
    const session = this.trades.get(slot);
    if (!session) return;
    this.tradeSideOf(session, slot).confirmed = true;
    if (session.sideA.confirmed && session.sideB.confirmed) {
      this.completeTrade(session);
    } else {
      this.sendTradeState(session.a);
      this.sendTradeState(session.b);
    }
  }

  /** Cancel the active trade (no items move). */
  tradeCancel(clientId: string): void {
    const slot = this.slotOf(clientId);
    if (slot < 0) return;
    const session = this.trades.get(slot);
    if (session) this.endTrade(session, "tradeCancelled");
  }

  /** The atomic swap. Validates fully BEFORE mutating; moves the same Item objects
   *  (no clone) so total item count is conserved. All-or-nothing. */
  private completeTrade(session: TradeSession): void {
    const a = session.a;
    const b = session.b;
    if (!this.canTrade(a) || !this.canTrade(b)) {
      this.endTrade(session, "tradeCancelled");
      return;
    }
    const pA = this.players[a];
    const pB = this.players[b];
    const idxA = session.sideA.indices;
    const idxB = session.sideB.indices;
    // Re-read offered items at the frozen indices (they must all still be present).
    const itemsA: Item[] = [];
    for (const i of idxA) {
      const it = pA.inv.backpack[i];
      if (!it) {
        this.endTrade(session, "tradeCancelled");
        return;
      }
      itemsA.push(it);
    }
    const itemsB: Item[] = [];
    for (const i of idxB) {
      const it = pB.inv.backpack[i];
      if (!it) {
        this.endTrade(session, "tradeCancelled");
        return;
      }
      itemsB.push(it);
    }
    // Space check: after each gives its own offered items, the incoming must fit.
    const freeA = pA.inv.backpack.filter((s) => !s).length + idxA.length;
    const freeB = pB.inv.backpack.filter((s) => !s).length + idxB.length;
    if (itemsB.length > freeA || itemsA.length > freeB) {
      // Not a swap — reset confirms and keep the window open so they can adjust.
      session.sideA.confirmed = false;
      session.sideB.confirmed = false;
      this.sendTo(a, { t: "event", kind: "tradeFailed", data: { reason: "space" } });
      this.sendTo(b, { t: "event", kind: "tradeFailed", data: { reason: "space" } });
      this.sendTradeState(a);
      this.sendTradeState(b);
      return;
    }
    // ATOMIC: clear offered slots on both, then place the received items in free slots.
    for (const i of idxA) pA.inv.backpack[i] = null;
    for (const i of idxB) pB.inv.backpack[i] = null;
    for (const it of itemsB) this.placeInBackpack(pA, it); // A receives B's items
    for (const it of itemsA) this.placeInBackpack(pB, it); // B receives A's items
    recomputeStats(pA);
    recomputeStats(pB);
    this.bankActiveChar(a); // persist both characters (their backpacks changed)
    this.bankActiveChar(b);
    this.endTrade(session, "tradeComplete");
  }

  private placeInBackpack(p: SimPlayer, item: Item): void {
    const i = p.inv.backpack.findIndex((s) => s === null);
    if (i >= 0) p.inv.backpack[i] = item; // guaranteed available by the space check
  }

  /** Tear down a session (both maps) and notify both with the reason event + trade:null. */
  private endTrade(session: TradeSession, reason: "tradeComplete" | "tradeCancelled"): void {
    this.trades.delete(session.a);
    this.trades.delete(session.b);
    for (const s of [session.a, session.b]) {
      this.sendTo(s, { t: "trade", trade: null });
      this.sendTo(s, { t: "event", kind: reason, data: {} });
    }
  }

  /** Cancel a slot's trade + clear its pending requests (on leave / death / zone-exit). */
  private cancelTradeFor(slot: number): void {
    const session = this.trades.get(slot);
    if (session) this.endTrade(session, "tradeCancelled");
    // Drop BOTH the slot's outgoing request AND any request pointing AT it — otherwise a
    // disconnect+slot-reuse could let a stale request auto-open a trade with the new player.
    this.tradeReq.delete(slot);
    for (const [s, r] of this.tradeReq) if (r.to === slot) this.tradeReq.delete(s);
  }

  /** Drop pending trade requests that timed out or whose endpoints disconnected. */
  private pruneTradeReq(): void {
    for (const [s, r] of this.tradeReq) {
      if (this.sim.elapsed - r.at > C.TRADE_REQUEST_TTL_MS || this.slots[s].clientId === null || this.slots[r.to].clientId === null) {
        this.tradeReq.delete(s);
      }
    }
  }

  private sendTradeState(slot: number): void {
    const session = this.trades.get(slot);
    if (!session) return;
    const me = this.tradeSideOf(session, slot);
    const partnerSlot = this.tradePartnerOf(session, slot);
    const partner = this.tradeSideOf(session, partnerSlot);
    const pp = this.players[partnerSlot];
    const partnerOffer = partner.indices.map((i) => itemSnap(pp.inv.backpack[i] ?? null));
    const trade: TradeSnap = {
      partnerSlot,
      partnerName: this.slots[partnerSlot].name,
      yourOffer: me.indices.slice(),
      partnerOffer,
      yourConfirmed: me.confirmed,
      partnerConfirmed: partner.confirmed
    };
    this.sendTo(slot, { t: "trade", trade });
  }

  // --- combat --------------------------------------------------------------

  fire(clientId: string): void {
    const slot = this.slotOf(clientId);
    if (slot < 0) return;
    const p = this.players[slot];
    if (!p.alive || p.ghosted || p.zone === "nexus") return; // no combat in the Nexus
    const minGap = SIM_HZ / Math.max(0.5, effectiveFireRate(p));
    if (this.tick - p.lastFireTick < minGap - 0.5) return;
    p.lastFireTick = this.tick;
    const w = WEAPON_TYPES[weaponTypeOf(p.inv.equip.weapon?.key) ?? defaultWeaponType(p.classId)];
    const count = w.count + p.extraShots;
    p.shotsFired += count;
    const shotId = this.nextShotId++;
    // weapon IDENTITY (#23): resolved here so observers get the SAME pierce/bounce/arc the
    // firer predicts client-side. Only nonzero fields ride the wire (plain wands stay lean).
    const id = resolveShotIdentity(p.inv.equip.weapon?.key, p.classId);
    this.broadcastZone(p.zone, {
      t: "playerFire",
      slot,
      x: p.pos.x,
      y: p.pos.y,
      aim: p.aim,
      weapon: "shot",
      shotId,
      tick: this.tick,
      count,
      spread: count > 1 ? w.spread || 0.16 : 0,
      speed: w.speed * p.projSpeedMult,
      range: w.range,
      radius: w.radius * p.projSizeMult,
      ...(id.pierce ? { pierce: id.pierce } : {}),
      ...(id.bounce ? { bounce: id.bounce } : {}),
      ...(id.arc ? { arc: id.arc, arcAmp: id.arcAmp, arcFreq: id.arcFreq } : {})
    });
  }

  ability(clientId: string): void {
    const slot = this.slotOf(clientId);
    if (slot < 0) return;
    const p = this.players[slot];
    if (!p.alive || p.ghosted || p.zone === "nexus") return;
    const ab = CLASS_DEFS[p.classId].ability;
    if (p.mp < ab.mpCost) return;
    const minGap = (ab.cooldownMs / 1000) * SIM_HZ;
    if (this.tick - p.lastAbilityTick < minGap - 0.5) return;
    p.lastAbilityTick = this.tick;
    p.mp -= ab.mpCost;
    p.shotsFired += ab.count;
    const shotId = this.nextShotId++;
    this.broadcastZone(p.zone, {
      t: "playerFire",
      slot,
      x: p.pos.x,
      y: p.pos.y,
      aim: p.aim,
      weapon: "spell",
      shotId,
      tick: this.tick,
      count: ab.count,
      spread: ab.spread,
      speed: ab.speed * p.projSpeedMult,
      range: ab.range,
      radius: ab.radius * p.projSizeMult
    });
  }

  enemyHit(clientId: string, target: number, weapon: "shot" | "spell"): void {
    const slot = this.slotOf(clientId);
    if (slot < 0) return;
    const p = this.players[slot];
    if (!p.alive || p.ghosted || p.zone === "nexus") return;
    const cm = this.combat[slot];
    if (this.sim.elapsed - cm.hitWindowStart > 1000) {
      cm.hitWindowStart = this.sim.elapsed;
      cm.hitCount = 0;
      cm.hitByTarget.clear();
    }
    const wc = WEAPON_TYPES[weaponTypeOf(p.inv.equip.weapon?.key) ?? defaultWeaponType(p.classId)].count;
    const baseCap = Math.ceil((effectiveFireRate(p) * (wc + p.extraShots) + CLASS_DEFS[p.classId].ability.count) * ENEMY_HITS_PER_SEC_SLACK);
    // PIERCE lets one projectile legitimately strike pierce+1 DIFFERENT enemies, so the GLOBAL
    // per-second cap scales by (1 + pierce) (else real pierce hits are dropped, #23). But pierce
    // is for spreading across enemies — so each SINGLE target is still capped at the base rate,
    // which stops a cheating client from funneling all (1+pierce)x hits onto one boss.
    const pierce = resolveShotIdentity(p.inv.equip.weapon?.key, p.classId).pierce;
    const cap = Math.ceil(baseCap * (1 + pierce));
    if (cm.hitCount >= cap) return;
    const tHits = cm.hitByTarget.get(target) ?? 0;
    if (tHits >= baseCap) return; // single-target funnel guard
    cm.hitCount += 1;
    cm.hitByTarget.set(target, tHits + 1);

    const m = this.sim.zones.get(p.zone)?.monsters.find((e) => e.id === target && e.alive);
    if (!m) return;
    let dmg = Math.max(1, Math.round(weapon === "spell" ? effectiveSpellDamage(p) : effectiveShotDamage(p)));
    // WEAKNESS: the player's outgoing damage is reduced while debuffed (one chokepoint here
    // keeps effectiveShot/SpellDamage pure; client sees reduced HP via snapshots).
    if (p.cond.weaknessUntil > this.sim.elapsed) dmg = Math.max(1, Math.round(dmg * (CONDITION_DEFS.weakness.outDmgMult ?? 1)));
    // Boss damage-gate: outside the vulnerability window (stagger OR a cower phase) the god
    // shrugs most of it off.
    if (m.boss && !bossDamageOpen(m)) dmg = Math.max(1, Math.round(dmg * C.NON_STAGGER_DMG_MULT));
    m.hp = Math.max(0, m.hp - dmg);
    if (m.boss) bossOnDamaged(m.boss, dmg, this.sim.elapsed); // feed the reactionary-enrage window
    m.dmgBy[slot] = (m.dmgBy[slot] || 0) + dmg;
    p.shotsHit += 1;
    // SICK blocks lifesteal too (no healing from any source).
    if (p.lifestealFrac > 0 && p.hp < p.maxHp && p.cond.sickUntil <= this.sim.elapsed) p.hp = Math.min(p.maxHp, p.hp + Math.max(1, Math.round(dmg * p.lifestealFrac)));
    if (m.hp <= 0) this.killMonster(m, p.zone, slot);
  }

  selfHit(clientId: string, shotId: number): void {
    const slot = this.slotOf(clientId);
    if (slot < 0) return;
    const p = this.players[slot];
    if (!p.alive || p.ghosted) return;
    const entry = this.shotDmg.get(shotId);
    if (!entry || this.sim.elapsed > entry.expires || entry.zone !== p.zone) return;
    const cm = this.combat[slot];
    if (cm.selfHitTick !== this.tick) {
      cm.selfHitTick = this.tick;
      cm.selfHitCount = 0;
    }
    if (cm.selfHitCount >= SELFHITS_PER_TICK_CAP) return;
    cm.selfHitCount += 1;
    applyShotToPlayer(p, entry.dmg, entry.effect, this.sim.elapsed);
    if (p.hp <= 0) this.death(slot, "the realm");
  }

  // --- inventory -----------------------------------------------------------

  moveItem(clientId: string, from: ItemLoc, to: ItemLoc): void {
    const slot = this.slotOf(clientId);
    if (slot < 0) return;
    if (this.trades.has(slot)) return; // inventory is FROZEN while a trade is open
    const p = this.players[slot];
    if (!p.alive) return;
    // Quick-slots are {key,count} consumable stacks, not Item objects — handle separately.
    if (to.kind === "quick" || from.kind === "quick") {
      this.moveQuick(p, slot, from, to);
      return;
    }
    // Loot bags are TAKE-ONLY — never a move TARGET. Depositing into a floor bag
    // would park the item in a TTL entity that pruneLoot ages out (45s), silently
    // destroying it; it also closes a loss/dupe surface the P9 trade layer reuses.
    if (to.kind === "bag") return;
    const a = this.getItemAt(p, from);
    if (!a) return;
    // Bag SOURCE must be a soulbound bag in range.
    const fromBag = from.kind === "bag" ? this.bagFor(p, from.bagId) : null;
    if (from.kind === "bag" && !fromBag) return;
    // Vault source/target requires standing at the Nexus vault.
    const touchesVault = from.kind === "vault" || to.kind === "vault";
    const vault = touchesVault ? this.vaultFor(p) : null;
    if (touchesVault && !vault) return;
    // Every container index must be in range. A crafted out-of-range index would
    // otherwise grow a sparse backpack array (`backpack[50]=item`) whose entry is
    // silently dropped on the next reload — the player loses their own item.
    const inRange = (loc: ItemLoc): boolean => {
      if (loc.kind === "backpack") return Number.isInteger(loc.index) && loc.index >= 0 && loc.index < C.INVENTORY_SLOTS;
      if (loc.kind === "vault") return !!vault && Number.isInteger(loc.index) && loc.index >= 0 && loc.index < vault.length;
      if (loc.kind === "bag") {
        const bg = this.bagFor(p, loc.bagId);
        return !!bg && Number.isInteger(loc.index) && loc.index >= 0 && loc.index < bg.items.length;
      }
      return true; // equip — slot-typed, validated below
    };
    if (!inRange(from) || !inRange(to)) return;
    // Equip targets accept only matching-slot GEAR (a consumable is never equippable).
    if (to.kind === "equip" && (a.kind !== "gear" || to.slot !== a.slot)) return;
    // A weapon's type must be one this class may wield (RotMG class/weapon sharing).
    if (to.kind === "equip" && to.slot === "weapon") {
      const wt = weaponTypeOf(a.key);
      if (wt && !CLASS_DEFS[p.classId].allowedWeapons.includes(wt)) {
        this.sendTo(slot, { t: "event", kind: "wrongWeapon", data: { weaponType: wt } });
        return;
      }
    }
    const b = this.getItemAt(p, to); // swap target (may be null)
    if (b && from.kind === "equip" && from.slot !== b.slot) return; // can't swap wrong type into equip
    this.setItemAt(p, to, a);
    this.setItemAt(p, from, b);
    recomputeStats(p);
    // Drop the (source) bag if the take emptied it.
    this.pruneBag(p, fromBag);
    // A vault touch banks the character (its inv changed) AND the vault — both live
    // in the durable account blob, persisted by the echo.
    if (touchesVault) this.bankActiveChar(slot);
    this.sendTo(slot, { t: "event", kind: "inv" });
  }

  /**
   * Drop a backpack/equip item onto the ground as a PUBLIC bag anyone in range can
   * pick up (player feedback). The dupe firewall: the SAME Item object is removed
   * from the inventory and pushed into the bag in ONE synchronous step (no clone,
   * no await) — the whole-account item universe + ground bags is conserved. Frozen
   * during a trade (like moveItem). Vault/bag sources are refused (only what you
   * hold/wear); the client never names the target bag, so it can't be spoofed.
   */
  dropItem(clientId: string, from: ItemLoc): void {
    const slot = this.slotOf(clientId);
    if (slot < 0) return;
    if (this.trades.has(slot)) return; // inventory FROZEN while a trade is open
    const p = this.players[slot];
    if (!p.alive || p.ghosted) return;
    if (from.kind !== "backpack" && from.kind !== "equip") return; // drop only held/worn gear
    if (from.kind === "backpack" && !(Number.isInteger(from.index) && from.index >= 0 && from.index < C.INVENTORY_SLOTS)) return;
    const it = this.getItemAt(p, from);
    if (!it) return;
    const z = this.sim.zones.get(p.zone);
    if (!z) return;
    // ATOMIC: remove from the inventory FIRST, then place the SAME object on the ground.
    this.setItemAt(p, from, null);
    if (from.kind === "equip") recomputeStats(p);
    // Merge into a nearby public pile (capped at one bag = 8) so a shared stash stays a
    // tidy 4×2 bag; once it's full a new bag is spawned for the overflow.
    const bag = z.loot.find(
      (b) => b.ownerSlot === -1 && b.items.length < C.LOOT_BAG_SLOTS && dist(p.pos, b.pos) <= C.LOOT_PICKUP_RANGE
    );
    if (bag) {
      bag.items.push(it);
      bag.spawnTick = this.tick; // refresh the TTL so an active shared pile doesn't vanish
      if (TIER_RANK[bagTier(false, it)] > TIER_RANK[bag.tier]) bag.tier = bagTier(false, it);
    } else {
      z.loot.push({
        id: this.sim.nextLootId++,
        zone: p.zone,
        pos: { x: p.pos.x + (rng() - 0.5) * 16, y: p.pos.y + (rng() - 0.5) * 16 },
        tier: bagTier(false, it),
        ownerSlot: -1,
        items: [it],
        spawnTick: this.tick
      });
    }
    this.bankActiveChar(slot); // persist the removal (else a reconnect resurrects the item → dupe)
    this.sendTo(slot, { t: "event", kind: "inv" });
  }

  /**
   * Load a consumable into a quick-slot (backpack → quick: stack same-key up to
   * QUICK_STACK_MAX) or pull one back out (quick → empty backpack). Consumables are
   * fungible (key + count), so converting Item↔count can't dupe a unique item —
   * only `kind: "consumable"` items are ever accepted into a quick-slot.
   */
  private moveQuick(p: SimPlayer, slot: number, from: ItemLoc, to: ItemLoc): void {
    const validQ = (i: number): boolean => Number.isInteger(i) && i >= 0 && i < C.QUICK_SLOTS;
    const validBp = (i: number): boolean => Number.isInteger(i) && i >= 0 && i < C.INVENTORY_SLOTS;
    if (to.kind === "quick" && from.kind === "backpack") {
      if (!validQ(to.index) || !validBp(from.index)) return;
      const item = p.inv.backpack[from.index];
      if (!item || item.kind !== "consumable") return; // only consumables stack into quick-slots
      const q = p.inv.quick[to.index];
      if (!q) p.inv.quick[to.index] = { key: item.key, count: 1 };
      else if (q.key === item.key && q.count < C.QUICK_STACK_MAX) q.count += 1;
      else return; // a different consumable occupies it, or it's full → no-op
      p.inv.backpack[from.index] = null; // consume the source Item (moved into the stack)
      this.bankActiveChar(slot);
      this.sendTo(slot, { t: "event", kind: "inv" });
    } else if (from.kind === "quick" && to.kind === "backpack") {
      if (!validQ(from.index) || !validBp(to.index)) return;
      const q = p.inv.quick[from.index];
      if (!q || q.count <= 0) return;
      if (p.inv.backpack[to.index]) return; // take only into an EMPTY backpack slot
      const it = makeItem(q.key, this.sim.nextItemId++);
      if (!it) return;
      p.inv.backpack[to.index] = it;
      q.count -= 1;
      if (q.count <= 0) p.inv.quick[from.index] = null;
      this.bankActiveChar(slot);
      this.sendTo(slot, { t: "event", kind: "inv" });
    }
    // quick→quick / quick→equip / quick→vault etc. are not supported (no-op).
  }

  /** Use one consumable from a quick-slot (F/V) — applies its heal/stat effect, decrements. */
  useQuick(clientId: string, index: number): void {
    const slot = this.slotOf(clientId);
    if (slot < 0) return;
    if (this.trades.has(slot)) return; // frozen during a trade
    const p = this.players[slot];
    if (!p.alive) return;
    if (!Number.isInteger(index) || index < 0 || index >= C.QUICK_SLOTS) return;
    const q = p.inv.quick[index];
    if (!q || q.count <= 0) return;
    const heal = healEffect(q.key);
    const eff = potionEffect(q.key);
    // SICK blocks HP healing from any source — reject an HP potion without consuming the charge
    // (an MP-only potion still works).
    if (heal && (heal.hp ?? 0) > 0 && p.cond.sickUntil > this.sim.elapsed) {
      this.sendTo(slot, { t: "event", kind: "sick" });
      return;
    }
    if (heal) {
      const wantHp = heal.hp ?? 0;
      const wantMp = heal.mp ?? 0;
      if ((wantHp <= 0 || p.hp >= p.maxHp) && (wantMp <= 0 || p.mp >= p.maxMp)) {
        this.sendTo(slot, { t: "event", kind: "healFull" });
        return; // don't waste a charge
      }
      const gotHp = wantHp > 0 ? Math.min(p.maxHp, p.hp + wantHp) - p.hp : 0;
      const gotMp = wantMp > 0 ? Math.min(p.maxMp, p.mp + wantMp) - p.mp : 0;
      p.hp += gotHp;
      p.mp += gotMp;
      this.sendTo(slot, { t: "event", kind: "heal", data: { hp: Math.round(gotHp), mp: Math.round(gotMp) } });
    } else if (eff) {
      const cap = classCaps(p.classId)[eff.stat];
      if (p.stats[eff.stat] >= cap) {
        this.sendTo(slot, { t: "event", kind: "potionCapped", data: { stat: eff.stat } });
        return;
      }
      p.stats[eff.stat] = Math.min(cap, p.stats[eff.stat] + eff.amount);
      recomputeStats(p);
      this.sendTo(slot, { t: "event", kind: "potion", data: { stat: eff.stat, amount: eff.amount } });
    } else {
      return; // unknown consumable — nothing to do
    }
    q.count -= 1;
    if (q.count <= 0) p.inv.quick[index] = null;
    this.bankActiveChar(slot);
  }

  /** Drink a stat potion from a slot: raise the permanent stat toward its cap. */
  usePotion(clientId: string, loc: ItemLoc): void {
    const slot = this.slotOf(clientId);
    if (slot < 0) return;
    if (this.trades.has(slot)) return; // inventory is FROZEN while a trade is open
    const p = this.players[slot];
    if (!p.alive) return;
    const item = this.getItemAt(p, loc); // honors the same range gating as moveItem
    if (!item || item.kind !== "consumable") return;

    // Instant HP/MP restore (RotMG drink) — distinct from the permanent stat potions.
    const heal = healEffect(item.key);
    // SICK blocks HP healing from any source — reject an HP potion without consuming it.
    if (heal && (heal.hp ?? 0) > 0 && p.cond.sickUntil > this.sim.elapsed) {
      this.sendTo(slot, { t: "event", kind: "sick" });
      return;
    }
    if (heal) {
      const wantHp = heal.hp ?? 0;
      const wantMp = heal.mp ?? 0;
      const full = (wantHp <= 0 || p.hp >= p.maxHp) && (wantMp <= 0 || p.mp >= p.maxMp);
      if (full) {
        this.sendTo(slot, { t: "event", kind: "healFull" });
        return; // don't waste the drink
      }
      const gotHp = wantHp > 0 ? Math.min(p.maxHp, p.hp + wantHp) - p.hp : 0;
      const gotMp = wantMp > 0 ? Math.min(p.maxMp, p.mp + wantMp) - p.mp : 0;
      p.hp += gotHp;
      p.mp += gotMp;
      const healFromBag = loc.kind === "bag" ? this.bagFor(p, loc.bagId) : null;
      this.setItemAt(p, loc, null); // consume it
      this.pruneBag(p, healFromBag);
      this.bankActiveChar(slot); // persist the consumed item (incl. vault)
      this.sendTo(slot, { t: "event", kind: "heal", data: { hp: Math.round(gotHp), mp: Math.round(gotMp) } });
      return;
    }

    const eff = potionEffect(item.key);
    if (!eff) return;
    const cap = classCaps(p.classId)[eff.stat];
    if (p.stats[eff.stat] >= cap) {
      this.sendTo(slot, { t: "event", kind: "potionCapped", data: { stat: eff.stat } });
      return;
    }
    p.stats[eff.stat] = Math.min(cap, p.stats[eff.stat] + eff.amount);
    const fromBag = loc.kind === "bag" ? this.bagFor(p, loc.bagId) : null;
    this.setItemAt(p, loc, null); // consume it (from backpack/bag/vault)
    recomputeStats(p);
    this.pruneBag(p, fromBag);
    this.bankActiveChar(slot); // persist the raised stat + the consumed item (incl. vault)
    this.sendTo(slot, { t: "event", kind: "potion", data: { stat: eff.stat, amount: eff.amount } });
  }

  private getItemAt(p: SimPlayer, loc: ItemLoc): Item | null {
    if (loc.kind === "equip") return p.inv.equip[loc.slot] ?? null;
    if (loc.kind === "backpack") return p.inv.backpack[loc.index] ?? null;
    if (loc.kind === "vault") {
      const v = this.vaultFor(p);
      const si = v ? v[loc.index] ?? null : null;
      return si ? makeItem(si.key, this.sim.nextItemId++, si.ench) : null; // rebuild from key + enchants
    }
    if (loc.kind === "bag") {
      const bag = this.bagFor(p, loc.bagId);
      return bag ? bag.items[loc.index] ?? null : null;
    }
    return null; // quick-slots are stacks, not Items — handled by moveQuick/useQuick
  }
  private setItemAt(p: SimPlayer, loc: ItemLoc, item: Item | null): void {
    if (loc.kind === "equip") {
      if (item) p.inv.equip[loc.slot] = item;
      else delete p.inv.equip[loc.slot];
    } else if (loc.kind === "backpack") {
      p.inv.backpack[loc.index] = item;
    } else if (loc.kind === "vault") {
      const v = this.vaultFor(p);
      if (v) v[loc.index] = item ? storeItem(item) : null; // store key + enchants
    } else if (loc.kind === "bag") {
      const bag = this.bagFor(p, loc.bagId);
      if (bag) bag.items[loc.index] = item as Item; // may be null
    }
    // quick-slots: no-op here (handled by moveQuick/useQuick)
  }

  // --- vault (Nexus stash, lives IN the durable account blob) ---------------

  /**
   * The bound account's vault (key-only StoredItems) IF the player may use it
   * (at the Nexus vault). moveItem's getItemAt/setItemAt bridge key ↔ full Item;
   * changes persist via the account echo (arcade-api), not localStorage.
   */
  private vaultFor(p: SimPlayer): (StoredItem | null)[] | null {
    if (p.zone !== "nexus") return null;
    if (dist(p.pos, C.NEXUS_VAULT) > C.NEXUS_VAULT.r + C.PLAYER_HITBOX_RADIUS + 16) return null;
    const acct = this.accountFor(p.slot);
    return acct ? acct.vault : null;
  }

  /** Spend glory currency to grow the vault by one slot (at the Nexus vault). */
  buyVaultSlot(clientId: string): void {
    const slot = this.slotOf(clientId);
    if (slot < 0) return;
    if (this.trades.has(slot)) return; // inventory is FROZEN while a trade is open
    const p = this.players[slot];
    const acct = this.accountFor(slot);
    if (!acct || !this.vaultFor(p)) return; // must be standing at the vault
    if (acct.vault.length >= VAULT_SLOTS_MAX) {
      this.sendTo(slot, { t: "event", kind: "vaultMax" });
      return;
    }
    const cost = vaultSlotCost(acct.vault.length);
    if (acct.gloryCurrency < cost) {
      this.sendTo(slot, { t: "event", kind: "tooPoor", data: { cost, have: acct.gloryCurrency } });
      return;
    }
    acct.gloryCurrency -= cost;
    acct.vault.push(null);
    acct.vaultSlots = acct.vault.length;
    this.echoAccount(slot); // persist the debit + the new slot
    this.sendTo(slot, { t: "event", kind: "vaultGrew", data: { slots: acct.vault.length, spent: cost } });
  }

  /**
   * Mystery box (feedback #11): consume EXACTLY 5 same-rarity backpack GEAR items → mint 1
   * of the NEXT rarity, at the Nexus box. The dupe surface: it destroys 5 and creates 1, so
   * it is server-authoritative + ATOMIC (validate fully, THEN mutate — any failure moves
   * nothing) and reads each item's rarity from its OWN def (never a client claim).
   */
  mysteryReroll(clientId: string, indices: number[]): void {
    const slot = this.slotOf(clientId);
    if (slot < 0) return;
    if (this.trades.has(slot)) return; // inventory is FROZEN while a trade is open
    const p = this.players[slot];
    if (!p.alive || p.zone !== "nexus") return;
    if (dist(p.pos, C.NEXUS_MYSTERY_BOX) > C.NEXUS_MYSTERY_BOX.r + C.PLAYER_HITBOX_RADIUS + 16) return; // must stand at the box
    // validate: exactly 5 DISTINCT in-range backpack indices, all GEAR, all the SAME rarity.
    if (!Array.isArray(indices) || indices.length !== 5) {
      this.sendTo(slot, { t: "event", kind: "mysteryBad" });
      return;
    }
    const seen = new Set<number>();
    const picks: Item[] = [];
    for (const raw of indices) {
      const i = Number(raw);
      if (!Number.isInteger(i) || i < 0 || i >= p.inv.backpack.length || seen.has(i)) {
        this.sendTo(slot, { t: "event", kind: "mysteryBad" });
        return;
      }
      const it = p.inv.backpack[i];
      if (!it || it.kind !== "gear") {
        this.sendTo(slot, { t: "event", kind: "mysteryBad" });
        return;
      }
      seen.add(i);
      picks.push(it);
    }
    const rarity = picks[0].rarity;
    if (!picks.every((it) => it.rarity === rarity)) {
      this.sendTo(slot, { t: "event", kind: "mysteryMixed" });
      return;
    }
    const upgraded = nextRarity(rarity);
    if (!upgraded) {
      this.sendTo(slot, { t: "event", kind: "mysteryMaxed" }); // legendary can't reroll up
      return;
    }
    // ALL checks passed → mint first, then ATOMICALLY consume the 5 + place the 1 (net -4).
    // Seed mixes in server entropy: nextItemId alone is OBSERVABLE (it-<id>) and freely
    // ADVANCEABLE (vault moves bump it), so a pure-nextItemId seed lets a player scrub to a
    // known god-roll and farm it for free. Not in the danmaku VM → non-determinism is fine.
    const out = rollItemOfRarity(this.itemSeed(), upgraded, this.sim.nextItemId++, p.classId);
    if (!out) {
      this.sendTo(slot, { t: "event", kind: "mysteryBad" });
      return;
    }
    const sortedIdx = [...seen].sort((a, b) => a - b);
    for (const i of sortedIdx) p.inv.backpack[i] = null;
    p.inv.backpack[sortedIdx[0]] = out; // lowest freed slot holds the upgrade
    this.bankActiveChar(slot); // persist the consume + mint (else a reconnect could dupe)
    this.sendTo(slot, { t: "event", kind: "mysteryRerolled", data: { key: out.key, rarity: upgraded } });
  }

  /**
   * Glory MERCHANT: sell unwanted backpack GEAR for spendable glory currency, at the Nexus
   * merchant. Each item is priced by its OWN def rarity (+ a per-enchant bonus) read
   * server-side — never a client claim. Atomic: validate all indices, then consume + credit.
   * (No mint/dupe risk — items are destroyed for currency; the currency is clamped.)
   */
  sellItems(clientId: string, indices: number[]): void {
    const slot = this.slotOf(clientId);
    if (slot < 0) return;
    if (this.trades.has(slot)) return; // inventory FROZEN while a trade is open
    const p = this.players[slot];
    if (!p.alive || p.zone !== "nexus") return;
    if (dist(p.pos, C.NEXUS_MERCHANT) > C.NEXUS_MERCHANT.r + C.PLAYER_HITBOX_RADIUS + 16) return; // at the merchant
    const acct = this.accountFor(slot);
    if (!acct) return;
    if (!Array.isArray(indices) || indices.length === 0) {
      this.sendTo(slot, { t: "event", kind: "sellBad" });
      return;
    }
    const seen = new Set<number>();
    const picks: { i: number; it: Item }[] = [];
    for (const raw of indices) {
      const i = Number(raw);
      if (!Number.isInteger(i) || i < 0 || i >= p.inv.backpack.length || seen.has(i)) {
        this.sendTo(slot, { t: "event", kind: "sellBad" });
        return;
      }
      const it = p.inv.backpack[i];
      if (!it || it.kind !== "gear") {
        this.sendTo(slot, { t: "event", kind: "sellBad" }); // only GEAR is sellable
        return;
      }
      seen.add(i);
      picks.push({ i, it });
    }
    let payout = 0;
    for (const { it } of picks) payout += (C.SELL_PRICE[it.rarity] ?? 0) + C.SELL_ENCHANT_BONUS * (it.ench?.length ?? 0);
    if (payout <= 0) {
      this.sendTo(slot, { t: "event", kind: "sellBad" });
      return;
    }
    // ALL checks passed → ATOMICALLY consume the sold gear + credit the (clamped) currency.
    for (const { i } of picks) p.inv.backpack[i] = null;
    acct.gloryCurrency = Math.min(CURRENCY_CAP, acct.gloryCurrency + payout);
    this.bankActiveChar(slot); // persists BOTH the removed gear (serialized char) + the credit (echoed account)
    this.sendTo(slot, { t: "event", kind: "sold", data: { count: picks.length, glory: payout } });
  }

  /** A loot-roll seed mixing the item counter with SERVER entropy, so a mint outcome can't
   *  be predicted/advanced off the observable, freely-bumpable `nextItemId` (anti-farming).
   *  These rolls are NOT in the danmaku VM, so non-determinism here never touches golden. */
  private itemSeed(): number {
    return (((this.sim.nextItemId ^ Math.floor(rng() * 0x100000000)) >>> 0) * 2654435761) >>> 0;
  }

  private bagFor(p: SimPlayer, bagId: number): LootBag | null {
    const z = this.sim.zones.get(p.zone);
    // Your own soulbound bag OR a PUBLIC dropped bag (ownerSlot -1, anyone may take).
    const bag = z?.loot.find((b) => b.id === bagId && (b.ownerSlot === p.slot || b.ownerSlot === -1));
    if (!bag) return null;
    return dist(p.pos, bag.pos) <= C.LOOT_PICKUP_RANGE + 12 ? bag : null;
  }
  private pruneBag(p: SimPlayer, bag: LootBag | null): void {
    if (!bag) return;
    const z = this.sim.zones.get(p.zone);
    if (z && bag.items.every((it) => !it)) {
      z.loot = z.loot.filter((b) => b.id !== bag.id);
    }
  }

  // --- leaderboard ---------------------------------------------------------

  gossipBoard(entries: BoardEntry[]): void {
    if (!Array.isArray(entries)) return;
    const seen = new Map(this.board.map((e) => [e.uuid, e]));
    for (const e of entries) {
      if (!e || typeof e.uuid !== "string" || !Number.isFinite(e.glory)) continue;
      if (!seen.has(e.uuid)) {
        seen.set(e.uuid, {
          uuid: e.uuid,
          name: sanitizeName(e.name),
          glory: Math.max(0, Math.round(e.glory)),
          level: Math.max(1, Math.round(e.level || 1)),
          at: Number(e.at) || 0,
          classId: CLASS_IDS.includes(e.classId as ClassId) ? (e.classId as ClassId) : undefined
        });
      }
    }
    const merged = [...seen.values()].sort((x, y) => y.glory - x.glory).slice(0, 50);
    if (merged.length !== this.board.length || merged.some((e, i) => e.uuid !== this.board[i]?.uuid)) {
      this.board = merged;
      this.broadcast({ t: "board", entries: this.board });
    }
  }

  // --- tick ----------------------------------------------------------------

  private ensureLoop(): void {
    if (this.timer || this.conns.size === 0) return;
    this.timer = setInterval(() => this.step(), Math.round(1000 / SIM_HZ));
  }
  private maybeIdle(): void {
    if (this.conns.size === 0 && this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private step(): void {
    const dt = C.TICK_DT;
    this.sim.elapsed += dt * 1000;

    // Players: move (screen-relative) + face aim + regen + portal transitions.
    for (let i = 0; i < this.players.length; i += 1) {
      if (this.slots[i].clientId === null) continue;
      const p = this.players[i];
      const z = this.sim.zones.get(p.zone);
      stepPlayer(p, p.input, dt, z ? z.size : C.ZONE_SIZE.nexus, z?.walls);
      if (p.alive && !p.ghosted) p.facing = p.aim;
      regenPlayer(p, dt, this.sim.elapsed);
      tickConditions(p, this.sim.elapsed); // bleed DoT + slow/paralyze move-scale
      // Element HAZARD floor (P5): standing on a HAZARD tile applies the zone element's
      // status (+ chip damage for lava/toxic/storm) on a per-slot cadence. Keeps you in-combat.
      if (p.alive && z?.kind === "dungeon" && z.walls && z.element && tileAt(z.walls, p.pos.x, p.pos.y) === TILE.HAZARD) {
        const hz = C.ELEMENT_HAZARD[z.element];
        if (this.sim.elapsed >= (this.hazardNextAt.get(i) ?? 0)) {
          this.hazardNextAt.set(i, this.sim.elapsed + hz.everyMs);
          if (hz.dmg > 0) {
            applyDamageToPlayer(p, hz.dmg, this.sim.elapsed);
            this.combat[i].lastHitBy = `the ${z.element}`;
          }
          applyEffectToPlayer(p, hz.effect, this.sim.elapsed);
        }
      }
      if (p.alive && p.hp <= 0) this.death(i, this.combat[i].lastHitBy || "the realm"); // bleed-out / hazard
      if (!p.alive) continue;
      // Portal transitions are server-authoritative (no client round-trip, so
      // prediction lag can't drop them).
      if (p.zone === "nexus") {
        // nexus → realm
        if (dist(p.pos, C.NEXUS_REALM_PORTAL) <= C.NEXUS_REALM_PORTAL.r + C.PLAYER_HITBOX_RADIUS) {
          this.cancelTradeFor(i); // leaving the Nexus voids any open trade
          enterZone(this.sim, p, "realm");
          this.sendTo(i, { t: "event", kind: "enteredZone", data: { zone: "realm" } });
        } else if (dist(p.pos, C.NEXUS_HUB_PORTAL) <= C.NEXUS_HUB_PORTAL.r + C.PLAYER_HITBOX_RADIUS) {
          // nexus → dungeon hub (the glory-gated portal of portals)
          this.cancelTradeFor(i);
          enterZone(this.sim, p, "hub");
          this.sendTo(i, { t: "event", kind: "enteredZone", data: { zone: "hub", kind: "hub" } });
        }
      } else if (p.zone === "hub") {
        this.stepHubPortals(i, p);
      } else if (p.zone === "realm") {
        // realm → the continuous dungeon (walk into the rift)
        if (this.rift && this.sim.zones.has(this.rift.dungeonId) && dist(p.pos, this.rift) <= this.rift.r + C.PLAYER_HITBOX_RADIUS) {
          enterZone(this.sim, p, this.rift.dungeonId);
          this.enteredDungeon(i, this.rift.dungeonId);
        }
      } else if (z && z.kind === "dungeon") {
        this.stepDungeonExit(i, p, z);
      }
    }

    for (const id of this.sim.zones.keys()) this.stepZone(id, dt);
    this.maintainRealm();
    this.maintainDungeons();
    this.pruneLoot();

    // Persist a level-up the moment it happens (so a server restart can't roll it
    // back), regardless of which kill granted the XP. Cheap: ≤ MAX_PLAYERS checks.
    for (let i = 0; i < this.players.length; i += 1) {
      if (this.slots[i].clientId === null || !this.accountEmailOf.has(i)) continue;
      if (this.players[i].level > (this.savedLevelOf.get(i) ?? this.players[i].level)) {
        this.bankActiveChar(i);
      }
    }

    this.tick += 1;
    this.sim.tick = this.tick;
    if (this.tick % 120 === 0) this.pruneShotDmg();
    if (this.tick % 60 === 0) this.pruneTradeReq();
    if (this.tick % 30 === 0) this.broadcastHofIfChanged(); // ~2 Hz live HoF
    if (this.tick % SNAP_EVERY === 0) this.broadcastSnaps();
  }

  private stepZone(zone: ZoneId, dt: number): void {
    const zstate = this.sim.zones.get(zone);
    if (!zstate) return;
    const world = zstate.size;
    const monsters = zstate.monsters;
    // Emit closure for bosses: stamps shotId/seed/tick0 and broadcasts to the zone.
    const bossEmit = (ev: { type: PatternEvent["type"]; origin: { x: number; y: number }; aim: number; dmg: number; params: Record<string, number>; effect?: ShotEffect }) =>
      this.emitPattern(zone, { ...ev, shotId: this.nextShotId++, seed: (this.tick * 2654435761) >>> 0, tick0: this.tick });

    for (const m of monsters) {
      if (!m.alive) continue;
      const aggro = m.boss ? 99999 : C.MINIONS[m.type].aggro;
      const target = nearestPlayer(this.players, zone, m.pos, aggro);

      if (m.boss) {
        // bosses ignore walls (they reposition/teleport inside the cleared boss arena);
        // minions slide along the room's walls.
        stepBoss(m, target, dt, this.sim.elapsed, world, bossEmit, rng);
      } else {
        stepMonster(m, target, dt, world, this.sim.elapsed, rng, zstate.walls);
      }

      // contact damage (shared by minions + bosses)
      if (target && m.contactDmg > 0 && this.sim.elapsed >= m.contactCdUntil) {
        if (dist(m.pos, target.pos) <= m.radius + C.PLAYER_HITBOX_RADIUS) {
          applyDamageToPlayer(target, m.contactDmg, this.sim.elapsed);
          m.contactCdUntil = this.sim.elapsed + 600;
          const by = m.boss ? m.boss.name : m.type;
          this.combat[target.slot].lastHitBy = by;
          if (target.hp <= 0) this.death(target.slot, by);
        }
      }

      // ranged fire — minions only (bosses fire inside stepBoss). Each minion type
      // lobs its OWN danmaku primitive; chargers stay silent during the wind-up.
      if (!m.boss) {
        const def = C.MINIONS[m.type];
        if (def.fire && def.fireEveryMs > 0 && target && m.chargeState !== "telegraph" && this.sim.elapsed - m.lastFireAt >= def.fireEveryMs) {
          m.lastFireAt = this.sim.elapsed;
          const aim = Math.atan2(target.pos.y - m.pos.y, target.pos.x - m.pos.x);
          this.emitPattern(zone, {
            type: def.fire.type,
            shotId: this.nextShotId++,
            origin: { x: m.pos.x, y: m.pos.y },
            aim,
            seed: (this.tick * 2654435761) >>> 0,
            tick0: this.tick,
            dmg: Math.round(def.fire.dmg * m.dmgMult),
            params: { ...def.fire.params },
            effect: def.fire.effect
          });
        }
      }
    }
    zstate.monsters = monsters.filter((m) => m.alive);
  }

  private maintainRealm(): void {
    const realm = this.sim.zones.get("realm");
    if (!realm) return;
    const monsters = realm.monsters;
    const realmPlayers = this.players.filter((p, i) => this.slots[i].clientId !== null && p.zone === "realm").length;
    const target = Math.min(C.REALM_MAX_MONSTERS, C.REALM_BASE_POP + C.REALM_POP_PER_PLAYER * realmPlayers);
    if (monsters.length < target && this.tick - this.lastSpawnTick >= MONSTER_SPAWN_EVERY) {
      this.lastSpawnTick = this.tick;
      this.spawnRealmMonster();
    }
    // Director: punctuate the free-roam with timed events while anyone's present.
    if (realmPlayers > 0 && this.sim.elapsed >= this.nextRealmEventAt) {
      this.nextRealmEventAt = this.sim.elapsed + 30000 + Math.random() * 20000;
      this.triggerRealmEvent();
    } else if (realmPlayers === 0) {
      this.nextRealmEventAt = this.sim.elapsed + 20000; // hold until someone arrives
    }
  }

  private clampRealmPos(x: number, y: number): { x: number; y: number } {
    const w = C.ZONE_SIZE.realm;
    return { x: Math.max(60, Math.min(w.w - 60, x)), y: Math.max(60, Math.min(w.h - 60, y)) };
  }

  /** A timed realm event: a swarm surge, a turret storm, or a dungeon rift. */
  private triggerRealmEvent(): void {
    const realmers = this.players.filter((p, i) => this.slots[i].clientId !== null && p.zone === "realm");
    if (realmers.length === 0) return;
    const realm = this.sim.zones.get("realm");
    if (!realm) return;
    const monsters = realm.monsters;
    const room = Math.max(0, C.REALM_MAX_MONSTERS - monsters.length);
    if (room <= 0) return;
    // Realm "god" events — a biome boss spawns in a band (its difficulty + loot
    // scale to how high up it is), up to 2 alive at once so different biomes can
    // host their own fight. The marquee danmaku fight.
    const liveBosses = monsters.filter((mm) => mm.boss).length;
    if (liveBosses < 2 && Math.random() < 0.5) {
      const world = C.ZONE_SIZE.realm;
      // bias toward the harder upper bands (the gods live high); never band 0 (safe entrance)
      const rb = Math.random();
      const band = rb < 0.5 ? C.REALM_BANDS.length - 1 : rb < 0.8 ? C.REALM_BANDS.length - 2 : C.REALM_BANDS.length - 3;
      const bd = C.REALM_BANDS[band];
      const { yTop, yBot } = C.bandYRange(band, world.h);
      const at = { x: 220 + Math.random() * (world.w - 440), y: yTop + 120 + Math.random() * Math.max(1, yBot - yTop - 200) };
      // realm EVENT gods are a separate pool from the dungeon gods; leash them loosely to the
      // event spot (r 520) so a fleeing/dashing god stays findable for latecomers.
      const eventGods: BossKey[] = ["chkdsk", "k3rn3l", "root_kit"];
      const defKey = eventGods[Math.floor(Math.random() * eventGods.length)];
      this.spawnBoss("realm", defKey, at, undefined, { hp: bd.hpMult, dmg: bd.dmgMult }, { x: at.x, y: at.y, r: 520 });
      this.broadcastZone("realm", { t: "event", kind: "realmEvent", data: { kind: "boss", band: bd.name } });
      return;
    }
    if (this.maybeOpenRift(realmers)) return; // Phase 4 hook (no-op until dungeons land)
    if (Math.random() < 0.55) {
      // BIT-ROT SURGE — a cluster of swarmers/dashers boils up around a player
      const anchor = realmers[Math.floor(Math.random() * realmers.length)];
      const n = Math.min(room, 8);
      for (let k = 0; k < n; k += 1) {
        const a = Math.random() * Math.PI * 2;
        const d = 220 + Math.random() * 160;
        const pos = this.clampRealmPos(anchor.pos.x + Math.cos(a) * d, anchor.pos.y + Math.sin(a) * d);
        const type: MonsterType = Math.random() < 0.7 ? "bit" : "crawler";
        monsters.push(makeMonster(this.sim.nextMonsterId++, type, pos, this.tick, rng));
      }
      this.broadcastZone("realm", { t: "event", kind: "realmEvent", data: { kind: "surge" } });
    } else {
      // DATA STORM — a few turrets/daemons materialize across the realm
      const n = Math.min(room, 4);
      const world = C.ZONE_SIZE.realm;
      for (let k = 0; k < n; k += 1) {
        const pos = { x: 80 + Math.random() * (world.w - 160), y: 80 + Math.random() * (world.h - 160) };
        const type: MonsterType = Math.random() < 0.5 ? "sentinel" : "daemon";
        monsters.push(makeMonster(this.sim.nextMonsterId++, type, pos, this.tick, rng));
      }
      this.broadcastZone("realm", { t: "event", kind: "realmEvent", data: { kind: "storm" } });
    }
  }

  /** Open a dungeon rift if none is active. Returns true if it fired. */
  private maybeOpenRift(realmers: SimPlayer[]): boolean {
    if (this.rift) return false; // one rift at a time
    if (Math.random() >= 0.45) return false;
    const anchor = realmers[Math.floor(Math.random() * realmers.length)];
    const a = Math.random() * Math.PI * 2;
    const d = 260 + Math.random() * 220;
    const at = this.clampRealmPos(anchor.pos.x + Math.cos(a) * d, anchor.pos.y + Math.sin(a) * d);
    // The free realm rift only opens LOW-tier dungeons (the finale is hub-only).
    const defKey = REALM_RIFT_KEYS[Math.floor(Math.random() * REALM_RIFT_KEYS.length)];
    if (!this.openRealmRift(defKey, at, realmers.length)) return false;
    this.broadcastZone("realm", { t: "event", kind: "realmEvent", data: { kind: "rift" } });
    return true;
  }

  /** Open a dungeon as a free realm RIFT — anchors `this.rift` at room 0. */
  private openRealmRift(defKey: string, riftPos: { x: number; y: number }, party: number): boolean {
    const inst = this.openDungeon(defKey, party);
    if (!inst) return false;
    this.rift = { x: riftPos.x, y: riftPos.y, r: 46, dungeonId: inst.zoneId };
    return true;
  }

  /**
   * Build a fresh CONTINUOUS-MAP dungeon instance (the rebuild): ONE big tiled zone
   * whose grid is solid rock with rooms + corridors carved into it (generateDungeonMap),
   * walked end-to-end — no portal-joined squares. The roster scatters across reachable
   * floor across the whole map; the boss sits in its carved arena; an EXIT portal in the
   * start room returns to the realm. Layout is a pure function of (defKey, mapSeed) so the
   * client re-derives the identical map → only the seed is transmitted (golden-safe: the
   * generator never touches patterns.ts). Returns the instance (seq + zoneId) or null.
   */
  private openDungeon(defKey: string, party: number): { seq: number; zoneId: ZoneId } | null {
    const def = DUNGEON_DEFS[defKey];
    if (!def) return null;
    const seq = this.dungeonSeq++;
    const scale = dungeonTierScale(def.tier);
    const opts = dungeonMapOpts(def);
    const mapSeed = (seq * 2654435761) >>> 0; // mixed seed; the client re-derives the same map
    const map = generateDungeonMap(opts, mapSeed);
    const zoneId: ZoneId = `dungeon:${seq}`;
    const z: ZoneState = {
      kind: "dungeon",
      size: { ...map.size },
      spawn: { ...map.spawn },
      monsters: [],
      loot: [],
      dungeonDef: defKey,
      dungeonSeq: seq,
      element: def.elements[0],
      walls: map.walls,
      exitPortal: this.placeExitPortal(map),
      mapSeed
    };
    this.sim.zones.set(zoneId, z);
    // scatter the roster on reachable floor across the WHOLE map (clear of the spawn pad +
    // the boss arena). Server-side rng on its own stream (the client never places monsters).
    const grng = mulberry32((mapSeed ^ 0x9e3779b1) >>> 0);
    const reach = reachableFrom(map.walls, map.spawn.x, map.spawn.y);
    const spots = floorPoints(map.walls, reach).filter((p) => dist(p, map.spawn) > 380 && dist(p, map.bossAnchor) > 280);
    const total = Math.min(110, Math.round(opts.rooms * (3 + def.tier * 0.5)));
    for (let m = 0; m < total && spots.length; m += 1) {
      const pos = spots[Math.floor(grng() * spots.length)];
      const type = def.roster[Math.floor(grng() * def.roster.length)];
      z.monsters.push(makeMonster(this.sim.nextMonsterId++, type, { x: pos.x, y: pos.y }, this.tick, grng, { scale }));
    }
    // the god at the core of its carved arena (HP + contact scaled to tier + party),
    // LEASHED to that arena so it can't drift/dash through the walls and flee the map.
    const bossRoom = map.rooms.find((r) => r.kind === "boss");
    const arenaR = bossRoom ? Math.max(150, Math.min(bossRoom.cw, bossRoom.ch) * map.walls.tile * 0.5 - 60) : 320;
    this.spawnBoss(zoneId, def.bossKey, { ...map.bossAnchor }, Math.max(1, party), scale, { x: map.bossAnchor.x, y: map.bossAnchor.y, r: arenaR });
    this.dungeons.set(seq, { defKey, zoneId, expiresAt: this.sim.elapsed + 90000 });
    return { seq, zoneId };
  }

  /** The exit portal back to the realm: the bottom-most floor cell of the start room (so it
   *  reads as "leave the way you'd come in"), away from the spawn so it doesn't auto-fire. */
  private placeExitPortal(map: DungeonMap): { x: number; y: number; r: number } {
    const start = map.rooms.find((r) => r.kind === "start") ?? map.rooms[0];
    const t = map.walls.tile;
    if (start) {
      const cx = Math.floor(start.cx + start.cw / 2);
      for (let cy = start.cy + start.ch - 1; cy >= start.cy; cy -= 1) {
        const wx = (cx + 0.5) * t;
        const wy = (cy + 0.5) * t;
        if (!isWall(map.walls, wx, wy)) return { x: wx, y: wy, r: 40 };
      }
    }
    return { x: map.spawn.x, y: map.spawn.y, r: 40 };
  }

  /**
   * The single in-dungeon transition (continuous-map model): walk the EXIT portal in the
   * start room → back to the realm. It arms only after the player has stepped off the
   * spawn area, so entering doesn't immediately bounce you out. (R → Nexus is the global
   * exit; this is the local "leave to the realm".)
   */
  private stepDungeonExit(i: number, p: SimPlayer, z: ZoneState): void {
    // start-room exit: arms only after the player has stepped off the spawn pad.
    if (z.exitPortal) this.tryDungeonExit(i, p, z.exitPortal, true);
    // boss-kill exit: spawned offset from the boss, so no arming dance is needed
    // (the player is ~90px away when it appears) — walk into it to leave (#18).
    if (z.bossExitPortal) this.tryDungeonExit(i, p, z.bossExitPortal, false);
  }

  private tryDungeonExit(i: number, p: SimPlayer, ex: { x: number; y: number; r: number }, requireArm: boolean): void {
    const d = dist(p.pos, ex);
    if (requireArm && !this.dungeonExitArmed.get(i)) {
      if (d > ex.r + 60) this.dungeonExitArmed.set(i, true); // stepped away → armed
      return;
    }
    if (d <= ex.r + C.PLAYER_HITBOX_RADIUS) {
      enterZone(this.sim, p, "realm");
      this.sendTo(i, { t: "event", kind: "enteredZone", data: { zone: "realm" } });
    }
  }

  /** Announce a dungeon entry (name + element) for the client banner; reset the exit arm. */
  private enteredDungeon(i: number, zoneId: ZoneId): void {
    const z = this.sim.zones.get(zoneId);
    if (!z) return;
    const def = z.dungeonDef ? DUNGEON_DEFS[z.dungeonDef] : undefined;
    this.dungeonExitArmed.set(i, false); // must walk off the spawn before the exit arms
    this.sendTo(i, {
      t: "event",
      kind: "enteredZone",
      data: { zone: "dungeon", kind: "dungeon", name: def?.name ?? "A DUNGEON", element: z.element }
    });
  }

  /** In the hub: return portal (→ nexus) + a glory-gated portal per dungeon (→ its room 0). */
  private stepHubPortals(i: number, p: SimPlayer): void {
    // return → nexus
    if (dist(p.pos, C.HUB_RETURN_PORTAL) <= C.HUB_RETURN_PORTAL.r + C.PLAYER_HITBOX_RADIUS) {
      enterZone(this.sim, p, "nexus");
      this.sendTo(i, { t: "event", kind: "enteredZone", data: { zone: "nexus" } });
      return;
    }
    // a dungeon portal → pay glory, open a fresh instance, drop into room 0
    for (const portal of hubPortalLayout(C.ZONE_SIZE.hub)) {
      if (dist(p.pos, portal) <= portal.r + C.PLAYER_HITBOX_RADIUS) {
        this.enterDungeon(i, portal.defKey);
        return;
      }
    }
  }

  /**
   * Glory-gated dungeon entry from the hub: debit `gloryCost` (the buyVaultSlot
   * pattern — server-authoritative currency, re-validated/clamped in sanitizeAccount),
   * open a FRESH instance, and teleport into room 0. Broke → a throttled `tooPoor`
   * (no debit, no zone change). Standalone/no-account (local dev, smokes) enters free.
   */
  private enterDungeon(slot: number, defKey: string): void {
    const p = this.players[slot];
    if (!p.alive || p.zone !== "hub") return;
    const def = DUNGEON_DEFS[defKey];
    if (!def) return;
    const acct = this.accountFor(slot);
    if (acct) {
      const cost = dungeonGloryCost(def); // honors the global testing discount
      if (acct.gloryCurrency < cost) {
        const last = this.lastHubMsgAt.get(slot);
        if (last === undefined || this.sim.elapsed - last >= 1600) {
          this.lastHubMsgAt.set(slot, this.sim.elapsed);
          this.sendTo(slot, { t: "event", kind: "tooPoor", data: { cost, have: acct.gloryCurrency } });
        }
        return;
      }
      acct.gloryCurrency -= cost;
      this.echoAccount(slot); // persist the debit
    }
    const inst = this.openDungeon(defKey, 1);
    if (!inst) return;
    enterZone(this.sim, p, inst.zoneId);
    this.enteredDungeon(slot, inst.zoneId);
  }

  /** Refresh per-instance teardown timers; delete empty/expired dungeon instances. */
  private maintainDungeons(): void {
    for (const [seq, inst] of this.dungeons) {
      const occupants = this.players.filter((p, i) => this.slots[i].clientId !== null && p.zone === inst.zoneId).length;
      if (occupants > 0) {
        inst.expiresAt = Math.max(inst.expiresAt, this.sim.elapsed + 15000);
      } else {
        inst.expiresAt = Math.min(inst.expiresAt, this.sim.elapsed + 12000);
      }
      if (this.sim.elapsed > inst.expiresAt) this.teardownDungeon(seq);
    }
  }

  /** Tear down an instance: re-seat any straggler back into the realm, delete the zone, clear the rift. */
  private teardownDungeon(seq: number): void {
    const inst = this.dungeons.get(seq);
    if (!inst) return;
    for (let i = 0; i < this.players.length; i += 1) {
      if (this.slots[i].clientId !== null && this.players[i].zone === inst.zoneId) {
        enterZone(this.sim, this.players[i], "realm");
        this.sendTo(i, { t: "event", kind: "enteredZone", data: { zone: "realm" } });
      }
    }
    this.sim.zones.delete(inst.zoneId);
    this.dungeons.delete(seq);
    if (this.rift && this.rift.dungeonId === inst.zoneId) {
      this.rift = null;
      this.broadcastZone("realm", { t: "event", kind: "dungeonExpired" });
    }
  }

  private spawnRealmMonster(): void {
    const realm = this.sim.zones.get("realm");
    if (!realm) return;
    const world = C.ZONE_SIZE.realm;
    // pick a spot not too close to any realm player
    let pos = { x: 40 + rng() * (world.w - 80), y: 40 + rng() * (world.h - 80) };
    for (let tries = 0; tries < 6; tries += 1) {
      const tooClose = this.players.some(
        (p, i) => this.slots[i].clientId !== null && p.zone === "realm" && dist(p.pos, pos) < 320
      );
      if (!tooClose) break;
      pos = { x: 40 + rng() * (world.w - 80), y: 40 + rng() * (world.h - 80) };
    }
    // Biome band: the spot's distance to the TOP sets the roster + HP/damage scale.
    const band = C.bandForY(pos.y, world.h);
    const bd = C.REALM_BANDS[band];
    const type = C.bandMonsterType(band, rng());
    realm.monsters.push(
      makeMonster(this.sim.nextMonsterId++, type, pos, this.tick, rng, { scale: { hp: bd.hpMult, dmg: bd.dmgMult }, band })
    );
  }

  private killMonster(m: Monster, zone: ZoneId, killerSlot: number): void {
    m.alive = false;
    if (m.boss) {
      this.killBoss(m, zone, killerSlot);
      return;
    }
    // Biome band scales the reward: deeper (higher) bands grant more XP + better
    // loot tiers + more white bags ("top of the map = god loot"). Band-less
    // (dungeon/event) monsters fall back to base.
    const bd = m.band === undefined ? null : C.REALM_BANDS[m.band];
    const xp = Math.round(C.MINIONS[m.type].xp * (bd?.xpMult ?? 1));
    const total = m.dmgBy.reduce((s, d) => s + d, 0) || 1;
    for (let i = 0; i < this.players.length; i += 1) {
      const p = this.players[i];
      if (this.slots[i].clientId === null || !p.alive || p.zone !== zone) continue;
      const share = (m.dmgBy[i] || 0) / total;
      if (share <= 0) continue;
      grantXp(p, xp);
      if (i === killerSlot) p.glory += C.GLORY_PER_MINION;
      // soulbound loot roll for participants past the threshold
      if (share >= C.PARTICIPATION_FRACTION && rng() < lootChance(m.type)) {
        this.dropBag(zone, i, m.pos, {
          quality: Math.min(1, C.LOOT_QUALITY[m.type] + (bd?.lootQualityBonus ?? 0)),
          whiteChance: C.WHITE_BAG_CHANCE * (bd?.whiteChanceMult ?? 1)
        });
      }
    }
  }

  /** Boss death: big XP + glory + GUARANTEED soulbound loot per participant. */
  private killBoss(m: Monster, zone: ZoneId, killerSlot: number): void {
    const name = m.boss?.name ?? "A GOD";
    const total = m.dmgBy.reduce((s, d) => s + d, 0) || 1;
    for (let i = 0; i < this.players.length; i += 1) {
      const p = this.players[i];
      if (this.slots[i].clientId === null || !p.alive || p.zone !== zone) continue;
      const share = (m.dmgBy[i] || 0) / total;
      if (share < C.PARTICIPATION_FRACTION) continue;
      grantXp(p, C.BOSS_XP);
      p.glory += Math.round(C.GLORY_PER_BOSS_BASE * (i === killerSlot ? 1 : 0.6));
      this.dropBag(zone, i, m.pos, { whiteChance: C.BOSS_WHITE_BAG_CHANCE, quality: C.BOSS_LOOT_QUALITY, boss: true });
      if (rng() < 0.5) this.dropBag(zone, i, { x: m.pos.x + (rng() - 0.5) * 50, y: m.pos.y + (rng() - 0.5) * 50 }, { whiteChance: C.BOSS_WHITE_BAG_CHANCE, quality: C.BOSS_LOOT_QUALITY, boss: true });
    }
    // Feedback #18: spawn a SECOND exit portal AT the boss's death spot so the dungeon
    // ends there — offset ~90px off the loot scatter (bags land within ±50 of m.pos),
    // validated onto floor so it can't bury inside a wall.
    const zst = this.sim.zones.get(zone);
    if (zst && zst.kind === "dungeon") {
      zst.bossExitPortal = this.placeBossExitPortal(zst, m.pos);
    }
    this.broadcastZone(zone, { t: "event", kind: "bossDown", data: { name } });
  }

  /** A floor cell ~90px off the boss (clear of the ±50 loot scatter) for the boss-kill
   *  exit (#18). Tries cardinal/diagonal offsets, falls back to the boss spot. */
  private placeBossExitPortal(z: ZoneState, at: { x: number; y: number }): { x: number; y: number; r: number } {
    const offsets = [
      { x: 0, y: -90 }, { x: 0, y: 90 }, { x: 90, y: 0 }, { x: -90, y: 0 },
      { x: 72, y: -72 }, { x: -72, y: -72 }, { x: 72, y: 72 }, { x: -72, y: 72 }
    ];
    for (const o of offsets) {
      const x = at.x + o.x;
      const y = at.y + o.y;
      if (!z.walls || !isWall(z.walls, x, y)) return { x, y, r: 40 };
    }
    return { x: at.x, y: at.y, r: 40 };
  }

  /** Spawn a boss into a zone, HP-scaled to the seated party. `leash` (dungeon bosses)
   *  confines it to its carved arena so it can't phase through walls and flee. Returns its id. */
  private spawnBoss(zone: ZoneId, defKey: BossKey, at?: { x: number; y: number }, seatOverride?: number, diff?: { hp: number; dmg: number }, leash?: { x: number; y: number; r: number }): number {
    const def = BOSS_DEFS[defKey];
    const zstate = this.sim.zones.get(zone);
    if (!zstate) return -1;
    const seated = seatOverride ?? this.players.filter((p, i) => this.slots[i].clientId !== null && p.zone === zone).length;
    const hp = Math.round(def.maxHp * C.bossHpScale(Math.max(1, seated)) * (diff?.hp ?? 1));
    const world = zstate.size;
    const pos = at ?? { x: world.w / 2, y: Math.min(world.h * 0.32, world.h - 160) };
    const m: Monster = {
      id: this.sim.nextMonsterId++,
      type: defKey as Monster["type"],
      pos: { x: pos.x, y: pos.y },
      vel: { x: 0, y: 0 },
      hp,
      maxHp: hp,
      radius: def.radius,
      alive: true,
      contactDmg: Math.round(def.contactDmg * (diff?.dmg ?? 1)),
      dmgMult: diff?.dmg ?? 1,
      contactCdUntil: 0,
      lastFireAt: 0,
      wanderAngle: 0,
      wanderUntil: 0,
      spawnTick: this.tick,
      dmgBy: new Array(C.MAX_PLAYERS).fill(0),
      behaviorPhase: 0,
      chargeState: "idle",
      chargeUntil: 0,
      chargeAim: 0,
      telegraphUntil: 0,
      boss: makeBossRuntime(def),
      leash
    };
    zstate.monsters.push(m);
    this.broadcastZone(zone, { t: "event", kind: "bossSpawn", data: { name: def.name } });
    return m.id;
  }

  private dropBag(zone: ZoneId, ownerSlot: number, at: { x: number; y: number }, opts: { whiteChance?: number; quality?: number; boss?: boolean } = {}): void {
    // Per-dungeon loot table (Batch 5): restrict the pool + bias quality/legendary.
    const dl = this.dungeonLootFor(zone);
    const white = rng() < (opts.whiteChance ?? C.WHITE_BAG_CHANCE) * (dl?.legendaryMult ?? 1);
    const classId = this.players[ownerSlot]?.classId;
    const q = Math.min(1, (opts.quality ?? 0) + (dl?.qualityBonus ?? 0));
    const pool = dl?.pool;
    // Soulbound to the owner: bias the roll toward what THIS player's class can use.
    const roll = (forceWhite: boolean): Item =>
      rollItem(this.itemSeed(), { white: forceWhite, classId, quality: q, pool }, this.sim.nextItemId++);
    // Player feedback: bags can hold MORE than one item — better odds on tougher
    // kills (quality scales with the monster + biome band). The primary roll honors
    // the white-bag flag; the bonus rolls are normal gear (cap 3).
    const items: Item[] = [roll(white)];
    if (rng() < 0.18 + 0.35 * q) items.push(roll(false));
    if (rng() < 0.06 + 0.2 * q) items.push(roll(false));
    // Split a big haul (a god-roll white bag + loot bonuses can roll several items)
    // across bags of LOOT_BAG_SLOTS so each stays a tidy 4×2 bag — overflow spawns a
    // NEW bag beside it instead of one row running off the panel.
    const zoneLoot = this.sim.zones.get(zone)?.loot;
    for (let off = 0; off < items.length; off += C.LOOT_BAG_SLOTS) {
      const chunk = items.slice(off, off + C.LOOT_BAG_SLOTS);
      let tier = bagTier(off === 0 && white, chunk[0]);
      for (const it of chunk) if (TIER_RANK[bagTier(false, it)] > TIER_RANK[tier]) tier = bagTier(false, it);
      zoneLoot?.push({
        id: this.sim.nextLootId++,
        zone,
        pos: { x: at.x + (rng() - 0.5) * 30 + (off / C.LOOT_BAG_SLOTS) * 42, y: at.y + (rng() - 0.5) * 30 },
        tier,
        ownerSlot,
        items: chunk,
        spawnTick: this.tick
      });
    }
    // Collection logbook: record what this owner discovered + where (RAM; the next
    // bankActiveChar/echo — Nexus return, level-up — carries it to the client).
    this.recordDiscovered(ownerSlot, items, zone, !!opts.boss);
    if (white) this.sendTo(ownerSlot, { t: "event", kind: "whiteBag" });
  }

  /** The per-dungeon loot table for a zone (only dungeon rooms have one). */
  private dungeonLootFor(zone: ZoneId): DungeonDef["loot"] | undefined {
    const z = this.sim.zones.get(zone);
    return z?.kind === "dungeon" && z.dungeonDef ? DUNGEON_DEFS[z.dungeonDef]?.loot : undefined;
  }

  /** Update the owner's collection logbook (itemKey → {count, sources}) in RAM. */
  private recordDiscovered(ownerSlot: number, items: Item[], zone: ZoneId, boss: boolean): void {
    const acct = this.accountFor(ownerSlot);
    if (!acct) return;
    if (!acct.discovered) acct.discovered = {};
    const z = this.sim.zones.get(zone);
    const source = z?.dungeonDef ?? "realm"; // dungeon key, else realm (nexus/hub never drop)
    for (const it of items) {
      const e = acct.discovered[it.key] ?? (acct.discovered[it.key] = { count: 0, sources: [] });
      e.count += 1;
      if (!e.sources.includes(source)) e.sources.push(source);
      if (boss && !e.sources.includes("boss")) e.sources.push("boss");
    }
  }

  private death(slot: number, by: string): void {
    const p = this.players[slot];
    if (!p.alive) return;
    this.cancelTradeFor(slot); // defensive: a death voids any (Nexus-only) trade
    p.alive = false;
    p.hp = 0;
    const banked = Math.round(p.glory);
    // Character glory → the leaderboard (a per-character "glory death").
    this.bankEntry(p, banked);
    // Echo the SAME life uuid + class the server banked, so the client's local board
    // entry dedupes against the gossiped one (no double-row) and carries the class tint.
    this.sendTo(slot, { t: "event", kind: "death", data: { by, glory: banked, level: p.level, uuid: p.lifeUuid, classId: p.classId } });

    const email = this.accountEmailOf.get(slot);
    const acct = email ? this.accounts.get(email) : undefined;
    if (acct) {
      const idx = this.activeCharOf.get(slot) ?? 0;
      // The dead character's glory MINTS spendable Glory currency (account-level,
      // distinct from the leaderboard). The slot is freed; the OTHER char is
      // untouched. P2 interim (no select UI): drop a fresh character into the
      // freed slot so play continues — P4's Nexus NPC replaces this with select.
      acct.gloryCurrency = Math.min(CURRENCY_CAP, acct.gloryCurrency + Math.max(0, banked));
      acct.fame = Math.min(GLORY_CAP, acct.fame + Math.max(0, banked));
      acct.deepestLevel = Math.max(acct.deepestLevel, p.level);
      acct.characters[idx] = null; // perma-death FREES the slot (roll a new class at the Nexus NPC)
      const other = idx === 0 ? 1 : 0;
      if (acct.characters[other]) {
        this.activeCharOf.set(slot, other); // switch to your surviving character
      } else {
        acct.characters[idx] = this.newChar("wizard"); // no other char → a fresh wizard so play continues
        this.activeCharOf.set(slot, idx);
      }
      this.loadActiveChar(slot);
      p.lifeUuid = randomUUID();
      this.savedLevelOf.set(slot, this.players[slot].level);
      this.echoAccount(slot); // client persists: minted currency + freed slot
    } else {
      // Standalone / no account bound (local dev, headless smokes): legacy
      // perma-death → fresh level-1 life in the Nexus.
      this.combat[slot] = freshCombat();
      resetPlayer(p, randomUUID());
      p.name = this.slots[slot].name;
      p.connected = true;
    }
  }

  private bankEntry(p: SimPlayer, glory: number): void {
    this.gossipBoard([{ uuid: p.lifeUuid || randomUUID(), name: p.name, glory: Math.max(0, glory), level: p.level, at: Date.now(), classId: p.classId }, ...this.board]);
  }

  // --- account / character lifecycle (durable, arcade-api-backed via gossip) ---

  /**
   * Receive + validate the durable account blob (client-mediated from arcade-api),
   * bind it to this slot, hydrate the active character into the live SimPlayer,
   * and echo the canonical blob back. First sight this session hydrates from the
   * gossiped blob; afterwards the RAM copy is authoritative (a reconnect picks up
   * the live banked state — same rule as the vault).
   */
  account(clientId: string, email: string, rawAccount: unknown): void {
    const slot = this.slotOf(clientId);
    if (slot < 0) return;
    if (typeof email !== "string" || !email || email.length > 128) return;
    // Idempotent: a duplicate gossip on the SAME slot must not re-hydrate (which
    // would full-heal + teleport-to-Nexus, and could revert unbanked gear). The
    // first bind already loaded the character.
    if (this.accountEmailOf.get(slot) === email) return;
    // One live session per account: reject a SECOND slot binding the same email
    // (the same friend in two tabs / on two devices resolves one Access email).
    // Otherwise both slots share one Account object → live item dupe, last-writer-
    // wins clobber, and double glory-currency minting. A clean sequential
    // reconnect is fine — leave() frees the email before the new connect.
    for (const [s, e] of this.accountEmailOf) {
      if (e === email && this.slots[s].clientId !== null) {
        this.sendTo(slot, { t: "error", code: "account_in_use", message: "this account is already playing in another session" });
        return;
      }
    }
    // We're committed to (re)binding this slot — which rebuilds the live backpack via
    // loadActiveChar. Void any open trade first so a re-gossiped blob can't swap the
    // live inventory out from under a confirmed offer.
    this.cancelTradeFor(slot);
    let acct = this.accounts.get(email);
    if (!acct) {
      acct = this.sanitizeAccount(rawAccount);
      this.accounts.set(email, acct);
    }
    this.accountEmailOf.set(slot, email);
    const idx = this.pickActiveChar(acct);
    if (!acct.characters[idx]) acct.characters[idx] = this.newChar("wizard");
    this.activeCharOf.set(slot, idx);
    this.loadActiveChar(slot);
    this.players[slot].lifeUuid = randomUUID();
    acct.characters[idx]!.lastPlayedAt = Date.now();
    this.savedLevelOf.set(slot, this.players[slot].level);
    this.echoAccount(slot);
  }

  /** Switch the live character to another OCCUPIED account slot (banks the current). */
  selectCharacter(clientId: string, index: number): void {
    const slot = this.slotOf(clientId);
    if (slot < 0) return;
    if (!Number.isInteger(index) || index < 0 || index >= CHAR_SLOTS) return;
    // A character switch rebuilds the live backpack — void any open trade FIRST so a
    // confirmed offer can't be bait-and-switched out from under the partner.
    this.cancelTradeFor(slot);
    const acct = this.accountFor(slot);
    if (!acct || !acct.characters[index]) return; // empty slot → use createCharacter
    this.serializeIntoAccount(slot, false); // don't lose progress on the current char
    this.activeCharOf.set(slot, index);
    this.loadActiveChar(slot);
    this.players[slot].lifeUuid = randomUUID();
    this.savedLevelOf.set(slot, this.players[slot].level);
    acct.characters[index]!.lastPlayedAt = Date.now();
    this.echoAccount(slot);
  }

  /** Roll a fresh character into an EMPTY account slot (banks the current). */
  createCharacter(clientId: string, index: number, classId: unknown): void {
    const slot = this.slotOf(clientId);
    if (slot < 0) return;
    if (!Number.isInteger(index) || index < 0 || index >= CHAR_SLOTS) return;
    // Rolling a new character rebuilds the live backpack — void any open trade first.
    this.cancelTradeFor(slot);
    const acct = this.accountFor(slot);
    if (!acct || acct.characters[index]) return; // occupied — no overwriting a living char
    const cid: ClassId = CLASS_IDS.includes(classId as ClassId) ? (classId as ClassId) : "wizard";
    this.serializeIntoAccount(slot, false);
    acct.characters[index] = this.newChar(cid);
    this.activeCharOf.set(slot, index);
    this.loadActiveChar(slot);
    this.players[slot].lifeUuid = randomUUID();
    this.savedLevelOf.set(slot, 1);
    this.echoAccount(slot);
  }

  private accountFor(slot: number): Account | undefined {
    const email = this.accountEmailOf.get(slot);
    return email ? this.accounts.get(email) : undefined;
  }

  /** A fresh starter character for a class (correct base stats + starter loadout). */
  private newChar(classId: ClassId): StoredChar {
    const def = CLASS_DEFS[classId];
    return freshChar(classId, Date.now(), classBase(classId), def.startWeapon, def.startAbility);
  }

  /** Index of the most-recently-played non-null character (else 0). */
  private pickActiveChar(acct: Account): number {
    let best = 0;
    let bestAt = -1;
    let found = false;
    for (let i = 0; i < acct.characters.length; i += 1) {
      const c = acct.characters[i];
      if (c && c.lastPlayedAt >= bestAt) {
        best = i;
        bestAt = c.lastPlayedAt;
        found = true;
      }
    }
    return found ? best : 0;
  }

  /** Hydrate the live SimPlayer from the bound account's active character. */
  private loadActiveChar(slot: number): void {
    const acct = this.accountFor(slot);
    if (!acct) return;
    const idx = this.activeCharOf.get(slot) ?? 0;
    const char = acct.characters[idx];
    if (!char) return;
    this.combat[slot] = freshCombat();
    this.lastTeleportAt.delete(slot); // a fresh life starts with no inherited teleport cooldown
    loadCharacter(this.players[slot], char, () => this.sim.nextItemId++);
    this.players[slot].name = this.slots[slot].name;
    this.players[slot].connected = true;
  }

  /** Serialize the live SimPlayer back into its active StoredChar; optionally echo. */
  private serializeIntoAccount(slot: number, echo: boolean): void {
    const acct = this.accountFor(slot);
    if (!acct) return;
    const idx = this.activeCharOf.get(slot) ?? 0;
    const prev = acct.characters[idx];
    if (!prev) return;
    acct.characters[idx] = this.serializeChar(this.players[slot], prev);
    this.savedLevelOf.set(slot, this.players[slot].level);
    if (echo) this.echoAccount(slot);
  }

  private bankActiveChar(slot: number): void {
    this.serializeIntoAccount(slot, true);
  }

  private serializeChar(p: SimPlayer, prev: StoredChar): StoredChar {
    const equip: StoredChar["equip"] = {};
    for (const s of ["weapon", "ability", "armor", "ring"] as const) {
      const it = p.inv.equip[s];
      if (it) equip[s] = storeItem(it);
    }
    return {
      classId: p.classId,
      level: p.level,
      xp: Math.round(p.xp),
      xpNext: p.xpNext,
      stats: { ...p.stats }, // P3: the LIVE permanent stats (raised by levels + potions)
      equip,
      backpack: p.inv.backpack.map((it) => (it ? storeItem(it) : null)),
      quick: p.inv.quick.map((q) => (q ? { key: q.key, count: q.count } : null)),
      glory: Math.round(p.glory),
      createdAt: prev.createdAt,
      lastPlayedAt: Date.now()
    };
  }

  private echoAccount(slot: number): void {
    const acct = this.accountFor(slot);
    if (acct) this.sendTo(slot, { t: "account", account: acct });
  }

  // --- account validation (server re-validates EVERY gossiped field) ----------

  private sanitizeAccount(raw: unknown): Account {
    const base = emptyAccount();
    if (!raw || typeof raw !== "object") return base;
    const r = raw as Record<string, unknown>;
    if (r.v !== 1) return base;
    const chars: [StoredChar | null, StoredChar | null] = [null, null];
    if (Array.isArray(r.characters)) {
      for (let i = 0; i < CHAR_SLOTS; i += 1) {
        chars[i] = r.characters[i] ? this.sanitizeChar(r.characters[i]) : null;
      }
    }
    const vaultSlots = clampInt(r.vaultSlots, 1, VAULT_SLOTS_MAX);
    const vault: (StoredItem | null)[] = new Array(vaultSlots).fill(null);
    if (Array.isArray(r.vault)) {
      for (let i = 0; i < Math.min(r.vault.length, vaultSlots); i += 1) {
        vault[i] = this.sanitizeStoredItem(r.vault[i], null); // key-validated; null on junk
      }
    }
    return {
      v: 1,
      characters: chars,
      gloryCurrency: clampInt(r.gloryCurrency, 0, CURRENCY_CAP),
      vaultSlots,
      vault,
      fame: clampInt(r.fame, 0, GLORY_CAP),
      deepestLevel: clampInt(r.deepestLevel, 0, 999),
      discovered: this.sanitizeDiscovered(r.discovered)
    };
  }

  /**
   * Re-validate the gossiped collection logbook: drop keys that don't resolve to a
   * real item, clamp counts, and filter sources to the known vocabulary (dungeon
   * keys + "realm" + "boss"), deduped + sliced. Bounded so a junk blob can't bloat
   * RAM. A pure counter — never an item — so it carries no dupe risk.
   */
  private sanitizeDiscovered(raw: unknown): Record<string, DiscoveredEntry> {
    const out: Record<string, DiscoveredEntry> = {};
    if (!raw || typeof raw !== "object") return out;
    const r = raw as Record<string, unknown>;
    const validSources = new Set<string>([...DUNGEON_KEYS, "realm", "boss"]);
    for (const key of Object.keys(r)) {
      if (Object.keys(out).length >= 256) break; // bounded (well above the item catalogue)
      if (!makeItem(key, 0)) continue; // unknown item key dropped
      const v = r[key];
      if (!v || typeof v !== "object") continue;
      const vv = v as Record<string, unknown>;
      const sources: string[] = [];
      if (Array.isArray(vv.sources)) {
        for (const s of vv.sources) {
          if (typeof s === "string" && validSources.has(s) && !sources.includes(s)) sources.push(s);
          if (sources.length >= 16) break;
        }
      }
      out[key] = { count: clampInt(vv.count, 0, 9_999_999), sources };
    }
    return out;
  }

  private sanitizeChar(raw: unknown): StoredChar | null {
    if (!raw || typeof raw !== "object") return null;
    const r = raw as Record<string, unknown>;
    const classId: ClassId = CLASS_IDS.includes(r.classId as ClassId) ? (r.classId as ClassId) : "wizard";
    const level = clampInt(r.level, 1, C.MAX_LEVEL);
    const equip: StoredChar["equip"] = {};
    const rawEquip = (r.equip && typeof r.equip === "object" ? r.equip : {}) as Record<string, unknown>;
    for (const slot of ["weapon", "ability", "armor", "ring"] as const) {
      const si = this.sanitizeStoredItem(rawEquip[slot], slot);
      if (si) equip[slot] = si;
    }
    const backpack: (StoredItem | null)[] = new Array(C.INVENTORY_SLOTS).fill(null);
    if (Array.isArray(r.backpack)) {
      for (let i = 0; i < Math.min(r.backpack.length, C.INVENTORY_SLOTS); i += 1) {
        backpack[i] = this.sanitizeStoredItem(r.backpack[i], null);
      }
    }
    // Quick-slots: a stack of one CONSUMABLE per slot, count clamped [1, max].
    const quick: (StoredQuick | null)[] = new Array(C.QUICK_SLOTS).fill(null);
    if (Array.isArray(r.quick)) {
      for (let i = 0; i < Math.min(r.quick.length, C.QUICK_SLOTS); i += 1) {
        const q = r.quick[i] as Record<string, unknown> | null;
        if (!q || typeof q !== "object" || typeof q.key !== "string") continue;
        const probe = makeItem(q.key, 0);
        if (probe && probe.kind === "consumable") quick[i] = { key: q.key, count: clampInt(q.count, 1, C.QUICK_STACK_MAX) };
      }
    }
    return {
      classId,
      level,
      xp: Math.max(0, num(r.xp)),
      xpNext: C.xpForLevel(level),
      stats: sanitizeStats(r.stats, classBase(classId), classCaps(classId)),
      equip,
      backpack,
      quick,
      glory: clampInt(r.glory, 0, GLORY_CAP),
      createdAt: num(r.createdAt) || Date.now(),
      lastPlayedAt: num(r.lastPlayedAt) || 0
    };
  }

  /** A stored item is valid iff its key resolves in ITEM_DEFS; equip slots type-match. */
  private sanitizeStoredItem(raw: unknown, equipSlot: ItemSlot | null): StoredItem | null {
    if (!raw || typeof raw !== "object") return null;
    const key = (raw as Record<string, unknown>).key;
    if (typeof key !== "string") return null;
    const probe = makeItem(key, 0); // null for an unknown key
    if (!probe) return null;
    if (equipSlot !== null && probe.slot !== equipSlot) return null; // wrong-slot equip
    // ENCHANTS: GEAR only (consumables/abilities never carry them), known keys, DEDUP, ≤3 —
    // drops tampered/garbage entries from the client-gossiped blob (anti-cheat).
    const ench = probe.kind === "gear" ? sanitizeEnch((raw as Record<string, unknown>).ench) : undefined;
    return ench ? { key, ench } : { key };
  }

  // --- danmaku registry ----------------------------------------------------

  private emitPattern(zone: ZoneId, ev: PatternEvent): void {
    this.shotDmg.set(ev.shotId, { dmg: ev.dmg, expires: this.sim.elapsed + SHOTDMG_TTL_MS, zone, effect: ev.effect });
    this.broadcastZone(zone, { t: "pattern", ev });
  }
  private pruneShotDmg(): void {
    for (const [id, e] of this.shotDmg) if (this.sim.elapsed > e.expires) this.shotDmg.delete(id);
  }
  private pruneLoot(): void {
    for (const z of this.sim.zones.values()) {
      z.loot = z.loot.filter((b) => this.sim.elapsed - b.spawnTick * C.TICK_DT * 1000 < C.LOOT_LIFETIME_MS);
    }
  }

  // --- snapshots -----------------------------------------------------------

  private broadcastSnaps(): void {
    for (let i = 0; i < this.players.length; i += 1) {
      const conn = this.bySlot.get(i);
      if (!conn) continue;
      const p = this.players[i];
      const players: PlayerSnap[] = [];
      for (let j = 0; j < this.players.length; j += 1) {
        if (j === i || this.slots[j].clientId === null) continue;
        const o = this.players[j];
        if (o.zone !== p.zone) continue;
        const oEffects = activeConditions(o, this.sim.elapsed);
        players.push({ slot: j, classId: o.classId, name: o.name, x: o.pos.x, y: o.pos.y, facing: o.facing, hp: o.hp, maxHp: o.maxHp, level: o.level, alive: o.alive, ghosted: o.ghosted, ...(oEffects.length ? { effects: oEffects } : {}) });
      }
      const zstate = this.sim.zones.get(p.zone);
      const zoneMonsters = zstate ? zstate.monsters : [];
      // The continuous dungeon is ONE big zone with the whole roster — only stream entities
      // near the player (bosses always) so the snapshot stays small regardless of map size.
      const cull = zstate?.kind === "dungeon";
      const monsters: MonsterSnap[] = zoneMonsters
        .filter((m) => !cull || m.boss || dist(m.pos, p.pos) < SNAP_VIEW_RADIUS)
        .map((m) => {
          const ms: MonsterSnap = { id: m.id, type: m.type, x: m.pos.x, y: m.pos.y, hp: m.hp, maxHp: m.maxHp, radius: m.radius };
          if (m.telegraphUntil > this.sim.elapsed) ms.tel = 1;
          if (m.boss) ms.boss = 1;
          return ms;
        });
      const loot: LootSnap[] = (zstate ? zstate.loot : [])
        .filter((b) => (b.ownerSlot === i || b.ownerSlot === -1) && (!cull || dist(b.pos, p.pos) < SNAP_VIEW_RADIUS)) // your bags + public bags, near you
        .map((b) => ({ id: b.id, x: b.pos.x, y: b.pos.y, tier: b.tier, ownerSlot: b.ownerSlot, items: b.items.map(itemSnap) }));
      // The boss bar/indicator tracks the boss NEAREST this player (two biome
      // bosses can be alive at once; you care about the one bearing down on you).
      let bm: Monster | undefined;
      let bmDist = Infinity;
      for (const mm of zoneMonsters) {
        if (!mm.boss || !mm.alive) continue;
        const d = dist(mm.pos, p.pos);
        if (d < bmDist) {
          bmDist = d;
          bm = mm;
        }
      }
      let boss: BossSnap | undefined;
      if (bm && bm.boss) {
        boss = {
          id: bm.id,
          name: bm.boss.name,
          hp: bm.hp,
          maxHp: bm.maxHp,
          phase: bm.boss.phaseIndex,
          phases: BOSS_DEFS[bm.boss.defKey as BossKey].phases.length,
          staggered: bm.boss.staggered,
          notchesTotal: bm.boss.notchesTotal,
          notchesDone: bm.boss.notchesDone
        };
      }
      const kind = zstate ? zstate.kind : "nexus";
      const size = zstate ? zstate.size : C.ZONE_SIZE.nexus;
      const rift = p.zone === "realm" && this.rift ? { x: this.rift.x, y: this.rift.y, r: this.rift.r } : undefined;
      // Continuous-map dungeon descriptor: the client re-derives the IDENTICAL map from
      // (dungeonDef + dungeonSeed) via generateDungeonMap — only the seed is transmitted,
      // not the grid. The exit portal returns to the realm.
      const isDungeon = zstate?.kind === "dungeon";
      const dungeonSeed = isDungeon ? zstate.mapSeed : undefined;
      const exit = isDungeon && zstate.exitPortal ? { x: zstate.exitPortal.x, y: zstate.exitPortal.y, r: zstate.exitPortal.r } : undefined;
      const bossExit = isDungeon && zstate.bossExitPortal ? { x: zstate.bossExitPortal.x, y: zstate.bossExitPortal.y, r: zstate.bossExitPortal.r } : undefined;
      conn.send({ t: "snap", tick: this.tick, zone: p.zone, zoneKind: kind, zoneDef: zstate?.dungeonDef, element: zstate?.element, zoneSize: size, self: this.selfSnap(p), players, monsters, loot, boss, rift, dungeonSeed, exit, bossExit });
    }
  }

  private selfSnap(p: SimPlayer): SelfSnap {
    const inv: InvSnap = {
      equip: {
        weapon: itemSnap(p.inv.equip.weapon ?? null) ?? undefined,
        ability: itemSnap(p.inv.equip.ability ?? null) ?? undefined,
        armor: itemSnap(p.inv.equip.armor ?? null) ?? undefined,
        ring: itemSnap(p.inv.equip.ring ?? null) ?? undefined
      },
      backpack: p.inv.backpack.map(itemSnap)
    };
    const acct = this.accountFor(p.slot);
    return {
      slot: p.slot,
      classId: p.classId,
      zone: p.zone,
      x: p.pos.x,
      y: p.pos.y,
      facing: p.facing,
      hp: p.hp,
      maxHp: p.maxHp,
      mp: Math.round(p.mp),
      maxMp: p.maxMp,
      level: p.level,
      xp: Math.round(p.xp),
      xpNext: p.xpNext,
      glory: Math.round(p.glory),
      gloryCurrency: acct ? acct.gloryCurrency : 0,
      charIndex: this.activeCharOf.get(p.slot) ?? 0,
      alive: p.alive,
      ghosted: p.ghosted,
      fireRate: effectiveFireRate(p),
      extraShots: p.extraShots,
      stats: { ...p.stats },
      total: { ...p.total },
      moveScale: p.moveScale,
      effects: activeConditions(p, this.sim.elapsed),
      ...(p.projSpeedMult !== 1 ? { projSpeedMult: p.projSpeedMult } : {}),
      ...(p.projSizeMult !== 1 ? { projSizeMult: p.projSizeMult } : {}),
      quick: p.inv.quick.map((q) => (q ? { key: q.key, count: q.count } : null)),
      inv
    };
  }

  presence(): PresenceInfo {
    const humans = this.slots.reduce((n, s) => (s.clientId !== null ? n + 1 : n), 0);
    const realm = this.players.filter((p, i) => this.slots[i].clientId !== null && p.zone === "realm").length;
    return { id: GAME_ID, humans, bots: 0, mode: "playing", joinable: humans < MAX_PLAYERS, detail: humans ? `${realm} in the realm · ${humans - realm} in the nexus` : "In the Nexus" };
  }

  // --- helpers -------------------------------------------------------------

  private broadcast(msg: ServerMsg): void {
    for (const conn of this.conns.values()) conn.send(msg);
  }
  private broadcastZone(zone: ZoneId, msg: ServerMsg): void {
    for (let i = 0; i < this.players.length; i += 1) {
      if (this.slots[i].clientId !== null && this.players[i].zone === zone) this.bySlot.get(i)?.send(msg);
    }
  }
  private sendTo(slot: number, msg: ServerMsg): void {
    this.bySlot.get(slot)?.send(msg);
  }
  private slotOf(clientId: string): number {
    return this.slots.findIndex((s) => s.clientId === clientId);
  }
  private lowestFreeSlot(): number {
    for (let i = 0; i < this.slots.length; i += 1) if (this.slots[i].clientId === null) return i;
    return -1;
  }
  private clearGhostTimer(s: Slot): void {
    if (s.ghostTimer) {
      clearTimeout(s.ghostTimer);
      s.ghostTimer = null;
    }
  }
}

function freshCombat(): Combat {
  return { hitWindowStart: 0, hitCount: 0, hitByTarget: new Map(), selfHitTick: -1, selfHitCount: 0, lastHitBy: "" };
}
/** Coerce an unknown gossiped value to a finite number (0 on garbage). */
function num(x: unknown): number {
  const n = typeof x === "number" ? x : Number(x);
  return Number.isFinite(n) ? n : 0;
}
/** Round + clamp an unknown gossiped value into [lo, hi]. */
function clampInt(x: unknown, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, Math.round(num(x))));
}
/**
 * Build a full Stat8 from gossiped data, clamped to [STAT_MIN, per-class cap] so a
 * persisted character can never store an above-cap stat (missing stats fall to the
 * class base). loadCharacter applies the same per-class cap to the live player.
 */
function sanitizeStats(raw: unknown, base: Stat8, caps: Stat8): Stat8 {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const out = {} as Stat8;
  for (const k of STAT_KEYS) {
    const v = r[k] === undefined ? base[k] : r[k];
    out[k] = Math.max(STAT_MIN, Math.min(caps[k], Math.round(num(v))));
  }
  return out;
}
function lootChance(type: MonsterType): number {
  // keyed off LOOT_QUALITY so the new mini-elite biome-anchors (q≥0.6) actually pay out,
  // mid threats (kiters/orbiters/chargers) drop ~0.32, swarmers fall to the 0.16 default.
  const q = C.LOOT_QUALITY[type] ?? 0;
  return q >= 0.6 ? 0.6 : q >= 0.18 ? 0.32 : 0.16;
}
/** Bag color tier: white > cyan (a stat potion) > purple (uncommon gear) > common. */
function bagTier(white: boolean, item: Item): LootBag["tier"] {
  if (white) return "white";
  if (item.kind === "consumable") return "cyan";
  // 5 item rarities → 4 bag-diamond colors (item border carries full-fidelity rarity):
  // legendary→white, epic→purple, the rest→common.
  if (item.rarity === "legendary") return "white";
  if (item.rarity === "epic") return "purple";
  return "common";
}
/** Tier order for picking a merged public bag's color (highest item wins). */
const TIER_RANK: Record<LootBag["tier"], number> = { common: 0, purple: 1, cyan: 2, white: 3 };
function itemSnap(it: Item | null): ItemSnap | null {
  // `quick` flags a heal/mana consumable that belongs in an F/V quick-slot (so the
  // client can route a click to load it there, instead of drinking it like a stat potion).
  return it
    ? { id: it.id, key: it.key, name: it.name, slot: it.slot, rarity: it.rarity, quick: !!healEffect(it.key), ...(it.ench && it.ench.length ? { ench: it.ench.slice(0, 3) } : {}) }
    : null;
}
/** Persisted shape of a live Item — key + (validated) enchant keys. The single place
 *  the runtime Item → StoredItem projection happens (serializeChar + vault deposit). */
function storeItem(it: Item): StoredItem {
  return it.ench && it.ench.length ? { key: it.key, ench: it.ench.slice(0, 3) } : { key: it.key };
}
function sanitizeName(name: unknown): string {
  if (typeof name !== "string") return "";
  return name.replace(/[^ -~]/g, "").trim().slice(0, 12);
}
/** A whisper line: printable ASCII only, collapsed whitespace, length-capped. */
function sanitizeChat(text: unknown): string {
  if (typeof text !== "string") return "";
  return text.replace(/[^ -~]/g, "").replace(/\s+/g, " ").trim().slice(0, C.WHISPER_MAX_LEN);
}

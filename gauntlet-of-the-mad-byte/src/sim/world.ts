/**
 * Gauntlet of the Mad Byte — pure world step (players + sim factory).
 *
 * RotMG movement: WASD is SCREEN-relative, so the server rotates the input by
 * the player's camera angle to get world-space motion (W always moves "up on
 * the rotated screen"). Pure + DOM-free; the same step runs on the server and
 * for client-side prediction.
 */

import { clamp } from "./math";
import {
  EQUIP_SLOTS,
  INVENTORY_SLOTS,
  MAX_LEVEL,
  MAX_PLAYERS,
  PLAYER_HITBOX_RADIUS,
  PLAYER_RUN_SPEED,
  QUICK_SLOTS,
  QUICK_STACK_MAX,
  ZONE_SIZE,
  ZONE_SPAWN,
  xpForLevel
} from "./constants";
import { hpRegenPerSec, inCombat, mpRegenPerSec, recomputeStats, spdMult } from "./combat";
import { makeItem, starterItems } from "./items";
import { classBase, classCaps } from "./classes";
import { slideMove, type WallGrid } from "./maze";
import type { Item, ItemSlot, PlayerCond, PlayerInput, QuickSlot, SimPlayer, SimState, ZoneId, ZoneState } from "./types";
import { STAT_KEYS, type Stat8, type StoredChar } from "../../shared/account";

void EQUIP_SLOTS;

export function createSimState(): SimState {
  const players: SimPlayer[] = [];
  for (let i = 0; i < MAX_PLAYERS; i += 1) players.push(makePlayer(i));
  const zones = new Map<ZoneId, ZoneState>();
  zones.set("nexus", { kind: "nexus", size: { ...ZONE_SIZE.nexus }, spawn: { ...ZONE_SPAWN.nexus }, monsters: [], loot: [] });
  zones.set("realm", { kind: "realm", size: { ...ZONE_SIZE.realm }, spawn: { ...ZONE_SPAWN.realm }, monsters: [], loot: [] });
  zones.set("hub", { kind: "hub", size: { ...ZONE_SIZE.hub }, spawn: { ...ZONE_SPAWN.hub }, monsters: [], loot: [] });
  return {
    players,
    zones,
    tick: 0,
    elapsed: 0,
    nextMonsterId: 1,
    nextLootId: 1,
    nextItemId: 1
  };
}

/** A fresh (no-debuffs) condition block. */
export function freshCond(): PlayerCond {
  return { armorBreakUntil: 0, slowUntil: 0, paralyzeUntil: 0, bleedUntil: 0, bleedNextAt: 0, bleedPerTick: 0, sickUntil: 0, weaknessUntil: 0, dazedUntil: 0, blindUntil: 0 };
}
/** Wipe all active debuffs + restore full movement (death / respawn / zone change). */
export function clearCond(p: SimPlayer): void {
  p.cond.armorBreakUntil = 0;
  p.cond.slowUntil = 0;
  p.cond.paralyzeUntil = 0;
  p.cond.bleedUntil = 0;
  p.cond.bleedNextAt = 0;
  p.cond.bleedPerTick = 0;
  p.cond.sickUntil = 0;
  p.cond.weaknessUntil = 0;
  p.cond.dazedUntil = 0;
  p.cond.blindUntil = 0;
  p.moveScale = 1;
  p.lastDamageAt = 0; // a fresh life / new zone starts out of combat
}

let _itemSeq = 1;
function freshStarterInv(): { equip: Partial<Record<Item["slot"], Item>>; backpack: (Item | null)[]; quick: (QuickSlot | null)[] } {
  const items = starterItems(() => _itemSeq++);
  const equip: Partial<Record<Item["slot"], Item>> = {};
  for (const it of items) equip[it.slot] = it;
  return { equip, backpack: new Array(INVENTORY_SLOTS).fill(null), quick: new Array(QUICK_SLOTS).fill(null) };
}

/** Rebuild validated quick-slots from a stored character (consumable keys only, counts clamped). */
function loadQuick(stored: ({ key: string; count: number } | null)[] | undefined): (QuickSlot | null)[] {
  const quick: (QuickSlot | null)[] = new Array(QUICK_SLOTS).fill(null);
  if (!Array.isArray(stored)) return quick;
  for (let i = 0; i < Math.min(stored.length, QUICK_SLOTS); i += 1) {
    const q = stored[i];
    if (!q || typeof q.key !== "string") continue;
    const it = makeItem(q.key, 0);
    if (it && it.kind === "consumable") quick[i] = { key: q.key, count: clamp(Math.round(q.count), 1, QUICK_STACK_MAX) };
  }
  return quick;
}

export function makePlayer(slot: number): SimPlayer {
  const wb = classBase("wizard"); // default seat is a wizard until an account loads
  const p: SimPlayer = {
    id: slot + 1,
    slot,
    classId: "wizard",
    name: `P${slot + 1}`,
    lifeUuid: "",
    zone: "nexus",
    pos: { x: ZONE_SPAWN.nexus.x, y: ZONE_SPAWN.nexus.y },
    aim: -Math.PI / 2,
    facing: -Math.PI / 2,
    hp: wb.hp,
    maxHp: wb.hp,
    mp: wb.mp,
    maxMp: wb.mp,
    level: 1,
    xp: 0,
    xpNext: xpForLevel(1),
    glory: 0,
    alive: true,
    ghosted: false,
    connected: false,
    inv: freshStarterInv(),
    stats: { ...wb },
    total: { ...wb },
    extraShots: 0,
    lifestealFrac: 0,
    dmgMult: 1,
    projSpeedMult: 1,
    projSizeMult: 1,
    tookDamage: false,
    shotsFired: 0,
    shotsHit: 0,
    lastFireTick: -999,
    lastAbilityTick: -999,
    input: { up: false, down: false, left: false, right: false, interact: false },
    camAngle: 0,
    cond: freshCond(),
    moveScale: 1,
    lastDamageAt: 0
  };
  recomputeStats(p);
  return p;
}

/** Fresh level-1 life in the Nexus (perma-death respawn / new connect). */
export function resetPlayer(p: SimPlayer, lifeUuid: string): void {
  p.lifeUuid = lifeUuid;
  p.zone = "nexus";
  p.pos = { x: ZONE_SPAWN.nexus.x, y: ZONE_SPAWN.nexus.y };
  p.aim = -Math.PI / 2;
  p.facing = -Math.PI / 2;
  p.level = 1;
  p.xp = 0;
  p.xpNext = xpForLevel(1);
  p.glory = 0;
  p.alive = true;
  p.ghosted = false;
  p.inv = freshStarterInv();
  p.stats = { ...classBase(p.classId) };
  p.tookDamage = false;
  p.shotsFired = 0;
  p.shotsHit = 0;
  p.lastFireTick = -999;
  p.lastAbilityTick = -999;
  clearCond(p);
  recomputeStats(p);
  p.hp = p.maxHp;
  p.mp = p.maxMp;
}

/**
 * Hydrate a live SimPlayer FROM a persisted StoredChar (the gear-loss fix).
 *
 * Unlike `resetPlayer`, this does NOT call `freshStarterInv` — it rebuilds the
 * stored character's equipment + backpack from their KEY-ONLY storage, restoring
 * full Items (with stat mods) from ITEM_DEFS by key, exactly how the vault
 * rehydrates. `makeId` mints the fresh instance ids (the room threads its
 * `sim.nextItemId`). The player lands fresh-in-the-Nexus, alive, at full HP/MP.
 * Pure + node:crypto-free (the room sets `lifeUuid` after this returns), so it
 * stays usable for client prediction.
 */
export function loadCharacter(p: SimPlayer, char: StoredChar, makeId: () => number): void {
  p.classId = char.classId;
  p.zone = "nexus";
  p.pos = { x: ZONE_SPAWN.nexus.x, y: ZONE_SPAWN.nexus.y };
  p.aim = -Math.PI / 2;
  p.facing = -Math.PI / 2;
  p.level = clamp(Math.round(char.level), 1, MAX_LEVEL);
  p.xp = Math.max(0, char.xp);
  p.xpNext = xpForLevel(p.level);
  p.glory = Math.max(0, Math.round(char.glory));
  p.alive = true;
  p.ghosted = false;

  // Permanent stats (class base + levels + potions), clamped to [0, per-class cap].
  // recomputeStats then folds equipped-gear mods on top into `total`.
  const cb = classBase(char.classId);
  const caps = classCaps(char.classId);
  const stats = {} as Stat8;
  for (const k of STAT_KEYS) stats[k] = clamp(Math.round(char.stats?.[k] ?? cb[k]), 0, caps[k]);
  p.stats = stats;

  const equip: Partial<Record<ItemSlot, Item>> = {};
  for (const slot of ["weapon", "ability", "armor", "ring"] as const) {
    const si = char.equip[slot];
    if (si) {
      const it = makeItem(si.key, makeId(), si.ench);
      if (it && it.slot === slot) equip[slot] = it;
    }
  }
  const backpack: (Item | null)[] = new Array(INVENTORY_SLOTS).fill(null);
  for (let i = 0; i < Math.min(char.backpack.length, INVENTORY_SLOTS); i += 1) {
    const si = char.backpack[i];
    if (si) {
      const it = makeItem(si.key, makeId(), si.ench);
      if (it) backpack[i] = it;
    }
  }
  p.inv = { equip, backpack, quick: loadQuick(char.quick) };

  p.tookDamage = false;
  p.shotsFired = 0;
  p.shotsHit = 0;
  p.lastFireTick = -999;
  p.lastAbilityTick = -999;
  clearCond(p);
  recomputeStats(p);
  p.hp = p.maxHp;
  p.mp = p.maxMp;
}

/** Move the player to a zone's entrance (portal / return / dungeon). */
export function enterZone(sim: SimState, p: SimPlayer, zone: ZoneId): void {
  const z = sim.zones.get(zone);
  p.zone = zone;
  clearCond(p); // a fresh zone wipes lingering debuffs (and the client wipes danmaku)
  if (z) p.pos = { x: z.spawn.x, y: z.spawn.y };
}

/**
 * Advance one player by dt. Input is SCREEN-relative; rotate by camAngle to get
 * world motion. Diagonals are length-normalized (run speed is a true ceiling).
 * `world` is the player's current zone size (the caller looks it up — zones are
 * dynamic now, so it's no longer a static import).
 *
 * `grid` is the dungeon room's wall grid (dungeon rooms only — undefined in the
 * realm/nexus/hub, where movement is plain bounds-clamp, exactly as before). The
 * SAME pure `slideMove` runs on the server and on the predicted client, and both
 * derive the identical grid from the instance seed, so prediction matches without
 * rubber-banding (the reconcile in net/client.ts mops up float drift).
 */
export function stepPlayer(p: SimPlayer, input: PlayerInput, dt: number, world: { w: number; h: number }, grid?: WallGrid | null): void {
  if (!p.alive || p.ghosted) return;
  const sx = (input.right ? 1 : 0) - (input.left ? 1 : 0);
  const sy = (input.down ? 1 : 0) - (input.up ? 1 : 0);
  if (sx === 0 && sy === 0) return;
  const inv = 1 / Math.hypot(sx, sy);
  const nx = sx * inv;
  const ny = sy * inv;
  // rotate the screen vector into world space by the camera angle
  const a = p.camAngle;
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  const wx = nx * ca - ny * sa;
  const wy = nx * sa + ny * ca;
  // moveScale folds in slow/paralyze conditions (precomputed each tick by
  // tickConditions on the server, mirrored onto the client's predicted player via
  // SelfSnap) so prediction matches the server — no rubber-banding while debuffed.
  const speed = PLAYER_RUN_SPEED * spdMult(p.total.spd) * (p.moveScale ?? 1);
  const next = slideMove(grid ?? null, p.pos.x, p.pos.y, wx * speed * dt, wy * speed * dt, PLAYER_HITBOX_RADIUS, world.w, world.h);
  p.pos.x = next.x;
  p.pos.y = next.y;
}

export function regenPlayer(p: SimPlayer, dt: number, elapsedMs: number): void {
  if (!p.alive) return;
  // MP always regenerates. HP passive regen is OFF while IN COMBAT (took damage within
  // 1.5s) or while SICK (no healing from any source) — player feedback.
  if (p.mp < p.maxMp) p.mp = Math.min(p.maxMp, p.mp + mpRegenPerSec(p.total.wis) * dt);
  if (p.hp < p.maxHp && !inCombat(p, elapsedMs) && p.cond.sickUntil <= elapsedMs) {
    p.hp = Math.min(p.maxHp, p.hp + hpRegenPerSec(p.total.vit) * dt);
  }
}

/** First empty backpack slot index, or -1. */
export function firstFreeBackpack(p: SimPlayer): number {
  return p.inv.backpack.findIndex((s) => s === null);
}

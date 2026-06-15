/**
 * Necrobyte Rivals — the authoritative match simulation (pure, DOM-free).
 *
 * The same step runs on the server (authoritative) and is unit-tested headless.
 * It is DETERMINISTIC: no RNG, fixed timestep, sim-time clock (`m.elapsed`).
 *
 * Per step: advance countdown/eco → for each side: spawn baseline + injected
 * sends, move creeps & tick DoTs, resolve leaks, fire towers (targeting, splash,
 * pierce, auras, status), award bounties → check win. Commands (build/upgrade/
 * sell/send/target) are separate validated appliers the server calls on input.
 */

import * as C from "./constants";
import {
  baselineCreepFor,
  baselineHpScale,
  bossForRound,
  computeTowerStats,
  geometryOf,
  getCreepDef,
  getSend,
  getTower,
  isPlaceable,
  leakByHp,
  pointAt,
  roundOf,
  sendChargeWait,
  spawnGap
} from "./content";
import { canUpgrade, ecoIncome, nextUpgradeCost, sendAvailableTo } from "./economy";
import { selectTarget, type CreepPos } from "./targeting";
import type {
  AppliedEffect,
  Creep,
  CreepStatus,
  DamageType,
  MapGeometry,
  MatchState,
  Side,
  SimEvent,
  TargetMode,
  Tower,
  TowerStats
} from "./types";

// ---------------------------------------------------------------------------
// Construction
// ---------------------------------------------------------------------------

function freshStatus(): CreepStatus {
  return {
    slowFactor: 1,
    slowUntil: 0,
    freezeUntil: 0,
    burnUntil: 0,
    burnDps: 0,
    poison: [],
    curseUntil: 0,
    curseAmp: 1,
    markUntil: 0,
    markAmp: 1
  };
}

export function createSide(idx: number, ally: number, name: string): Side {
  return {
    idx,
    ally,
    lives: C.START_LIVES,
    cash: C.START_CASH,
    ecoRate: 0,
    towers: [],
    creeps: [],
    sendQueue: [],
    nextCreepId: 1,
    nextTowerId: 1,
    spawnTimer: 1.0, // 1s grace before the first undead
    spawnCount: 0,
    detectionJamUntil: 0,
    connected: false,
    name,
    pauseBudgetMs: C.PAUSE_BUDGET_MS,
    lastSendMs: -1e9 // far in the past so the very first send always clears the cooldown
  };
}

/** Build a fresh match. v1 is 1v1 (2 sides); the shape supports 2v2 (4 sides). */
export function createMatch(mapKey: string, sideCount = 2, teamMode = false): MatchState {
  const sides: Side[] = [];
  for (let i = 0; i < sideCount; i += 1) {
    const ally = teamMode ? (i % 2 === 0 ? i + 1 : i - 1) : -1;
    sides.push(createSide(i, ally, `P${i + 1}`));
  }
  return {
    mapKey,
    sides,
    teamMode,
    tick: 0,
    elapsed: 0,
    mode: "lobby",
    countdown: 0,
    winner: -1,
    ecoAccum: 0,
    tracers: [],
    paused: false
  };
}

export function teamOf(m: MatchState, idx: number): number {
  return m.teamMode ? idx >> 1 : idx;
}
export function opponentsOf(m: MatchState, idx: number): number[] {
  const t = teamOf(m, idx);
  return m.sides.filter((s) => teamOf(m, s.idx) !== t).map((s) => s.idx);
}

// ---------------------------------------------------------------------------
// Match flow
// ---------------------------------------------------------------------------

/** Move from lobby into the ready 3-2-1 countdown. */
export function startCountdown(m: MatchState): void {
  if (m.mode !== "lobby" && m.mode !== "over") return;
  resetForRematch(m);
  m.mode = "countdown";
  m.countdown = C.COUNTDOWN_SECS;
}

function resetForRematch(m: MatchState): void {
  for (const s of m.sides) {
    s.lives = C.START_LIVES;
    s.cash = C.START_CASH;
    s.ecoRate = 0;
    s.towers = [];
    s.creeps = [];
    s.sendQueue = [];
    s.spawnTimer = 1.0;
    s.spawnCount = 0;
    s.detectionJamUntil = 0;
    s.pauseBudgetMs = C.PAUSE_BUDGET_MS;
    s.lastSendMs = -1e9;
  }
  m.tick = 0;
  m.elapsed = 0;
  m.ecoAccum = 0;
  m.winner = -1;
  m.tracers = [];
  m.paused = false; // a fresh match never starts paused, regardless of caller
}

// ---------------------------------------------------------------------------
// Commands (validated appliers — return true on success)
// ---------------------------------------------------------------------------

export function applyBuild(m: MatchState, sideIdx: number, towerKey: string, x: number, y: number): boolean {
  const side = m.sides[sideIdx];
  if (!side || m.mode !== "playing") return false;
  const def = getTower(towerKey);
  if (!def) return false;
  if (!isPlaceable(geometryOf(m.mapKey), side.towers, x, y)) return false; // in-bounds, off-track, no overlap
  if (side.cash < def.cost) return false;
  side.cash -= def.cost;
  const tower: Tower = {
    id: side.nextTowerId++,
    def: towerKey,
    x,
    y,
    tiers: [0, 0, 0],
    lastPath: -1,
    target: "first",
    cooldown: 0,
    facing: 0,
    flashUntil: 0,
    spent: def.cost
  };
  side.towers.push(tower);
  return true;
}

// NOTE: account MASTERY (the T3/T4/T5 gate in net/account.ts) is enforced ONLY client-side (the
// Armory UI). The authoritative gates here are the data-driven 5-2-0 rule (canUpgrade) + cash — by
// design: progression is casual/solo and the client blob is trusted (account.ts), and this is a
// friends-only allow-listed arcade. Do NOT assume mastery is enforced server-side; if it ever needs
// to be, thread a per-side max-tier from a trusted source into the sim (mirroring applySend's sendAvailableTo).
export function applyUpgrade(m: MatchState, sideIdx: number, towerId: number, path: number): boolean {
  const side = m.sides[sideIdx];
  if (!side || m.mode !== "playing") return false;
  const tower = side.towers.find((t) => t.id === towerId);
  if (!tower) return false;
  const def = getTower(tower.def);
  if (!def || !canUpgrade(def, tower.tiers, path)) return false;
  const cost = nextUpgradeCost(def, tower.tiers, path);
  if (cost == null || side.cash < cost) return false;
  side.cash -= cost;
  tower.tiers[path] += 1;
  tower.lastPath = path; // render: dominant-path sprite, tie-break by most recent
  tower.spent += cost;
  return true;
}

export function applySell(m: MatchState, sideIdx: number, towerId: number): boolean {
  const side = m.sides[sideIdx];
  if (!side || m.mode !== "playing") return false;
  const i = side.towers.findIndex((t) => t.id === towerId);
  if (i < 0) return false;
  const tower = side.towers[i];
  side.cash += Math.floor(tower.spent * C.SELL_REFUND);
  side.towers.splice(i, 1);
  return true;
}

export function applySetTarget(m: MatchState, sideIdx: number, towerId: number, mode: TargetMode): boolean {
  const side = m.sides[sideIdx];
  if (!side) return false;
  const tower = side.towers.find((t) => t.id === towerId);
  if (!tower) return false;
  tower.target = mode;
  return true;
}

/** Send a Basic attack-troop down an opponent's lane. Default target = first opponent. */
export function applySend(m: MatchState, fromIdx: number, sendKey: string, targetIdx?: number): boolean {
  const from = m.sides[fromIdx];
  if (!from || m.mode !== "playing") return false;
  const send = getSend(sendKey);
  if (!send) return false;
  if (!sendAvailableTo(from, sendKey)) return false; // must own the tower (+ path-unlock for variants)
  if (from.cash < send.cost) return false;
  // Anti-spam (feedback): a hard floor between your sends so you can't fire 3+/sec non-stop.
  // Authoritative — the client also guards, but this is the real gate. `lastSendMs` is sim-time.
  if (m.elapsed - from.lastSendMs < C.SEND_COOLDOWN_MS) return false;
  const opps = opponentsOf(m, fromIdx);
  if (opps.length === 0) return false;
  if (from.sendQueue.length >= C.SEND_QUEUE_MAX) return false; // queue full — can't stack more
  const tIdx = targetIdx != null && opps.includes(targetIdx) ? targetIdx : opps[0];
  from.cash -= send.cost;
  from.lastSendMs = m.elapsed; // start the anti-spam cooldown
  // ecoBump can be negative (power sends spend eco); ecoRate floored at 0, no top cap.
  from.ecoRate = Math.max(0, from.ecoRate + send.ecoBump);
  // Enqueue on YOUR side (hidden from the rival), drained SERIALLY in stepMatch: each send
  // WAITS a cost-tied charge time (cheap sends charge fast → eco grows quick), then deploys
  // its bodies one per `spacing` (deployment time) into the rival's lane, then the NEXT queued
  // send begins. So sending costs real TIME — no instant spam, no infinite-eco farm — while
  // cost + eco are charged up front here.
  from.sendQueue.push({ sendKey, targetIdx: tIdx, remaining: send.count, timer: sendChargeWait(send) / C.SEND_SPEED });
  return true;
}

/** Drain the send queue SERIALLY: only the FRONT send is active — it counts `timer` down (first
 *  its wait, then `spacing` between bodies) and deploys one body each time the timer elapses;
 *  once emptied, the next queued send begins its own wait. */
function stepSideQueue(side: Side, sides: Side[], dt: number): void {
  if (side.sendQueue.length === 0) return;
  const front = side.sendQueue[0];
  front.timer -= dt;
  let guard = 0;
  while (front.timer <= 0 && front.remaining > 0 && guard < 20) {
    const send = getSend(front.sendKey);
    const target = sides[front.targetIdx];
    if (send && target) spawnCreep(target, send.creep, "send", side.idx, 1);
    front.remaining -= 1;
    front.timer += (send ? send.spacing : 0.4) / C.SEND_SPEED; // deployment time between bodies (÷ global send speed)
    guard += 1;
  }
  if (front.remaining <= 0) side.sendQueue.shift(); // done → the next send (with its own wait) starts next tick
}

// ---------------------------------------------------------------------------
// Creep spawning
// ---------------------------------------------------------------------------

export function spawnCreep(side: Side, defKey: string, origin: "wave" | "send", sentBy: number, hpScale: number, prog = 0): void {
  const def = getCreepDef(defKey);
  if (!def) return;
  const hp = Math.max(1, Math.round(def.hp * hpScale));
  side.creeps.push({
    id: side.nextCreepId++,
    type: defKey,
    origin,
    sentBy,
    prog,
    hp,
    hpMax: hp,
    speed: def.speed,
    armor: def.armor,
    regen: def.regen,
    props: def.props,
    bounty: def.bounty,
    leak: def.lifeGainOnLeak ? 0 : leakByHp(def.hp), // life-gift troops deal 0 leak damage; else clean HP-tier
    lifeGainOnLeak: def.lifeGainOnLeak ?? 0,
    status: freshStatus(),
    splitInto: def.splitInto,
    splitCount: def.splitCount,
    sabotage: def.sabotage,
    radius: def.radius,
    alive: true
  });
}

// ---------------------------------------------------------------------------
// Damage & effects
// ---------------------------------------------------------------------------

function applyEffectsToCreep(creep: Creep, effects: AppliedEffect[], now: number): void {
  const s = creep.status;
  for (const e of effects) {
    switch (e.kind) {
      case "slow":
        // keep the stronger (lower) factor; restart from 1 if not currently slowed
        s.slowFactor = Math.min(s.slowUntil > now ? s.slowFactor : 1, e.magnitude);
        s.slowUntil = Math.max(s.slowUntil, now + e.durationMs);
        break;
      case "freeze":
        s.freezeUntil = Math.max(s.freezeUntil, now + e.durationMs);
        break;
      case "burn":
        if (e.magnitude >= s.burnDps || now >= s.burnUntil) s.burnDps = Math.max(s.burnDps, e.magnitude);
        s.burnUntil = Math.max(s.burnUntil, now + e.durationMs);
        break;
      case "poison":
        if (s.poison.length < C.POISON_MAX_STACKS) s.poison.push({ until: now + e.durationMs, dps: e.magnitude });
        else {
          // replace the weakest stack if this one is stronger
          let wi = 0;
          for (let i = 1; i < s.poison.length; i += 1) if (s.poison[i].dps < s.poison[wi].dps) wi = i;
          if (e.magnitude > s.poison[wi].dps) s.poison[wi] = { until: now + e.durationMs, dps: e.magnitude };
        }
        break;
      case "curse":
        s.curseAmp = Math.max(s.curseAmp, e.magnitude);
        s.curseUntil = Math.max(s.curseUntil, now + e.durationMs);
        break;
      case "mark":
        s.markAmp = Math.max(s.markAmp, e.magnitude);
        s.markUntil = Math.max(s.markUntil, now + e.durationMs);
        break;
    }
  }
  // Slow expiry is handled lazily in movement (the factor applies only while slowUntil > now).
}

/** Compute final damage a hit deals to a creep, honouring type/armor/boss/amps. */
function finalDamage(raw: number, dmgType: DamageType, stats: TowerStats, creep: Creep, now: number): number {
  let dmg = raw;
  if (dmgType === "holy" && creep.origin === "wave") dmg *= 1.25; // anti-undead
  if ((creep.props.includes("boss") || creep.props.includes("behemoth")) && stats.bossBonus !== 1) dmg *= stats.bossBonus;
  if ((dmgType === "physical" || dmgType === "pierce") && creep.armor > 0) {
    const eff = Math.max(0, creep.armor * (1 - Math.min(1, stats.armorIgnore)));
    dmg *= 1 - eff;
  }
  if (creep.status.markUntil > now) dmg *= creep.status.markAmp;
  if (creep.status.curseUntil > now) dmg *= creep.status.curseAmp;
  return dmg;
}

// ---------------------------------------------------------------------------
// The step
// ---------------------------------------------------------------------------

export function stepMatch(m: MatchState, dt: number): SimEvent[] {
  const events: SimEvent[] = [];

  if (m.mode === "countdown") {
    m.countdown -= dt;
    if (m.countdown <= 0) {
      m.mode = "playing";
      m.countdown = 0;
    }
    return events;
  }
  if (m.mode !== "playing" || m.paused) return events;

  const prevElapsed = m.elapsed;
  m.elapsed += dt * 1000;
  m.tick += 1;
  const now = m.elapsed;
  const geo = geometryOf(m.mapKey);

  // --- eco income ticks ---
  // Persistent eco: pay base + ecoRate + each side's tower ecoYield. No decay —
  // ecoRate only changes when a side sends (eco-sends add, power-sends spend it).
  m.ecoAccum += dt * 1000;
  while (m.ecoAccum >= C.ECO_TICK_MS) {
    for (const side of m.sides) side.cash += ecoIncome(side);
    m.ecoAccum -= C.ECO_TICK_MS;
  }

  // --- round boundary: boss drops + round cue ---
  const round = roundOf(now);
  const newRound = roundOf(prevElapsed) < round;
  if (newRound) {
    events.push({ kind: "round", round });
    const boss = bossForRound(round);
    if (boss) for (const side of m.sides) spawnCreep(side, boss, "wave", -1, baselineHpScale(round));
  }

  for (const side of m.sides) stepSideQueue(side, m.sides, dt); // serial send-queue deploy
  for (const side of m.sides) stepSideSpawns(side, round, dt);
  for (const side of m.sides) {
    stepSideCreeps(m, side, geo, dt, now, events);
  }
  for (const side of m.sides) {
    stepSideTowers(m, side, geo, dt, now, events);
    side.creeps = side.creeps.filter((c) => c.alive);
  }

  // --- win check ---
  if (m.winner < 0) {
    for (const side of m.sides) {
      if (side.lives <= 0) {
        const opp = opponentsOf(m, side.idx);
        m.winner = opp.length ? opp[0] : side.idx;
        m.mode = "over";
        events.push({ kind: "win", winner: m.winner });
        break;
      }
    }
  }

  // prune tracers
  if (m.tracers.length) m.tracers = m.tracers.filter((t) => t.until > now);

  return events;
}

function stepSideSpawns(side: Side, round: number, dt: number): void {
  side.spawnTimer -= dt;
  let guard = 0;
  while (side.spawnTimer <= 0 && guard < 40) {
    const key = baselineCreepFor(round, side.spawnCount);
    spawnCreep(side, key, "wave", -1, baselineHpScale(round));
    side.spawnCount += 1;
    side.spawnTimer += spawnGap(round);
    guard += 1;
  }
}

function stepSideCreeps(m: MatchState, side: Side, geo: MapGeometry, dt: number, now: number, events: SimEvent[]): void {
  let jamUntil = side.detectionJamUntil;
  for (const cr of side.creeps) {
    if (!cr.alive) continue;
    const s = cr.status;

    // sabotage troops jam the lane's detection while alive
    if (cr.sabotage === "jamDetection") jamUntil = Math.max(jamUntil, now + C.DETECTION_JAM_MS);

    // regen, then DoTs (so sustained DoT out-paces regen)
    if (cr.regen > 0 && cr.hp < cr.hpMax) cr.hp = Math.min(cr.hpMax, cr.hp + cr.regen * dt);
    let dot = 0;
    if (s.burnUntil > now) dot += s.burnDps;
    if (s.poison.length) {
      s.poison = s.poison.filter((p) => p.until > now);
      for (const p of s.poison) dot += p.dps;
    }
    if (dot > 0) cr.hp -= dot * dt;
    if (cr.hp <= 0) {
      killCreep(side, cr, geo, events);
      continue;
    }

    // movement (frozen → 0; else slowed)
    const frozen = s.freezeUntil > now;
    const factor = s.slowUntil > now ? s.slowFactor : 1;
    if (!frozen) cr.prog += cr.speed * factor * dt;

    if (cr.prog >= geo.length) {
      // leak
      cr.alive = false;
      side.lives -= cr.leak; // 0 for life-gift troops — they don't hurt the defender
      if (cr.lifeGainOnLeak > 0 && cr.sentBy >= 0 && m.sides[cr.sentBy]) {
        // soul-leech: heal the SENDER (clamped at the starting max — no infinite stacking)
        m.sides[cr.sentBy].lives = Math.min(C.START_LIVES, m.sides[cr.sentBy].lives + cr.lifeGainOnLeak);
      }
      const boss = cr.props.includes("boss") || cr.props.includes("behemoth");
      events.push({ kind: "leak", side: side.idx, amount: cr.leak, boss });
    }
  }
  side.detectionJamUntil = jamUntil;
  side.creeps = side.creeps.filter((c) => c.alive);
}

function killCreep(side: Side, cr: Creep, geo: MapGeometry, events: SimEvent[]): void {
  if (!cr.alive) return;
  cr.alive = false;
  side.cash += cr.bounty;
  const p = pointAt(geo, cr.prog);
  const boss = cr.props.includes("boss") || cr.props.includes("behemoth");
  events.push({ kind: "kill", side: side.idx, x: p.x, y: p.y, boss });
  if (cr.splitInto && cr.splitCount) {
    for (let i = 0; i < cr.splitCount; i += 1) {
      const back = Math.max(0, cr.prog - (i + 1) * 6);
      spawnCreep(side, cr.splitInto, cr.origin, cr.sentBy, 1, back);
    }
  }
}

function stepSideTowers(m: MatchState, side: Side, geo: MapGeometry, dt: number, now: number, events: SimEvent[]): void {
  if (side.towers.length === 0) return;

  // creep positions for this side (reused for targeting + splash + tracers)
  const creepPos: CreepPos[] = [];
  for (const cr of side.creeps) {
    if (!cr.alive) continue;
    const p = pointAt(geo, cr.prog);
    creepPos.push({ creep: cr, x: p.x, y: p.y });
  }

  // resolve every tower's stats once, then apply support auras
  const stats: TowerStats[] = side.towers.map((t) => {
    const def = getTower(t.def)!;
    return computeTowerStats(def, t.tiers);
  });
  const nodes = side.towers.map((t) => ({ x: t.x, y: t.y })); // tower firing positions
  const detectActive = (base: boolean) => base && side.detectionJamUntil <= now;

  for (let i = 0; i < side.towers.length; i += 1) {
    const tower = side.towers[i];
    const s = stats[i];
    // aura: take the strongest dmg/rate buff from any other tower covering this node
    let auraD = 1;
    let auraR = 1;
    for (let j = 0; j < side.towers.length; j += 1) {
      if (j === i || stats[j].auraRange <= 0) continue;
      const dx = nodes[i].x - nodes[j].x;
      const dy = nodes[i].y - nodes[j].y;
      if (dx * dx + dy * dy <= stats[j].auraRange * stats[j].auraRange) {
        if (stats[j].auraDmgMul > auraD) auraD = stats[j].auraDmgMul;
        if (stats[j].auraRateMul > auraR) auraR = stats[j].auraRateMul;
      }
    }
    const effRate = Math.max(0.05, s.rate * auraR);
    const effDmg = s.damage * auraD;

    tower.cooldown -= dt;
    if (tower.cooldown > 0) continue;

    const target = selectTarget(nodes[i].x, nodes[i].y, s, tower.target, creepPos, detectActive(s.detect));
    if (!target) {
      tower.cooldown = 0; // ready, waiting for a target
      continue;
    }

    fireAt(side, geo, nodes[i], target, creepPos, s, effDmg, now, events);
    tower.facing = Math.atan2(targetPos(creepPos, target).y - nodes[i].y, targetPos(creepPos, target).x - nodes[i].x);
    tower.flashUntil = now + 70;
    m.tracers.push({
      side: side.idx,
      fromX: nodes[i].x,
      fromY: nodes[i].y,
      toX: targetPos(creepPos, target).x,
      toY: targetPos(creepPos, target).y,
      dmgType: s.dmgType,
      power: Math.max(tower.tiers[0], tower.tiers[1], tower.tiers[2]),
      until: now + 70
    });
    tower.cooldown += 1 / effRate;
    if (tower.cooldown <= 0) tower.cooldown = 0.001;
  }
}

function targetPos(creepPos: CreepPos[], creep: Creep): { x: number; y: number } {
  for (const cp of creepPos) if (cp.creep === creep) return { x: cp.x, y: cp.y };
  return { x: 0, y: 0 };
}

function fireAt(
  side: Side,
  geo: MapGeometry,
  from: { x: number; y: number },
  primary: Creep,
  creepPos: CreepPos[],
  stats: TowerStats,
  effDmg: number,
  now: number,
  events: SimEvent[]
): void {
  const hit = new Set<number>();
  // primary + (pierce-1) nearest other valid in-range creeps
  const struck: Creep[] = [primary];
  if (stats.pierce > 1) {
    const r2 = stats.range * stats.range;
    const extras = creepPos
      .filter((cp) => {
        if (cp.creep === primary || !cp.creep.alive) return false;
        if (cp.creep.props.includes("flying") && !stats.antiAir) return false;
        if (cp.creep.props.includes("camo") && !(stats.detect && side.detectionJamUntil <= now)) return false;
        const dx = cp.x - from.x;
        const dy = cp.y - from.y;
        return dx * dx + dy * dy <= r2;
      })
      .map((cp) => {
        const dx = cp.x - from.x;
        const dy = cp.y - from.y;
        return { creep: cp.creep, d2: dx * dx + dy * dy };
      })
      .sort((a, b) => a.d2 - b.d2)
      .slice(0, stats.pierce - 1)
      .map((e) => e.creep);
    struck.push(...extras);
  }

  for (const tc of struck) {
    if (!tc.alive || hit.has(tc.id)) continue;
    dealDamage(side, geo, tc, stats, effDmg, now, events);
    hit.add(tc.id);
    if (stats.splash > 0) {
      const tcp = targetPos(creepPos, tc);
      const sp2 = stats.splash * stats.splash;
      for (const cp of creepPos) {
        if (hit.has(cp.creep.id) || !cp.creep.alive) continue;
        if (cp.creep.props.includes("flying") && !stats.antiAir) continue;
        const dx = cp.x - tcp.x;
        const dy = cp.y - tcp.y;
        if (dx * dx + dy * dy <= sp2) {
          dealDamage(side, geo, cp.creep, stats, effDmg, now, events);
          hit.add(cp.creep.id);
        }
      }
    }
  }
}

function dealDamage(side: Side, geo: MapGeometry, creep: Creep, stats: TowerStats, effDmg: number, now: number, events: SimEvent[]): void {
  if (!creep.alive) return;
  const dmg = finalDamage(effDmg, stats.dmgType, stats, creep, now);
  creep.hp -= dmg;
  if (stats.effects.length) applyEffectsToCreep(creep, stats.effects, now);
  if (creep.hp <= 0) killCreep(side, creep, geo, events);
}

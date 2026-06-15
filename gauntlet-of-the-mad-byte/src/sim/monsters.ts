/**
 * Gauntlet of the Mad Byte — free-roam monster AI (server-owned).
 *
 * RotMG realm monsters scatter across the world and, when a player enters aggro
 * range, run ONE of several distinct movement archetypes instead of the old
 * single "chase the nearest" loop:
 *   - chase    straight-line pursuit (kept for fallbacks / bosses)
 *   - swarm    pursue but weave by a per-id offset so a pack fans out
 *   - kite     hold a stand-off band, retreat if crowded, strafe in-band
 *   - orbit    circle the target at a fixed radius (tight radius = turret)
 *   - charger  telegraph → lunge dash → cooldown (a readable melee threat)
 *
 * Movement is server-authoritative + snapshotted, so Math.random-style wander
 * is fine here. Only the danmaku UNFOLD (patterns.ts) must be deterministic.
 */

import { clamp, dist, TAU } from "./math";
import type { Vec2 } from "./math";
import { MAX_PLAYERS, MINIONS, MONSTER_WANDER_SPEED_FRAC, SOFT_LEASH } from "./constants";
import { slideMove, type WallGrid } from "./maze";
import type { Monster, MonsterType, SimPlayer, ZoneId } from "./types";

export function makeMonster(
  id: number,
  type: MonsterType,
  pos: Vec2,
  tick: number,
  rng: () => number,
  opts?: { scale?: { hp: number; dmg: number }; band?: number }
): Monster {
  const t = MINIONS[type];
  const hpMult = opts?.scale?.hp ?? 1;
  const dmgMult = opts?.scale?.dmg ?? 1;
  const maxHp = Math.max(1, Math.round(t.maxHp * hpMult));
  return {
    id,
    type,
    pos: { x: pos.x, y: pos.y },
    vel: { x: 0, y: 0 },
    hp: maxHp,
    maxHp,
    radius: t.radius,
    alive: true,
    contactDmg: Math.max(1, Math.round(t.contactDmg * dmgMult)),
    dmgMult,
    band: opts?.band,
    contactCdUntil: 0,
    lastFireAt: 0,
    wanderAngle: rng() * TAU,
    wanderUntil: 0,
    spawnTick: tick,
    dmgBy: new Array(MAX_PLAYERS).fill(0),
    behaviorPhase: rng() * TAU,
    chargeState: "idle",
    chargeUntil: 0,
    chargeAim: 0,
    telegraphUntil: 0
  };
}

/** Nearest alive, non-ghosted player in the same zone within maxRange (or null). */
export function nearestPlayer(players: SimPlayer[], zone: ZoneId, pos: Vec2, maxRange: number): SimPlayer | null {
  let best: SimPlayer | null = null;
  let bestD = maxRange;
  for (const p of players) {
    if (!p.connected || !p.alive || p.ghosted || p.zone !== zone) continue;
    const d = dist(p.pos, pos);
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return best;
}

/** Advance one monster by its behavior archetype. Pure (writes vel/pos/charge).
 *  `grid` (dungeon rooms only) makes minions SLIDE along walls instead of phasing
 *  through them — undefined in the realm/nexus = plain bounds-clamp, unchanged. */
export function stepMonster(
  m: Monster,
  target: SimPlayer | null,
  dt: number,
  world: { w: number; h: number },
  elapsed: number,
  rng: () => number,
  grid?: WallGrid | null
): void {
  if (!m.alive) return;
  const def = MINIONS[m.type];
  const base = def.speed;
  const aggroed = !!target && dist(target.pos, m.pos) <= SOFT_LEASH;

  let vx = 0;
  let vy = 0;

  if (m.chargeState === "dashing") {
    // a committed dash overrides everything until its timer ends
    const dashSpeed = base * (def.chargeSpeedMult ?? 2);
    vx = Math.cos(m.chargeAim) * dashSpeed;
    vy = Math.sin(m.chargeAim) * dashSpeed;
    if (elapsed >= m.chargeUntil) {
      m.chargeState = "idle";
      m.chargeUntil = elapsed + (def.chargeCooldownMs ?? 1500);
      m.telegraphUntil = 0;
    }
  } else if (aggroed && target) {
    const dx = target.pos.x - m.pos.x;
    const dy = target.pos.y - m.pos.y;
    const d = Math.hypot(dx, dy) || 1;
    const ux = dx / d;
    const uy = dy / d;

    switch (def.behavior) {
      case "swarm": {
        // weave toward the target so a pack fans instead of stacking
        const wobble = Math.sin(elapsed / 520 + m.behaviorPhase) * 0.6;
        const a = Math.atan2(uy, ux) + wobble;
        vx = Math.cos(a) * base;
        vy = Math.sin(a) * base;
        break;
      }
      case "kite": {
        const lo = def.kiteMin ?? 180;
        const hi = def.kiteMax ?? 300;
        if (d < lo) {
          // too close → back away
          vx = -ux * base;
          vy = -uy * base;
        } else if (d > hi) {
          // too far → close in
          vx = ux * base;
          vy = uy * base;
        } else {
          // in-band → strafe perpendicular (direction by id parity)
          const s = m.id % 2 === 0 ? 1 : -1;
          vx = -uy * base * s * 0.9;
          vy = ux * base * s * 0.9;
        }
        break;
      }
      case "orbit": {
        const orbitR = def.orbitR ?? 200;
        const s = m.id % 2 === 0 ? 1 : -1;
        // tangential (around) + radial correction toward the orbit ring
        const tx = -uy * s;
        const ty = ux * s;
        const err = clamp((d - orbitR) / orbitR, -1, 1); // >0 means outside ring
        const rx = ux * err;
        const ry = uy * err;
        let mx = tx + rx;
        let my = ty + ry;
        const ml = Math.hypot(mx, my) || 1;
        mx /= ml;
        my /= ml;
        vx = mx * base;
        vy = my * base;
        break;
      }
      case "charger": {
        if (m.chargeState === "telegraph") {
          // frozen wind-up; fire the dash when the timer elapses
          if (elapsed >= m.chargeUntil) {
            m.chargeState = "dashing";
            m.chargeUntil = elapsed + (def.chargeDashMs ?? 430);
          }
          vx = 0;
          vy = 0;
        } else {
          // idle: creep toward the player, and if lined up + off cooldown, wind up
          const range = def.chargeRange ?? 340;
          if (d <= range && elapsed >= m.chargeUntil) {
            m.chargeState = "telegraph";
            m.chargeAim = Math.atan2(dy, dx);
            m.chargeUntil = elapsed + (def.chargeWindupMs ?? 650);
            m.telegraphUntil = m.chargeUntil;
            vx = 0;
            vy = 0;
          } else {
            vx = ux * base * 0.7;
            vy = uy * base * 0.7;
          }
        }
        break;
      }
      case "chase":
      default: {
        vx = ux * base;
        vy = uy * base;
        break;
      }
    }
  } else {
    // not aggroed → reset any stuck charge wind-up, idle wander
    if (m.chargeState === "telegraph") {
      m.chargeState = "idle";
      m.telegraphUntil = 0;
    }
    if (elapsed >= m.wanderUntil) {
      m.wanderAngle = rng() * TAU;
      m.wanderUntil = elapsed + 1200 + rng() * 2200;
    }
    vx = Math.cos(m.wanderAngle) * base * MONSTER_WANDER_SPEED_FRAC;
    vy = Math.sin(m.wanderAngle) * base * MONSTER_WANDER_SPEED_FRAC;
  }

  m.vel.x = vx;
  m.vel.y = vy;
  const next = slideMove(grid ?? null, m.pos.x, m.pos.y, vx * dt, vy * dt, m.radius, world.w, world.h);
  m.pos.x = next.x;
  m.pos.y = next.y;
}

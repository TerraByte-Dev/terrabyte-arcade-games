/**
 * Gauntlet of the Mad Byte — the shared PATTERN VM (the danmaku keystone).
 *
 * ONE module, imported by BOTH the server and the client. This is the engineered
 * netcode split (see README + BP/04): the server never instantiates bullets. It
 * broadcasts one compact event per attack — { type, shotId, origin, aim, seed,
 * tick0, params } — and BOTH ends call unfoldPattern() to deterministically
 * produce the 200-400 live bullets locally. That is the entire reason a
 * 300-bullet screen fits ~10% of one core, and why the determinism here is
 * load-bearing: identical seed + integer ticks + same float-op order ⇒ identical
 * bullet positions on every screen. A drift would mean a bullet kills you on your
 * screen but not your friend's (invisible-bullet death) — the worst bug class in
 * a perma-death game. A golden-replay test (diff bullet positions at tick N
 * through server and client code) gates boss #2; the headless smoke check in
 * scripts/determinism-check.mjs is its seed.
 *
 * Ships 7 of the spec's 12 primitives (radialBurst, aimedShotgun, waveSweep,
 * rotatingSpokes, spiralArms, bulletWallWithGap, delayedBloom). The rest drop in
 * as one entry in PRIMITIVES each.
 *
 * HARD RULE enforced structurally: every emitted speed is clamped to
 * BULLET_MAX_SPEED (= PLAYER_RUN_SPEED). A mistuned boss def literally cannot
 * spawn a faster-than-dodgeable bullet — the cap lives here, not in the data.
 */

import type { Vec2 } from "./math";
import { TAU } from "./math";
import { BULLET_MAX_SPEED, TICK_DT } from "./constants";
import { seededRng } from "./rng";
import type { ShotEffect } from "./conditions";

export type PatternType =
  | "radialBurst"
  | "aimedShotgun"
  | "waveSweep"
  | "rotatingSpokes"
  | "spiralArms"
  | "bulletWallWithGap"
  | "delayedBloom";

/** The compact, broadcastable description of one attack volley. */
export interface PatternEvent {
  type: PatternType;
  /** Unique per volley (server-assigned). Part of the seed address. */
  shotId: number;
  /** Sim-space spawn point. */
  origin: Vec2;
  /** Aim angle (rad). Meaningful for aimed primitives; ignored by fixed ones. */
  aim: number;
  /** Run seed — identical on server + client, the determinism anchor. */
  seed: number;
  /** Integer sim tick the volley was fired. */
  tick0: number;
  /** Damage each bullet deals on self-hit (informational; server validates via shotId). */
  dmg: number;
  /** Primitive-specific knobs (count, speed, spread, arc, sweepTicks, jitter…). */
  params: Record<string, number>;
  /**
   * OPTIONAL status tag (armorBreak / bleed / slow / …). PURE PASSTHROUGH: no
   * primitive, unfoldPattern, or kinematic fn reads it, so bullet geometry is
   * byte-identical with or without it — the golden replay is unaffected. The
   * client uses it to COLOR the bullet; the server (room.ts/combat.ts) applies
   * the debuff on self-hit. The import above is type-only and erases at compile,
   * so patterns.js gains no runtime dependency on conditions.ts.
   */
  effect?: ShotEffect;
}

/** A single bullet's immutable launch description. Position is derived, not stored. */
export interface BulletSpec {
  /** Travel direction (rad). */
  angle: number;
  /** px/s — ALREADY clamped to BULLET_MAX_SPEED. */
  speed: number;
  /** Integer tick the bullet becomes live (>= event tick0). */
  birthTick: number;
  /** Collision + render radius (px). */
  radius: number;
  /**
   * OPTIONAL constant acceleration along `angle` (px/s²). Only set by primitives
   * whose event passes a non-zero `accel` param — existing specs OMIT it, so
   * `bulletPosition` (which reads `accel ?? 0`) is byte-identical for every bullet
   * the golden replay fires (none set accel). Lets shots speed up / curve their
   * pace for variety without a new primitive.
   */
  accel?: number;
  /**
   * OPTIONAL max age (ticks) before the bullet expires — a modular per-shot
   * lifetime (player feedback: "projectiles need lifetimes"). Only set by
   * primitives whose event passes a non-zero `life` param; existing specs OMIT
   * it, so `bulletAlive` (which reads `spec.lifetime ?? lifetimeTicks`) falls
   * back to the default ceiling and stays byte-identical for every bullet the
   * golden replay fires (none set life). A short lifetime turns a fast wide
   * burst into a small AoE "blast" that fades instead of flying into walls.
   */
  lifetime?: number;
}

/** Default bullet lifetime if it never leaves the arena (ticks). */
export const DEFAULT_BULLET_LIFETIME_TICKS = 600; // 10s at 60Hz

const DEFAULT_BULLET_RADIUS = 5;

function clampSpeed(s: number): number {
  return s > BULLET_MAX_SPEED ? BULLET_MAX_SPEED : s < 0 ? 0 : s;
}

// ---------------------------------------------------------------------------
// Primitives — each is a pure (event) -> BulletSpec[] function.
// ---------------------------------------------------------------------------

/** Evenly spaced ring of bullets; optional seeded angular jitter. */
function radialBurst(ev: PatternEvent): BulletSpec[] {
  const count = Math.max(1, Math.floor(ev.params.count ?? 12));
  const speed = clampSpeed(ev.params.speed ?? 160);
  const radius = ev.params.radius ?? DEFAULT_BULLET_RADIUS;
  const jitter = ev.params.jitter ?? 0;
  // `aimed` rotates the whole ring to face the current target (ev.aim is
  // server-computed toward the nearest player), so successive volleys differ —
  // player feedback: radial blasts should "aim toward a player position". Absent
  // in the golden schedule → phase collapses to `ev.params.phase ?? 0` (old value).
  const phase = (ev.params.aimed ? ev.aim : 0) + (ev.params.phase ?? 0);
  const accel = ev.params.accel ?? 0;
  const life = ev.params.life ?? 0;
  const speedJitter = ev.params.speedJitter ?? 0;
  const rng = seededRng(ev.seed, ev.shotId, 1);
  // Separate stream so speed jitter never perturbs the angular-jitter sequence.
  const sj = speedJitter ? seededRng(ev.seed, ev.shotId, 5) : null;
  const out: BulletSpec[] = [];
  for (let i = 0; i < count; i += 1) {
    const base = phase + (i / count) * TAU;
    const angle = base + (jitter ? (rng() - 0.5) * jitter : 0);
    const s = sj ? clampSpeed(speed - sj() * speedJitter) : speed;
    out.push({ angle, speed: s, birthTick: ev.tick0, radius, ...(accel ? { accel } : {}), ...(life ? { lifetime: life } : {}) });
  }
  return out;
}

/** A fan of bullets around the aim angle; small seeded speed jitter for life. */
function aimedShotgun(ev: PatternEvent): BulletSpec[] {
  const count = Math.max(1, Math.floor(ev.params.count ?? 5));
  const spread = ev.params.spread ?? 0.5; // total fan width (rad)
  const speed = clampSpeed(ev.params.speed ?? 200);
  const radius = ev.params.radius ?? DEFAULT_BULLET_RADIUS;
  const speedJitter = ev.params.speedJitter ?? 0;
  const life = ev.params.life ?? 0;
  const rng = seededRng(ev.seed, ev.shotId, 2);
  const out: BulletSpec[] = [];
  for (let i = 0; i < count; i += 1) {
    // Symmetric fan: i maps to [-0.5, 0.5] * spread. Single bullet → dead center.
    const t = count === 1 ? 0 : i / (count - 1) - 0.5;
    const angle = ev.aim + t * spread;
    const s = clampSpeed(speed - (speedJitter ? rng() * speedJitter : 0));
    out.push({ angle, speed: s, birthTick: ev.tick0, radius, ...(life ? { lifetime: life } : {}) });
  }
  return out;
}

/** A sweeping arc released over time — bullets stagger their birth ticks. */
function waveSweep(ev: PatternEvent): BulletSpec[] {
  const count = Math.max(1, Math.floor(ev.params.count ?? 16));
  const arc = ev.params.arc ?? TAU; // angular span swept
  const speed = clampSpeed(ev.params.speed ?? 150);
  const radius = ev.params.radius ?? DEFAULT_BULLET_RADIUS;
  const sweepTicks = Math.max(1, Math.floor(ev.params.sweepTicks ?? 60));
  const baseAngle = ev.params.baseAngle ?? ev.aim;
  const life = ev.params.life ?? 0;
  const out: BulletSpec[] = [];
  for (let i = 0; i < count; i += 1) {
    const t = count === 1 ? 0 : i / (count - 1);
    const angle = baseAngle + t * arc;
    const birthTick = ev.tick0 + Math.floor(t * sweepTicks);
    out.push({ angle, speed, birthTick, radius, ...(life ? { lifetime: life } : {}) });
  }
  return out;
}

/** N rotating spoke-arms; each arm is a line of bullets with staggered births. */
function rotatingSpokes(ev: PatternEvent): BulletSpec[] {
  const arms = Math.max(1, Math.floor(ev.params.arms ?? 5));
  const perArm = Math.max(1, Math.floor(ev.params.perArm ?? 6));
  const speed = clampSpeed(ev.params.speed ?? 150);
  const radius = ev.params.radius ?? DEFAULT_BULLET_RADIUS;
  const spin = ev.params.spin ?? 0.12; // rad of rotation between successive births
  const gapTicks = Math.max(1, Math.floor(ev.params.gapTicks ?? 3));
  const phase = ev.params.phase ?? 0;
  const life = ev.params.life ?? 0;
  const out: BulletSpec[] = [];
  for (let a = 0; a < arms; a += 1) {
    const armBase = phase + (a / arms) * TAU;
    for (let j = 0; j < perArm; j += 1) {
      out.push({
        angle: armBase + j * spin,
        speed,
        birthTick: ev.tick0 + j * gapTicks,
        radius,
        ...(life ? { lifetime: life } : {})
      });
    }
  }
  return out;
}

/** A continuous spiral: bullets released one-per-few-ticks at a turning angle. */
function spiralArms(ev: PatternEvent): BulletSpec[] {
  const count = Math.max(1, Math.floor(ev.params.count ?? 48));
  const speed = clampSpeed(ev.params.speed ?? 140);
  const radius = ev.params.radius ?? DEFAULT_BULLET_RADIUS;
  const turn = ev.params.turn ?? 0.4; // rad per emission
  const gapTicks = Math.max(1, Math.floor(ev.params.gapTicks ?? 2));
  const arms = Math.max(1, Math.floor(ev.params.arms ?? 2));
  const phase = ev.params.phase ?? 0;
  const accel = ev.params.accel ?? 0;
  const life = ev.params.life ?? 0;
  const out: BulletSpec[] = [];
  for (let i = 0; i < count; i += 1) {
    for (let a = 0; a < arms; a += 1) {
      out.push({
        angle: phase + i * turn + (a / arms) * TAU,
        speed,
        birthTick: ev.tick0 + i * gapTicks,
        radius,
        ...(accel ? { accel } : {}),
        ...(life ? { lifetime: life } : {})
      });
    }
  }
  return out;
}

/** A wall of bullets fired in the aim direction, with a threadable gap. */
function bulletWallWithGap(ev: PatternEvent): BulletSpec[] {
  const count = Math.max(2, Math.floor(ev.params.count ?? 18));
  const spread = ev.params.spread ?? Math.PI * 0.9; // angular width of the wall
  const speed = clampSpeed(ev.params.speed ?? 150);
  const radius = ev.params.radius ?? DEFAULT_BULLET_RADIUS;
  const gapStart = Math.floor(ev.params.gapStart ?? Math.floor(count * 0.4));
  const gapWidth = Math.max(1, Math.floor(ev.params.gapWidth ?? 3));
  const accel = ev.params.accel ?? 0;
  const life = ev.params.life ?? 0;
  const speedJitter = ev.params.speedJitter ?? 0;
  const sj = speedJitter ? seededRng(ev.seed, ev.shotId, 6) : null;
  const out: BulletSpec[] = [];
  for (let i = 0; i < count; i += 1) {
    if (i >= gapStart && i < gapStart + gapWidth) {
      continue; // the gap to thread
    }
    const t = i / (count - 1) - 0.5;
    const s = sj ? clampSpeed(speed - sj() * speedJitter) : speed;
    out.push({ angle: ev.aim + t * spread, speed: s, birthTick: ev.tick0, radius, ...(accel ? { accel } : {}), ...(life ? { lifetime: life } : {}) });
  }
  return out;
}

/** Bullets that appear at the origin, hold, then bloom outward together. */
function delayedBloom(ev: PatternEvent): BulletSpec[] {
  const count = Math.max(1, Math.floor(ev.params.count ?? 20));
  const speed = clampSpeed(ev.params.speed ?? 170);
  const radius = ev.params.radius ?? DEFAULT_BULLET_RADIUS;
  const delayTicks = Math.max(0, Math.floor(ev.params.delayTicks ?? 36));
  const phase = ev.params.phase ?? 0;
  const accel = ev.params.accel ?? 0;
  const life = ev.params.life ?? 0;
  const speedJitter = ev.params.speedJitter ?? 0;
  const sj = speedJitter ? seededRng(ev.seed, ev.shotId, 7) : null;
  const out: BulletSpec[] = [];
  for (let i = 0; i < count; i += 1) {
    const s = sj ? clampSpeed(speed - sj() * speedJitter) : speed;
    out.push({
      angle: phase + (i / count) * TAU,
      speed: s,
      birthTick: ev.tick0 + delayTicks,
      radius,
      ...(accel ? { accel } : {}),
      ...(life ? { lifetime: life } : {})
    });
  }
  return out;
}

const PRIMITIVES: Record<PatternType, (ev: PatternEvent) => BulletSpec[]> = {
  radialBurst,
  aimedShotgun,
  waveSweep,
  rotatingSpokes,
  spiralArms,
  bulletWallWithGap,
  delayedBloom
};

/** The one entry point both ends call. Deterministic for a given event. */
export function unfoldPattern(ev: PatternEvent): BulletSpec[] {
  const fn = PRIMITIVES[ev.type];
  if (!fn) {
    return [];
  }
  return fn(ev);
}

// ---------------------------------------------------------------------------
// Bullet kinematics — straight-line, derived from integer tick deltas.
// ---------------------------------------------------------------------------

/** Position of a bullet at an integer tick. Before birth it sits at the origin. */
export function bulletPosition(spec: BulletSpec, origin: Vec2, tick: number): Vec2 {
  const age = tick - spec.birthTick;
  if (age <= 0) {
    return { x: origin.x, y: origin.y };
  }
  const t = age * TICK_DT;
  // travel = v0·t + ½·a·t² — with accel omitted/0 this is exactly the old linear
  // `speed·t`, so every existing bullet's position is byte-identical (golden-safe).
  const travel = spec.speed * t + 0.5 * (spec.accel ?? 0) * t * t;
  return {
    x: origin.x + Math.cos(spec.angle) * travel,
    y: origin.y + Math.sin(spec.angle) * travel
  };
}

/** Live = born, not expired, and still within a small margin of the arena. */
export function bulletAlive(
  spec: BulletSpec,
  origin: Vec2,
  tick: number,
  arenaW: number,
  arenaH: number,
  lifetimeTicks = DEFAULT_BULLET_LIFETIME_TICKS,
  margin = 24
): boolean {
  const age = tick - spec.birthTick;
  // A per-bullet `lifetime` (modular shot life) overrides the caller default.
  // Absent on every existing spec → the default ceiling → golden-byte-identical.
  if (age < 0 || age > (spec.lifetime ?? lifetimeTicks)) {
    return false;
  }
  const p = bulletPosition(spec, origin, tick);
  return p.x >= -margin && p.x <= arenaW + margin && p.y >= -margin && p.y <= arenaH + margin;
}

// ---------------------------------------------------------------------------
// Dummy turret — a deterministic firing schedule for the demo + smoke test.
// ---------------------------------------------------------------------------

/**
 * Deterministic schedule: which volleys a stationary demo turret fires in the
 * half-open integer tick range [fromTick, toTick). Pure — given the same seed,
 * origin, and range it always returns the same events on server and client,
 * which is exactly what the headless determinism check exercises.
 */
export function dummyTurretEvents(
  fromTick: number,
  toTick: number,
  seed: number,
  origin: Vec2,
  aimAt?: Vec2
): PatternEvent[] {
  const events: PatternEvent[] = [];
  const CADENCE = 24; // a volley every 24 ticks (~0.4s)
  const start = Math.ceil(fromTick / CADENCE) * CADENCE;
  for (let tick = start; tick < toTick; tick += CADENCE) {
    const shotId = tick; // unique + deterministic
    const which = Math.floor(tick / CADENCE) % 3;
    const aim = aimAt ? Math.atan2(aimAt.y - origin.y, aimAt.x - origin.x) : Math.PI / 2;
    if (which === 0) {
      events.push({
        type: "radialBurst",
        shotId,
        origin,
        aim,
        seed,
        tick0: tick,
        dmg: 10,
        params: { count: 24, speed: 150, jitter: 0.05 }
      });
    } else if (which === 1) {
      events.push({
        type: "aimedShotgun",
        shotId,
        origin,
        aim,
        seed,
        tick0: tick,
        dmg: 10,
        params: { count: 7, spread: 0.7, speed: 210, speedJitter: 30 }
      });
    } else {
      events.push({
        type: "waveSweep",
        shotId,
        origin,
        aim,
        seed,
        tick0: tick,
        dmg: 10,
        params: { count: 28, arc: TAU, speed: 140, sweepTicks: 22 }
      });
    }
  }
  return events;
}

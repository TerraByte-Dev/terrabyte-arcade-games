/**
 * Tennis ball physics — pure, headless, unit-testable. A 3D-ish projectile on a
 * top-down court: (x,y) on the plane, z = height. Gravity arcs it, topspin dives
 * it / backspin floats it, sidespin curves it laterally, and it bounces with
 * restitution + spin-dependent skid. The sim sub-steps it and reacts to the two
 * events that decide points: crossing the NET plane (y=0) and BOUNCING (z→0).
 */

import {
  AIR_DRAG,
  BOUNCE_FRICTION,
  BOUNCE_REST,
  GRAVITY,
  MIN_LOFT,
  SIDE_CURVE,
  SPIN_SKID,
  TOPSPIN_DIP
} from "./constants";

export interface BallState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** Topspin (+) dives & skids forward; backspin (−) floats & checks up. */
  spinTop: number;
  /** Sidespin curves the flight laterally (+x ↔ −x). */
  spinSide: number;
}

export interface BallEvents {
  /** The ball crossed the net plane (y=0) this advance; netZ is its height there. */
  crossedNet: boolean;
  netZ: number;
  netX: number;
  /** The ball bounced (z hit 0 going down); bounceX/Y is where. */
  bounced: boolean;
  bounceX: number;
  bounceY: number;
}

/**
 * Launch a hit so the ball lands AT `target` (x,y): direction toward the target,
 * `speed` the horizontal pace, and the vertical velocity solved so z=0 exactly at
 * the target — UNLESS the natural loft is too flat (clamped to MIN_LOFT), in which
 * case a too-fast ball sails a touch long (the "too much pace → out" risk). Spin is
 * carried into flight. Pure: returns a fresh BallState.
 */
export function launchBall(
  start: { x: number; y: number; z: number },
  target: { x: number; y: number },
  speed: number,
  spinTop: number,
  spinSide: number
): BallState {
  const dx = target.x - start.x;
  const dy = target.y - start.y;
  const d = Math.max(0.5, Math.hypot(dx, dy));
  const ux = dx / d;
  const uy = dy / d;
  const T = d / Math.max(1, speed);
  // z(T) = z0 + vz·T − ½g·T² = 0  →  vz = ½g·T − z0/T
  const vz = Math.max(MIN_LOFT, 0.5 * GRAVITY * T - start.z / T);
  return {
    x: start.x,
    y: start.y,
    z: start.z,
    vx: ux * speed,
    vy: uy * speed,
    vz,
    spinTop,
    spinSide
  };
}

/**
 * Advance the ball by dtMs (mutating it). Sub-steps at a high rate so the net
 * crossing + bounce are caught precisely; reports the FIRST of each per call (the
 * sim reacts before the next frame). On a bounce, the integration stops for the
 * remainder of the frame so the sim can resolve the point if needed.
 */
export function advanceBall(b: BallState, dtMs: number): BallEvents {
  const ev: BallEvents = { crossedNet: false, netZ: 0, netX: 0, bounced: false, bounceX: 0, bounceY: 0 };
  let remaining = dtMs / 1000;
  const STEP = 1 / 240;
  while (remaining > 1e-6) {
    const dt = Math.min(STEP, remaining);
    remaining -= dt;
    const prevY = b.y;
    const prevZ = b.z;

    // accelerations
    b.vz -= GRAVITY * dt;
    b.vz -= b.spinTop * TOPSPIN_DIP * dt; // topspin dives, backspin floats
    b.vx += b.spinSide * SIDE_CURVE * dt; // sidespin curve
    const drag = 1 - AIR_DRAG * dt;
    b.vx *= drag;
    b.vy *= drag;

    // integrate
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.z += b.vz * dt;

    // net crossing (first one only)
    if (!ev.crossedNet && ((prevY < 0 && b.y >= 0) || (prevY > 0 && b.y <= 0))) {
      const span = b.y - prevY;
      const t = Math.abs(span) < 1e-9 ? 0 : (0 - prevY) / span;
      ev.crossedNet = true;
      ev.netZ = prevZ + (b.z - prevZ) * t;
      ev.netX = b.x - b.vx * dt * (1 - t);
    }

    // bounce
    if (b.z <= 0 && b.vz < 0) {
      ev.bounced = true;
      ev.bounceX = b.x;
      ev.bounceY = b.y;
      b.z = 0;
      b.vz = -b.vz * BOUNCE_REST;
      const skid = 1 + b.spinTop * SPIN_SKID; // topspin skids forward, backspin checks
      b.vx *= BOUNCE_FRICTION * skid;
      b.vy *= BOUNCE_FRICTION * skid;
      b.spinTop *= 0.5;
      b.spinSide *= 0.5;
      break; // let the sim react to the bounce before integrating further
    }
  }
  return ev;
}

/** Predict where the live ball will next hit the ground (the "read" reticle + AI
 *  target), or null if it won't within maxMs. Forward roll on a COPY. */
export function predictBounce(b: BallState, maxMs = 2500): { x: number; y: number } | null {
  let x = b.x;
  let y = b.y;
  let z = b.z;
  let vx = b.vx;
  let vy = b.vy;
  let vz = b.vz;
  const dt = 1 / 120;
  for (let t = 0; t < maxMs / 1000; t += dt) {
    const prevZ = z;
    vz -= GRAVITY * dt;
    x += vx * dt;
    y += vy * dt;
    z += vz * dt;
    if (z <= 0 && prevZ > 0) return { x, y };
  }
  return null;
}

/** Predict the ball's HEIGHT (z) where it will next cross the net plane (y=0), or
 *  null if it won't cross within maxMs (already past the net, or won't reach it). A
 *  forward roll on a COPY (no spin curve — good enough for the net-clearance read).
 *  Lets the client warn whether a shot clears NET_HEIGHT before it gets there (#28). */
export function predictNetCrossing(b: BallState, maxMs = 2500): number | null {
  let y = b.y;
  let z = b.z;
  let vz = b.vz;
  const dt = 1 / 120;
  for (let t = 0; t < maxMs / 1000; t += dt) {
    const prevY = y;
    const prevZ = z;
    vz -= GRAVITY * dt;
    y += b.vy * dt;
    z += vz * dt;
    if ((prevY < 0 && y >= 0) || (prevY > 0 && y <= 0)) {
      const span = y - prevY;
      const f = Math.abs(span) < 1e-9 ? 0 : (0 - prevY) / span;
      return prevZ + (z - prevZ) * f;
    }
    if (z <= 0) return null; // bounced before reaching the net
  }
  return null;
}

/** Predict where the ball will first cross a given y (or return null if it never
 *  does in a reasonable time) — used by movement/AI to anticipate the bounce/intercept.
 *  A lightweight forward roll on a COPY (no spin curve, good enough for positioning). */
export function predictX(b: BallState, atY: number, maxMs = 2500): number | null {
  let x = b.x;
  let y = b.y;
  let z = b.z;
  let vx = b.vx;
  let vy = b.vy;
  let vz = b.vz;
  const dt = 1 / 120;
  for (let t = 0; t < maxMs / 1000; t += dt) {
    const prevY = y;
    vz -= GRAVITY * dt;
    x += vx * dt;
    y += vy * dt;
    z += vz * dt;
    if (z <= 0 && vz < 0) {
      z = 0;
      vz = -vz * BOUNCE_REST;
      vx *= BOUNCE_FRICTION;
      vy *= BOUNCE_FRICTION;
    }
    if ((prevY < atY && y >= atY) || (prevY > atY && y <= atY)) return x;
  }
  return null;
}

/**
 * Platform Byte Racing — the per-tick movement model (THE feel).
 *
 * One pure function, stepPlayer(state, input), advances exactly one fixed tick.
 * Deterministic (no trig, no RNG, fixed DT) so the server, the client, and the
 * golden-replay harness all produce byte-identical motion.
 *
 * Order of operations is fixed and load-bearing for determinism — don't reorder
 * without re-blessing the golden replay.
 */

import type { InputState, Player, SimState } from "./types";
import { Tile } from "./types";
import { tileAt } from "./level";
import { moveAndCollide } from "./collision";
import { hazardClock, crusherHeadDepth } from "./hazards";
import {
  DT,
  BODY_H,
  TILE,
  deriveMovement,
  GRAVITY_RISE,
  GRAVITY_FALL,
  MAX_FALL,
  JUMP_CUT,
  TURN_MULT,
  AIR_CONTROL,
  AIR_FRIC_MULT,
  ICE_ACC_MULT,
  ICE_FRIC_MULT,
  COYOTE_TICKS,
  JUMP_BUFFER_TICKS,
  AIR_JUMPS,
  DOUBLE_JUMP_MULT,
  CHARGE_TICKS,
  SUPERJUMP_VEL_MAX,
  SUPERJUMP_VEL_MIN_MULT,
  CHARGE_ROOT_FRIC,
  FLOW_FILL,
  FLOW_FILL_SPEED_FRAC,
  FLOW_DRAIN_IDLE,
  FLOW_DRAIN_ACTIVE,
  FLOW_TOP_MULT,
  FLOW_PUSH,
  FLOW_ACTIVATE_MIN,
  FLOW_COOLDOWN_TICKS,
  DASH_IMPULSE,
  DASH_MIN_SPEED,
  DASH_TICKS,
  DASH_GRAVITY_MULT,
  WALL_SLIDE_SPEED,
  WALLJUMP_X,
  WALLJUMP_Y,
  SLIDE_ENTER_SPEED,
  SLIDE_EXIT_SPEED,
  SLIDE_FRIC_MULT,
  SLIDE_BOOST,
  PAD_IMPULSE,
  OVERSPEED_DRAG
} from "./constants";

function sgn(x: number): number {
  return x > 0 ? 1 : x < 0 ? -1 : 0;
}
function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}
/** Move v toward target by at most `step`. */
function approach(v: number, target: number, step: number): number {
  return v + clamp(target - v, -step, step);
}

/** Reset to the last checkpoint (or spawn). Shared by the kill-floor fall and a
 * lethal-trap death so both produce byte-identical state — a death costs time,
 * never elimination (DESIGN §2/§7). AIR_JUMPS is the per-build refresh. */
function respawnAtCheckpoint(p: Player): void {
  p.x = p.lastCpX;
  p.y = p.lastCpY;
  p.vx = 0;
  p.vy = 0;
  p.flow = 0;
  p.charging = false;
  p.sliding = false;
  p.dashTimer = 0;
  p.canDash = true;
  p.airJumps = AIR_JUMPS;
  p.flowCooldown = 0;
}

export function stepPlayer(state: SimState, input: InputState): void {
  const p = state.player;
  const level = state.level;
  const d = deriveMovement(state.stats);
  const ev = state.events;

  const jumpPressed = input.up && !p.prevUp;
  const dashPressed = input.dash && !p.prevDash;

  const inDir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
  if (inDir !== 0) p.facing = inDir as -1 | 1;

  // ---- timers ----
  if (!p.grounded && p.coyote > 0) p.coyote -= 1;
  if (jumpPressed) p.jumpBuffer = JUMP_BUFFER_TICKS;
  else if (p.jumpBuffer > 0) p.jumpBuffer -= 1;
  if (p.flowCooldown > 0) p.flowCooldown -= 1;

  // ---- ground material under the feet ----
  const footRow = Math.floor((p.y + p.h + 1) / TILE);
  const midCol = Math.floor((p.x + p.w / 2) / TILE);
  const onIce = tileAt(level, midCol, footRow) === Tile.Ice;

  // ---- slide enter/exit (STEP 1: low-friction momentum coast; hitbox-shrink lands in STEP 7) ----
  if (!p.sliding && p.grounded && input.down && Math.abs(p.vx) > SLIDE_ENTER_SPEED && !p.charging) {
    p.sliding = true;
    p.vx *= SLIDE_BOOST;
    ev.push("slide");
  } else if (p.sliding && (!input.down || !p.grounded || Math.abs(p.vx) < SLIDE_EXIT_SPEED)) {
    p.sliding = false;
  }

  // ---- charged super-jump state machine ----
  let launched = false;
  if (!p.charging && p.grounded && input.down && Math.abs(p.vx) < 40 && !p.sliding) {
    p.charging = true;
    p.charge = 0;
  }
  if (p.charging) {
    const release = !input.down || !p.grounded;
    if (release) {
      const base = d.jumpVel * SUPERJUMP_VEL_MIN_MULT;
      const v = base + (SUPERJUMP_VEL_MAX - base) * p.charge;
      p.vy = -v;
      p.grounded = false;
      p.charging = false;
      p.coyote = 0;
      p.jumpBuffer = 0;
      p.charge = 0;
      launched = true;
      ev.push("superjump");
    } else {
      p.charge = Math.min(1, p.charge + 1 / CHARGE_TICKS);
    }
  }

  // ---- FLOW gate (owner feedback: no spam) ----
  // A surge can only START at meter ≥ FLOW_ACTIVATE_MIN and only when not on
  // cooldown; once running it sustains while held until released or emptied.
  const flowSpending = p.flowActive
    ? input.flow && p.flow > 0 && !p.charging
    : input.flow && p.flow >= FLOW_ACTIVATE_MIN && p.flowCooldown === 0 && !p.charging;

  // ---- effective top speed (FLOW raises the cap) ----
  let top = d.runTop;
  if (flowSpending) top *= FLOW_TOP_MULT;

  // ---- horizontal: Acceleration-as-friction ----
  let acc = d.groundAcc;
  let fric = d.groundFric;
  if (!p.grounded) {
    acc *= AIR_CONTROL;
    fric *= AIR_FRIC_MULT;
  } else if (onIce) {
    acc *= ICE_ACC_MULT;
    fric *= ICE_FRIC_MULT;
  }
  if (p.sliding) fric *= SLIDE_FRIC_MULT;

  if (p.charging) {
    // rooted while charging
    p.vx = approach(p.vx, 0, CHARGE_ROOT_FRIC * DT);
  } else if (p.sliding) {
    // coast — only friction bleeds the carried momentum
    p.vx = approach(p.vx, 0, fric * DT);
    if (flowSpending) p.vx = approach(p.vx, inDir !== 0 ? inDir * top : p.facing * top, FLOW_PUSH * DT);
  } else if (inDir !== 0) {
    const target = inDir * top;
    const sameDir = sgn(p.vx) === inDir;
    if (!(sameDir && Math.abs(p.vx) > top)) {
      // accelerate toward top; turn-assist when reversing (snappy builds turn hard)
      let a = acc;
      if (sgn(p.vx) !== 0 && sgn(p.vx) !== inDir) a *= TURN_MULT;
      p.vx = approach(p.vx, target, a * DT);
    }
    // FLOW surge: an extra push toward the raised cap (overspeed bleeds off later)
    if (flowSpending) p.vx = approach(p.vx, target, FLOW_PUSH * DT);
  } else {
    // no input — friction toward 0 (low Accel = long skid = the slidey feel)
    p.vx = approach(p.vx, 0, fric * DT);
  }

  // ---- jump / wall-jump (skip if a super-jump launched this tick) ----
  if (!launched && p.jumpBuffer > 0 && !p.charging) {
    if (p.grounded || p.coyote > 0) {
      p.vy = -d.jumpVel;
      p.grounded = false;
      p.coyote = 0;
      p.jumpBuffer = 0;
      p.cutDone = false;
      p.sliding = false;
      ev.push("jump");
    } else if (p.onWall !== 0) {
      p.vy = -WALLJUMP_Y;
      p.vx = -p.onWall * WALLJUMP_X;
      p.facing = (-p.onWall) as -1 | 1;
      p.canDash = true;
      p.jumpBuffer = 0;
      p.cutDone = false;
      ev.push("walljump");
    } else if (p.airJumps > 0) {
      // double jump: a clean upward burst (cancels any fall) — independent of
      // the air-dash; refreshes only on ground/wall contact.
      p.vy = -d.jumpVel * DOUBLE_JUMP_MULT;
      p.airJumps -= 1;
      p.jumpBuffer = 0;
      p.cutDone = false;
      ev.push("doublejump");
    }
  }

  // ---- variable jump height (release-to-shorten) ----
  if (!input.up && !p.cutDone && p.vy < 0) {
    p.vy *= JUMP_CUT;
    p.cutDone = true;
  }

  // ---- mid-air dash (additive burst with a guaranteed floor — STACK-consistent) ----
  if (dashPressed && p.canDash && !p.charging) {
    let dxDir = inDir;
    let dyDir = (input.down ? 1 : 0) - (input.up ? 1 : 0);
    if (dxDir === 0 && dyDir === 0) dxDir = p.facing;
    const diag = dxDir !== 0 && dyDir !== 0;
    const k = diag ? 0.7071 : 1;
    const ux = dxDir * k;
    const uy = dyDir * k;
    const proj = p.vx * ux + p.vy * uy; // current speed along the dash axis
    const targetSpeed = Math.max(proj + DASH_IMPULSE, DASH_MIN_SPEED);
    const add = targetSpeed - proj;
    p.vx += ux * add;
    p.vy += uy * add;
    p.dashTimer = DASH_TICKS;
    p.canDash = false;
    ev.push("dash");
  }

  // ---- FLOW meter ----
  const wasFlowActive = p.flowActive;
  p.flowActive = flowSpending;
  if (p.flowActive) {
    p.flow = Math.max(0, p.flow - FLOW_DRAIN_ACTIVE * DT);
    if (!wasFlowActive) ev.push("flow");
  } else {
    // a surge that just ended (released or emptied) arms the 1.5s lockout
    if (wasFlowActive) p.flowCooldown = FLOW_COOLDOWN_TICKS;
    if (Math.abs(p.vx) > d.runTop * FLOW_FILL_SPEED_FRAC && !p.charging) {
      p.flow = Math.min(1, p.flow + FLOW_FILL * DT);
    } else {
      p.flow = Math.max(0, p.flow - FLOW_DRAIN_IDLE * DT);
    }
  }

  // ---- gravity ----
  if (p.dashTimer > 0) p.dashTimer -= 1;
  let g = p.vy < 0 ? GRAVITY_RISE : GRAVITY_FALL;
  if (p.dashTimer > 0) g *= DASH_GRAVITY_MULT;
  p.vy += g * DT;
  if (p.vy > MAX_FALL) p.vy = MAX_FALL;

  // wall-slide: holding into a wall while falling clamps your descent
  const intoWall = (p.onWall === -1 && input.left) || (p.onWall === 1 && input.right);
  if (!p.grounded && p.onWall !== 0 && intoWall && p.vy > WALL_SLIDE_SPEED) {
    p.vy = WALL_SLIDE_SPEED;
  }

  // ---- overspeed soft cap (the STACK guardrail): bleed only the part above top ----
  if (p.dashTimer === 0) {
    const sp = Math.abs(p.vx);
    if (sp > top) {
      const dec = Math.min(sp - top, OVERSPEED_DRAG * DT);
      p.vx -= sgn(p.vx) * dec;
    }
  }

  // ---- integrate with swept collision ----
  const wasGrounded = p.grounded;
  const contacts = moveAndCollide(p, p.vx * DT, p.vy * DT, level);

  // ---- tile interactions at the resolved position ----
  const clock = hazardClock(state.tick);
  let killed = false;
  const colMin = Math.floor(p.x / TILE);
  const colMax = Math.floor((p.x + p.w - 1e-4) / TILE);
  const rowMin = Math.floor(p.y / TILE);
  const rowMax = Math.floor((p.y + p.h - 1e-4) / TILE);
  for (let row = rowMin; row <= rowMax; row++) {
    for (let col = colMin; col <= colMax; col++) {
      const t = tileAt(level, col, row);
      if (t === Tile.Spike || t === Tile.Saw) {
        killed = true; // static lethal traps: always deadly on contact
      } else if (t === Tile.Laser && clock.laser === 2) {
        killed = true; // strobing beam: lethal only while ON
      } else if (t === Tile.Checkpoint) {
        const cx = col * TILE + (TILE - p.w) / 2;
        const cy = (row + 1) * TILE - BODY_H;
        if (p.lastCpX !== cx || p.lastCpY !== cy) {
          p.lastCpX = cx;
          p.lastCpY = cy;
          ev.push("checkpoint");
        }
      } else if (t === Tile.Finish && !p.finished) {
        p.finished = true;
        p.finishTick = state.tick;
        ev.push("finish");
      } else if (t === Tile.Pad && p.vy > -PAD_IMPULSE * 0.8) {
        // additive upward launch: cancel descent then add the pad impulse (stacks
        // with any rising velocity you arrive with)
        p.vy = Math.min(p.vy, 0) - PAD_IMPULSE;
        p.canDash = true;
        ev.push("pad");
      }
    }
  }

  // ---- crusher / Thwomp: lethal across the cells its head has slammed through ----
  if (!killed && clock.crusher !== 0) {
    for (const cr of level.crushers) {
      if (cr.col < colMin || cr.col > colMax) continue; // body must overlap the shaft column
      const reached = Math.floor(crusherHeadDepth(state.tick, cr.depth) + 1e-6);
      if (reached <= 0) continue;
      const top = cr.topRow + 1;
      const bot = cr.topRow + reached;
      if (rowMax >= top && rowMin <= bot) {
        killed = true;
        break;
      }
    }
  }

  // ---- lethal-trap death: respawn at the last checkpoint (death = time, not a life) ----
  if (killed && !p.finished) {
    respawnAtCheckpoint(p);
    ev.push("death");
  }

  // ---- kill-floor: a fall costs time, not a life ----
  if (p.y > level.killY) {
    respawnAtCheckpoint(p);
    ev.push("respawn");
  }

  // ---- post-move contact state ----
  p.grounded = contacts.grounded;
  if (!p.grounded) {
    p.onWall = contacts.rightWall ? 1 : contacts.leftWall ? -1 : 0;
  } else {
    p.onWall = 0;
  }
  if (p.grounded) {
    p.coyote = COYOTE_TICKS;
    p.canDash = true;
    p.airJumps = AIR_JUMPS;
    p.charge = p.charging ? p.charge : 0;
  }
  if (p.onWall !== 0) {
    p.canDash = true;
    p.airJumps = AIR_JUMPS;
  }
  if (p.grounded && !wasGrounded) ev.push("land");

  // ---- input edge bookkeeping ----
  p.prevUp = input.up;
  p.prevDash = input.dash;
  p.jumpHeld = input.up;
}

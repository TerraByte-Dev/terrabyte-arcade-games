/**
 * Billiards (8-Ball Pool) — a pure, deterministic, server-authoritative reducer
 * (a Byte Casino GameModule). EXACTLY 2 seats, head-to-head. A player aims
 * (angle + power, optional spin); the room calls the PURE `shoot(g, params)`
 * which simulates the WHOLE shot to rest server-side and returns the new resting
 * state PLUS a frame log the client replays. This keeps the game on the discrete
 * reducer seam — no continuous sim crosses the wire.
 *
 * DETERMINISM is a hard contract: the simulator uses NO Date.now() / Math.random().
 * Any tie-break randomness (e.g. ball-in-hand auto-spot) is seeded from game state.
 * The same (state, params) ALWAYS produces a byte-identical resting state — the
 * tests assert this across two runs.
 *
 * The room (billiards-table.js) drives seating, the READY countdown, the ante/pot
 * bankroll and per-viewer broadcast; this module owns only the rules, the physics,
 * the 8-ball ruleset and the redacted (well, fully public — pool is open info) view.
 *
 * PLAYFIELD (canonical units, documented): a 800 x 400 table. The OUTER rect is
 * the slate; the CUSHION (playable) rect is inset by RAIL on every side. Balls
 * have radius BALL_R. Six pockets: 4 corners + 2 side. Origin top-left, +x right,
 * +y down. The UI scales this rect to its canvas.
 */

export const PHASES = Object.freeze({ LOBBY: "lobby", PLAYING: "playing", GAME_OVER: "gameover" });

// --- table geometry (canonical units) --------------------------------------
export const TABLE_W = 800;
export const TABLE_H = 400;
export const RAIL = 24; // cushion inset from the slate edge on all sides
export const BALL_R = 10; // ball radius
export const POCKET_R = 19; // capture radius (a ball center inside → potted)

// playable cushion rectangle (ball CENTERS are clamped to this inset by BALL_R)
export const CUSH = Object.freeze({
  left: RAIL,
  top: RAIL,
  right: TABLE_W - RAIL,
  bottom: TABLE_H - RAIL,
});

// six pocket centers: 4 corners + 2 sides (on the long rails' midpoints)
export const POCKETS = Object.freeze([
  { x: RAIL, y: RAIL }, // top-left
  { x: TABLE_W / 2, y: RAIL - 4 }, // top-mid (nudged into the rail)
  { x: TABLE_W - RAIL, y: RAIL }, // top-right
  { x: RAIL, y: TABLE_H - RAIL }, // bottom-left
  { x: TABLE_W / 2, y: TABLE_H - RAIL + 4 }, // bottom-mid
  { x: TABLE_W - RAIL, y: TABLE_H - RAIL }, // bottom-right
]);

// --- physics constants (deterministic; tune-able, all integers/clean floats) -
const DT = 1 / 240; // sub-step (small → no tunneling at max power)
const STEPS_PER_FRAME = 4; // sub-steps folded into ONE replay frame (60fps-ish replay)
const MAX_FRAMES = 4000; // hard cap so a shot always terminates (safety)
const FRICTION = 2.1; // exponential velocity decay per second (rolling resistance)
const REST_SPEED = 6.0; // below this speed a ball is snapped to rest (crisp stop)
const CUSHION_RESTITUTION = 0.9; // energy kept on a rail bounce
const BALL_RESTITUTION = 0.96; // energy kept on a ball-ball hit
const FOLLOW_DRAW_MAG = 0.6; // vertical-spin (follow/draw) impulse scale at first object-ball contact
export const MAX_POWER = 2400; // cue speed at power=1 (units/s)
export const MIN_POWER = 170; // cue speed at power>0 floor (a tap still moves)

// --- ball identity ----------------------------------------------------------
// ids: 0 = cue, 1-7 solids, 8 = eight, 9-15 stripes.
export const CUE_ID = 0;
export const EIGHT_ID = 8;
export function groupOf(id) {
  if (id === CUE_ID) return "cue";
  if (id === EIGHT_ID) return "eight";
  return id < EIGHT_ID ? "solid" : "stripe";
}

export function defaultRules() {
  return { maxSeats: 2, ante: 100 };
}

// --- deterministic rack -----------------------------------------------------
// A standard 8-ball triangle racked at the foot spot. The cue starts on the head
// spot. Layout is FIXED (deterministic) — the 8 in the center of the 3rd row,
// corners are one solid + one stripe, the rest filled in a canonical order.
const FOOT_X = TABLE_W * 0.72; // apex of the rack
const HEAD_X = TABLE_W * 0.26; // cue ball break position
const MID_Y = TABLE_H / 2;
const RACK_GAP = BALL_R * 2 + 0.5; // touching-ball spacing (a hair of slack)

function rackPositions() {
  // a fixed, valid 8-ball rack order by ROW (apex → back). 8 is row3 center.
  // Each row is offset by the triangle geometry. Order chosen to be deterministic
  // and legal (corners differ in group, 8 in the belly).
  const rows = [
    [1], // apex
    [9, 2], // row 2
    [3, 8, 10], // row 3 (8 in the center)
    [11, 4, 12, 5], // row 4
    [6, 13, 7, 14, 15], // row 5 (back), corners 6 (solid) & 15 (stripe)
  ];
  const dx = RACK_GAP * Math.cos(Math.PI / 6); // horizontal row spacing
  const dy = RACK_GAP; // vertical ball spacing within a row
  const pos = {};
  rows.forEach((row, r) => {
    const x = FOOT_X + r * dx;
    const n = row.length;
    row.forEach((id, i) => {
      const y = MID_Y + (i - (n - 1) / 2) * dy;
      pos[id] = { x, y };
    });
  });
  return pos;
}

function freshBalls() {
  const rack = rackPositions();
  const balls = [{ id: CUE_ID, x: HEAD_X, y: MID_Y, vx: 0, vy: 0, potted: false }];
  for (let id = 1; id <= 15; id++) {
    const p = rack[id];
    balls.push({ id, x: p.x, y: p.y, vx: 0, vy: 0, potted: false });
  }
  return balls;
}

// --- game lifecycle ---------------------------------------------------------
function emptySeat(idx) {
  return { idx, id: null, name: "", occupied: false, leaving: false, group: null, antePaid: 0 };
}

export function createGame(rules = defaultRules(), opts = {}) {
  return {
    rules,
    phase: PHASES.LOBBY,
    seats: [emptySeat(0), emptySeat(1)],
    balls: [], // [{id,x,y,vx,vy,potted}]
    current: -1, // seat to move
    breaker: -1, // seat that broke this game
    open: true, // table is open until a group is assigned
    ballInHand: false, // current player may place the cue anywhere legal
    shotCount: 0, // increments per shot (seeds any tie-break + replay id)
    status: PHASES.LOBBY, // mirror of phase used by the view ("lobby"/"playing"/"gameover")
    winner: null, // seat idx of the winner once GAME_OVER
    winReason: null, // "8ball" | "opponent_foul_on_8" | "resign" | "concede"
    lastShot: null, // { frames:[...], events:[...], shotId } for replay
    foul: false, // the LAST shot fouled
    message: "", // a short human-readable status line
    pot: 0, // mirrors the room's pot (the room sets it; view exposes it)
    _opts: opts,
    log: [],
  };
}

export function sit(g, idx, { id, name }) {
  if (g.phase === PHASES.PLAYING) return false; // join between games (spectate meanwhile)
  const s = g.seats[idx];
  if (!s || s.occupied) return false;
  s.occupied = true;
  s.leaving = false;
  s.id = id;
  s.name = name || "Player";
  s.group = null;
  return true;
}

export function leave(g, idx) {
  const s = g.seats[idx];
  if (!s || !s.occupied) return;
  if (g.phase === PHASES.PLAYING) s.leaving = true; // resolved by the room (opponent wins)
  else g.seats[idx] = emptySeat(idx);
}

export const occupiedSeats = (g) => g.seats.filter((s) => s.occupied);

/** Start a game: rack, place the cue, the breaker is seat 0 (room may pass start). */
export function startGame(g, breaker = 0) {
  const players = occupiedSeats(g);
  if (players.length < 2) return { error: "need_players" };
  g.balls = freshBalls();
  g.open = true;
  g.ballInHand = false;
  g.shotCount = 0;
  g.winner = null;
  g.winReason = null;
  g.lastShot = null;
  g.foul = false;
  g.breaker = breaker === 1 ? 1 : 0;
  g.current = g.breaker;
  for (const s of g.seats) {
    s.group = null;
    s.leaving = false;
  }
  g.phase = PHASES.PLAYING;
  g.status = PHASES.PLAYING;
  g.message = `${g.seats[g.current].name} breaks`;
  return { ok: true };
}

// --- geometry helpers -------------------------------------------------------
const liveBalls = (g) => g.balls.filter((b) => !b.potted);
export const ballById = (g, id) => g.balls.find((b) => b.id === id);
export const cueBall = (g) => ballById(g, CUE_ID);

function ballsOverlap(balls, x, y, ignoreId) {
  for (const b of balls) {
    if (b.potted || b.id === ignoreId) continue;
    const dx = b.x - x;
    const dy = b.y - y;
    if (dx * dx + dy * dy < (BALL_R * 2) * (BALL_R * 2)) return true;
  }
  return false;
}

/** Is (x,y) a legal cue-ball placement (inside the cushion, not overlapping)? */
export function legalCuePlacement(g, x, y) {
  if (x < CUSH.left + BALL_R || x > CUSH.right - BALL_R) return false;
  if (y < CUSH.top + BALL_R || y > CUSH.bottom - BALL_R) return false;
  return !ballsOverlap(g.balls, x, y, CUE_ID);
}

/** Place the cue ball during ball-in-hand. Returns {ok}|{error}. */
export function placeCue(g, idx, x, y) {
  if (g.phase !== PHASES.PLAYING) return { error: "not_playing" };
  if (g.current !== idx) return { error: "not_your_turn" };
  if (!g.ballInHand) return { error: "no_ball_in_hand" };
  x = Number(x);
  y = Number(y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return { error: "bad_position" };
  if (!legalCuePlacement(g, x, y)) return { error: "illegal_spot" };
  const cue = cueBall(g);
  cue.x = x;
  cue.y = y;
  cue.vx = 0;
  cue.vy = 0;
  cue.potted = false;
  return { ok: true };
}

/** Respot the cue at the head spot (or a deterministic nearby free spot) after a
 *  scratch when the opponent does NOT take ball-in-hand (used for auto-respot in
 *  some rule variants — here we keep ball-in-hand, but expose this for safety). */
function respotCue(g) {
  const cue = cueBall(g);
  cue.potted = false;
  cue.vx = 0;
  cue.vy = 0;
  // search outward from the head spot on a deterministic spiral for a free spot
  const steps = 200;
  for (let i = 0; i < steps; i++) {
    const r = (i / 8) * BALL_R;
    const a = i * 0.7; // golden-ish angle, deterministic
    const x = HEAD_X + Math.cos(a) * r;
    const y = MID_Y + Math.sin(a) * r;
    if (legalCuePlacement(g, x, y)) {
      cue.x = x;
      cue.y = y;
      return;
    }
  }
  cue.x = HEAD_X;
  cue.y = MID_Y;
}

// --- the deterministic shot simulator ---------------------------------------
/**
 * Simulate a whole shot to rest. PURE: mutates a CLONE-free copy is the caller's
 * job — here we mutate g.balls in place (the room snapshots before if it needs to).
 * Returns { frames, events } where:
 *   frames: array of { b: [{id,x,y}] } sampled every STEPS_PER_FRAME sub-steps,
 *           plus a final rest frame — the client lerps between these.
 *   events: ordered [{type, ...}] (firstHit, cushion, pot, scratch) for rules.
 *
 * angle: radians, direction the cue ball travels.
 * power: 0..1 → cue speed MIN_POWER..MAX_POWER.
 * spin:  optional { side:-1..1, vert:-1..1 }:
 *   side — small post-cushion curve influence (english), applied after a rail bounce.
 *   vert — follow/draw: at the cue's FIRST object-ball contact, a deterministic impulse
 *          is added to the CUE ball along the original shot axis. vert>0 (follow) pushes
 *          the cue FORWARD (rolls through); vert<0 (draw) pushes it BACKWARD (screws back).
 *          Applied EXACTLY once, only on the cue, clamped so the cue can't exceed its
 *          original launch speed (no energy creation).
 */
export function simulate(balls, { angle, power, spin } = {}) {
  const events = [];
  const frames = [];
  const p = Math.max(0, Math.min(1, Number(power) || 0));
  const speed = p <= 0 ? 0 : MIN_POWER + (MAX_POWER - MIN_POWER) * p;
  const a = Number(angle) || 0;
  const sideSpin = Math.max(-1, Math.min(1, Number(spin && spin.side) || 0));
  const vertSpin = Math.max(-1, Math.min(1, Number(spin && spin.vert) || 0));
  const axisX = Math.cos(a); // original shot axis (for follow/draw impulse direction)
  const axisY = Math.sin(a);

  const cue = balls.find((b) => b.id === CUE_ID);
  cue.vx = Math.cos(a) * speed;
  cue.vy = Math.sin(a) * speed;

  let firstContact = false; // recorded the first ball the cue struck
  let cueStruckRail = false; // any ball hit a rail after first contact (for no-rail foul)
  let railAfterContact = false;
  const pottedThisShot = [];

  const pushFrame = () => {
    frames.push({ b: balls.filter((b) => !b.potted).map((b) => ({ id: b.id, x: round(b.x), y: round(b.y) })) });
  };
  pushFrame(); // frame 0 = the rest state at shot start

  let frame = 0;
  for (; frame < MAX_FRAMES; frame++) {
    let anyMoving = false;
    for (let sub = 0; sub < STEPS_PER_FRAME; sub++) {
      // integrate + friction
      for (const b of balls) {
        if (b.potted) continue;
        const sp = Math.hypot(b.vx, b.vy);
        if (sp <= REST_SPEED) {
          b.vx = 0;
          b.vy = 0;
          continue;
        }
        anyMoving = true;
        b.x += b.vx * DT;
        b.y += b.vy * DT;
        // exponential (rolling-resistance) drag — stable, frame-rate independent
        const k = Math.max(0, 1 - FRICTION * DT);
        b.vx *= k;
        b.vy *= k;
      }
      // cushion collisions (reflect; record a rail event)
      for (const b of balls) {
        if (b.potted) continue;
        let hit = false;
        if (b.x < CUSH.left + BALL_R) {
          b.x = CUSH.left + BALL_R;
          b.vx = Math.abs(b.vx) * CUSHION_RESTITUTION;
          hit = true;
        } else if (b.x > CUSH.right - BALL_R) {
          b.x = CUSH.right - BALL_R;
          b.vx = -Math.abs(b.vx) * CUSHION_RESTITUTION;
          hit = true;
        }
        if (b.y < CUSH.top + BALL_R) {
          b.y = CUSH.top + BALL_R;
          b.vy = Math.abs(b.vy) * CUSHION_RESTITUTION;
          hit = true;
        } else if (b.y > CUSH.bottom - BALL_R) {
          b.y = CUSH.bottom - BALL_R;
          b.vy = -Math.abs(b.vy) * CUSHION_RESTITUTION;
          hit = true;
        }
        if (hit) {
          // apply a tiny deterministic spin curve once, after a rail bounce
          if (sideSpin && b.id === CUE_ID) {
            const sp = Math.hypot(b.vx, b.vy);
            if (sp > 0) {
              const ang = Math.atan2(b.vy, b.vx) + sideSpin * 0.08;
              b.vx = Math.cos(ang) * sp;
              b.vy = Math.sin(ang) * sp;
            }
          }
          if (firstContact) railAfterContact = true;
          cueStruckRail = true;
          events.push({ type: "cushion", id: b.id });
        }
      }
      // ball-ball elastic collisions (equal mass: exchange normal components)
      for (let i = 0; i < balls.length; i++) {
        const A = balls[i];
        if (A.potted) continue;
        for (let j = i + 1; j < balls.length; j++) {
          const B = balls[j];
          if (B.potted) continue;
          const dx = B.x - A.x;
          const dy = B.y - A.y;
          const dist2 = dx * dx + dy * dy;
          const minDist = BALL_R * 2;
          if (dist2 > 0 && dist2 < minDist * minDist) {
            const dist = Math.sqrt(dist2);
            const nx = dx / dist;
            const ny = dy / dist;
            // positional de-penetration (split the overlap)
            const overlap = minDist - dist;
            A.x -= nx * overlap * 0.5;
            A.y -= ny * overlap * 0.5;
            B.x += nx * overlap * 0.5;
            B.y += ny * overlap * 0.5;
            // relative velocity along the normal
            const rvx = B.vx - A.vx;
            const rvy = B.vy - A.vy;
            const vn = rvx * nx + rvy * ny;
            if (vn < 0) {
              const cueIsHere = A.id === CUE_ID || B.id === CUE_ID;
              // capture the cue's speed the instant BEFORE this collision resolves
              // (for the deterministic follow/draw impulse at first object-ball contact)
              const cueRef = !firstContact && cueIsHere ? (A.id === CUE_ID ? A : B) : null;
              const speedAtContact = cueRef ? Math.hypot(cueRef.vx, cueRef.vy) : 0;
              // exchange the normal component (equal mass elastic) with restitution
              const imp = -vn * BALL_RESTITUTION;
              A.vx -= imp * nx;
              A.vy -= imp * ny;
              B.vx += imp * nx;
              B.vy += imp * ny;
              // record the FIRST ball the cue contacted
              if (!firstContact && cueIsHere) {
                firstContact = true;
                const other = A.id === CUE_ID ? B.id : A.id;
                events.push({ type: "firstHit", id: other });
                // follow/draw (vert): add a one-time impulse to the CUE only, along the
                // original shot axis, AFTER the elastic impulse this sub-step. vert>0 rolls
                // forward, vert<0 screws back. Clamp the result to the launch speed.
                if (vertSpin && cueRef) {
                  const cueExtra = vertSpin * FOLLOW_DRAW_MAG * speedAtContact;
                  cueRef.vx += axisX * cueExtra;
                  cueRef.vy += axisY * cueExtra;
                  const cueSp = Math.hypot(cueRef.vx, cueRef.vy);
                  if (cueSp > speed && cueSp > 0) {
                    const scale = speed / cueSp;
                    cueRef.vx *= scale;
                    cueRef.vy *= scale;
                  }
                }
              }
            }
          }
        }
      }
      // pocket capture
      for (const b of balls) {
        if (b.potted) continue;
        for (const pk of POCKETS) {
          const dx = b.x - pk.x;
          const dy = b.y - pk.y;
          if (dx * dx + dy * dy <= POCKET_R * POCKET_R) {
            b.potted = true;
            b.vx = 0;
            b.vy = 0;
            pottedThisShot.push(b.id);
            events.push({ type: "pot", id: b.id });
            break;
          }
        }
      }
    }
    pushFrame();
    if (!anyMoving) break;
  }
  // ensure everything is fully at rest
  for (const b of balls) {
    if (b.potted) continue;
    b.vx = 0;
    b.vy = 0;
    b.x = round(b.x);
    b.y = round(b.y);
  }
  pushFrame();

  return {
    frames,
    events,
    firstHit: firstHitId(events),
    railAfterContact,
    cueStruckRail,
    potted: pottedThisShot,
  };
}

function firstHitId(events) {
  const e = events.find((x) => x.type === "firstHit");
  return e ? e.id : null;
}

// round to 1e-3 so the serialized resting state is byte-identical across runs
function round(n) {
  return Math.round(n * 1000) / 1000;
}

// --- 8-ball rules: apply a simulated shot's outcome -------------------------
/**
 * shoot(g, {angle, power, spin}) — the room calls this. Validates, runs the
 * deterministic simulator, applies 8-ball rules (group assignment, fouls, win/
 * loss), advances the turn, and stores g.lastShot for replay. Returns {ok}|{error}.
 */
export function shoot(g, idx, { angle, power, spin } = {}) {
  if (g.phase !== PHASES.PLAYING) return { error: "not_playing" };
  if (g.current !== idx) return { error: "not_your_turn" };
  if (g.ballInHand) {
    // must place a freely-floating cue legally before shooting if it was potted;
    // if the cue is on the table (placed or never moved) shooting clears the flag.
    const cue = cueBall(g);
    if (cue.potted) return { error: "place_cue_first" };
  }
  const p = Number(power);
  if (!Number.isFinite(p) || p <= 0 || p > 1) return { error: "bad_power" };
  if (!Number.isFinite(Number(angle))) return { error: "bad_angle" };

  const shooter = idx;
  const myGroup = g.seats[shooter].group; // "solid" | "stripe" | null (open)
  const wasBreak = g.shotCount === 0;

  const result = simulate(g.balls, { angle, power, spin });
  g.shotCount++;
  g.ballInHand = false;

  const cuePotted = result.potted.includes(CUE_ID);
  const eightPotted = result.potted.includes(EIGHT_ID);
  const objPotted = result.potted.filter((id) => id !== CUE_ID && id !== EIGHT_ID);

  // --- determine the shooter's group AT THE TIME OF THIS SHOT for legality ---
  // (group may be assigned by THIS shot; the "first ball hit" legality uses the
  //  group as it was BEFORE the shot — on an open table any ball-first is legal.)
  let foul = false;
  const foulReasons = [];

  // FOUL: no legal first contact.
  if (result.firstHit == null) {
    foul = true;
    foulReasons.push("no_contact");
  } else if (!g.open && myGroup) {
    // must strike your own group first (or the 8 only when on the 8)
    const firstGroup = groupOf(result.firstHit);
    const onEight = clearedGroup(g, shooter, objPotted); // would they be cleared BEFORE this shot?
    const legalFirst =
      firstGroup === myGroup || (onEight && result.firstHit === EIGHT_ID);
    if (!legalFirst) {
      foul = true;
      foulReasons.push("wrong_ball_first");
    }
  } else if (!g.open && !myGroup) {
    // table assigned to opponent but not me yet shouldn't happen (groups set in pairs)
  }

  // FOUL: cue scratched (potted).
  if (cuePotted) {
    foul = true;
    foulReasons.push("scratch");
  }

  // FOUL: no rail after contact AND nothing potted (standard no-rail foul).
  if (result.firstHit != null && !result.railAfterContact && result.potted.length === 0) {
    foul = true;
    foulReasons.push("no_rail");
  }

  // --- group assignment on an open table -------------------------------------
  // First legal pot of a non-8 object ball assigns groups. On the BREAK the table
  // stays open even if balls drop (standard bar rule). A scratch never assigns.
  if (g.open && !wasBreak && !cuePotted && objPotted.length && !eightPotted) {
    const solids = objPotted.filter((id) => groupOf(id) === "solid");
    const stripes = objPotted.filter((id) => groupOf(id) === "stripe");
    // if only one group dropped, the shooter takes it; mixed → table stays open
    if (solids.length && !stripes.length) assignGroups(g, shooter, "solid");
    else if (stripes.length && !solids.length) assignGroups(g, shooter, "stripe");
  }

  // --- the 8-ball: win / loss decisions --------------------------------------
  if (eightPotted) {
    const clearedBefore = clearedGroup(g, shooter, objPotted);
    // potting the 8 is a WIN only if: your group was already cleared BEFORE this
    // shot, you did NOT scratch, and the 8 was a LEGAL pot (no other foul).
    const legalEightWin = clearedBefore && !cuePotted && !foul;
    if (legalEightWin) {
      endGame(g, shooter, "8ball");
      g.lastShot = packShot(result, g);
      g.foul = false;
      g.message = `${g.seats[shooter].name} sinks the 8 — wins!`;
      return { ok: true, win: shooter };
    }
    // otherwise sinking the 8 = LOSS (early 8, or scratched on the 8, or foul on 8)
    const winner = otherSeat(shooter);
    endGame(g, winner, cuePotted ? "scratch_on_8" : "early_8");
    g.lastShot = packShot(result, g);
    g.foul = false;
    g.message = `${g.seats[shooter].name} pocketed the 8 illegally — loses`;
    return { ok: true, win: winner };
  }

  // --- turn continuation / foul handoff --------------------------------------
  g.foul = foul;
  if (foul) {
    // ball-in-hand to the opponent. A scratched cue stays `potted` until the
    // opponent places it (placeCue un-pots + repositions it).
    g.current = otherSeat(shooter);
    g.ballInHand = true;
    g.message = `Foul (${foulReasons.join(", ")}) — ${g.seats[g.current].name} has ball in hand`;
  } else {
    // legal shot. Did the shooter pot one of THEIR balls (continue) or not (pass)?
    const pottedOwn = pottedOwnBall(g, shooter, objPotted);
    if (pottedOwn) {
      // same player continues
      g.message = `${g.seats[shooter].name} continues`;
    } else {
      g.current = otherSeat(shooter);
      g.message = `${g.seats[g.current].name} to shoot`;
    }
  }

  g.lastShot = packShot(result, g);
  return { ok: true };
}

/** Would the shooter's group be fully cleared, counting balls pocketed THIS shot? */
function clearedGroup(g, seatIdx, pottedThisShot) {
  const grp = g.seats[seatIdx].group;
  if (!grp) return false; // open table → not on the 8
  for (const b of g.balls) {
    if (groupOf(b.id) !== grp) continue;
    if (b.potted) continue;
    if (pottedThisShot.includes(b.id)) continue;
    return false; // a ball of this group remains unpotted (and not dropped this shot)
  }
  return true;
}

/** Did the shooter legally pot at least one ball of their OWN group this shot? */
function pottedOwnBall(g, seatIdx, objPotted) {
  if (!objPotted.length) return false;
  const grp = g.seats[seatIdx].group;
  if (!grp) return objPotted.length > 0; // open table: ANY object ball continues your turn
  return objPotted.some((id) => groupOf(id) === grp);
}

function assignGroups(g, seatIdx, group) {
  g.open = false;
  g.seats[seatIdx].group = group;
  g.seats[otherSeat(seatIdx)].group = group === "solid" ? "stripe" : "solid";
}

function otherSeat(idx) {
  return idx === 0 ? 1 : 0;
}

function endGame(g, winnerSeat, reason) {
  g.phase = PHASES.GAME_OVER;
  g.status = PHASES.GAME_OVER;
  g.winner = winnerSeat;
  g.winReason = reason;
  g.current = -1;
  g.ballInHand = false;
}

/** End by resignation / disconnect — the OTHER seat wins (anti-rage-quit). */
export function resign(g, seatIdx) {
  if (g.phase !== PHASES.PLAYING) return { error: "not_playing" };
  endGame(g, otherSeat(seatIdx), "resign");
  g.message = `${g.seats[seatIdx].name} resigned — ${g.seats[g.winner].name} wins`;
  return { ok: true, win: g.winner };
}

/** Reset to the lobby after a game (the room releases leaving seats first). */
export function endRound(g) {
  g.phase = PHASES.LOBBY;
  g.status = PHASES.LOBBY;
  g.balls = [];
  g.current = -1;
  g.winner = null;
  g.winReason = null;
  g.lastShot = null;
  g.foul = false;
  g.open = true;
  g.ballInHand = false;
  g.shotCount = 0;
  for (const s of g.seats) {
    if (!s.occupied) continue;
    s.group = null;
  }
}

function packShot(result, g) {
  return {
    shotId: g.shotCount,
    frames: result.frames,
    events: result.events,
    potted: result.potted.slice(),
  };
}

// --- redacted view (pool is open info; this is the full public snapshot) -----
export function view(g, viewerIdx = -1) {
  const yourGroup = viewerIdx >= 0 && g.seats[viewerIdx] ? g.seats[viewerIdx].group : null;
  const remaining = (seatIdx) => {
    const grp = g.seats[seatIdx] && g.seats[seatIdx].group;
    if (!grp) return null;
    return g.balls.filter((b) => groupOf(b.id) === grp && !b.potted).length;
  };
  return {
    game: "billiards",
    phase: g.phase,
    status: g.status,
    table: { w: TABLE_W, h: TABLE_H, rail: RAIL, ballR: BALL_R, pocketR: POCKET_R, pockets: POCKETS, cush: CUSH },
    balls: g.balls.map((b) => ({
      id: b.id,
      x: round(b.x),
      y: round(b.y),
      group: groupOf(b.id),
      potted: b.potted,
    })),
    toMove: g.current,
    yourSeat: viewerIdx,
    open: g.open,
    group: yourGroup, // the viewer's group ("solid"/"stripe"/null)
    ballInHand: g.ballInHand && g.current === viewerIdx,
    breaker: g.breaker,
    winner: g.winner,
    winReason: g.winReason,
    fouled: g.foul,
    pot: g.pot,
    ante: g.rules.ante,
    message: g.message,
    lastShot: g.lastShot, // { shotId, frames, events, potted } for animation replay
    seats: g.seats.map((s) =>
      !s.occupied
        ? null
        : {
            idx: s.idx,
            id: s.id,
            name: s.name,
            group: s.group,
            remaining: remaining(s.idx),
            leaving: s.leaving,
          }
    ),
  };
}

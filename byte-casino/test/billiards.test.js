import { test } from "node:test";
import assert from "node:assert/strict";

import * as pool from "../lib/billiards.js";
import { BilliardsTable } from "../lib/billiards-table.js";

// --- helpers ----------------------------------------------------------------

/** A 2-seat game in PLAYING with a custom ball layout (the break already done). */
function playing(balls, { current = 0, open = false, groups = ["solid", "stripe"] } = {}) {
  const g = pool.createGame(pool.defaultRules());
  pool.sit(g, 0, { id: "a", name: "A" });
  pool.sit(g, 1, { id: "b", name: "B" });
  g.phase = pool.PHASES.PLAYING;
  g.status = pool.PHASES.PLAYING;
  g.current = current;
  g.open = open;
  g.shotCount = open ? 0 : 1; // a non-open, post-break table
  g.balls = balls;
  g.seats[0].group = open ? null : groups[0];
  g.seats[1].group = open ? null : groups[1];
  return g;
}

const B = (id, x, y, potted = false) => ({ id, x, y, vx: 0, vy: 0, potted });

/** Minimal account stand-in (the Casino owns these in production). */
function acct(id, chips = 1000) {
  return { id, name: id, chips, connId: id, send: () => {}, connected: true, tableId: null, seatIdx: -1, pendingLeave: false };
}

function deepClone(x) {
  return JSON.parse(JSON.stringify(x));
}

// --- geometry / setup -------------------------------------------------------

test("a fresh game racks 16 balls (cue + 15) with the 8 in the rack belly", () => {
  const g = pool.createGame(pool.defaultRules());
  pool.sit(g, 0, { id: "a", name: "A" });
  pool.sit(g, 1, { id: "b", name: "B" });
  assert.equal(pool.startGame(g, 0).ok, true);
  assert.equal(g.balls.length, 16);
  assert.equal(g.balls.filter((b) => b.id === 0).length, 1); // exactly one cue
  // ids 0..15 unique
  const ids = new Set(g.balls.map((b) => b.id));
  assert.equal(ids.size, 16);
  for (let i = 0; i <= 15; i++) assert.ok(ids.has(i));
  // every ball is inside the cushion at rack time
  for (const b of g.balls) {
    assert.ok(b.x >= pool.CUSH.left + pool.BALL_R - 1 && b.x <= pool.CUSH.right - pool.BALL_R + 1);
    assert.ok(b.y >= pool.CUSH.top + pool.BALL_R - 1 && b.y <= pool.CUSH.bottom - pool.BALL_R + 1);
  }
});

test("groupOf maps ids to solid/stripe/eight/cue correctly", () => {
  assert.equal(pool.groupOf(0), "cue");
  assert.equal(pool.groupOf(1), "solid");
  assert.equal(pool.groupOf(7), "solid");
  assert.equal(pool.groupOf(8), "eight");
  assert.equal(pool.groupOf(9), "stripe");
  assert.equal(pool.groupOf(15), "stripe");
});

// --- DETERMINISM ------------------------------------------------------------

test("DETERMINISM: identical (state, shot) → byte-identical resting state, twice", () => {
  const mk = () => {
    const g = pool.createGame(pool.defaultRules());
    pool.sit(g, 0, { id: "a", name: "A" });
    pool.sit(g, 1, { id: "b", name: "B" });
    pool.startGame(g, 0);
    return g;
  };
  const g1 = mk();
  const g2 = mk();
  const shot = { angle: 0.13, power: 1, spin: { side: 0.5 } };
  pool.shoot(g1, 0, shot);
  pool.shoot(g2, 0, shot);
  // resting ball state must match to the byte
  assert.deepEqual(
    g1.balls.map((b) => ({ id: b.id, x: b.x, y: b.y, potted: b.potted })),
    g2.balls.map((b) => ({ id: b.id, x: b.x, y: b.y, potted: b.potted }))
  );
  // the full replay frame log + events match too
  assert.deepEqual(g1.lastShot.frames, g2.lastShot.frames);
  assert.deepEqual(g1.lastShot.events, g2.lastShot.events);
  assert.deepEqual(g1.lastShot.potted, g2.lastShot.potted);
});

test("DETERMINISM: the simulate() function alone is reproducible", () => {
  const layout1 = [B(0, 200, 200), B(1, 500, 200), B(8, 600, 350)];
  const layout2 = deepClone(layout1);
  const r1 = pool.simulate(layout1, { angle: 0, power: 0.8 });
  const r2 = pool.simulate(layout2, { angle: 0, power: 0.8 });
  assert.deepEqual(layout1, layout2);
  assert.deepEqual(r1.frames, r2.frames);
  assert.deepEqual(r1.events, r2.events);
});

test("every shot terminates with all balls at rest (no perpetual motion)", () => {
  const balls = [B(0, 200, 200), B(1, 500, 200), B(8, 600, 350), B(9, 400, 300)];
  const r = pool.simulate(balls, { angle: 0.4, power: 1 });
  for (const b of balls) {
    assert.equal(b.vx, 0);
    assert.equal(b.vy, 0);
  }
  assert.ok(r.frames.length >= 2);
});

// --- straight-shot potting --------------------------------------------------

test("a straight shot pockets the aimed object ball into the far pocket", () => {
  // cue left of an object ball; the object ball is lined up with the bottom-right pocket.
  const pk = pool.POCKETS[5]; // bottom-right
  const obj = { id: 1, x: pk.x - 70, y: pk.y - 35, vx: 0, vy: 0, potted: false };
  const angle = Math.atan2(pk.y - obj.y, pk.x - obj.x);
  // place the cue directly behind the object ball along the same line
  const cue = {
    id: 0,
    x: obj.x - Math.cos(angle) * (pool.BALL_R * 2 + 40),
    y: obj.y - Math.sin(angle) * (pool.BALL_R * 2 + 40),
    vx: 0,
    vy: 0,
    potted: false,
  };
  const g = playing([cue, obj], { current: 0, groups: ["solid", "stripe"] });
  const r = pool.shoot(g, 0, { angle, power: 1 });
  assert.equal(r.ok, true);
  const o = pool.ballById(g, 1);
  assert.equal(o.potted, true, "the aimed solid should be pocketed");
});

test("potting your own ball keeps your turn; potting nothing passes the turn", () => {
  const pk = pool.POCKETS[5];
  const obj = { id: 1, x: pk.x - 70, y: pk.y - 35, vx: 0, vy: 0, potted: false };
  const angle = Math.atan2(pk.y - obj.y, pk.x - obj.x);
  const cue = {
    id: 0,
    x: obj.x - Math.cos(angle) * (pool.BALL_R * 2 + 40),
    y: obj.y - Math.sin(angle) * (pool.BALL_R * 2 + 40),
    vx: 0, vy: 0, potted: false,
  };
  const g = playing([cue, obj, B(8, 400, 200)], { current: 0, groups: ["solid", "stripe"] });
  pool.shoot(g, 0, { angle, power: 1 });
  assert.equal(g.current, 0, "potting your own ball keeps your turn");

  // now a clean miss into a rail (no pot) → passes the turn
  const g2 = playing([B(0, 200, 200), B(1, 600, 380), B(8, 400, 200)], { current: 0 });
  pool.shoot(g2, 0, { angle: Math.PI / 2, power: 0.5 }); // straight down into the rail, contacts nothing of value
  // either it fouled (no contact) → opponent, or passed → opponent; either way not seat 0
  assert.notEqual(g2.current, 0);
});

// --- fouls ------------------------------------------------------------------

test("cue-ball scratch is a foul: opponent gets ball-in-hand + the turn", () => {
  // aim the cue straight into a corner pocket with nothing in the way
  const pk = pool.POCKETS[0]; // top-left
  const cue = { id: 0, x: pk.x + 80, y: pk.y + 80, vx: 0, vy: 0, potted: false };
  const angle = Math.atan2(pk.y - cue.y, pk.x - cue.x);
  const g = playing([cue, B(1, 400, 200), B(8, 500, 300)], { current: 0 });
  const r = pool.shoot(g, 0, { angle, power: 1 });
  assert.equal(r.ok, true);
  assert.equal(pool.cueBall(g).potted, true, "cue scratched");
  assert.equal(g.foul, true);
  assert.equal(g.current, 1, "turn passes to the opponent");
  assert.equal(g.ballInHand, true, "opponent has ball in hand");
});

test("no-contact (cue hits nothing) is a foul that passes the turn", () => {
  // cue alone in a corner, balls far away; shoot gently into open space toward a rail
  const g = playing([B(0, 100, 100), B(1, 700, 380), B(8, 700, 100)], { current: 0 });
  const r = pool.shoot(g, 0, { angle: -Math.PI / 2, power: 0.3 }); // straight up into the top rail, hits no ball
  assert.equal(r.ok, true);
  assert.equal(g.foul, true);
  assert.equal(g.current, 1);
  assert.equal(g.ballInHand, true);
});

test("hitting the opponent's group first is a foul on a non-open table", () => {
  // I'm solids (seat 0). Put a stripe right in front of the cue and a solid behind it.
  const cue = B(0, 200, 200);
  const stripe = B(9, 260, 200); // directly ahead → struck first
  const solid = B(1, 600, 200);
  const g = playing([cue, stripe, solid, B(8, 400, 350)], { current: 0, groups: ["solid", "stripe"] });
  const r = pool.shoot(g, 0, { angle: 0, power: 0.7 });
  assert.equal(r.ok, true);
  assert.equal(g.foul, true, "striking a stripe first while on solids is a foul");
  assert.equal(g.current, 1);
});

test("placeCue rejects illegal spots and accepts a legal one during ball-in-hand", () => {
  const g = playing([B(0, 100, 100, true), B(1, 400, 200), B(8, 500, 300)], { current: 0 });
  g.ballInHand = true;
  // overlapping ball 1
  assert.equal(pool.placeCue(g, 0, 400, 200).error, "illegal_spot");
  // off-table
  assert.equal(pool.placeCue(g, 0, 5, 5).error, "illegal_spot");
  // a clean spot
  assert.equal(pool.placeCue(g, 0, 200, 200).ok, true);
  assert.equal(pool.cueBall(g).potted, false);
  assert.equal(pool.cueBall(g).x, 200);
});

// --- the 8-ball -------------------------------------------------------------

test("sinking the 8 with your group still on the table = LOSS (opponent wins)", () => {
  // seat 0 = solids but solid 1 is still up; line the 8 into a pocket.
  const pk = pool.POCKETS[5];
  const eight = { id: 8, x: pk.x - 70, y: pk.y - 35, vx: 0, vy: 0, potted: false };
  const angle = Math.atan2(pk.y - eight.y, pk.x - eight.x);
  const cue = {
    id: 0,
    x: eight.x - Math.cos(angle) * (pool.BALL_R * 2 + 40),
    y: eight.y - Math.sin(angle) * (pool.BALL_R * 2 + 40),
    vx: 0, vy: 0, potted: false,
  };
  const g = playing([cue, eight, B(1, 200, 200)], { current: 0, groups: ["solid", "stripe"] });
  const r = pool.shoot(g, 0, { angle, power: 1 });
  assert.equal(r.ok, true);
  assert.equal(g.phase, pool.PHASES.GAME_OVER);
  assert.equal(g.winner, 1, "potting the 8 early loses → opponent wins");
});

test("sinking the 8 legally after clearing your group = WIN", () => {
  // seat 0 = solids, ALL solids already potted; only the 8 + a stripe remain up.
  const pk = pool.POCKETS[5];
  const eight = { id: 8, x: pk.x - 70, y: pk.y - 35, vx: 0, vy: 0, potted: false };
  const angle = Math.atan2(pk.y - eight.y, pk.x - eight.x);
  const cue = {
    id: 0,
    x: eight.x - Math.cos(angle) * (pool.BALL_R * 2 + 40),
    y: eight.y - Math.sin(angle) * (pool.BALL_R * 2 + 40),
    vx: 0, vy: 0, potted: false,
  };
  // all solids (1-7) already potted; one stripe (9) still up
  const balls = [cue, eight, B(9, 200, 200)];
  for (let id = 1; id <= 7; id++) balls.push(B(id, 50 + id, 50, true));
  const g = playing(balls, { current: 0, groups: ["solid", "stripe"] });
  const r = pool.shoot(g, 0, { angle, power: 1 });
  assert.equal(r.ok, true);
  assert.equal(g.phase, pool.PHASES.GAME_OVER);
  assert.equal(g.winner, 0, "legal 8 after clearing your group → you win");
  assert.equal(g.winReason, "8ball");
});

test("scratching WHILE sinking the 8 (even cleared) = LOSS", () => {
  // seat 0 cleared solids; pot the 8 but also scratch the cue.
  // Set it up so the cue follows into a pocket: line cue + 8 + pocket, hard.
  const pk = pool.POCKETS[5];
  const eight = { id: 8, x: pk.x - 35, y: pk.y - 18, vx: 0, vy: 0, potted: false };
  const angle = Math.atan2(pk.y - eight.y, pk.x - eight.x);
  const cue = {
    id: 0,
    x: eight.x - Math.cos(angle) * (pool.BALL_R * 2 + 6),
    y: eight.y - Math.sin(angle) * (pool.BALL_R * 2 + 6),
    vx: 0, vy: 0, potted: false,
  };
  const balls = [cue, eight];
  for (let id = 1; id <= 7; id++) balls.push(B(id, 50 + id, 50, true)); // solids cleared
  balls.push(B(9, 150, 350)); // a stripe up
  const g = playing(balls, { current: 0, groups: ["solid", "stripe"] });
  const r = pool.shoot(g, 0, { angle, power: 1 });
  assert.equal(r.ok, true);
  if (g.balls.find((b) => b.id === 0).potted) {
    // if the cue scratched on the 8, it must be a LOSS
    assert.equal(g.winner, 1, "scratch on the 8 loses regardless of clearing");
  } else {
    // otherwise (no scratch) a cleared legal 8 is a win — also acceptable physics
    assert.equal(g.winner, 0);
  }
});

test("open table: first legal solid pot assigns the shooter to solids", () => {
  const pk = pool.POCKETS[5];
  const obj = { id: 3, x: pk.x - 70, y: pk.y - 35, vx: 0, vy: 0, potted: false }; // a solid
  const angle = Math.atan2(pk.y - obj.y, pk.x - obj.x);
  const cue = {
    id: 0,
    x: obj.x - Math.cos(angle) * (pool.BALL_R * 2 + 40),
    y: obj.y - Math.sin(angle) * (pool.BALL_R * 2 + 40),
    vx: 0, vy: 0, potted: false,
  };
  const g = playing([cue, obj, B(8, 200, 100), B(9, 200, 300)], { current: 0, open: true });
  g.shotCount = 1; // NOT the break (break keeps the table open in bar rules)
  const r = pool.shoot(g, 0, { angle, power: 1 });
  assert.equal(r.ok, true);
  assert.equal(g.open, false, "table assigned");
  assert.equal(g.seats[0].group, "solid");
  assert.equal(g.seats[1].group, "stripe");
});

test("shoot validates: not your turn, bad power, bad angle are rejected", () => {
  const g = playing([B(0, 200, 200), B(1, 500, 200), B(8, 600, 350)], { current: 0 });
  assert.equal(pool.shoot(g, 1, { angle: 0, power: 1 }).error, "not_your_turn");
  assert.equal(pool.shoot(g, 0, { angle: 0, power: 0 }).error, "bad_power");
  assert.equal(pool.shoot(g, 0, { angle: 0, power: 1.5 }).error, "bad_power");
  assert.equal(pool.shoot(g, 0, { angle: NaN, power: 1 }).error, "bad_angle");
});

test("ball-in-hand with the cue still on the table: a shot is allowed without re-placing", () => {
  // cue left of a solid that has clear runway to the right rail (a legal shot)
  const g = playing([B(0, 120, 200), B(1, 200, 200), B(8, 400, 350)], { current: 0 });
  g.ballInHand = true; // e.g. after a wrong-ball foul (cue NOT potted)
  const r = pool.shoot(g, 0, { angle: 0, power: 1 });
  assert.equal(r.ok, true, "you may shoot from where the cue lies");
  assert.equal(g.ballInHand, false, "a clean shot consumes ball-in-hand");
  assert.equal(g.foul, false, "the solid reaching a rail makes it legal");
});

test("ball-in-hand after a scratch BLOCKS shooting until the cue is placed", () => {
  const g = playing([B(0, 100, 100, true), B(1, 400, 200), B(8, 600, 350)], { current: 0 });
  g.ballInHand = true; // cue is potted
  assert.equal(pool.shoot(g, 0, { angle: 0, power: 1 }).error, "place_cue_first");
  assert.equal(pool.placeCue(g, 0, 200, 200).ok, true);
  assert.equal(pool.shoot(g, 0, { angle: 0, power: 0.6 }).ok, true);
});

test("DETERMINISM across a multi-shot sequence (state evolves identically)", () => {
  const seq = [
    { angle: 0.0, power: 1 },
    { angle: 2.1, power: 0.7 },
    { angle: -1.3, power: 0.9, spin: { side: -0.4 } },
  ];
  const run = () => {
    const g = pool.createGame(pool.defaultRules());
    pool.sit(g, 0, { id: "a", name: "A" });
    pool.sit(g, 1, { id: "b", name: "B" });
    pool.startGame(g, 0);
    for (const shot of seq) {
      if (g.phase !== pool.PHASES.PLAYING) break;
      // ball-in-hand fouls would block a fixed shot — clear the flag for the harness
      g.ballInHand = false;
      const cue = pool.cueBall(g);
      cue.potted = false;
      pool.shoot(g, g.current, shot);
    }
    return g.balls.map((b) => ({ id: b.id, x: b.x, y: b.y, potted: b.potted }));
  };
  assert.deepEqual(run(), run());
});

// --- ROOM: wagering, conservation, resign-on-leave --------------------------

test("ROOM: starting a game antes both players into the pot (conservation)", () => {
  const t = new BilliardsTable({ id: "t", rules: { ante: 100 }, now: () => 0 });
  const a = acct("a@x", 1000);
  const b = acct("b@x", 1000);
  t.join(a);
  t.join(b);
  const before = a.chips + b.chips;
  t.startGame();
  assert.equal(t.g.phase, pool.PHASES.PLAYING);
  assert.equal(a.chips, 900);
  assert.equal(b.chips, 900);
  assert.equal(t.g.pot, 200);
  // conservation: chips + pot is constant
  assert.equal(a.chips + b.chips + t.g.pot, before);
});

test("ROOM: the winner takes the whole pot exactly once (no mint/double-credit)", () => {
  const t = new BilliardsTable({ id: "t", rules: { ante: 100 }, now: () => 0 });
  const a = acct("a@x", 1000);
  const b = acct("b@x", 1000);
  t.join(a);
  t.join(b);
  const before = a.chips + b.chips;
  t.startGame(); // a,b → 900 each, pot 200
  // force a win for seat 0
  pool.resign(t.g, 1); // seat 1 resigns → seat 0 wins
  t.afterSettleMaybe();
  assert.equal(a.chips, 1100);
  assert.equal(b.chips, 900);
  // idempotent — a second settle must NOT pay again
  t.afterSettleMaybe();
  assert.equal(a.chips, 1100);
  // conservation across the whole game
  assert.equal(a.chips + b.chips + 0, before); // pot fully paid out
});

test("ROOM: the pot is zeroed AT settle, not deferred to the next tick (money-review regression)", () => {
  const t = new BilliardsTable({ id: "t", rules: { ante: 100 }, now: () => 0 });
  const a = acct("a@x", 1000);
  const b = acct("b@x", 1000);
  t.join(a);
  t.join(b);
  t.startGame(); // 900 each, pot 200
  pool.resign(t.g, 1); // seat 0 wins
  t.afterSettleMaybe();
  // the winner is paid AND the pot emptied in the SAME step, so a conservation audit
  // (sum of bankrolls + pot) is correct at this instant — no tick() needed to reconcile.
  assert.equal(a.chips, 1100);
  assert.equal(t.g.pot, 0);
  assert.equal(a.chips + b.chips + t.g.pot, 2000);
});

test("ROOM: solvency gate refuses to start if either can't cover the ante (no partial take)", () => {
  const t = new BilliardsTable({ id: "t", rules: { ante: 500 }, now: () => 0 });
  const a = acct("a@x", 1000);
  const b = acct("b@x", 100); // can't cover 500
  t.join(a);
  t.join(b);
  t.startGame();
  assert.equal(t.g.phase, pool.PHASES.LOBBY, "did not start");
  assert.equal(a.chips, 1000, "no ante taken from the solvent player");
  assert.equal(b.chips, 100);
  assert.equal(t.g.pot, 0);
});

test("ROOM: a mid-game leave forfeits the pot to the opponent (anti-rage-quit)", () => {
  const t = new BilliardsTable({ id: "t", rules: { ante: 100 }, now: () => 0 });
  const a = acct("a@x", 1000);
  const b = acct("b@x", 1000);
  t.join(a);
  t.join(b);
  const before = a.chips + b.chips;
  t.startGame(); // 900 each, pot 200
  assert.equal(t.canLeave(a), false, "can't freely leave mid-game");
  t.markLeaving(a); // a quits
  assert.equal(t.g.winner, 1, "opponent wins");
  assert.equal(b.chips, 1100, "opponent collected the pot");
  assert.equal(a.chips, 900); // a forfeited their ante
  assert.equal(a.chips + b.chips, before);
});

test("ROOM: markLeaving during the result pause does NOT double-pay the pot", () => {
  const t = new BilliardsTable({ id: "t", rules: { ante: 100 }, now: () => 0 });
  const a = acct("a@x", 1000);
  const b = acct("b@x", 1000);
  t.join(a);
  t.join(b);
  const before = a.chips + b.chips;
  t.startGame();
  pool.resign(t.g, 1); // seat 0 wins
  t.afterSettleMaybe(); // a → 1100, settled = true
  assert.equal(a.chips, 1100);
  // the winner (or loser) now leaves during GAME_OVER — must not re-credit the pot
  t.markLeaving(a);
  assert.equal(a.chips, 1100, "no second payout");
  assert.equal(a.chips + b.chips, before);
});

test("ROOM: between games leaving is free (no pot at stake)", () => {
  const t = new BilliardsTable({ id: "t", rules: { ante: 100 }, now: () => 0 });
  const a = acct("a@x", 1000);
  t.join(a);
  assert.equal(t.canLeave(a), true);
  t.remove(a);
  assert.equal(a.chips, 1000);
  assert.equal(a.tableId, null);
});

test("ROOM: resign hands the pot to the opponent and ends the game", () => {
  const t = new BilliardsTable({ id: "t", rules: { ante: 100 }, now: () => 0 });
  const a = acct("a@x", 1000);
  const b = acct("b@x", 1000);
  t.join(a);
  t.join(b);
  t.startGame();
  const r = t.resignGame(a);
  assert.equal(r.ok, true);
  assert.equal(t.g.phase, pool.PHASES.GAME_OVER);
  assert.equal(t.g.winner, 1);
  assert.equal(b.chips, 1100);
});

test("ROOM: stateFor matches the required shape", () => {
  const t = new BilliardsTable({ id: "t", name: "Pool Hall", rules: { ante: 100 }, now: () => 0 });
  const a = acct("a@x", 1000);
  t.join(a);
  const s = t.stateFor(a);
  assert.equal(s.t, "state");
  assert.deepEqual(Object.keys(s.table).sort(), ["deadlineMs", "game", "id", "name"].sort());
  assert.equal(s.table.game, "billiards");
  assert.deepEqual(Object.keys(s.you).sort(), ["chips", "id", "name", "pendingLeave", "seatIdx"].sort());
  assert.equal(s.view.game, "billiards");
});

test("ROOM: summary matches the required shape", () => {
  const t = new BilliardsTable({ id: "t", name: "Pool Hall", rules: { ante: 250 }, now: () => 0 });
  const s = t.summary();
  for (const k of ["id", "name", "game", "phase", "seated", "humans", "capacity", "joinable", "minBet", "maxBet", "ante", "ephemeral"]) {
    assert.ok(k in s, `summary missing ${k}`);
  }
  assert.equal(s.game, "billiards");
  assert.equal(s.capacity, 2);
  assert.equal(s.ante, 250);
});

test("ROOM: a full game START→shoot→win conserves chips and pays the winner", () => {
  const t = new BilliardsTable({ id: "t", rules: { ante: 100 }, now: () => 0 });
  const a = acct("a@x", 1000);
  const b = acct("b@x", 1000);
  t.join(a);
  t.join(b);
  const before = a.chips + b.chips;
  t.startGame();
  // play out a handful of legal shots, then force a win via resign for determinism
  t.shoot(a, { angle: 0.1, power: 1 });
  // whoever is to move resigns → the other wins
  const mover = t.g.current;
  const moverAcct = mover === 0 ? a : b;
  t.resignGame(moverAcct);
  assert.equal(t.g.phase, pool.PHASES.GAME_OVER);
  // CONSERVATION: resignGame ran afterSettleMaybe, folding the pot back into the
  // winner's chips. Total chips is back to `before` (the pot was the players' own
  // antes, now returned in full to the winner). g.pot is a stale display value
  // until the reset tick zeroes it — so the invariant is on the chips, not chips+pot.
  assert.equal(a.chips + b.chips, before, "pot folded back into chips, total conserved");
  // run the over-timer tick to reset → pot zeroed, chips still conserved
  t.deadline = -1; // force the over timer
  t.tick();
  assert.equal(a.chips + b.chips, before);
  assert.equal(t.g.pot, 0);
});

test("ROOM: no NaN/negative chips after a sequence of antes and payouts", () => {
  const t = new BilliardsTable({ id: "t", rules: { ante: 100 }, now: () => 0 });
  const a = acct("a@x", 250);
  const b = acct("b@x", 250);
  t.join(a);
  t.join(b);
  for (let game = 0; game < 3; game++) {
    if (t.g.phase === pool.PHASES.LOBBY && t.seatedCount() === 2) t.startGame();
    if (t.g.phase !== pool.PHASES.PLAYING) break; // ran out of chips (solvency gate)
    pool.resign(t.g, t.g.current >= 0 ? t.g.current : 0); // current resigns → opponent wins
    t.afterSettleMaybe();
    t.deadline = -1;
    t.tick(); // reset for the next game
    for (const acc of [a, b]) {
      assert.ok(Number.isFinite(acc.chips), "chips finite");
      assert.ok(acc.chips >= 0, "chips non-negative");
    }
  }
  // overall conservation across all games
  assert.equal(a.chips + b.chips, 500);
});

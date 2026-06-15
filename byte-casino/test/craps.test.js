import { test } from "node:test";
import assert from "node:assert/strict";

import * as craps from "../lib/craps.js";

function game(dice) {
  const g = craps.createGame(craps.defaultRules(), { forceDice: dice });
  craps.sit(g, 0, { id: "a", name: "A" });
  return g;
}

test("pass line: 7 or 11 win on the come-out, 2/3/12 lose", () => {
  let g = game([[3, 4]]); // 7
  craps.placeBet(g, 0, "pass", 100, 1000);
  let r = craps.roll(g);
  assert.equal(r.returns[0], 200); // stake + 1:1
  assert.equal(g.seats[0].bets.pass, undefined);
  assert.equal(g.phase, "comeout");

  g = game([[1, 1]]); // 2 → craps
  craps.placeBet(g, 0, "pass", 100, 1000);
  r = craps.roll(g);
  assert.equal(r.returns[0], undefined); // lost
  assert.equal(g.seats[0].bets.pass, undefined);
});

test("pass line: establish a point, then making it wins / sevening out loses", () => {
  let g = game([[2, 4], [5, 1]]); // 6 → point, then 6 → win
  craps.placeBet(g, 0, "pass", 100, 1000);
  craps.roll(g);
  assert.equal(g.phase, "point");
  assert.equal(g.point, 6);
  assert.equal(g.seats[0].bets.pass, 100); // rides
  const r = craps.roll(g);
  assert.equal(r.returns[0], 200);
  assert.equal(g.phase, "comeout");
  assert.equal(g.point, 0);

  g = game([[2, 4], [3, 4]]); // 6 → point, then 7 → seven out
  craps.placeBet(g, 0, "pass", 100, 1000);
  craps.roll(g);
  const r2 = craps.roll(g);
  assert.equal(r2.returns[0], undefined); // lost
  assert.equal(g.phase, "comeout");
});

test("don't pass: 2/3 win, 12 pushes (bar-12), 7/11 lose; on the point 7 wins", () => {
  let g = game([[1, 2]]); // 3
  craps.placeBet(g, 0, "dontpass", 100, 1000);
  assert.equal(craps.roll(g).returns[0], 200);

  g = game([[6, 6]]); // 12 → push
  craps.placeBet(g, 0, "dontpass", 100, 1000);
  assert.equal(craps.roll(g).returns[0], 100); // stake back

  g = game([[2, 4], [3, 4]]); // 6 point, then 7 → don't pass wins
  craps.placeBet(g, 0, "dontpass", 100, 1000);
  craps.roll(g);
  assert.equal(craps.roll(g).returns[0], 200);
});

test("field pays 2:1 on 2, 3:1 on 12, 1:1 on 3/4/9/10/11, loses on 5/6/7/8", () => {
  const win = (dice, expect) => {
    const g = game([dice]);
    craps.placeBet(g, 0, "field", 100, 1000);
    assert.equal(craps.roll(g).returns[0], expect, `field ${dice[0]}+${dice[1]}`);
  };
  win([1, 1], 300); // 2 → 2:1
  win([6, 6], 400); // 12 → 3:1
  win([1, 2], 200); // 3 → 1:1
  win([6, 5], 200); // 11 → 1:1
  const g = game([[3, 4]]); // 7 → lose
  craps.placeBet(g, 0, "field", 100, 1000);
  assert.equal(craps.roll(g).returns[0], undefined);
});

test("prop bets: any-7 pays 4:1, any-craps 7:1", () => {
  let g = game([[3, 4]]);
  craps.placeBet(g, 0, "any7", 10, 1000);
  assert.equal(craps.roll(g).returns[0], 50); // 10 + 4:1

  g = game([[6, 6]]);
  craps.placeBet(g, 0, "anycraps", 10, 1000);
  assert.equal(craps.roll(g).returns[0], 80); // 10 + 7:1
});

test("place 6 is OFF on the come-out, pays 7:6 on the point, seven-out takes it down", () => {
  // place bets ride untouched on the come-out (Wizard-of-Odds default) — establish a point first
  let g = game([[2, 4], [3, 3]]); // come-out 6 → point 6; then a 6 in the point phase
  craps.placeBet(g, 0, "place6", 60, 1000);
  assert.equal(craps.roll(g).returns[0], undefined); // come-out 6: place6 OFF, no pay
  assert.equal(g.seats[0].bets.place6, 60); // rode untouched, now working on point 6
  assert.equal(craps.roll(g).returns[0], 70); // POINT-phase 6 → 7:6 profit (stake stays)
  assert.equal(g.seats[0].bets.place6, 60);

  g = game([[2, 4], [3, 4]]); // point 6, then a seven-out
  craps.placeBet(g, 0, "place6", 60, 1000);
  craps.roll(g); // point established
  assert.equal(craps.roll(g).returns[0], undefined); // seven-out → lost
  assert.equal(g.seats[0].bets.place6, undefined);
});

test("a place bet placed on the come-out is OFF for a come-out 7 (rides, not seized)", () => {
  const g = game([[3, 4]]); // come-out 7
  craps.placeBet(g, 0, "place6", 60, 1000);
  assert.equal(craps.roll(g).returns[0], undefined); // not paid…
  assert.equal(g.seats[0].bets.place6, 60); // …and NOT seized — it just rides
});

test("hard 6 is OFF on the come-out, pays 9:1 on a hard point-6, loses on an easy 6 / a 7", () => {
  let g = game([[2, 4], [3, 3]]); // point 6, then hard 6
  craps.placeBet(g, 0, "hard6", 10, 1000);
  craps.roll(g); // come-out 6 → point 6 (hard6 OFF, rode)
  assert.equal(g.seats[0].bets.hard6, 10);
  assert.equal(craps.roll(g).returns[0], 90); // POINT-phase hard 6 → 9:1
  assert.equal(g.seats[0].bets.hard6, 10);

  g = game([[2, 4], [4, 2]]); // point 6, then an easy 6
  craps.placeBet(g, 0, "hard6", 10, 1000);
  craps.roll(g);
  assert.equal(craps.roll(g).returns[0], undefined);
  assert.equal(g.seats[0].bets.hard6, undefined);
});

test("a pass-line bet is a contract once the point is set (can't be taken down)", () => {
  const g = game([[2, 4]]); // → point 6
  craps.placeBet(g, 0, "pass", 100, 1000);
  craps.roll(g);
  assert.equal(craps.removeBet(g, 0, "pass").error, "contract");
  // but a place bet can be removed
  craps.placeBet(g, 0, "place8", 12, 1000);
  assert.equal(craps.removeBet(g, 0, "place8").credit, 12);
});

test("the shooter passes clockwise on a seven-out, keeps the dice on a point made", () => {
  const g = craps.createGame(craps.defaultRules(), { forceDice: [[2, 4], [3, 4]] }); // 6 → point, then 7
  craps.sit(g, 0, { id: "a", name: "A" });
  craps.sit(g, 1, { id: "b", name: "B" });
  craps.placeBet(g, 0, "pass", 50, 1000);
  craps.roll(g); // come-out 6 → point; shooter resolves to seat 0
  assert.equal(g.shooter, 0);
  craps.roll(g); // 7 → seven-out → dice pass to seat 1
  assert.equal(g.shooter, 1);
});

test("all seated players confirming flips allConfirmed; a roll resets it", () => {
  const g = craps.createGame(craps.defaultRules());
  craps.sit(g, 0, { id: "a", name: "A" });
  craps.sit(g, 1, { id: "b", name: "B" });
  assert.equal(craps.allConfirmed(g), false);
  craps.confirm(g, 0);
  assert.equal(craps.allConfirmed(g), false); // b hasn't confirmed
  craps.confirm(g, 1);
  assert.equal(craps.allConfirmed(g), true);
  g._opts.forceDice = [[3, 4]];
  craps.placeBet(g, 0, "field", 25, 1000);
  craps.roll(g);
  assert.equal(craps.allConfirmed(g), false); // reset after the roll
});

test("per-seat lastDelta + win/loss streak track across rolls (player-card stats)", () => {
  let g = game([[3, 4], [3, 4]]); // two come-out 7s — pass wins each time
  craps.placeBet(g, 0, "pass", 100, 10000);
  craps.roll(g); // come-out 7 → +100 profit
  assert.equal(g.seats[0].lastDelta, 100);
  assert.equal(g.seats[0].streak, 1); // W1
  craps.placeBet(g, 0, "pass", 100, 10000);
  craps.roll(g); // come-out 7 again
  assert.equal(g.seats[0].lastDelta, 100);
  assert.equal(g.seats[0].streak, 2); // W2

  g = game([[1, 1]]); // come-out 2 → craps, pass loses the stake
  craps.placeBet(g, 0, "pass", 100, 10000);
  craps.roll(g);
  assert.equal(g.seats[0].lastDelta, -100);
  assert.equal(g.seats[0].streak, -1); // L1

  // a place bet that just RIDES (no decision) leaves lastDelta 0 + the streak untouched
  g = game([[2, 4], [5, 5]]); // come-out 6 → point; place6 is OFF on the come-out
  craps.placeBet(g, 0, "place6", 60, 10000);
  craps.roll(g);
  assert.equal(g.seats[0].lastDelta, 0);
  assert.equal(g.seats[0].streak, 0);
});

test("a roll snapshots the seat's bets into lastBets (for the Bet-Last repeat)", () => {
  const g = game([[3, 4]]); // come-out 7
  craps.placeBet(g, 0, "pass", 100, 100000);
  craps.placeBet(g, 0, "field", 25, 100000);
  craps.roll(g); // both resolve + clear, but the snapshot remembers what was bet
  assert.deepEqual(g.seats[0].lastBets, { pass: 100, field: 25 });
});

test("bad bets + below-min are rejected, and line bets need the come-out", () => {
  const g = game([[2, 4]]);
  assert.equal(craps.placeBet(g, 0, "nope", 100, 1000).error, "bad_bet");
  assert.equal(craps.placeBet(g, 0, "place6", 3, 1000).error, "below_min"); // place6 min 6
  assert.equal(craps.placeBet(g, 0, "pass", 50, 1000).debit, 50);
  craps.roll(g); // → point
  assert.equal(craps.placeBet(g, 0, "pass", 50, 1000).error, "no_point_line");
});

// ---------------------------------------------------------------------------
// one-roll proposition bets (2/3/11/12) + C&E
// ---------------------------------------------------------------------------
test("single-number props pay their verified odds (yo 15, 2/12 → 30, 3 → 15)", () => {
  const win = (type, dice, expect) => {
    const g = game([dice]);
    craps.placeBet(g, 0, type, 10, 1000);
    assert.equal(craps.roll(g).returns[0], expect, `${type} on ${dice[0]}+${dice[1]}`);
  };
  win("eleven", [5, 6], 10 + 150); // 11 → 15:1
  win("two", [1, 1], 10 + 300); // 2 → 30:1
  win("three", [1, 2], 10 + 150); // 3 → 15:1
  win("twelve", [6, 6], 10 + 300); // 12 → 30:1
  // and they lose (and clear) on any other total
  const g = game([[3, 4]]);
  craps.placeBet(g, 0, "eleven", 10, 1000);
  assert.equal(craps.roll(g).returns[0], undefined);
  assert.equal(g.seats[0].bets.eleven, undefined);
});

test("C&E pays 3:1 on 2/3/12, 7:1 on 11, loses otherwise", () => {
  const win = (dice, expect) => {
    const g = game([dice]);
    craps.placeBet(g, 0, "ce", 10, 1000);
    assert.equal(craps.roll(g).returns[0], expect, `C&E on ${dice[0]}+${dice[1]}`);
  };
  win([1, 1], 10 + 30); // 2 → 3:1
  win([1, 2], 10 + 30); // 3 → 3:1
  win([6, 6], 10 + 30); // 12 → 3:1
  win([5, 6], 10 + 70); // 11 → 7:1
  win([3, 4], undefined); // 7 → lose
});

test("horn splits the stake 4 ways: 2/12 → 30:1 unit, 3/11 → 15:1 unit, one roll", () => {
  const win = (dice, expect) => {
    const g = game([dice]);
    craps.placeBet(g, 0, "horn", 20, 1000); // 4 units of 5
    assert.equal(craps.roll(g).returns[0], expect, `horn on ${dice[0]}+${dice[1]}`);
  };
  win([1, 1], Math.floor((20 * 31) / 4)); // 2 → 155 (unit 5 × (1+30))
  win([6, 6], Math.floor((20 * 31) / 4)); // 12 → 155
  win([1, 2], 20 * 4); // 3 → 80 (unit 5 × (1+15))
  win([5, 6], 20 * 4); // 11 → 80
  const g = game([[3, 4]]); // 7 → lose all 4 units
  craps.placeBet(g, 0, "horn", 20, 1000);
  assert.equal(craps.roll(g).returns[0], undefined);
  assert.equal(g.seats[0].bets.horn, undefined); // one-roll → cleared
});

// ---------------------------------------------------------------------------
// Big 6 / Big 8 (even money, stays working, dies on a 7)
// ---------------------------------------------------------------------------
test("Big 6/8 are OFF on the come-out, pay even money on the point, a 7 takes them down", () => {
  // big bets ride on the come-out; establish a point, then the number pays 1:1
  let g = game([[3, 5], [2, 4]]); // come-out 8 → point 8; then a 6 in the point phase
  craps.placeBet(g, 0, "big6", 25, 1000);
  craps.roll(g); // point 8 (big6 OFF, rode)
  assert.equal(g.seats[0].bets.big6, 25);
  assert.equal(craps.roll(g).returns[0], 25); // POINT-phase 6 → 1:1; stake stays
  assert.equal(g.seats[0].bets.big6, 25);

  g = game([[2, 4], [3, 5], [3, 4]]); // point 6, then 8 (big8 wins), then 7 (lose)
  craps.placeBet(g, 0, "big8", 25, 1000);
  craps.roll(g); // point 6
  assert.equal(craps.roll(g).returns[0], 25); // POINT-phase 8 → 1:1
  assert.equal(craps.roll(g).returns[0], undefined); // 7 → lost
  assert.equal(g.seats[0].bets.big8, undefined);
});

// ---------------------------------------------------------------------------
// come / don't-come
// ---------------------------------------------------------------------------
test("come/don't-come can only be placed once a point is ON", () => {
  const g = game([[2, 4]]); // come-out
  assert.equal(craps.placeBet(g, 0, "come", 30, 1000).error, "no_come_yet");
  assert.equal(craps.placeBet(g, 0, "dontcome", 30, 1000).error, "no_come_yet");
  craps.placeBet(g, 0, "pass", 50, 1000);
  craps.roll(g); // → point 6
  assert.equal(craps.placeBet(g, 0, "come", 30, 1000).debit, 30);
});

test("come: 7/11 win its own come-out, 2/3/12 lose, a point number travels", () => {
  // point 8, then come bet sees 11 → wins 1:1
  let g = game([[4, 4], [5, 6]]);
  craps.placeBet(g, 0, "pass", 50, 1000);
  craps.roll(g); // point 8
  craps.placeBet(g, 0, "come", 30, 1000);
  assert.equal(craps.roll(g).returns[0], 60); // 30 + 1:1

  // point 8, come sees 2 → loses
  g = game([[4, 4], [1, 1]]);
  craps.placeBet(g, 0, "pass", 50, 1000);
  craps.roll(g);
  craps.placeBet(g, 0, "come", 30, 1000);
  assert.equal(craps.roll(g).returns[0], undefined);

  // point 8, come sees 5 → travels to come5, then 5 repeats → wins 1:1
  g = game([[4, 4], [3, 2], [1, 4]]);
  craps.placeBet(g, 0, "pass", 50, 1000);
  craps.roll(g); // point 8
  craps.placeBet(g, 0, "come", 30, 1000);
  craps.roll(g); // 5 → travels
  assert.equal(g.seats[0].bets.come5, 30);
  assert.equal(g.seats[0].bets.come, undefined);
  assert.equal(craps.roll(g).returns[0], 60); // 5 repeats → come5 wins
  assert.equal(g.seats[0].bets.come5, undefined);
});

test("a traveled come point loses on a 7 (and come is a contract bet)", () => {
  const g = game([[4, 4], [3, 2], [3, 4]]); // point 8, come→come5, then 7
  craps.placeBet(g, 0, "pass", 50, 1000);
  craps.roll(g);
  craps.placeBet(g, 0, "come", 30, 1000);
  craps.roll(g); // come5
  assert.equal(craps.removeBet(g, 0, "come5").error, "contract");
  const r = craps.roll(g); // 7 → seven-out: pass + come5 both lose
  assert.equal(r.returns[0], undefined);
  assert.equal(g.seats[0].bets.come5, undefined);
});

test("the come BOX wins on a seven-out while the pass line loses (authentic)", () => {
  const g = game([[2, 4], [3, 4]]); // point 6, then 7
  craps.placeBet(g, 0, "pass", 50, 1000);
  craps.roll(g); // point 6
  craps.placeBet(g, 0, "come", 30, 1000);
  const r = craps.roll(g); // 7: pass (on point) loses, come box (its come-out) wins
  assert.equal(r.returns[0], 60); // only the come box pays (30 + 1:1)
  assert.equal(g.seats[0].bets.pass, undefined); // pass lost
});

test("don't-come: 2/3 win, 12 push, 7/11 lose, point travels and 7 wins it", () => {
  // point 6, don't-come sees 3 → win
  let g = game([[2, 4], [1, 2]]);
  craps.placeBet(g, 0, "pass", 50, 1000);
  craps.roll(g);
  craps.placeBet(g, 0, "dontcome", 30, 1000);
  assert.equal(craps.roll(g).returns[0], 60);

  // point 6, don't-come sees 12 → push (stake back)
  g = game([[2, 4], [6, 6]]);
  craps.placeBet(g, 0, "pass", 50, 1000);
  craps.roll(g);
  craps.placeBet(g, 0, "dontcome", 30, 1000);
  assert.equal(craps.roll(g).returns[0], 30);

  // point 6, dc travels to 9, then a 7 wins it
  g = game([[2, 4], [4, 5], [3, 4]]);
  craps.placeBet(g, 0, "pass", 50, 1000);
  craps.roll(g);
  craps.placeBet(g, 0, "dontcome", 30, 1000);
  craps.roll(g); // → dontcome9
  assert.equal(g.seats[0].bets.dontcome9, 30);
  assert.equal(craps.roll(g).returns[0], 60); // 7 → dc9 wins; dontpass-style
});

test("a come box landing on a number that a same-number come point just won is not clobbered", () => {
  const g = game([[4, 4], [3, 3], [2, 4]]); // point 8, come→come6, new come box + 6 repeats
  craps.placeBet(g, 0, "pass", 50, 1000);
  craps.roll(g); // point 8
  craps.placeBet(g, 0, "come", 20, 1000);
  craps.roll(g); // 6 → come box travels to come6 (20)
  assert.equal(g.seats[0].bets.come6, 20);
  craps.placeBet(g, 0, "come", 30, 1000); // a fresh come box
  const r = craps.roll(g); // 6: existing come6 (20) WINS, the new come box travels to come6 (30)
  assert.equal(r.returns[0], 40); // 20 + 1:1 from the winning come6
  assert.equal(g.seats[0].bets.come6, 30); // the freshly-moved come box survived
});

// ---------------------------------------------------------------------------
// Fire Bet (hot-shooter bonus)
// ---------------------------------------------------------------------------
test("the fire bet is placeable only before the shooter's first point, with a cap", () => {
  const g = game([[3, 3]]); // come-out
  assert.equal(craps.placeBet(g, 0, "fire", 10, 1000).debit, 10);
  assert.equal(craps.placeBet(g, 0, "fire", 50, 1000).error, "fire_max"); // 10+50 > 50
  craps.roll(g); // establish point 6
  assert.equal(craps.placeBet(g, 0, "fire", 5, 1000).error, "fire_late"); // point is ON
});

test("the fire bet counts UNIQUE points and pays 24:1 at four points", () => {
  // make 4, 5, 6, 8 (four unique points), establish a 5th and seven out
  const dice = [
    [2, 2], [1, 3], // point 4, made → [4]
    [2, 3], [1, 4], // point 5, made → [4,5]
    [3, 3], [2, 4], // point 6, made → [4,5,6]
    [4, 4], [3, 5], // point 8, made → [4,5,6,8]
    [4, 5], [3, 4], // point 9, then 7 → seven out
  ];
  const g = game(dice);
  craps.placeBet(g, 0, "fire", 10, 1000);
  let r;
  const rolls = dice.length; // capture: forceDice.shift() mutates `dice` as we go
  for (let i = 0; i < rolls; i++) r = craps.roll(g);
  assert.deepEqual(g.firePoints, []); // reset after the seven-out
  assert.equal(r.returns[0], 10 + 240); // 4 points → 24:1
  assert.equal(g.seats[0].bets.fire, undefined);
});

test("repeating the same point counts once; fewer than 4 unique points loses the fire bet", () => {
  // make 4 twice (still one unique point), then seven out → lose
  const dice = [
    [2, 2], [1, 3], // point 4, made → [4]
    [2, 2], [3, 1], // point 4 again, made → still [4]
    [2, 3], [3, 4], // point 5, then 7 → seven out
  ];
  const g = game(dice);
  craps.placeBet(g, 0, "fire", 10, 1000);
  let r;
  const rolls = dice.length; // capture before forceDice.shift() drains it
  for (let i = 0; i < rolls; i++) r = craps.roll(g);
  assert.equal(r.returns[0], undefined); // only 1 unique point → loses
  assert.equal(g.seats[0].bets.fire, undefined);
});

test("a come-out 7 is not a seven-out: the fire bet keeps riding", () => {
  const g = game([[3, 4]]); // come-out 7 (a pass winner, shooter keeps rolling)
  craps.placeBet(g, 0, "fire", 10, 1000);
  const r = craps.roll(g);
  assert.equal(r.returns[0], undefined); // fire does not resolve
  assert.equal(g.seats[0].bets.fire, 10); // still working
});

test("a shooter leaving resets the hot streak so a rival's fire bet can't cash it", () => {
  // A (shooter) makes 4 points, then leaves; B's fire must NOT inherit A's streak.
  const made4 = [[2, 2], [1, 3], [2, 3], [1, 4], [3, 3], [2, 4], [4, 4], [3, 5]];
  const g = craps.createGame(craps.defaultRules(), { forceDice: made4.concat([[4, 5], [3, 4]]) });
  craps.sit(g, 0, { id: "a", name: "A" });
  craps.sit(g, 1, { id: "b", name: "B" });
  craps.placeBet(g, 0, "fire", 10, 1000);
  craps.placeBet(g, 1, "fire", 10, 1000);
  const rolls = made4.length;
  for (let i = 0; i < rolls; i++) craps.roll(g);
  assert.deepEqual(g.firePoints, [4, 5, 6, 8]); // A's streak
  craps.leave(g, 0); // the shooter walks away mid-shoot
  assert.deepEqual(g.firePoints, []); // streak ended — does NOT travel to B
  assert.equal(g.shooter, 1); // dice passed to B
  craps.roll(g); // [4,5] → B establishes point 9
  const r = craps.roll(g); // [3,4] → seven-out
  assert.equal(r.returns[1], undefined); // B made 0 points → fire loses (no mint)
  assert.equal(g.seats[1].bets.fire, undefined);
});

test("don't-come and a traveled don't-come point are contract bets (can't be taken down)", () => {
  const g = game([[2, 4], [4, 5]]); // point 6, then the dc travels to 9
  craps.placeBet(g, 0, "pass", 50, 1000);
  craps.roll(g); // point 6
  craps.placeBet(g, 0, "dontcome", 30, 1000);
  assert.equal(craps.removeBet(g, 0, "dontcome").error, "contract"); // the box is contract
  craps.roll(g); // 9 → travels to dontcome9
  assert.equal(g.seats[0].bets.dontcome9, 30);
  assert.equal(craps.removeBet(g, 0, "dontcome9").error, "contract"); // traveled is contract too
});

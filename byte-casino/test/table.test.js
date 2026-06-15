import { test } from "node:test";
import assert from "node:assert/strict";

import { BlackjackTable } from "../lib/table.js";
import { parseCard } from "../lib/deck.js";

/** Minimal account stand-in (the Casino owns these in production). */
function acct(id, chips = 1000) {
  return { id, name: id, chips, connId: id, send: () => {}, connected: true, tableId: null, seatIdx: -1, pendingLeave: false };
}

test("join auto-seats an account into an open seat and binds ownership", () => {
  const t = new BlackjackTable({ id: "t" });
  const a = acct("a@x", 4200);
  t.join(a);
  assert.ok(a.seatIdx >= 0);
  assert.equal(a.tableId, "t");
  assert.equal(t.seatOwner[a.seatIdx], a);
});

test("bet debits the OWNING ACCOUNT's bankroll", () => {
  const t = new BlackjackTable({ id: "t" });
  const a = acct("a@x", 1000);
  t.join(a);
  assert.equal(t.bet(a, 100).ok, true);
  assert.equal(a.chips, 900);
});

test("double is rejected when the account can't cover the extra wager", () => {
  // seat 10S, dealer up 9D, seat 5H (=15), dealer hole 7C ⇒ player phase, no peek.
  const t = new BlackjackTable({ gameOpts: { shoeCards: ["10S", "9D", "5H", "7C", "2D"].map(parseCard) } });
  const a = acct("broke@x", 10);
  t.join(a);
  t.bet(a, 10); // all-in → chips 0
  t.dealNow(a);
  assert.equal(t.g.phase, "player");
  assert.equal(t.action(a, "double").error, "insufficient");
  assert.equal(t.action(a, "stand").ok, true); // a stand is fine and never goes negative
  assert.ok(a.chips >= 0);
});

test("settle credits the bankroll exactly once (no double-credit on extra ticks)", () => {
  // player 20 vs dealer 18 ⇒ even-money win, returns 200.
  const t = new BlackjackTable({ gameOpts: { shoeCards: ["10S", "9D", "10H", "9C"].map(parseCard) } });
  const a = acct("w@x", 1000);
  t.join(a);
  t.bet(a, 100); // chips 900
  t.dealNow(a);
  t.action(a, "stand"); // → dealer → settle
  assert.equal(a.chips, 1100);
  t.afterSettleMaybe(); // idempotent guard
  assert.equal(a.chips, 1100);
});

test("each seat's settle goes to ITS OWN account (no cross-seat credit leak)", () => {
  // 2 seats. Deal order: s0, s1, dealerUp, s0, s1, dealerHole.
  // s0: 10S,10D = 20 (win). s1: 5H,6C = 11 then no more action cards → stands 11 (loss). dealer: 9D,9S=18.
  const t = new BlackjackTable({ gameOpts: { shoeCards: ["10S", "5H", "9D", "10D", "6C", "9S"].map(parseCard) } });
  const a = acct("a@x", 1000);
  const b = acct("b@x", 1000);
  t.join(a); // seat 0
  t.join(b); // seat 1
  assert.equal(a.seatIdx, 0);
  assert.equal(b.seatIdx, 1);
  t.bet(a, 100); // a → 900
  t.bet(b, 100); // b → 900
  t.dealNow(a);
  // play to settle (a stands 20; b stands 11)
  let guard = 0;
  while (t.g.phase === "player" && guard++ < 20) {
    const seatIdx = t.g.toAct.seat;
    const owner = t.seatOwner[seatIdx];
    t.action(owner, "stand");
  }
  assert.equal(t.g.phase, "settle");
  assert.equal(a.chips, 1100); // 900 + 200 win
  assert.equal(b.chips, 900); // lost the 100, no credit
});

test("a mid-round leave settles + credits the hand, THEN departs to the lobby", () => {
  const t = new BlackjackTable({ gameOpts: { shoeCards: ["10S", "9D", "10H", "9C"].map(parseCard) } });
  const a = acct("a@x", 1000);
  t.join(a);
  t.bet(a, 100); // 900
  t.dealNow(a); // player phase, a's turn
  t.markLeaving(a);
  assert.equal(a.pendingLeave, true);
  t.action(a, "stand"); // settles → credits 200 → 1100
  assert.equal(a.chips, 1100);
  // Force the SETTLE deadline to expire so the round ends + seats finalize.
  t.deadline = 0;
  t.tick();
  assert.equal(a.chips, 1100); // credited before departing — never lost the win
  assert.equal(a.tableId, null); // returned to the lobby
  assert.ok(t.departed.includes(a));
  assert.equal(t.seatOwner[0], null); // seat released
});

test("chip-conservation invariant holds across a full round", () => {
  const t = new BlackjackTable({ gameOpts: { shoeCards: ["10S", "9D", "10H", "9C"].map(parseCard) } });
  const a = acct("a@x", 1000);
  t.join(a);
  const before = a.chips + t.g.seats[a.seatIdx].bet;
  t.bet(a, 100);
  t.dealNow(a);
  t.action(a, "stand");
  // After settle, chips back on the account; net is win/loss only — no chips minted/destroyed
  // beyond the legitimate payout. Here it's a 200 return on a 100 bet (a 100 profit).
  assert.equal(a.chips, before + 100);
});

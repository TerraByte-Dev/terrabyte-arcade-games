import { test } from "node:test";
import assert from "node:assert/strict";

import { handValue, isNatural, parseCard } from "../lib/deck.js";
import * as bj from "../lib/blackjack.js";

const rules = (over = {}) => ({ ...bj.defaultRules(), maxSeats: 1, minBet: 5, ...over });

/** Build a one-seat game with a forced shoe (codes dealt from index 0). */
function game(shoeCodes, over = {}) {
  const g = bj.createGame(rules(over), { shoeCards: shoeCodes.map(parseCard) });
  bj.sit(g, 0, { id: "p1", name: "P1" });
  return g;
}
const actNow = (g, move) => bj.act(g, g.toAct.seat, move);

// ---------------------------------------------------------------------------
test("handValue: hard, soft, and ace demotion", () => {
  assert.deepEqual(handValue([{ r: "10" }, { r: "9" }]), { total: 19, soft: false, busted: false });
  assert.deepEqual(handValue([{ r: "A" }, { r: "6" }]), { total: 17, soft: true, busted: false });
  assert.deepEqual(handValue([{ r: "A" }, { r: "6" }, { r: "10" }]), { total: 17, soft: false, busted: false });
  assert.deepEqual(handValue([{ r: "A" }, { r: "A" }]), { total: 12, soft: true, busted: false });
  assert.equal(handValue([{ r: "K" }, { r: "Q" }, { r: "5" }]).busted, true);
});

test("isNatural: two-card 21 only, never from a split", () => {
  assert.equal(isNatural([{ r: "A" }, { r: "K" }]), true);
  assert.equal(isNatural([{ r: "A" }, { r: "K" }], true), false); // fromSplit
  assert.equal(isNatural([{ r: "7" }, { r: "7" }, { r: "7" }]), false);
});

// ---------------------------------------------------------------------------
test("plain win: 20 beats dealer 18, pays even money", () => {
  const g = game(["10S", "9D", "10H", "9C"]);
  bj.placeBet(g, 0, 10, 1000);
  bj.deal(g);
  assert.equal(g.phase, bj.PHASES.PLAYER);
  actNow(g, "stand");
  assert.equal(g.phase, bj.PHASES.SETTLE);
  assert.equal(g.seats[0].net, +10); // returned 20 − committed 10
});

test("blackjack pays 3:2 regardless of dealer (non-natural dealer)", () => {
  const g = game(["AS", "9D", "KH", "7C", "8S"]); // dealer 16 → draws 8 → 24 bust
  bj.placeBet(g, 0, 10, 1000);
  bj.deal(g);
  assert.equal(g.phase, bj.PHASES.SETTLE); // player natural, no actions, dealer plays out
  assert.equal(g.seats[0].net, +15); // 10 + floor(10*3/2)=15 back ⇒ net +15
  assert.equal(g.results.seats[0].hands[0].outcome, "blackjack");
});

test("3:2 rounds the profit DOWN on an odd wager", () => {
  const g = game(["AS", "9D", "KH", "7C", "8S"]);
  bj.placeBet(g, 0, 5, 1000); // floor(5*3/2)=7
  bj.deal(g);
  assert.equal(g.seats[0].net, +7);
});

test("dealer blackjack: bare loss, but insurance makes the seat whole", () => {
  // dealer Ace up + King hole = natural; player 19 (non-natural).
  const noIns = game(["10S", "AD", "9H", "KC"]);
  bj.placeBet(noIns, 0, 10, 1000);
  assert.equal(bj.deal(noIns).phase, bj.PHASES.INSURANCE);
  bj.takeInsurance(noIns, 0, false, 1000);
  bj.closeInsurance(noIns);
  assert.equal(noIns.phase, bj.PHASES.SETTLE);
  assert.equal(noIns.seats[0].net, -10);

  const withIns = game(["10S", "AD", "9H", "KC"]);
  bj.placeBet(withIns, 0, 10, 1000);
  bj.deal(withIns);
  const r = bj.takeInsurance(withIns, 0, true, 1000);
  assert.equal(r.debit, 5); // half the bet
  bj.closeInsurance(withIns);
  assert.equal(withIns.seats[0].net, 0); // lost 10 on the hand, won 10 on insurance
  assert.equal(withIns.results.seats[0].insuranceWon, true);
});

test("player blackjack vs dealer blackjack is a push", () => {
  const g = game(["AS", "AD", "KH", "KC"]); // both naturals, dealer Ace up
  bj.placeBet(g, 0, 10, 1000);
  bj.deal(g);
  bj.takeInsurance(g, 0, false, 1000);
  bj.closeInsurance(g);
  assert.equal(g.seats[0].net, 0);
  assert.equal(g.results.seats[0].hands[0].outcome, "push");
});

test("double down: doubled wager wins double", () => {
  const g = game(["5S", "9D", "6H", "7C", "10S", "6D"]); // player 11 → double draws 10 = 21; dealer 16 → 6 = 22 bust
  bj.placeBet(g, 0, 10, 1000);
  bj.deal(g);
  assert.ok(bj.legalMoves(g, 0).includes("double"));
  actNow(g, "double");
  assert.equal(g.phase, bj.PHASES.SETTLE);
  assert.equal(g.seats[0].net, +20); // committed 20, back 40
  assert.equal(g.seats[0].committed, 20);
});

test("split a pair: two hands, both settle independently", () => {
  // 8,8 split → each draws a 10 (18); dealer 16 → 10 = 26 bust ⇒ both win.
  const g = game(["8S", "6D", "8H", "10C", "10D", "10H", "10S"]);
  bj.placeBet(g, 0, 10, 1000);
  bj.deal(g);
  assert.ok(bj.legalMoves(g, 0).includes("split"));
  actNow(g, "split");
  assert.equal(g.seats[0].hands.length, 2);
  actNow(g, "stand"); // hand A (18)
  actNow(g, "stand"); // hand B (18)
  assert.equal(g.phase, bj.PHASES.SETTLE);
  assert.equal(g.seats[0].committed, 20);
  assert.equal(g.seats[0].net, +20); // both hands win even money
});

test("split aces get exactly one card and never count as a natural 21", () => {
  // A,A split → A+K=21 (NOT blackjack), A+9=20; dealer 17 stands ⇒ both win.
  const g = game(["AS", "9D", "AH", "8C", "KD", "9S"]);
  bj.placeBet(g, 0, 10, 1000);
  bj.deal(g);
  actNow(g, "split");
  // No actions remain (one card each, no resplit) → already settled.
  assert.equal(g.phase, bj.PHASES.SETTLE);
  const hands = g.results.seats[0].hands;
  assert.equal(hands.length, 2);
  assert.equal(hands[0].outcome, "win");
  assert.equal(hands.every((h) => h.outcome === "win"), true);
  // The 21 made from a split ace must be paid as a win (even money), not 3:2.
  assert.equal(g.seats[0].net, +20);
});

test("late surrender returns half the bet", () => {
  const g = game(["10S", "10D", "6H", "7C"]); // 16 vs dealer 10-up; hole 7 (no dealer BJ)
  bj.placeBet(g, 0, 10, 1000);
  bj.deal(g);
  assert.ok(bj.legalMoves(g, 0).includes("surrender"));
  actNow(g, "surrender");
  assert.equal(g.phase, bj.PHASES.SETTLE);
  assert.equal(g.seats[0].net, -5);
});

test("ten-up dealer blackjack ends the round before any player action (no insurance)", () => {
  const g = game(["9S", "10D", "8H", "AC"]); // dealer 10-up, Ace hole = 21
  bj.placeBet(g, 0, 10, 1000);
  const res = bj.deal(g);
  assert.equal(res.phase, bj.PHASES.SETTLE);
  assert.equal(g.dealer.natural, true);
  assert.equal(g.seats[0].net, -10);
});

test("the view never leaks the hole card or the shoe order", () => {
  const g = game(["10S", "9D", "10H", "9C"]);
  bj.placeBet(g, 0, 10, 1000);
  bj.deal(g); // player phase, dealer hole still down
  const v = bj.view(g, 0);
  assert.equal(v.dealer.cards[1].down, true); // hole hidden
  assert.equal(v.dealer.cards[0].down, undefined); // up card shown
  assert.equal(v.shoe.serverSeed, null); // seed withheld until reveal
  assert.equal("cards" in v.shoe, false); // raw shoe order never present
  assert.ok(typeof v.shoe.commit === "string" && v.shoe.commit.length === 64);
});

test("legalMoves is empty when it is not your turn / wrong phase", () => {
  const g = game(["10S", "9D", "10H", "9C"]);
  bj.placeBet(g, 0, 10, 1000);
  assert.deepEqual(bj.legalMoves(g, 0), []); // still betting
});

test("bet validation: below min, no practical max, insufficient funds, and bad amount", () => {
  const g = game(["10S", "9D", "10H", "9C"]);
  assert.equal(bj.placeBet(g, 0, 1, 1000).error, "below_min");
  // No max bet now — a big stake is allowed as long as you can cover it.
  assert.equal(bj.placeBet(g, 0, 999999, 2_000_000).debit, 999999);
  bj.clearBet(g, 0); // reset the standing bet so the deltas below start from 0
  assert.equal(bj.placeBet(g, 0, 9_000_000, 1000).error, "insufficient"); // bankroll is the only ceiling
  assert.equal(bj.placeBet(g, 0, "abc", 1000).error, "bad_amount"); // non-numeric guard
  assert.equal(bj.placeBet(g, 0, 50, 1000).debit, 50);
});

// ---------------------------------------------------------------------------
// Monte-Carlo: chip conservation + a sane house edge under "mimic the dealer".
// Mimic-the-dealer (hit < 17, no double/split/insurance) is a well-known ~5.5%
// house-edge strategy — a wrong payout would blow this band wide open.
test("monte-carlo: chip conservation and a plausible house edge", () => {
  const g = bj.createGame(rules({ penetration: 0.75 }), { serverSeed: "deadbeef".repeat(8), clientSeed: "test" });
  bj.sit(g, 0, { id: "mc", name: "MC" });
  const ROUNDS = 30000;
  const BET = 10;
  let bankroll = 1_000_000;
  const start = bankroll;
  let wagered = 0;

  for (let i = 0; i < ROUNDS; i++) {
    bj.maybeReshuffle(g);
    const pb = bj.placeBet(g, 0, BET, bankroll);
    bankroll -= pb.debit;
    wagered += BET;
    let res = bj.deal(g);
    if (res.phase === bj.PHASES.INSURANCE) {
      bj.takeInsurance(g, 0, false, bankroll); // never insure
      res = bj.closeInsurance(g);
    }
    while (g.phase === bj.PHASES.PLAYER) {
      const seat = g.toAct.seat;
      const hand = g.seats[seat].hands[g.seats[seat].handIdx];
      const v = handValue(hand.cards);
      bj.act(g, seat, v.total < 17 ? "hit" : "stand");
    }
    bankroll += g.results.seats[0].returned;
    bj.endRound(g);
    assert.ok(bankroll >= 0, "bankroll must never go negative");
  }

  const houseEdge = (start - bankroll) / wagered;
  assert.ok(houseEdge > 0.0 && houseEdge < 0.12, `house edge out of band: ${(houseEdge * 100).toFixed(2)}%`);
});

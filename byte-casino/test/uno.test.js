import { test } from "node:test";
import assert from "node:assert/strict";

import * as uno from "../lib/uno.js";

const C = (color, value) => ({ color, value });

function twoPlayerPlaying(p0hand, top, activeColor = top.color) {
  const g = uno.createGame(uno.defaultRules());
  uno.sit(g, 0, { id: "a", name: "A" });
  uno.sit(g, 1, { id: "b", name: "B" });
  g.phase = uno.PHASES.PLAYING;
  g.discard = [top];
  g.activeColor = activeColor;
  g.current = 0;
  g.direction = 1;
  g.seats[0].hand = p0hand;
  g.seats[1].hand = [C("Y", "9"), C("Y", "8"), C("Y", "7")];
  g.deck = Array.from({ length: 20 }, () => C("B", "0")); // a draw pile so draws/penalties work
  return g;
}

test("the deck is 108 cards with the right composition", () => {
  const d = uno.buildDeck();
  assert.equal(d.length, 108);
  assert.equal(d.filter((c) => c.value === "wild").length, 4);
  assert.equal(d.filter((c) => c.value === "wild4").length, 4);
  assert.equal(d.filter((c) => c.color === "R" && c.value === "0").length, 1);
  assert.equal(d.filter((c) => c.color === "R" && c.value === "5").length, 2);
  assert.equal(d.filter((c) => c.value === "skip").length, 8); // 2 per colour
});

test("cardPoints: number = face, action = 20, wild = 50", () => {
  assert.equal(uno.cardPoints(C("R", "7")), 7);
  assert.equal(uno.cardPoints(C("G", "skip")), 20);
  assert.equal(uno.cardPoints(C("W", "wild4")), 50);
});

test("startRound deals 7 to each, flips a non-wild start, antes accounted by the room", () => {
  const g = uno.createGame(uno.defaultRules());
  uno.sit(g, 0, { id: "a", name: "A" });
  uno.sit(g, 1, { id: "b", name: "B" });
  uno.sit(g, 2, { id: "c", name: "C" });
  assert.equal(uno.startRound(g).ok, true);
  assert.equal(g.phase, uno.PHASES.PLAYING);
  for (const i of [0, 1, 2]) assert.ok(g.seats[i].hand.length >= 7); // ≥7 (start action may add)
  assert.notEqual(g.discard[g.discard.length - 1].color, "W"); // start is coloured
  assert.equal(g.deck.length + g.seats.reduce((n, s) => n + s.hand.length, 0) + g.discard.length, 108);
});

test("legalPlays matches by colour, value, or wild", () => {
  const g = twoPlayerPlaying([C("R", "3"), C("B", "5"), C("W", "wild"), C("G", "2")], C("R", "5"), "R");
  assert.deepEqual(uno.legalPlays(g, 0), [0, 1, 2]); // R3 (colour), B5 (value), wild; not G2
});

test("playing a number card advances the turn", () => {
  const g = twoPlayerPlaying([C("R", "3"), C("G", "2")], C("R", "5"), "R");
  const r = uno.play(g, 0, 0);
  assert.equal(r.ok, true);
  assert.equal(g.activeColor, "R");
  assert.equal(g.current, 1);
});

test("skip skips the next player; draw2 now OPENS A STACK (no immediate draw/skip)", () => {
  let g = twoPlayerPlaying([C("R", "skip"), C("G", "2")], C("R", "5"), "R");
  uno.play(g, 0, 0);
  assert.equal(g.current, 0); // skip → back to seat 0

  g = twoPlayerPlaying([C("R", "draw2"), C("G", "2")], C("R", "5"), "R");
  uno.play(g, 0, 0);
  assert.equal(g.seats[1].hand.length, 3); // NOT drawn yet — the +2 is pending on the stack
  assert.equal(g.toDraw, 2);
  assert.equal(g.drawType, "draw2");
  assert.equal(g.current, 1); // passes to seat 1 to respond (stack another draw2 or take 2)
});

test("STACK: a draw2 stacks onto a draw2 (+2 each), and only a matching draw card is legal", () => {
  const g = twoPlayerPlaying([C("R", "draw2"), C("G", "9")], C("R", "5"), "R");
  g.seats[1].hand = [C("B", "draw2"), C("Y", "9")]; // seat 1 holds a (different-colour) draw2
  uno.play(g, 0, 0); // stack of 2 → seat 1
  assert.equal(g.current, 1);
  assert.equal(uno.play(g, 1, 0).ok, true); // stack the draw2 (colour-agnostic on a stack)
  assert.equal(g.toDraw, 4);
  assert.equal(g.drawType, "draw2");
  assert.equal(g.current, 0);
  assert.deepEqual(uno.legalPlays(g, 0), []); // seat 0 holds only [G9] → cannot stack
});

test("STACK: taking the stack draws the full accumulated total and ends your turn", () => {
  const g = twoPlayerPlaying([C("R", "draw2"), C("G", "9")], C("R", "5"), "R");
  g.seats[1].hand = [C("Y", "9"), C("Y", "8")]; // no draw2 → must take
  uno.play(g, 0, 0);
  const r = uno.draw(g, 1); // take the stack
  assert.equal(r.took, 2);
  assert.equal(g.seats[1].hand.length, 4); // 2 held + 2 taken
  assert.equal(g.toDraw, 0);
  assert.equal(g.drawType, null);
  assert.equal(g.current, 0); // turn moves on after taking
});

test("STACK: you cannot escape a draw stack with a non-draw card", () => {
  const g = twoPlayerPlaying([C("R", "draw2"), C("G", "9")], C("R", "5"), "R");
  g.seats[1].hand = [C("R", "9"), C("Y", "draw2")]; // R9 matches colour but is NOT a draw card
  uno.play(g, 0, 0);
  assert.equal(uno.play(g, 1, 0).error, "illegal"); // can't dump R9 onto the stack
  assert.equal(uno.play(g, 1, 1).ok, true); // a draw2 (any colour) CAN stack
  assert.equal(g.toDraw, 4);
});

test("reverse acts as skip in a 2-player game", () => {
  const g = twoPlayerPlaying([C("R", "reverse"), C("G", "2")], C("R", "5"), "R");
  uno.play(g, 0, 0);
  assert.equal(g.direction, -1);
  assert.equal(g.current, 0); // 2-player reverse = skip
});

test("wild-draw-four is illegal while you hold the active colour; legal opens a +4 STACK", () => {
  const g = twoPlayerPlaying([C("W", "wild4"), C("R", "2")], C("R", "5"), "R");
  assert.equal(uno.play(g, 0, 0, "B").error, "wild4_illegal"); // still holding R2
  // legal once you have no matching colour — and it opens a +4 stack (not an immediate draw)
  const g2 = twoPlayerPlaying([C("W", "wild4"), C("G", "2")], C("R", "5"), "R");
  const r = uno.play(g2, 0, 0, "B");
  assert.equal(r.ok, true);
  assert.equal(g2.activeColor, "B");
  assert.equal(g2.toDraw, 4);
  assert.equal(g2.drawType, "wild4");
  assert.equal(g2.seats[1].hand.length, 3); // pending — seat 1 stacks another wild4 or takes 4
});

test("STACK: wild4 stacks onto wild4 (legality bypassed mid-stack), then is taken (4+4=8)", () => {
  const g = twoPlayerPlaying([C("W", "wild4"), C("G", "9")], C("R", "5"), "R"); // no R held → legal
  g.seats[1].hand = [C("W", "wild4"), C("Y", "9")];
  assert.equal(uno.play(g, 0, 0, "B").ok, true);
  assert.equal(g.toDraw, 4);
  assert.equal(uno.play(g, 1, 0, "Y").ok, true); // stack a wild4 — no hold-colour check on a stack
  assert.equal(g.toDraw, 8);
  assert.equal(g.current, 0);
  const r = uno.draw(g, 0); // seat 0 has only [G9] → take 8
  assert.equal(r.took, 8);
  assert.equal(g.toDraw, 0);
  assert.equal(g.seats[0].hand.length, 9); // 1 held + 8 taken
});

test("UNO race: playing to 1 card opens the race; the placer's one press is safe", () => {
  const g = twoPlayerPlaying([C("R", "3"), C("R", "4")], C("R", "5"), "R");
  uno.play(g, 0, 0); // seat 0 → exactly 1 card → race opens for seat 0
  assert.equal(g.seats[0].hand.length, 1);
  assert.ok(g.unoRace && g.unoRace.seat === 0);
  assert.equal(uno.callUno(g, 0).called, true); // the placer calls their own UNO
  assert.equal(g.unoRace, null);
  assert.equal(g.seats[0].saidUno, true);
  assert.equal(g.seats[0].hand.length, 1); // no penalty
});

test("UNO race: another player double-pressing FIRST catches the placer → they draw 2", () => {
  const g = twoPlayerPlaying([C("R", "3"), C("R", "4")], C("R", "5"), "R");
  uno.play(g, 0, 0); // seat 0 → 1 card, race open
  assert.equal(uno.callUno(g, 1).catching, true); // catcher press 1 (not enough)
  assert.ok(g.unoRace); // still open
  const r = uno.callUno(g, 1); // catcher press 2 → caught
  assert.equal(r.caught, true);
  assert.equal(r.victim, 0);
  assert.equal(g.seats[0].hand.length, 1 + uno.defaultRules().unoPenalty); // drew the penalty
  assert.equal(g.unoRace, null);
});

test("UNO race: the placer's single press beats a catcher who only pressed once", () => {
  const g = twoPlayerPlaying([C("R", "3"), C("R", "4")], C("R", "5"), "R");
  uno.play(g, 0, 0);
  uno.callUno(g, 1); // catcher: 1 press
  assert.equal(uno.callUno(g, 0).called, true); // placer calls before the 2nd catch → safe
  assert.equal(g.seats[0].hand.length, 1);
  assert.equal(uno.callUno(g, 1).noop, true); // a late catch press is now a harmless no-op
});

test("UNO race: pressing with nobody at 1 card is a harmless no-op", () => {
  const g = twoPlayerPlaying([C("R", "3"), C("R", "4")], C("R", "5"), "R");
  assert.equal(uno.callUno(g, 1).noop, true);
  assert.equal(g.unoRace, null);
});

test("REGRESSION: turn order survives the CURRENT player leaving mid-round (no wrong-seat skip)", () => {
  function fourPlaying(dir) {
    const g = uno.createGame(uno.defaultRules());
    for (let i = 0; i < 4; i++) uno.sit(g, i, { id: "p" + i, name: "P" + i });
    g.phase = uno.PHASES.PLAYING;
    g.discard = [C("R", "5")];
    g.activeColor = "R";
    g.direction = dir;
    g.current = 2;
    for (const s of uno.occupiedSeats(g)) s.hand = [C("Y", "9")]; // unplayable → draw+pass advances
    g.deck = Array.from({ length: 20 }, () => C("B", "0"));
    return g;
  }
  let g = fourPlaying(1);
  uno.leave(g, 2); // seat 2 (whose turn it is) departs mid-round
  uno.draw(g, 2);
  uno.pass(g, 2); // the turn-timeout resolution
  assert.equal(g.current, 3); // true next live seat after 2 going forward (was wrongly 1)

  g = fourPlaying(-1);
  uno.leave(g, 2);
  uno.draw(g, 2);
  uno.pass(g, 2);
  assert.equal(g.current, 1); // mirror: true predecessor (was wrongly 3)
});

test("FORCED PLAY: a playable draw MUST be played (only it is legal); the pre-held card can't be played", () => {
  // seat 0 holds only an UNPLAYABLE card so a draw is required; the drawn card is playable.
  const g = twoPlayerPlaying([C("G", "3")], C("R", "2"), "R"); // G3 is not playable on active R
  g.deck = [C("R", "9")]; // the drawn card IS playable
  const d = uno.draw(g, 0);
  assert.equal(d.canPlay, true);
  assert.equal(g.current, 0); // still your turn — you MUST play the drawn card (no pass)
  assert.equal(g.drewThisTurn, true);
  assert.deepEqual(uno.legalPlays(g, 0), [1]); // only the drawn R9 (idx 1), not the held G3
  assert.notEqual(uno.play(g, 0, 0).ok, true); // can't play the held G3 (it isn't the drawn card)
  assert.equal(uno.play(g, 0, 1, undefined).ok, true); // playing the drawn card is fine
});

test("REGRESSION: a reverse flipped as the START card acts as skip in a 2-player game", () => {
  const deck = [C("R", "reverse")]; // dealt LAST (pop from the end) → the start flip
  for (let i = 0; i < 14; i++) deck.push(C("Y", String(i % 9))); // 7 non-wild cards each
  const g = uno.createGame(uno.defaultRules(), { deck });
  uno.sit(g, 0, { id: "a", name: "A" });
  uno.sit(g, 1, { id: "b", name: "B" });
  assert.equal(uno.startRound(g).ok, true);
  assert.equal(g.discard[0].value, "reverse");
  assert.equal(g.direction, -1);
  assert.equal(g.current, 1); // seat 0 (dealer's left) is skipped → seat 1 opens
});

test("emptying your hand wins the round", () => {
  const g = twoPlayerPlaying([C("R", "3")], C("R", "5"), "R");
  g.seats[0].saidUno = true;
  const r = uno.play(g, 0, 0);
  assert.equal(g.phase, uno.PHASES.ROUND_OVER);
  assert.equal(g.winner, 0);
  assert.ok(r.events.some((e) => e.type === "win"));
});

test("an unplayable draw advances the turn AUTOMATICALLY (the Pass button is gone)", () => {
  const g = twoPlayerPlaying([C("G", "2")], C("R", "5"), "R"); // nothing playable
  assert.deepEqual(uno.legalPlays(g, 0), []);
  g.deck = [C("B", "0")]; // drawn card unplayable on active R
  const d = uno.draw(g, 0);
  assert.equal(d.ok, true);
  assert.equal(d.canPlay, false);
  assert.equal(g.seats[0].hand.length, 2);
  assert.equal(g.current, 1); // auto-advanced — no pass action needed/exists
});

test("the view hides other players' hands (only counts) but shows your own", () => {
  const g = twoPlayerPlaying([C("R", "3"), C("B", "5")], C("R", "5"), "R");
  const v0 = uno.view(g, 0);
  assert.ok(Array.isArray(v0.seats[0].hand)); // you see your hand
  assert.equal(v0.seats[1].hand, undefined); // not the opponent's
  assert.equal(v0.seats[1].count, 3); // just the count
  assert.equal(uno.view(g, 1).seats[0].hand, undefined); // seat 0 hand hidden from viewer 1 (JSON drops it)
});

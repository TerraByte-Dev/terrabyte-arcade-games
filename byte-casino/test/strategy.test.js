import { test } from "node:test";
import assert from "node:assert/strict";

import { recommend, handTotal } from "../public/strategy.js";

const card = (r) => ({ r });
const h = (...rs) => rs.map(card);
const ALL = ["hit", "stand", "double", "split", "surrender"];
const HS = ["hit", "stand"];

// recommend(cards, dealerUp, legal) — Terrabyte Standard: 6-deck S17, DAS, late surrender.

test("handTotal counts a usable ace as 11, demotes it on bust", () => {
  assert.deepEqual(handTotal(h("A", "7")), { total: 18, soft: true });
  assert.deepEqual(handTotal(h("A", "7", "K")), { total: 18, soft: false }); // ace demoted
  assert.deepEqual(handTotal(h("10", "6")), { total: 16, soft: false });
  assert.deepEqual(handTotal(h("A", "A")), { total: 12, soft: true });
});

test("hard 16 vs 10 → surrender when allowed, else hit", () => {
  assert.equal(recommend(h("10", "6"), "K", ALL), "surrender");
  assert.equal(recommend(h("10", "6"), "K", HS), "hit");
});

test("hard 16 vs 6 → stand; 16 vs 7 → hit", () => {
  assert.equal(recommend(h("10", "6"), "6", ALL), "stand");
  assert.equal(recommend(h("10", "6"), "7", ALL), "hit");
});

test("hard 15 surrenders only vs 10 (S17)", () => {
  assert.equal(recommend(h("10", "5"), "K", ALL), "surrender");
  assert.equal(recommend(h("10", "5"), "9", ALL), "hit"); // not vs 9
  assert.equal(recommend(h("10", "5"), "A", ALL), "hit"); // not vs A on S17
});

test("hard 11 → double vs 10, but HIT vs Ace on S17", () => {
  assert.equal(recommend(h("6", "5"), "10", ALL), "double");
  assert.equal(recommend(h("6", "5"), "A", ALL), "hit"); // the S17-specific call
});

test("hard 9 doubles vs 3-6 only", () => {
  assert.equal(recommend(h("5", "4"), "3", ALL), "double");
  assert.equal(recommend(h("5", "4"), "2", ALL), "hit");
  assert.equal(recommend(h("5", "4"), "7", ALL), "hit");
});

test("hard 12 stands only vs 4-6", () => {
  assert.equal(recommend(h("10", "2"), "4", ALL), "stand");
  assert.equal(recommend(h("10", "2"), "3", ALL), "hit");
});

test("double-or-hit downgrades to hit when doubling isn't legal", () => {
  assert.equal(recommend(h("5", "5"), "6", HS), "hit"); // 10 wants double, can't → hit
});

test("soft 18 (A,7): double/stand vs low, stand vs 2/7/8, hit vs 9-A", () => {
  assert.equal(recommend(h("A", "7"), "2", ALL), "stand");
  assert.equal(recommend(h("A", "7"), "3", ALL), "double"); // Ds → double when allowed
  assert.equal(recommend(h("A", "7"), "3", HS), "stand"); // Ds → stand when can't double
  assert.equal(recommend(h("A", "7"), "8", ALL), "stand");
  assert.equal(recommend(h("A", "7"), "9", ALL), "hit");
  assert.equal(recommend(h("A", "7", "5"), "9", HS), "hit"); // multi-card soft 18 vs 9
});

test("soft 13/17 doubling bands", () => {
  assert.equal(recommend(h("A", "2"), "5", ALL), "double");
  assert.equal(recommend(h("A", "2"), "4", ALL), "hit");
  assert.equal(recommend(h("A", "6"), "3", ALL), "double");
  assert.equal(recommend(h("A", "6"), "2", ALL), "hit");
});

test("soft 19 (A,8) doubles vs 6 (S17), stands everywhere else", () => {
  assert.equal(recommend(h("A", "8"), "6", ALL), "double"); // the S17 A,8-vs-6 Ds cell
  assert.equal(recommend(h("A", "8"), "6", HS), "stand"); // Ds → stand when double not legal
  assert.equal(recommend(h("A", "8"), "5", ALL), "stand");
  assert.equal(recommend(h("A", "8"), "9", ALL), "stand");
  assert.equal(recommend(h("A", "9"), "6", ALL), "stand"); // soft 20 always stands
});

test("pairs: A,A and 8,8 always split", () => {
  assert.equal(recommend(h("A", "A"), "K", ALL), "split");
  assert.equal(recommend(h("8", "8"), "K", ALL), "split"); // split 8s vs 10 (not surrender) on S17
});

test("pair 9,9 stands vs 7/10/A, splits otherwise", () => {
  assert.equal(recommend(h("9", "9"), "7", ALL), "stand");
  assert.equal(recommend(h("9", "9"), "10", ALL), "stand");
  assert.equal(recommend(h("9", "9"), "A", ALL), "stand");
  assert.equal(recommend(h("9", "9"), "9", ALL), "split");
  assert.equal(recommend(h("9", "9"), "6", ALL), "split");
});

test("pair 5,5 is never split — played as hard 10", () => {
  assert.equal(recommend(h("5", "5"), "6", ALL), "double");
  assert.equal(recommend(h("5", "5"), "10", ALL), "hit");
});

test("pair 2,2 splits vs 2-7 (DAS), hits vs 8", () => {
  assert.equal(recommend(h("2", "2"), "3", ALL), "split");
  assert.equal(recommend(h("2", "2"), "8", ALL), "hit");
});

test("unsplittable pair falls back to the total rule", () => {
  // 8,8 vs 10 with no split legal → hard 16 vs 10 → surrender (if legal) else hit
  assert.equal(recommend(h("8", "8"), "K", ["hit", "stand", "surrender"]), "surrender");
  assert.equal(recommend(h("8", "8"), "K", HS), "hit");
});

test("never advises an illegal move", () => {
  for (const up of ["2", "6", "9", "10", "A"]) {
    for (const cards of [h("10", "6"), h("A", "7"), h("8", "8"), h("5", "6")]) {
      const move = recommend(cards, up, HS);
      assert.ok(HS.includes(move), `${move} must be legal`);
    }
  }
});

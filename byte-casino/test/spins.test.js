import { test } from "node:test";
import assert from "node:assert/strict";

import {
  rollWheel,
  readyInMs,
  REGULAR_WHEEL,
  SUPER_WHEEL,
  REGULAR_SPIN_MS,
  SUPER_SPIN_MS,
  cooldownFor,
} from "../public/spins.js";

test("the advertised maxima are 10,000 (regular) and 100,000 (super)", () => {
  assert.equal(Math.max(...REGULAR_WHEEL.map((s) => s.amount)), 10_000);
  assert.equal(Math.max(...SUPER_WHEEL.map((s) => s.amount)), 100_000);
});

test("rnd=0 lands the smallest segment, rnd→1 lands the largest", () => {
  assert.deepEqual(rollWheel("regular", () => 0), { index: 0, amount: 200 });
  assert.deepEqual(rollWheel("super", () => 0), { index: 0, amount: 7500 });
  assert.deepEqual(rollWheel("regular", () => 0.99999), { index: 6, amount: 10_000 });
  assert.deepEqual(rollWheel("super", () => 0.99999), { index: 6, amount: 100_000 });
});

test("every roll is a real wheel segment within bounds", () => {
  const regAmounts = new Set(REGULAR_WHEEL.map((s) => s.amount));
  const supAmounts = new Set(SUPER_WHEEL.map((s) => s.amount));
  let i = 0;
  for (let n = 0; n < 2000; n++) {
    // deterministic pseudo-random sweep across [0,1)
    const r = ((i = (i * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const reg = rollWheel("regular", () => r);
    const sup = rollWheel("super", () => r);
    assert.ok(regAmounts.has(reg.amount) && reg.amount >= 200 && reg.amount <= 10_000);
    assert.ok(supAmounts.has(sup.amount) && sup.amount >= 7500 && sup.amount <= 100_000);
  }
});

test("cooldown durations are 30 min / 6 h", () => {
  assert.equal(REGULAR_SPIN_MS, 30 * 60 * 1000);
  assert.equal(SUPER_SPIN_MS, 6 * 60 * 60 * 1000);
  assert.equal(cooldownFor("regular"), REGULAR_SPIN_MS);
  assert.equal(cooldownFor("super"), SUPER_SPIN_MS);
});

test("readyInMs is 0 when due, full cooldown right after a spin", () => {
  const now = 1_000_000_000;
  assert.equal(readyInMs("regular", now - REGULAR_SPIN_MS, now), 0); // exactly due
  assert.equal(readyInMs("regular", now - REGULAR_SPIN_MS - 5, now), 0); // overdue
  assert.equal(readyInMs("regular", now, now), REGULAR_SPIN_MS); // just spun
  assert.equal(readyInMs("super", 0, now), 0); // never spun → available
});

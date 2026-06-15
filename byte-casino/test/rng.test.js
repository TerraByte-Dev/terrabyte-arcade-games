import { test } from "node:test";
import assert from "node:assert/strict";

import { newServerSeed, commit, makeRng, shuffle, reproduceShuffle } from "../lib/rng.js";
import { buildShoe, cardCode } from "../lib/deck.js";

test("commit-reveal: the same seed always reproduces the same shuffle", () => {
  const seed = newServerSeed();
  const client = "alice";
  const ordered = () => buildShoe(6);
  const a = reproduceShuffle(ordered, seed, client).map(cardCode);
  const b = reproduceShuffle(ordered, seed, client).map(cardCode);
  assert.deepEqual(a, b); // deterministic
});

test("a different client seed yields a different shoe", () => {
  const seed = newServerSeed();
  const ordered = () => buildShoe(6);
  const a = reproduceShuffle(ordered, seed, "alice").map(cardCode);
  const b = reproduceShuffle(ordered, seed, "bob").map(cardCode);
  assert.notDeepEqual(a, b);
});

test("commit is a stable 64-hex sha256 of the seed", () => {
  const seed = "abc123";
  assert.equal(commit(seed), commit(seed));
  assert.match(commit(seed), /^[0-9a-f]{64}$/);
});

test("shuffle preserves the multiset of cards (nothing created or lost)", () => {
  const seed = newServerSeed();
  const before = buildShoe(6).map(cardCode).sort();
  const after = shuffle(buildShoe(6), makeRng(seed, "")).map(cardCode).sort();
  assert.deepEqual(after, before);
  assert.equal(after.length, 312);
});

test("makeRng is uniform-ish over [0,1)", () => {
  const rng = makeRng(newServerSeed(), "");
  const N = 100000;
  let sum = 0;
  const buckets = new Array(10).fill(0);
  for (let i = 0; i < N; i++) {
    const x = rng();
    assert.ok(x >= 0 && x < 1);
    sum += x;
    buckets[Math.floor(x * 10)]++;
  }
  const mean = sum / N;
  assert.ok(Math.abs(mean - 0.5) < 0.01, `mean ${mean}`);
  for (const b of buckets) assert.ok(Math.abs(b - N / 10) < N / 10 * 0.1, `bucket skew ${b}`);
});

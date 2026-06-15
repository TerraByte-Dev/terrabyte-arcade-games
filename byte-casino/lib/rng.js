/**
 * Provably-fair RNG for Byte Casino.
 *
 * Every shoe/shuffle (and, later, craps dice) uses commit-reveal:
 *   1. server picks a random `serverSeed`, publishes `commit = sha256(serverSeed)`
 *      BEFORE the deal — clients see the hash but not the seed.
 *   2. cards are drawn from a Fisher-Yates shuffle seeded by an HMAC stream over
 *      (serverSeed, clientSeed). The clientSeed can be contributed by a player so
 *      nobody (not even the server) can pick a known-good shoe after the fact.
 *   3. when the shoe is retired the server reveals `serverSeed`; anyone can
 *      recompute the exact shoe and confirm the deal was honest.
 *
 * This module is pure + dependency-free (node:crypto only) so it runs in tests
 * and headless harnesses identically to production.
 */

import { createHash, createHmac, randomBytes } from "node:crypto";

/** A fresh 256-bit server seed as hex. Kept secret until the shoe is revealed. */
export function newServerSeed() {
  return randomBytes(32).toString("hex");
}

/** The public commitment a client can later verify against the revealed seed. */
export function commit(serverSeed) {
  return createHash("sha256").update(serverSeed).digest("hex");
}

/**
 * A deterministic float stream in [0,1) derived from (serverSeed, clientSeed).
 * Uses successive HMAC-SHA256(serverSeed, `${clientSeed}:${counter}`) blocks as
 * an entropy pool — same inputs always reproduce the same stream (verifiable).
 */
export function makeRng(serverSeed, clientSeed = "") {
  let counter = 0;
  let pool = Buffer.alloc(0);
  let pos = 0;
  const refill = () => {
    pool = createHmac("sha256", serverSeed).update(`${clientSeed}:${counter++}`).digest();
    pos = 0;
  };
  return function next() {
    if (pos + 4 > pool.length) refill();
    const v = pool.readUInt32BE(pos);
    pos += 4;
    return v / 0x1_0000_0000;
  };
}

/** In-place Fisher-Yates using a [0,1) rng. Returns the same array for chaining. */
export function shuffle(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

/**
 * Recompute a shuffled order from a revealed seed — the verification path a
 * client (or an auditor) runs to confirm a shoe was not rigged.
 */
export function reproduceShuffle(makeOrdered, serverSeed, clientSeed = "") {
  return shuffle(makeOrdered(), makeRng(serverSeed, clientSeed));
}

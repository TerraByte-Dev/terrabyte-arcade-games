/**
 * Gauntlet of the Mad Byte — deterministic seeded RNG.
 *
 * THE determinism keystone. The netcode split (see README) has the server
 * broadcast one compact pattern event { type, shotId, params, origin, seed,
 * tick } and BOTH ends unfold the 200-400 live bullets locally from the SAME
 * seed through this SAME module. If the RNG drifted between client and server,
 * a bullet would be in a different place on each screen — invisible-bullet
 * death, the worst bug class in a perma-death game. So:
 *
 *   - Integer seeds in, deterministic float stream out (mulberry32).
 *   - No Math.random, no Date, no globals — pure functions only.
 *   - Sub-seeds derived by an integer hash so (runSeed, shotId, k) always
 *     yields the same stream regardless of evaluation order.
 *
 * mulberry32 is a small, fast, well-distributed 32-bit generator — ample for
 * danmaku jitter; we never need cryptographic quality.
 */

export type Rng = () => number;

/** A deterministic [0, 1) generator seeded by a 32-bit integer. */
export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return function next(): number {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Combine several integers into one well-mixed uint32 seed (xmur3-style).
 * Order-sensitive on purpose: (seed, shotId, bulletIndex) is a stable address
 * into the noise field, identical on server and client.
 */
export function hashSeeds(...nums: number[]): number {
  let h = 0x9e3779b9 ^ nums.length;
  for (let i = 0; i < nums.length; i += 1) {
    let k = nums[i] | 0;
    k = Math.imul(k, 0xcc9e2d51);
    k = (k << 15) | (k >>> 17);
    k = Math.imul(k, 0x1b873593);
    h ^= k;
    h = (h << 13) | (h >>> 19);
    h = (Math.imul(h, 5) + 0xe6546b64) | 0;
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Convenience: a generator addressed by (...ints). */
export function seededRng(...nums: number[]): Rng {
  return mulberry32(hashSeeds(...nums));
}

/** Uniform float in [min, max) from a generator. */
export function rangeFloat(rng: Rng, min: number, max: number): number {
  return min + (max - min) * rng();
}

/**
 * Necrobyte Rivals — seeded RNG (mulberry32).
 *
 * The authoritative match sim is DETERMINISTIC and does not use randomness for
 * gameplay (the baseline undead stream is a fixed schedule; combat is hitscan;
 * effects always apply) — this keeps the server cheap and the unit tests exact.
 * This generator exists for the CLIENT renderer's cosmetic jitter (death-burst
 * scatter, idle bob) where a touch of seeded variation looks nicer than none.
 */

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

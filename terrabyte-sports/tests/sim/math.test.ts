import { describe, expect, it } from "vitest";
import {
  FlickAnalyzer,
  gaussian,
  hashSeed,
  mulberry32,
  powerFromFlick
} from "../../src/sim/math";

describe("mulberry32 RNG", () => {
  it("is deterministic for a given seed", () => {
    const a = mulberry32(12345);
    const b = mulberry32(12345);
    for (let i = 0; i < 50; i += 1) expect(a()).toBe(b());
  });

  it("produces values in [0,1)", () => {
    const r = mulberry32(7);
    for (let i = 0; i < 1000; i += 1) {
      const v = r();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it("hashSeed is order-sensitive and stable", () => {
    expect(hashSeed(1, 2, 3)).toBe(hashSeed(1, 2, 3));
    expect(hashSeed(1, 2, 3)).not.toBe(hashSeed(3, 2, 1));
  });
});

describe("gaussian", () => {
  it("stays within ±3σ of the mean", () => {
    const r = mulberry32(99);
    for (let i = 0; i < 2000; i += 1) {
      const g = gaussian(r, 10, 2);
      expect(g).toBeGreaterThanOrEqual(10 - 6.001);
      expect(g).toBeLessThanOrEqual(10 + 6.001);
    }
  });
});

describe("powerFromFlick", () => {
  it("clamps to [0,1] and is monotonic in vPeak", () => {
    expect(powerFromFlick(0.2, 0.3, 2.2)).toBe(0); // below floor
    expect(powerFromFlick(2.5, 0.3, 2.2)).toBe(1); // above ceiling
    let prev = -1;
    for (let v = 0.3; v <= 2.2; v += 0.1) {
      const p = powerFromFlick(v, 0.3, 2.2);
      expect(p).toBeGreaterThanOrEqual(prev);
      prev = p;
    }
  });

  it("soft knee makes the mid-range generous (>linear)", () => {
    // At the midpoint of the speed range, ^0.8 power should exceed 0.5.
    const mid = powerFromFlick((0.3 + 2.2) / 2, 0.3, 2.2);
    expect(mid).toBeGreaterThan(0.5);
  });
});

describe("FlickAnalyzer", () => {
  it("reads peak speed and direction of a rightward flick", () => {
    const fa = new FlickAnalyzer(150);
    // Accelerate to the right then decelerate.
    const xs = [0, 2, 8, 20, 40, 70, 92, 100];
    xs.forEach((x, i) => fa.push({ t: i * 12, x, y: 0 }));
    const sig = fa.analyze();
    expect(sig.vPeak).toBeGreaterThan(0);
    expect(sig.dir.x).toBeGreaterThan(0.9); // pointing right
    expect(Math.abs(sig.dir.y)).toBeLessThan(0.2);
    expect(Math.abs(sig.curl)).toBeLessThan(0.2); // straight flick → ~no curl
  });

  it("reads a signed curl for a hooking path", () => {
    const fa = new FlickAnalyzer(200);
    // A path that curves (rightward then upward) → nonzero curl.
    const pts = [
      [0, 0],
      [10, 0],
      [22, -2],
      [34, -8],
      [44, -20],
      [50, -38]
    ];
    pts.forEach(([x, y], i) => fa.push({ t: i * 12, x, y }));
    const sig = fa.analyze();
    expect(Math.abs(sig.curl)).toBeGreaterThan(0.05);
  });

  it("returns a zeroed signature with too few samples", () => {
    const fa = new FlickAnalyzer();
    fa.push({ t: 0, x: 0, y: 0 });
    const sig = fa.analyze();
    expect(sig.vPeak).toBe(0);
    expect(sig.sampleCount).toBe(1);
  });
});

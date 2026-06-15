import { describe, expect, it } from "vitest";
import { battedBallAt, makeBattedBall } from "../../src/sim/physics";
import { FENCE_DISTANCE, FOUL_HALF_ANGLE } from "../../src/sim/constants";

describe("makeBattedBall", () => {
  it("is deterministic for a given seed", () => {
    const a = makeBattedBall(0.8, 0, 0.1, 9001);
    const b = makeBattedBall(0.8, 0, 0.1, 9001);
    expect(a).toEqual(b);
  });

  it("more power → more distance (same seed, launch, spray)", () => {
    const soft = makeBattedBall(0.2, -0.3, 0, 5);
    const hard = makeBattedBall(0.9, -0.3, 0, 5);
    expect(hard.distance).toBeGreaterThan(soft.distance);
  });

  it("a crushed ball at a good launch clears the fence (home run)", () => {
    const hr = makeBattedBall(1, -0.3, 0, 5);
    expect(hr.distance).toBeGreaterThanOrEqual(FENCE_DISTANCE);
    expect(hr.isHomeRun).toBe(true);
  });

  it("a soft pop-up is short and not a home run", () => {
    const bloop = makeBattedBall(0.25, 0.9, 0, 5);
    expect(bloop.distance).toBeLessThan(FENCE_DISTANCE);
    expect(bloop.isHomeRun).toBe(false);
  });

  it("is a home run IFF it clears the fence in fair territory — one wall constant, no HR/wall gap", () => {
    for (let pw = 0; pw <= 1.0001; pw += 0.05) {
      for (const s of [-1.0, -0.3, 0, 0.3, 1.0]) {
        const bb = makeBattedBall(pw, -0.2, s, 4242);
        expect(bb.isHomeRun).toBe(!bb.isFoul && bb.distance >= FENCE_DISTANCE);
      }
    }
  });

  it("pop-ups hang longer than liners", () => {
    const liner = makeBattedBall(0.8, -1, 0, 5);
    const popup = makeBattedBall(0.8, 1, 0, 5);
    expect(popup.hangMs).toBeGreaterThan(liner.hangMs);
  });

  it("extreme spray is flagged foul", () => {
    const foul = makeBattedBall(0.8, 0, 1.2, 5);
    expect(foul.isFoul).toBe(true);
    expect(foul.isHomeRun).toBe(false);
  });

  // Regression: the spray angle must drive BOTH the landing point AND the foul
  // flag (a prior bug clamped the landing tighter than the foul check, so balls
  // could be flagged foul yet land fair — and vice-versa).
  it("isFoul always agrees with where the ball actually lands, and a HR is never foul", () => {
    for (let s = -1.4; s <= 1.4; s += 0.05) {
      const bb = makeBattedBall(0.9, -0.2, s, 123);
      const landAngle = Math.atan2(bb.landing.x, bb.landing.y);
      expect(bb.isFoul).toBe(Math.abs(landAngle) > FOUL_HALF_ANGLE + 1e-9);
      if (bb.isHomeRun) expect(bb.isFoul).toBe(false);
    }
  });
});

describe("battedBallAt — roll", () => {
  it("a non-home-run ball never rolls PAST the fence (it stops at the wall)", () => {
    // Land just short of the fence, straightaway, hard enough to roll past it.
    const nearWall = { ...makeBattedBall(0.6, -0.3, 0, 5), landing: { x: 0, y: FENCE_DISTANCE - 2 }, isHomeRun: false, exitPower: 1 };
    for (let t = nearWall.hangMs; t < nearWall.hangMs + 6000; t += 150) {
      const s = battedBallAt(nearWall, t);
      expect(Math.hypot(s.pos.x, s.pos.y)).toBeLessThanOrEqual(FENCE_DISTANCE + 1e-6);
    }
  });
});

describe("battedBallAt", () => {
  it("starts at home, peaks mid-flight, and lands at the landing point", () => {
    const bb = makeBattedBall(0.7, 0.2, 0, 5);
    const start = battedBallAt(bb, 0);
    const mid = battedBallAt(bb, bb.hangMs / 2);
    const end = battedBallAt(bb, bb.hangMs);
    expect(start.height).toBeCloseTo(0, 5);
    expect(mid.height).toBeGreaterThan(start.height);
    expect(end.landed).toBe(true);
    expect(end.pos.x).toBeCloseTo(bb.landing.x, 5);
    expect(end.pos.y).toBeCloseTo(bb.landing.y, 5);
  });
});

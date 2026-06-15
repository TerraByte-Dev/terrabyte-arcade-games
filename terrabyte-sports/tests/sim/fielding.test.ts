import { describe, expect, it } from "vitest";
import {
  advanceRunners,
  applyWalk,
  basesFromLiveMs,
  isFlyOut,
  scoreOutcome,
  straightFieldOutcome
} from "../../src/sim/fielding";
import { makeBattedBall } from "../../src/sim/physics";
import type { Bases } from "../../src/sim/types";
import { BASE_DISTANCE, CATCH_WINDOW_MS, RUNNER_SPEED } from "../../src/sim/constants";

const empty: Bases = [false, false, false];

describe("basesFromLiveMs (runner physics)", () => {
  it("bases = bags the runner rounds by secure time; min a single, max an inside-park HR", () => {
    const tForBag = (n: number) => (n * BASE_DISTANCE) / RUNNER_SPEED * 1000; // ms to reach bag n
    expect(basesFromLiveMs(0)).toBe(1); // floor is always a single
    expect(basesFromLiveMs(tForBag(1) + 10)).toBe(1); // just past 1st → single
    expect(basesFromLiveMs(tForBag(2) + 10)).toBe(2); // past 2nd → double
    expect(basesFromLiveMs(tForBag(3) + 10)).toBe(3); // past 3rd → triple
    expect(basesFromLiveMs(tForBag(4) + 10)).toBe(4); // circled home → inside-park HR
    expect(basesFromLiveMs(999999)).toBe(4); // capped at 4
    let prev = 0;
    for (let ms = 0; ms <= 12000; ms += 250) {
      const b = basesFromLiveMs(ms);
      expect(b).toBeGreaterThanOrEqual(prev); // monotonic
      expect(b).toBeGreaterThanOrEqual(1);
      expect(b).toBeLessThanOrEqual(4);
      prev = b;
    }
  });
});

describe("advanceRunners", () => {
  it("a single with the bases empty puts the batter on first, no runs", () => {
    const r = advanceRunners(1, empty);
    expect(r.basesAfter).toEqual([true, false, false]);
    expect(r.runs).toBe(0);
  });

  it("a double scores a runner from second", () => {
    const r = advanceRunners(2, [false, true, false]);
    expect(r.runs).toBe(1);
    expect(r.basesAfter).toEqual([false, true, false]); // batter to second
  });

  it("a single with the bases loaded scores one and stays loaded", () => {
    const r = advanceRunners(1, [true, true, true]);
    expect(r.runs).toBe(1);
    expect(r.basesAfter).toEqual([true, true, true]);
  });

  it("a grand slam (4 bases) clears the bases and scores four", () => {
    const r = advanceRunners(4, [true, true, true]);
    expect(r.runs).toBe(4);
    expect(r.basesAfter).toEqual([false, false, false]);
  });
});

describe("applyWalk", () => {
  it("empty bases: batter to first only", () => {
    const r = applyWalk(empty);
    expect(r.basesAfter).toEqual([true, false, false]);
    expect(r.runs).toBe(0);
  });

  it("runner on first is forced to second", () => {
    const r = applyWalk([true, false, false]);
    expect(r.basesAfter).toEqual([true, true, false]);
    expect(r.runs).toBe(0);
  });

  it("bases loaded forces in a run", () => {
    const r = applyWalk([true, true, true]);
    expect(r.basesAfter).toEqual([true, true, true]);
    expect(r.runs).toBe(1);
  });
});

describe("isFlyOut", () => {
  it("is true iff the fielder reaches by hang + catch window", () => {
    expect(isFlyOut(1000, 1000)).toBe(true);
    expect(isFlyOut(1000 + CATCH_WINDOW_MS, 1000)).toBe(true);
    expect(isFlyOut(1000 + CATCH_WINDOW_MS + 1, 1000)).toBe(false);
  });
});

describe("scoreOutcome", () => {
  it("a home run scores everyone and clears the bases", () => {
    const hr = makeBattedBall(1, -0.3, 0, 5);
    const r = scoreOutcome(hr, { caught: false, secureMs: 0 }, [true, false, true]);
    expect(r.hitKind).toBe("homeRun");
    expect(r.runsScored).toBe(3); // two runners + batter
    expect(r.basesAfter).toEqual(empty);
  });

  it("a caught ball is an out and runners hold", () => {
    const bb = makeBattedBall(0.4, 0.6, 0, 5);
    const r = scoreOutcome(bb, { caught: true, secureMs: 0 }, [false, true, false]);
    expect(r.caught).toBe(true);
    expect(r.outs).toBe(1);
    expect(r.basesAfter).toEqual([false, true, false]);
  });

  it("a NON-caught batted ball is always at least a single (never 0 bases / an out)", () => {
    const bb = makeBattedBall(0.5, 0, 0, 5); // a routine non-HR ball
    for (const ms of [0, 500, 1500, 3000, 5000, 99999]) {
      const r = scoreOutcome(bb, { caught: false, secureMs: ms }, empty);
      expect(r.batterBases).toBeGreaterThanOrEqual(1);
      expect(r.hitKind).not.toBe("out");
    }
  });

  it("a ball loose long enough for the runner to circle is an INSIDE-THE-PARK HR", () => {
    const bb = makeBattedBall(0.6, -0.2, 0, 5); // a non-fence ball
    const r = scoreOutcome(bb, { caught: false, secureMs: 9000 }, [false, false, false]);
    expect(r.batterBases).toBe(4);
    expect(r.hitKind).toBe("homeRun");
    expect(r.runsScored).toBe(1); // the batter scores
  });
});

describe("straightFieldOutcome (the footrace)", () => {
  it("a lazy pop-up near the fielder is caught for an out", () => {
    const popup = makeBattedBall(0.3, 0.95, 0, 5);
    const r = straightFieldOutcome(popup, { x: 0, y: 22 }, empty);
    expect(r.caught).toBe(true);
    expect(r.hitKind).toBe("out");
  });

  it("a deep liner the fielder can't reach drops for extra bases", () => {
    const screamer = makeBattedBall(0.9, -0.7, 0, 5);
    const r = straightFieldOutcome(screamer, { x: 0, y: 22 }, empty);
    expect(r.caught).toBe(false);
    expect(r.batterBases).toBeGreaterThanOrEqual(2);
  });
});

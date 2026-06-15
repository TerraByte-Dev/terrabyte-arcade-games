import { describe, expect, it } from "vitest";
import { judgeTiming, resolveSwing } from "../../src/sim/swing";
import { makePitch } from "../../src/sim/pitch";
import type { SwingInput } from "../../src/sim/types";
import { FENCE_DISTANCE, TIMING_GOOD_MS, TIMING_PERFECT_MS, TIMING_WHIFF_MS } from "../../src/sim/constants";

const strike = makePitch({ targetX: 0, targetY: 0, type: "fastball", accuracy: 1 }, 1); // plate (0,0)
const lowStrike = makePitch({ targetX: 0, targetY: 0.8, type: "fastball", accuracy: 1 }, 1);

function swing(over: Partial<SwingInput>): SwingInput {
  return { zoneX: 0, zoneY: 0, swingType: "normal", timingMs: 0, ...over };
}

describe("judgeTiming", () => {
  it("classifies the windows per swing type", () => {
    expect(judgeTiming(0, "normal").quality).toBe("perfect");
    expect(judgeTiming(TIMING_PERFECT_MS.normal + 1, "normal").quality).toBe("good");
    expect(judgeTiming(-(TIMING_GOOD_MS.normal + 1), "normal").quality).toBe("early");
    expect(judgeTiming(TIMING_GOOD_MS.normal + 1, "normal").quality).toBe("late");
    expect(judgeTiming(TIMING_WHIFF_MS.normal + 1, "normal").quality).toBe("whiff");
  });

  it("power swing has the tightest window, contact the widest", () => {
    expect(TIMING_PERFECT_MS.power).toBeLessThan(TIMING_PERFECT_MS.normal);
    expect(TIMING_PERFECT_MS.normal).toBeLessThan(TIMING_PERFECT_MS.contact);
  });
});

describe("resolveSwing", () => {
  it("a zone placed away from the ball is a swing-and-miss", () => {
    const r = resolveSwing(swing({ zoneX: 1.3, zoneY: 1.3, swingType: "power" }), strike, 7);
    expect(r.result).toBe("whiff");
  });

  it("a zone on the ball with perfect timing makes solid contact", () => {
    const r = resolveSwing(swing({ zoneX: 0, zoneY: 0, swingType: "normal", timingMs: 0 }), strike, 7);
    expect(r.result).toBe("inPlay");
    expect(r.contactQuality).toBeGreaterThan(0.7);
  });

  it("bad timing whiffs even with the zone on the ball", () => {
    const r = resolveSwing(swing({ zoneX: 0, zoneY: 0, timingMs: 400 }), strike, 7);
    expect(r.result).toBe("whiff");
  });

  it("a barreled power swing on a low strike is a home run", () => {
    const r = resolveSwing(swing({ zoneX: 0, zoneY: 0.8, swingType: "power", timingMs: 0 }), lowStrike, 9);
    expect(r.result).toBe("inPlay");
    expect(r.battedBall!.isHomeRun).toBe(true);
  });

  it("contact swing covers more of the zone than power", () => {
    const off = swing({ zoneX: 0.7, zoneY: 0, swingType: "power", timingMs: 0 });
    const powerMiss = resolveSwing(off, strike, 3);
    const contactHit = resolveSwing({ ...off, swingType: "contact" }, strike, 3);
    expect(powerMiss.result).toBe("whiff");
    expect(contactHit.result).not.toBe("whiff");
  });

  it("timing dictates POWER, not direction: an early swing is weaker/shorter, still toward the crosshair", () => {
    const perfect = resolveSwing(swing({ zoneX: 0, zoneY: 0, timingMs: 0 }), strike, 5);
    const early = resolveSwing(swing({ zoneX: 0, zoneY: 0, timingMs: -130 }), strike, 5);
    expect(early.battedBall!.exitPower).toBeLessThan(perfect.battedBall!.exitPower);
    expect(early.battedBall!.distance).toBeLessThan(perfect.battedBall!.distance);
    // a centered crosshair stays ~straightaway regardless of timing (no pull)
    expect(Math.abs(early.battedBall!.sprayAngle)).toBeLessThan(0.2);
  });

  it("contact point dictates spray: meeting the ball's LEFT side sends it to right field (+x)", () => {
    const leftSide = resolveSwing(swing({ zoneX: -0.4, zoneY: 0, timingMs: 0 }), strike, 5);
    const rightSide = resolveSwing(swing({ zoneX: 0.4, zoneY: 0, timingMs: 0 }), strike, 5);
    expect(leftSide.battedBall!.sprayAngle).toBeGreaterThan(0); // right field (+x)
    expect(rightSide.battedBall!.sprayAngle).toBeLessThan(0); // left field (−x)
    expect(leftSide.battedBall!.sprayAngle).toBeGreaterThan(rightSide.battedBall!.sprayAngle);
  });

  it("a great swing (barrel + power + perfect timing) clears the fence; a normal swing on the same pitch does not", () => {
    const great = resolveSwing(swing({ zoneX: 0, zoneY: 0, swingType: "power", timingMs: 0 }), strike, 11);
    expect(great.battedBall!.isHomeRun).toBe(true);
    const ok = resolveSwing(swing({ zoneX: 0, zoneY: 0, swingType: "normal", timingMs: 0 }), strike, 11);
    expect(ok.battedBall!.isHomeRun).toBe(false);
  });

  it("topping the ball (upper half) is a weak grounder, not a clobbered home run (#18)", () => {
    // Meet the ball ABOVE its center (zoneY < plateY) on a center strike, barreled.
    // (Offset kept inside the small power reticle radius — #22 — so it still connects.)
    const over = resolveSwing(swing({ zoneX: 0, zoneY: -0.2, swingType: "power", timingMs: 0 }), strike, 21);
    expect(over.result).toBe("inPlay");
    expect(over.battedBall!.isHomeRun).toBe(false);
    expect(over.battedBall!.distance).toBeLessThan(FENCE_DISTANCE);
  });

  it("upper-half contact flies flatter AND weaker than lower-half on the same pitch (#18)", () => {
    const over = resolveSwing(swing({ zoneX: 0, zoneY: -0.2, swingType: "power", timingMs: 0 }), strike, 33);
    const under = resolveSwing(swing({ zoneX: 0, zoneY: 0.2, swingType: "power", timingMs: 0 }), strike, 33);
    // Topping the ball: a low grounder/liner (small apex) with bled-off exit power.
    expect(over.battedBall!.apex).toBeLessThan(under.battedBall!.apex);
    expect(over.battedBall!.exitPower).toBeLessThan(under.battedBall!.exitPower);
  });

  it("squaring the ball up still earns the home run that topping it doesn't (#18)", () => {
    const squared = resolveSwing(swing({ zoneX: 0, zoneY: 0, swingType: "power", timingMs: 0 }), strike, 33);
    const topped = resolveSwing(swing({ zoneX: 0, zoneY: -0.2, swingType: "power", timingMs: 0 }), strike, 33);
    expect(squared.battedBall!.isHomeRun).toBe(true);
    expect(topped.battedBall!.isHomeRun).toBe(false);
    expect(topped.battedBall!.distance).toBeLessThan(squared.battedBall!.distance);
  });

  it("a mis-timed CONTACT swing keeps its power floor — a soft hit, not a bunt-distance dribble (#23)", () => {
    // Late timing but NOT a bottom-center nick → the high contact floor keeps real carry.
    const mistimed = resolveSwing(swing({ zoneX: 0, zoneY: 0, swingType: "contact", timingMs: 180 }), strike, 5);
    expect(mistimed.result).toBe("inPlay");
    expect(mistimed.battedBall!.distance).toBeGreaterThan(25); // well past bunt range
  });

  it("the ONLY path to a bunt is a contact swing nicking the bottom-center with soft timing (#23)", () => {
    const bunt = resolveSwing(swing({ zoneX: 0, zoneY: 0.4, swingType: "contact", timingMs: 180 }), strike, 5);
    const clean = resolveSwing(swing({ zoneX: 0, zoneY: 0, swingType: "contact", timingMs: 0 }), strike, 5);
    expect(bunt.result).toBe("inPlay");
    expect(bunt.battedBall!.distance).toBeLessThan(25); // a short dead tap in front of the plate
    expect(bunt.battedBall!.distance).toBeLessThan(clean.battedBall!.distance); // and shorter than a clean contact hit
  });

  it("is deterministic for a given seed", () => {
    const a = resolveSwing(swing({ timingMs: 0 }), strike, 777);
    const b = resolveSwing(swing({ timingMs: 0 }), strike, 777);
    expect(a.battedBall).toEqual(b.battedBall);
  });
});

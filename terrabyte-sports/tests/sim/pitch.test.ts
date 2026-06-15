import { describe, expect, it } from "vitest";
import { idealContactMs, instantPitchMph, makePitch, pitchAt, SPEED_LUCK_MS } from "../../src/sim/pitch";
import { PITCH_CONFIG } from "../../src/sim/constants";

describe("makePitch", () => {
  it("a perfectly-accurate pitch crosses exactly where it was aimed", () => {
    const p = makePitch({ targetX: 0, targetY: 0, type: "fastball", accuracy: 1 }, 1);
    expect(p.plateX).toBeCloseTo(0, 5);
    expect(p.plateY).toBeCloseTo(0, 5);
    expect(p.inZone).toBe(true);
  });

  it("a pitch aimed off the plate is a ball", () => {
    const p = makePitch({ targetX: 1.4, targetY: 0, type: "fastball", accuracy: 1 }, 1);
    expect(p.inZone).toBe(false);
  });

  it("a low-accuracy throw misses its target", () => {
    const wild = makePitch({ targetX: 0, targetY: 0, type: "fastball", accuracy: 0 }, 5);
    expect(Math.hypot(wild.plateX, wild.plateY)).toBeGreaterThan(0.05);
  });

  it("break trueness scales with accuracy (the green timing bar): bad timing barely breaks", () => {
    const trueCurve = makePitch({ targetX: 0, targetY: 0, type: "curve", accuracy: 1 }, 5);
    const badCurve = makePitch({ targetX: 0, targetY: 0, type: "curve", accuracy: 0 }, 5);
    // worst timing → only a sliver of the graphic's drop; perfect → the full curve.
    expect(Math.abs(badCurve.breakY)).toBeLessThan(Math.abs(trueCurve.breakY) * 0.5);
    expect(Math.abs(trueCurve.breakY)).toBeGreaterThan(Math.abs(badCurve.breakY));
  });

  it("velocity pick: RMB throws the FAST variant, LMB the SLOW one", () => {
    const slow = makePitch({ targetX: 0, targetY: 0, type: "fastball", accuracy: 1, fast: false }, 1);
    const fast = makePitch({ targetX: 0, targetY: 0, type: "fastball", accuracy: 1, fast: true }, 1);
    // Same seed ⇒ the same ±luck delta on both, so their DIFFERENCE is exactly the
    // fast/slow gap (#25 luck only shifts the absolute, not the relationship).
    expect(slow.flightMs - fast.flightMs).toBeCloseTo(PITCH_CONFIG.fastball.slowMs - PITCH_CONFIG.fastball.fastMs, 5);
    expect(fast.flightMs).toBeLessThan(slow.flightMs);
    expect(idealContactMs(fast)).toBe(fast.flightMs);
  });

  it("speed tracks timing: a worst-timing release floats in slower than a perfect ripper (#19)", () => {
    const ripper = makePitch({ targetX: 0, targetY: 0, type: "fastball", accuracy: 1, fast: true }, 1);
    const lob = makePitch({ targetX: 0, targetY: 0, type: "fastball", accuracy: 0, fast: true }, 1);
    expect(lob.flightMs).toBeGreaterThan(ripper.flightMs); // worse timing → slower ball (more reaction time)
    // perfect timing keeps the base (fastest) flight, within the ±luck band (#25).
    expect(Math.abs(ripper.flightMs - PITCH_CONFIG.fastball.fastMs)).toBeLessThanOrEqual(SPEED_LUCK_MS + 1e-6);
    expect(idealContactMs(lob)).toBe(lob.flightMs); // the batter's contact instant tracks the REAL speed
  });

  it("±luck varies the actual speed but stays in bound, and is seeded/deterministic (#25)", () => {
    const a = makePitch({ targetX: 0, targetY: 0, type: "fastball", accuracy: 1, fast: true }, 1);
    const b = makePitch({ targetX: 0, targetY: 0, type: "fastball", accuracy: 1, fast: true }, 1);
    const c = makePitch({ targetX: 0, targetY: 0, type: "fastball", accuracy: 1, fast: true }, 2);
    expect(a.flightMs).toBe(b.flightMs); // same seed ⇒ identical
    expect(a.peakMph).toBe(b.peakMph);
    expect(Math.abs(a.flightMs - c.flightMs)).toBeGreaterThan(0); // a different seed ⇒ different luck
    expect(Math.abs(a.flightMs - PITCH_CONFIG.fastball.fastMs)).toBeLessThanOrEqual(SPEED_LUCK_MS + 1e-6);
  });

  it("the radar reads a changeup as CHANGING speed (slow intro → fast finish), not flat (#25)", () => {
    const change = makePitch({ targetX: 0, targetY: 0, type: "changeup", accuracy: 1, fast: false }, 3);
    const early = instantPitchMph(change, change.flightMs * 0.2);
    const late = instantPitchMph(change, change.flightMs * 0.95);
    expect(change.ease).toBeGreaterThan(1); // the changeup eases slow→fast
    expect(late).toBeGreaterThan(early); // so the gun rises through the pitch
    expect(late).toBeLessThanOrEqual(change.peakMph);
  });

  it("LMB on the changeup is a real changeup (slow→fast ease); RMB is the SECRET knuckleball", () => {
    const change = makePitch({ targetX: 0, targetY: 0, type: "changeup", accuracy: 1, fast: false }, 1);
    const knuckA = makePitch({ targetX: 0, targetY: 0, type: "changeup", accuracy: 1, fast: true }, 1);
    const knuckB = makePitch({ targetX: 0, targetY: 0, type: "changeup", accuracy: 1, fast: true }, 9999);
    // LMB = a normal changeup with a slow→fast approach, NOT the knuckler.
    expect(change.knuckle).toBe(false);
    expect(change.ease).toBeGreaterThan(1);
    // RMB = the secret erratic knuckleball (random break per seed).
    expect(knuckA.knuckle).toBe(true);
    expect(Math.abs(knuckA.breakX - knuckB.breakX) + Math.abs(knuckA.breakY - knuckB.breakY)).toBeGreaterThan(0.05);
    // …and it wobbles off the plain break arc mid-flight.
    const u = 0.6;
    const plain = knuckA.releaseX + knuckA.breakX * Math.pow(u, knuckA.breakLate);
    const sampled = pitchAt(knuckA, knuckA.flightMs * u).x;
    expect(Math.abs(sampled - plain)).toBeGreaterThan(0.001);
  });

  it("a slider's lateral break arrives LATE (small mid-flight, full at the plate)", () => {
    const p = makePitch({ targetX: 0, targetY: 0, type: "slider", accuracy: 1 }, 3);
    const mid = pitchAt(p, p.flightMs * 0.5);
    const plate = pitchAt(p, p.flightMs);
    expect(plate.x).toBeCloseTo(p.plateX, 4);
    // halfway through, less than half the break has happened (late break).
    const midBreak = Math.abs(mid.x - p.releaseX);
    const totalBreak = Math.abs(p.plateX - p.releaseX);
    expect(midBreak).toBeLessThan(totalBreak * 0.5);
  });

  it("depth u runs 0 (release) → 1 (plate)", () => {
    const p = makePitch({ targetX: 0.3, targetY: -0.2, type: "fastball", accuracy: 1 }, 1);
    expect(pitchAt(p, 0).u).toBe(0);
    expect(pitchAt(p, p.flightMs).u).toBe(1);
  });
});

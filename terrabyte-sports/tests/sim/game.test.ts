import { describe, expect, it } from "vitest";
import { GameSim } from "../../src/sim/game";
import { Bot } from "../../src/sim/bot";
import { DIVE_COOLDOWN_MS, DIVE_DURATION_MS, OUTS_PER_HALF, PITCH_BUFFER_MS, PITCHER_POS, PITCHER_RANGE } from "../../src/sim/constants";
import type { SwingType } from "../../src/sim/types";

const DT = 1000 / 60;
function advance(sim: GameSim, ms: number): void {
  for (let t = 0; t < ms; t += DT) sim.step(DT);
}
/** Throw a pitch aimed at (x,y), then swing with the zone placed ON it, perfectly timed. */
function throwAndPlace(sim: GameSim, x: number, y: number, swingType: SwingType): void {
  sim.setPitchAim(x, y, "fastball");
  sim.throwPitch(1);
  const p = sim.currentPitch!;
  sim.submitSwing({ zoneX: p.plateX, zoneY: p.plateY, swingType, timingMs: 0 });
}

describe("GameSim — scripted plate outcomes (new duel model)", () => {
  it("three taken strikes is a strikeout", () => {
    const sim = new GameSim({ seed: 1 });
    sim.start();
    for (let i = 0; i < 3; i += 1) {
      advance(sim, PITCH_BUFFER_MS); // clear the post-call buffer (no-op before the first pitch)
      expect(sim.state.phase).toBe("windup");
      sim.setPitchAim(0, 0, "fastball"); // down the middle
      sim.throwPitch(1);
      sim.takePitch();
    }
    expect(sim.state.outs).toBe(1);
    expect(sim.state.lastResult).toBe("Strikeout");
  });

  it("four taken balls is a walk to first", () => {
    const sim = new GameSim({ seed: 1 });
    sim.start();
    for (let i = 0; i < 4; i += 1) {
      advance(sim, PITCH_BUFFER_MS); // clear the post-call buffer between pitches
      sim.setPitchAim(1.4, 0, "fastball"); // off the plate
      sim.throwPitch(1);
      sim.takePitch();
    }
    expect(sim.state.bases[0]).toBe(true);
    expect(sim.state.lastResult).toBe("Walk");
  });

  it("the post-call buffer blocks an instant re-pitch (anti spam-strikeout) (#21)", () => {
    const sim = new GameSim({ seed: 1 });
    sim.start();
    // first pitch (no buffer) → a called strike
    sim.setPitchAim(0, 0, "fastball");
    sim.throwPitch(1);
    sim.takePitch();
    expect(sim.state.strikes).toBe(1);
    expect(sim.state.phase).toBe("windup");
    // trying to fire again immediately is HELD by the buffer — no pitch goes
    sim.throwPitch(1);
    expect(sim.state.phase).toBe("windup");
    expect(sim.currentPitch).toBeNull();
    expect(sim.windupReady).toBe(false);
    // after the buffer elapses, the pitch is allowed
    advance(sim, PITCH_BUFFER_MS);
    expect(sim.windupReady).toBe(true);
    sim.throwPitch(1);
    expect(sim.state.phase).toBe("pitch");
  });

  it("a barreled power swing on a low strike scores a home run", () => {
    const sim = new GameSim({ seed: 1 });
    sim.start();
    const batting = sim.state.battingSeat;
    throwAndPlace(sim, 0, 0.8, "power");
    advance(sim, 1500);
    expect(sim.state.score[batting]).toBe(1);
    expect(sim.state.bases).toEqual([false, false, false]);
    expect(sim.state.lastResult).toMatch(/^Home Run! — \d+ ft$/); // HR distance readout
  });

  it("a swing placed on the ball makes contact (not a whiff)", () => {
    const sim = new GameSim({ seed: 2 });
    sim.start();
    throwAndPlace(sim, 0, 0, "normal");
    advance(sim, 9500); // long enough to resolve even an un-fielded ball (runner circles)
    // It resolved as a batted-ball outcome, never a strikeout. (Strip any HR ft suffix.)
    const base = sim.state.lastResult.replace(/ — \d+ ft$/, "");
    expect(["Single", "Double", "Triple", "Home Run!", "Inside-the-park HR!", "Fly Out"]).toContain(base);
  });

  it("a steered outfielder runs under a pop fly and catches it (no auto-trail)", () => {
    const sim = new GameSim({ seed: 5 });
    sim.start();
    throwAndPlace(sim, 0, -0.9, "contact"); // high pitch → pop fly
    // Actively steer the outfielder toward the landing spot every tick — with the
    // auto-trail gone, a stationary fielder would NOT catch it; only steering does.
    for (let t = 0; t < 4500; t += DT) {
      const v = sim.view();
      if (v.live) {
        const dx = v.live.lx - v.fielderPos.x;
        const dy = v.live.ly - v.fielderPos.y;
        const m = Math.hypot(dx, dy) || 1;
        sim.setFieldDir(dx / m, dy / m);
      }
      sim.step(DT);
    }
    expect(sim.state.outs).toBe(1);
  });
});

describe("GameSim — v3 defense (catch at the landing spot + pitcher + fouls)", () => {
  it("a fly to the corner the outfielder is steered away from drops for a hit (no mid-arc catch)", () => {
    // Pull a fly to the right-field corner — away from the pitcher now camped at 2nd
    // base — and steer the outfielder away every tick so he never reaches the landing
    // spot. With the catch gated on being AT the landing spot, the ball must drop.
    const sim = new GameSim({ seed: 5 });
    sim.start();
    sim.setPitchAim(0, -0.4, "fastball");
    sim.throwPitch(1);
    const p = sim.currentPitch!;
    sim.submitSwing({ zoneX: p.plateX - 0.4, zoneY: p.plateY, swingType: "contact", timingMs: 0 });
    for (let t = 0; t < 9500; t += DT) {
      sim.setFieldDir(-1, -1); // sprint toward home/left, away from the corner fly
      sim.step(DT);
    }
    expect(sim.state.outs).toBe(0); // not caught — neither defender reaches it
    // Un-fielded → the runner circles → an inside-the-park HR (or fewer bags if it
    // somehow gets corralled). Either way it's a HIT, never an out.
    expect(["Single", "Double", "Triple", "Home Run!", "Inside-the-park HR!"]).toContain(
      sim.state.lastResult.replace(/ — \d+ ft$/, "")
    );
  });

  it("exposes a pitcher that never strays past its range from the mound", () => {
    const sim = new GameSim({ seed: 7 });
    sim.start();
    throwAndPlace(sim, 0, 0.3, "normal");
    let sawInPlay = false;
    for (let t = 0; t < 6000; t += DT) {
      sim.step(DT);
      const v = sim.view();
      expect(v.pitcherPos).toBeDefined();
      expect(Math.hypot(v.pitcherPos.x - PITCHER_POS.x, v.pitcherPos.y - PITCHER_POS.y)).toBeLessThanOrEqual(PITCHER_RANGE + 0.5);
      if (v.phase === "inPlay") sawInPlay = true;
    }
    expect(sawInPlay).toBe(true);
  });

  it("a foul fly nobody catches is a foul (strike), runners hold", () => {
    const sim = new GameSim({ seed: 3 });
    sim.start();
    sim.setPitchAim(0, 0, "fastball");
    sim.throwPitch(1);
    const p = sim.currentPitch!;
    // zone placed near the edge of the (small) contact reticle, off to the side of the
    // ball → with the higher spray gain it still sprays into foul ground (a foul fly).
    sim.submitSwing({ zoneX: p.plateX + 0.6, zoneY: p.plateY, swingType: "contact", timingMs: 0 });
    expect(sim.view().live?.foul).toBe(true); // it went live as a foul fly
    for (let t = 0; t < 5000; t += DT) {
      sim.setFieldDir(0, -1); // steer away so it isn't caught
      sim.step(DT);
    }
    expect(sim.state.lastResult).toBe("Foul");
    expect(sim.state.strikes).toBe(1);
    expect(sim.state.bases).toEqual([false, false, false]);
    expect(sim.state.outs).toBe(0);
  });
});

describe("GameSim — a full bot-vs-bot game", () => {
  it("plays to completion with a winner, never breaking invariants", () => {
    const sim = new GameSim({ seed: 4242, innings: 3 });
    const away = new Bot(0, "medium", 11);
    const home = new Bot(1, "medium", 22);
    sim.start();
    let ticks = 0;
    const MAX = 600_000;
    while (!sim.isGameOver && ticks < MAX) {
      away.step(sim, DT);
      home.step(sim, DT);
      sim.step(DT);
      const s = sim.state;
      expect(s.outs).toBeLessThanOrEqual(OUTS_PER_HALF);
      expect(s.strikes).toBeLessThanOrEqual(3);
      expect(s.balls).toBeLessThanOrEqual(4);
      ticks += 1;
    }
    expect(sim.isGameOver).toBe(true);
    expect(sim.state.gameOverWinner).not.toBeNull();
    const w = sim.state.gameOverWinner!;
    expect(sim.state.score[w]).toBeGreaterThan(sim.state.score[w === 0 ? 1 : 0]);
    expect(sim.state.inning).toBeGreaterThanOrEqual(3);
  });
});

describe("GameSim — determinism", () => {
  it("identical seed + identical bots ⇒ identical state after N ticks", () => {
    const build = () => {
      const sim = new GameSim({ seed: 9, innings: 3 });
      return { sim, a: new Bot(0, "hard", 5), b: new Bot(1, "easy", 6) };
    };
    const A = build();
    const B = build();
    A.sim.start();
    B.sim.start();
    for (let i = 0; i < 30_000; i += 1) {
      A.a.step(A.sim, DT);
      A.b.step(A.sim, DT);
      A.sim.step(DT);
      B.a.step(B.sim, DT);
      B.b.step(B.sim, DT);
      B.sim.step(DT);
    }
    expect(A.sim.state).toEqual(B.sim.state);
    expect(A.sim.view()).toEqual(B.sim.view());
  });
});

describe("GameSim — v5 fielding (no auto-trail, bot fields, dive)", () => {
  it("with no input and no bot a stationary outfielder NEVER moves (the auto-trail is gone)", () => {
    const sim = new GameSim({ seed: 5 });
    sim.start();
    sim.setPitchAim(0, -0.4, "fastball");
    sim.throwPitch(1);
    const p = sim.currentPitch!;
    sim.submitSwing({ zoneX: p.plateX - 0.4, zoneY: p.plateY, swingType: "contact", timingMs: 0 }); // pull to RF corner
    const before = sim.view().fielderPos;
    for (let t = 0; t < 5000; t += DT) sim.step(DT); // NEVER steer
    const after = sim.view().fielderPos;
    expect(after.x).toBeCloseTo(before.x, 5);
    expect(after.y).toBeCloseTo(before.y, 5);
    expect(sim.state.outs).toBe(0); // un-fielded → a hit, never an auto-caught out
  });

  it("a defending bot drives the outfielder toward the ball (CPU fielding replaces the auto-trail)", () => {
    const sim = new GameSim({ seed: 7 });
    const fielder = new Bot(1, "hard", 99); // seat 1 fields while seat 0 bats (top half)
    sim.start();
    throwAndPlace(sim, 0, 0.2, "normal");
    const before = sim.view().fielderPos;
    let moved = false;
    for (let t = 0; t < 4500; t += DT) {
      fielder.step(sim, DT);
      sim.step(DT);
      const f = sim.view().fielderPos;
      if (Math.hypot(f.x - before.x, f.y - before.y) > 2) moved = true;
    }
    expect(moved).toBe(true);
    // The bot's defense actually RESOLVES the play (secures or catches it).
    expect(["Single", "Double", "Triple", "Fly Out"]).toContain(sim.state.lastResult.replace(/ — \d+ ft$/, ""));
  });

  it("a dive bursts farther than normal running over the same window", () => {
    // A deep ball pulled to the corner stays live (no fielder near it) the whole window.
    const mk = () => {
      const s = new GameSim({ seed: 5 });
      s.start();
      s.setPitchAim(0, 0.2, "fastball");
      s.throwPitch(1);
      const p = s.currentPitch!;
      s.submitSwing({ zoneX: p.plateX - 0.45, zoneY: p.plateY, swingType: "normal", timingMs: 0 });
      return s;
    };
    const run = mk();
    const dive = mk();
    const startRun = run.view().fielderPos;
    const startDive = dive.view().fielderPos;
    expect(dive.canDive).toBe(true);
    dive.setFieldDir(0, 1); // steer straight back (+y), away from the corner ball
    dive.fielderDive();
    for (let t = 0; t < DIVE_DURATION_MS; t += DT) {
      run.setFieldDir(0, 1);
      run.step(DT);
      dive.setFieldDir(0, 1);
      dive.step(DT);
    }
    const moved = (s: GameSim, s0: { x: number; y: number }) =>
      Math.hypot(s.view().fielderPos.x - s0.x, s.view().fielderPos.y - s0.y);
    expect(moved(dive, startDive)).toBeGreaterThan(moved(run, startRun) * 1.5); // the lunge covers more ground
    expect(dive.isDiving).toBe(false); // the dive window has ended
  });

  it("the dive recharges on a ~2-second timer (DIVE_COOLDOWN_MS)", () => {
    // A deep ball pulled to the corner stays live (no fielder near it) the whole window.
    const sim = new GameSim({ seed: 5 });
    sim.start();
    sim.setPitchAim(0, 0.2, "fastball");
    sim.throwPitch(1);
    const p = sim.currentPitch!;
    sim.submitSwing({ zoneX: p.plateX - 0.45, zoneY: p.plateY, swingType: "normal", timingMs: 0 });
    expect(sim.canDive).toBe(true);
    sim.setFieldDir(0, 1); // steer away from the corner ball so it stays live (won't secure)
    sim.fielderDive();
    // Partway through the cooldown → still recharging.
    for (let t = 0; t < DIVE_COOLDOWN_MS * 0.5; t += DT) {
      sim.setFieldDir(0, 1);
      sim.step(DT);
    }
    expect(sim.canDive).toBe(false);
    // Past the full ~2s cooldown → ready again (the corner ball is still live).
    for (let t = 0; t < DIVE_COOLDOWN_MS * 0.6; t += DT) {
      sim.setFieldDir(0, 1);
      sim.step(DT);
    }
    expect(sim.canDive).toBe(true);
  });

  it("a ball that has already BOUNCED is fielded as a hit, never a fly-out (no post-bounce catch)", () => {
    const sim = new GameSim({ seed: 5 });
    sim.start();
    sim.setPitchAim(0, 0.4, "fastball");
    sim.throwPitch(1);
    const p = sim.currentPitch!;
    sim.submitSwing({ zoneX: p.plateX - 0.4, zoneY: p.plateY, swingType: "normal", timingMs: 0 }); // pull to a corner
    // Do NOT field it in the air — let it LAND first, THEN chase the grounded ball.
    for (let t = 0; t < 9500; t += DT) {
      const v = sim.view();
      if (v.live?.landed) {
        const dx = v.live.bx - v.fielderPos.x;
        const dy = v.live.by - v.fielderPos.y;
        const m = Math.hypot(dx, dy) || 1;
        sim.setFieldDir(dx / m, dy / m);
      }
      sim.step(DT);
    }
    expect(sim.state.outs).toBe(0); // a bounced ball can't be an out
    expect(["Single", "Double", "Triple", "Inside-the-park HR!"]).toContain(sim.state.lastResult.replace(/ — \d+ ft$/, ""));
  });
});

describe("GameSim — hit spread (runner physics: mostly singles/doubles, rare XBH)", () => {
  it("over many bot games singles+doubles dominate and triples are a rare tail", () => {
    const tally = { single: 0, double: 0, triple: 0, homeRun: 0, flyOut: 0 };
    let secureClassedHr = false; // a secured hit EVENT is only ever 1B/2B/3B (inside-park HRs fire the homeRun event)
    for (let g = 0; g < 8; g += 1) {
      const sim = new GameSim({ seed: 100 + g * 7, innings: 3 });
      const a = new Bot(0, "medium", 11 + g);
      const b = new Bot(1, "medium", 22 + g);
      sim.start();
      let ticks = 0;
      while (!sim.isGameOver && ticks < 600_000) {
        a.step(sim, DT);
        b.step(sim, DT);
        sim.step(DT);
        for (const ev of sim.drainEvents()) {
          if (ev.kind === "hit") {
            tally[ev.hitKind as "single" | "double" | "triple"] += 1;
            if (ev.hitKind === "homeRun") secureClassedHr = true; // would be an inside-park HR
          } else if (ev.kind === "homeRun") tally.homeRun += 1;
          else if (ev.kind === "flyOut") tally.flyOut += 1;
        }
        ticks += 1;
      }
    }
    // eslint-disable-next-line no-console
    console.log("hit spread over 8 medium bot games:", tally);
    const hits = tally.single + tally.double + tally.triple + tally.homeRun;
    const singlesDoubles = tally.single + tally.double;
    const extraBases = tally.triple + tally.homeRun;
    // hit EVENTS are only 1B/2B/3B; inside-park HRs come via the homeRun event.
    expect(secureClassedHr).toBe(false);
    expect(hits).toBeGreaterThan(0);
    expect(tally.flyOut).toBeGreaterThan(0); // the bot's defense still catches flies
    expect(singlesDoubles).toBeGreaterThan(extraBases * 2); // 1B+2B clearly dominate 3B+HR
    expect(tally.single).toBeGreaterThan(hits * 0.2); // singles stay a meaningful share
    expect(tally.single).toBeGreaterThan(tally.triple); // singles more common than triples
  });
});

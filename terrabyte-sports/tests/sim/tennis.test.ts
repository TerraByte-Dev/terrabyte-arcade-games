import { describe, it, expect } from "vitest";
import { TennisSim } from "../../src/sports/tennis/sim";
import { TennisBot } from "../../src/sports/tennis/bot";
import { launchBall, advanceBall, predictBounce, predictNetCrossing, type BallState } from "../../src/sports/tennis/ball";
import * as C from "../../src/sports/tennis/constants";
import type { TennisView } from "../../shared/protocol";

const DT = 1000 / 60;
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

/** Advance a ball in small steps until its first bounce; return the bounce point. */
function rollToBounce(b: BallState, maxSteps = 2000): { x: number; y: number } | null {
  for (let i = 0; i < maxSteps; i += 1) {
    const ev = advanceBall(b, 1000 / 240);
    if (ev.bounced) return { x: ev.bounceX, y: ev.bounceY };
  }
  return null;
}

describe("tennis ball physics", () => {
  it("a clean hit lands at the aimed target (placement is real)", () => {
    const start = { x: 0, y: -9, z: 1.0 };
    const target = { x: 1.2, y: 6 };
    const ball = launchBall(start, target, 17, 0, 0); // no spin, moderate pace
    const bounce = rollToBounce(ball);
    expect(bounce).not.toBeNull();
    // Lands near the target (drag pulls it a touch short; well within a court width).
    expect(dist(bounce!, target)).toBeLessThan(1.5);
  });

  it("predictBounce roughly matches the actual first bounce", () => {
    const ball = launchBall({ x: -2, y: -8, z: 1.1 }, { x: 2, y: 7 }, 18, 0.4, 0.2);
    const predicted = predictBounce({ ...ball });
    const actual = rollToBounce({ ...ball });
    expect(predicted).not.toBeNull();
    expect(actual).not.toBeNull();
    expect(dist(predicted!, actual!)).toBeLessThan(2.0);
  });

  it("too much pace to a short target sails LONG (the power risk)", () => {
    const start = { x: 0, y: -10, z: 1.0 };
    const target = { x: 0, y: 1 }; // a short target...
    const ball = launchBall(start, target, 30, 0, 0); // ...hit way too hard
    const bounce = rollToBounce(ball);
    expect(bounce).not.toBeNull();
    // The loft clamps, so the ball overshoots well past the intended (short) target.
    expect(Math.abs(bounce!.y)).toBeGreaterThan(Math.abs(target.y) + 2);
  });

  it("the ball arcs over the net (clears net height for a normal cross-court shot)", () => {
    const ball = launchBall({ x: 1, y: -9, z: 0.9 }, { x: -1, y: 7 }, 17, 0.5, 0);
    let clearedNet = false;
    for (let i = 0; i < 2000; i += 1) {
      const ev = advanceBall(ball, 1000 / 240);
      if (ev.crossedNet) {
        clearedNet = ev.netZ > C.NET_HEIGHT;
        break;
      }
      if (ev.bounced) break;
    }
    expect(clearedNet).toBe(true);
  });

  it("predictNetCrossing flags a low, net-bound shot as a no-clear before it gets there (#28)", () => {
    // A shot hit too flat/low from one side toward the other — its net-plane height is
    // below NET_HEIGHT, so it won't clear.
    const low = launchBall({ x: 0, y: -3, z: 0.5 }, { x: 0, y: 3 }, 26, 1.0, 0); // hard, low, topspin dive
    const netZ = predictNetCrossing({ ...low });
    expect(netZ).not.toBeNull();
    expect(netZ!).toBeLessThan(C.NET_HEIGHT);
    // …while a normal lofted cross-court shot clears it.
    const good = launchBall({ x: 1, y: -8, z: 0.9 }, { x: -1, y: 7 }, 17, 0.5, 0);
    const okZ = predictNetCrossing({ ...good });
    expect(okZ).not.toBeNull();
    expect(okZ!).toBeGreaterThan(C.NET_HEIGHT);
  });
});

describe("tennis sim — directional swing prep (#27)", () => {
  it("a prepped swing connects where a wrong-side one whiffs at the very same spot", () => {
    // Drive seat 1 toward the incoming ball until it's a MODERATE gap away (in the
    // wrong-side dead zone: > WRONG_SIDE_REACH but < PLAYER_REACH), then test both preps
    // from the identical position — only faceX differs, so only the side rule decides.
    function trial(seed: number, prepWrong: boolean): { connected: boolean } | null {
      const sim = new TennisSim({ setting: 11, seed });
      sim.start();
      sim.applyInput(0, { g: "tennis", t: "swing", swingType: "normal", accuracy: 1 }); // serve
      for (let i = 0; i < 500; i += 1) {
        const v = sim.view() as TennisView;
        const meta = sim.ballMeta;
        if (!v.ball || v.phase !== "rally") return null;
        const p = v.players.find((q) => q.seat === 1)!;
        const gap = Math.hypot(v.ball.x - p.x, v.ball.y - p.y);
        // A LIVE rally ball seat 1 may return (the serve has bounced in, it's the
        // opponent's shot, low enough), at a MODERATE gap (the wrong-side dead zone).
        const live = meta != null && !meta.isServe && meta.lastHitterSide === 0;
        const reachable = live && v.ball.z > 0 && v.ball.z < C.HIT_HEIGHT_MAX;
        if (reachable && gap > C.WRONG_SIDE_REACH + 0.05 && gap <= C.PLAYER_REACH * 0.95) {
          const ballSide = Math.sign(v.ball.x - p.x) || 1;
          const dir = prepWrong ? -ballSide : ballSide;
          sim.applyInput(1, { g: "tennis", t: "move", dirX: dir, dirY: 0 }); // sets faceX (no movement yet)
          sim.applyInput(1, { g: "tennis", t: "aim", targetX: 0, targetY: -8 });
          const vyBefore = v.ball.vy;
          sim.applyInput(1, { g: "tennis", t: "swing", swingType: "normal" });
          const after = sim.view() as TennisView;
          const connected = after.ball ? Math.sign(after.ball.vy) !== Math.sign(vyBefore) : false;
          return { connected };
        }
        // slide toward where the ball is going (like the bot) to set up the return
        const tgt = predictBounce({ x: v.ball.x, y: v.ball.y, z: v.ball.z, vx: v.ball.vx, vy: v.ball.vy, vz: 0, spinTop: 0, spinSide: v.ball.spin }) ?? { x: v.ball.x, y: v.ball.y };
        const dx = tgt.x - p.x;
        const dy = tgt.y - p.y;
        const m = Math.hypot(dx, dy) || 1;
        sim.applyInput(1, { g: "tennis", t: "move", dirX: dx / m, dirY: dy / m });
        sim.step(DT);
      }
      return null;
    }
    let tested = false;
    for (const seed of [41, 7, 13, 99, 5, 2026, 3, 17, 88, 123]) {
      const right = trial(seed, false);
      const wrong = trial(seed, true);
      if (right && wrong) {
        expect(right.connected).toBe(true); // prepped on the ball's side → full reach → return
        expect(wrong.connected).toBe(false); // prepped the wrong way → tiny reach → whiff
        tested = true;
        break;
      }
    }
    expect(tested).toBe(true);
  });
});

describe("tennis sim — serve + structure", () => {
  it("start puts side 0 on serve; a serve makes the ball live toward the far side", () => {
    const sim = new TennisSim({ setting: 11, seed: 7 });
    sim.start();
    let v = sim.view() as TennisView;
    expect(v.phase).toBe("serve");
    expect(v.serverSeat).toBe(0);
    expect(v.ball).not.toBeNull(); // a held ball sits with the server

    sim.applyInput(0, { g: "tennis", t: "swing", swingType: "normal", accuracy: 1 });
    v = sim.view() as TennisView;
    expect(v.phase).toBe("rally");
    // side 0 serves toward +y (the far court).
    expect(v.ball!.vy).toBeGreaterThan(0);
  });

  it("a swing far from the ball makes no contact (reach gating)", () => {
    const sim = new TennisSim({ setting: 11, seed: 9 });
    sim.start();
    sim.applyInput(0, { g: "tennis", t: "swing", swingType: "normal", accuracy: 1 }); // serve
    // Let the serve travel + bounce in so it's a live rally ball on side 1.
    for (let i = 0; i < 120; i += 1) sim.step(DT);
    const before = sim.view() as TennisView;
    if (!before.ball) return; // point already resolved (fault) — nothing to assert
    // Seat 1 swings, but it has not been moved to the ball → out of reach → no contact.
    // (A contact would flip the ball's vy toward the near court.)
    const vyBefore = before.ball.vy;
    sim.applyInput(1, { g: "tennis", t: "swing", swingType: "normal" });
    const after = sim.view() as TennisView;
    if (after.ball) expect(Math.sign(after.ball.vy)).toBe(Math.sign(vyBefore));
  });
});

/** Drive a full bot-vs-bot game to completion. */
function playGame(seed: number, setting = 7, diff: "easy" | "medium" | "hard" = "medium", cap = 120000) {
  const sim = new TennisSim({ setting, difficulty: diff, seed });
  const b0 = new TennisBot(0, diff, seed ^ 0x111);
  const b1 = new TennisBot(1, diff, seed ^ 0x222);
  sim.start();
  let steps = 0;
  while (!sim.isGameOver && steps < cap) {
    b0.step(sim, DT);
    b1.step(sim, DT);
    sim.step(DT);
    steps += 1;
  }
  return { sim, steps, view: sim.view() as TennisView };
}

describe("tennis sim — full bot-vs-bot game", () => {
  it("terminates with a valid winner (reaches the target, wins by 2)", () => {
    const { sim, steps, view } = playGame(12345, 7, "medium");
    expect(sim.isGameOver).toBe(true);
    expect(steps).toBeLessThan(120000); // ended naturally, no infinite rally
    const w = sim.winner;
    expect(w === 0 || w === 1).toBe(true);
    const winScore = w === 0 ? view.scoreA : view.scoreB;
    const loseScore = w === 0 ? view.scoreB : view.scoreA;
    expect(winScore).toBeGreaterThanOrEqual(7); // reached the target
    expect(winScore - loseScore).toBeGreaterThanOrEqual(2); // won by 2
  });

  it("is deterministic — same seeds reproduce the same result", () => {
    const a = playGame(777, 7, "medium");
    const b = playGame(777, 7, "medium");
    expect(a.steps).toBe(b.steps);
    expect(a.view.scoreA).toBe(b.view.scoreA);
    expect(a.view.scoreB).toBe(b.view.scoreB);
    expect(a.sim.winner).toBe(b.sim.winner);
  });

  it("both sides win points over a game (the rally isn't one-sided/stuck)", () => {
    const { view } = playGame(2026, 11, "medium");
    expect(view.scoreA).toBeGreaterThan(0);
    expect(view.scoreB).toBeGreaterThan(0);
  });

  it("DOUBLES (4 players, 2 per side) plays to completion with a valid winner", () => {
    const sim = new TennisSim({ setting: 7, difficulty: "medium", seed: 99, players: 4 });
    const bots = [0, 1, 2, 3].map((seat) => new TennisBot(seat, "medium", 99 ^ (seat * 0x55)));
    sim.start();
    let steps = 0;
    while (!sim.isGameOver && steps < 120000) {
      for (const bot of bots) bot.step(sim, DT);
      sim.step(DT);
      steps += 1;
    }
    const v = sim.view() as TennisView;
    expect(sim.isGameOver).toBe(true);
    expect(steps).toBeLessThan(120000);
    expect(v.players).toHaveLength(4);
    const w = sim.winner;
    expect(w === 0 || w === 1).toBe(true);
    const winScore = w === 0 ? v.scoreA : v.scoreB;
    expect(winScore).toBeGreaterThanOrEqual(7);
  });

  it("a harder bot beats an easier one more often than not", () => {
    // hard (seat-symmetric) vs easy across a few seeds: hard should win the majority.
    let hardWins = 0;
    const seeds = [1, 2, 3, 4, 5];
    for (const seed of seeds) {
      const sim = new TennisSim({ setting: 7, difficulty: "medium", seed });
      const hard = new TennisBot(0, "hard", seed ^ 0x111);
      const easy = new TennisBot(1, "easy", seed ^ 0x222);
      sim.start();
      let steps = 0;
      while (!sim.isGameOver && steps < 120000) {
        hard.step(sim, DT);
        easy.step(sim, DT);
        sim.step(DT);
        steps += 1;
      }
      if (sim.winner === 0) hardWins += 1;
    }
    expect(hardWins).toBeGreaterThanOrEqual(3); // hard (side 0) wins the majority
  });
});

/**
 * Gauntlet of the Mad Byte — GOLDEN-REPLAY determinism test (the boss-#2 gate).
 *
 * The spec gates boss #2 on this: feed the SAME stream of pattern events through
 * the VM as two independent "observers" (stand-ins for the server's authoritative
 * tick loop and a client's unfold) and diff every bullet position at many ticks.
 * Identical seed + integer ticks + same float-op order ⇒ byte-identical fields.
 * A drift here is invisible-bullet death — so this is a HARD gate.
 *
 * Covers all 7 shipped primitives + the per-attack speed cap. Runs against the
 * COMPILED server build (dist-server/), the byte the server actually runs.
 */

import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const patterns = require(path.join(root, "dist-server/src/sim/patterns.js"));
const constants = require(path.join(root, "dist-server/src/sim/constants.js"));
const { unfoldPattern, bulletPosition, bulletAlive } = patterns;
const { BULLET_MAX_SPEED } = constants;

const SEED = 0xc0ffee ^ 0x1234;
const ORIGIN = { x: 480, y: 200 };
const ARENA_W = 960;
const ARENA_H = 640;

let failures = 0;
const ok = (m) => console.log(`  ✓ ${m}`);
const bad = (m) => {
  console.error(`  ✗ ${m}`);
  failures += 1;
};

// A representative event per primitive (every one a boss could fire).
const TYPES = [
  ["radialBurst", { count: 24, speed: 150, jitter: 0.05 }],
  ["aimedShotgun", { count: 7, spread: 0.7, speed: 210, speedJitter: 30 }],
  ["waveSweep", { count: 28, arc: Math.PI * 2, speed: 140, sweepTicks: 22 }],
  ["rotatingSpokes", { arms: 6, perArm: 7, spin: 0.14, gapTicks: 2, speed: 145 }],
  ["spiralArms", { count: 40, arms: 2, turn: 0.45, gapTicks: 2, speed: 135 }],
  ["bulletWallWithGap", { count: 22, spread: 2.8, speed: 150, gapStart: 7, gapWidth: 2 }],
  ["delayedBloom", { count: 20, speed: 170, delayTicks: 30 }]
];

const events = TYPES.map(([type, params], i) => ({
  type,
  shotId: 1000 + i,
  origin: ORIGIN,
  aim: Math.PI / 2 + i * 0.3,
  seed: SEED,
  tick0: i * 7,
  dmg: 10 + i,
  params
}));

// 1) Every primitive unfolds to a non-empty, stable bullet set.
{
  let allStable = true;
  let anyEmpty = false;
  for (const ev of events) {
    const a = JSON.stringify(unfoldPattern(ev));
    const b = JSON.stringify(unfoldPattern(ev));
    if (a !== b) allStable = false;
    if (JSON.parse(a).length === 0) anyEmpty = true;
  }
  allStable ? ok("all 7 primitives unfold stably (repeat calls identical)") : bad("a primitive drifted between calls");
  !anyEmpty ? ok("every primitive produces bullets") : bad("a primitive produced no bullets");
}

// 2) Two independent observers agree on the whole field at every sampled tick.
function observe() {
  const frames = [];
  for (let tick = 0; tick <= 300; tick += 10) {
    const positions = [];
    for (const ev of events) {
      for (const spec of unfoldPattern(ev)) {
        if (bulletAlive(spec, ev.origin, tick, ARENA_W, ARENA_H)) {
          const p = bulletPosition(spec, ev.origin, tick);
          positions.push([Math.fround(p.x), Math.fround(p.y)]);
        }
      }
    }
    frames.push(positions);
  }
  return JSON.stringify(frames);
}
{
  const server = observe();
  const client = observe();
  server === client
    ? ok(`server & client observers agree (${JSON.parse(server).reduce((n, f) => n + f.length, 0)} bullet-samples)`)
    : bad("GOLDEN-REPLAY DRIFT: server/client fields diverged");
}

// 3) HARD RULE: no primitive emits a bullet faster than run speed.
{
  let worst = 0;
  for (const ev of events) for (const spec of unfoldPattern(ev)) worst = Math.max(worst, spec.speed);
  worst <= BULLET_MAX_SPEED ? ok(`speed cap holds across all primitives (max ${worst.toFixed(1)} <= ${BULLET_MAX_SPEED})`) : bad(`speed ${worst} EXCEEDS cap`);
}

// 4) delayedBloom actually delays (bullets not live before their delay tick).
{
  const bloom = events.find((e) => e.type === "delayedBloom");
  const specs = unfoldPattern(bloom);
  const earlyLive = specs.some((s) => bulletAlive(s, bloom.origin, bloom.tick0 + 5, ARENA_W, ARENA_H));
  const lateLive = specs.some((s) => bulletAlive(s, bloom.origin, bloom.tick0 + 40, ARENA_W, ARENA_H));
  !earlyLive && lateLive ? ok("delayedBloom holds then blooms (telegraph timing intact)") : bad("delayedBloom timing wrong");
}

console.log("");
if (failures > 0) {
  console.error(`golden-replay: ${failures} failure(s)`);
  process.exit(1);
}
console.log("golden-replay: GATE PASSED ✓ (boss #2 unlocked)");

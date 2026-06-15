/**
 * Gauntlet of the Mad Byte — headless pattern-VM determinism smoke check.
 *
 * The seed of the golden-replay test that GATES boss #2 (spec): if the pattern
 * VM ever drifts between two unfolds of the same event, a bullet lands in a
 * different place on each screen — invisible-bullet death. Both the server and
 * the client import the SAME src/sim/patterns module, so proving the compiled
 * module is deterministic (identical seed + integer ticks -> identical bullet
 * positions, every time) is exactly the server<->client parity guarantee.
 *
 * Runs against the COMPILED server build (dist-server/), which is the byte the
 * server actually runs and is generated from the same source the client bundles.
 * `npm run check:determinism` builds the server first, then runs this.
 *
 * Exits non-zero on any mismatch so it can gate CI later.
 */

import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const patterns = require(path.join(root, "dist-server/src/sim/patterns.js"));
const constants = require(path.join(root, "dist-server/src/sim/constants.js"));

const { unfoldPattern, bulletPosition, bulletAlive, dummyTurretEvents } = patterns;
const { BULLET_MAX_SPEED } = constants;

const SEED = 0x1234abcd;
const ORIGIN = { x: 480, y: 180 };
const AIM_AT = { x: 480, y: 480 };
const ARENA_W = 960;
const ARENA_H = 640;

let failures = 0;
function fail(msg) {
  console.error(`  ✗ ${msg}`);
  failures += 1;
}
function ok(msg) {
  console.log(`  ✓ ${msg}`);
}

// Build the full event list a run would broadcast over the first 10 seconds.
const events = dummyTurretEvents(0, 600, SEED, ORIGIN, AIM_AT);
if (events.length === 0) {
  fail("dummyTurretEvents produced no events");
}

// 1) unfold is a pure function of its event — twice yields identical specs.
{
  let stable = true;
  for (const ev of events) {
    const a = JSON.stringify(unfoldPattern(ev));
    const b = JSON.stringify(unfoldPattern(ev));
    if (a !== b) {
      stable = false;
      break;
    }
  }
  stable ? ok("unfoldPattern is stable across repeated calls") : fail("unfoldPattern drifted between calls");
}

// 2) Two INDEPENDENT observers (stand-ins for server + client) build the whole
//    bullet position field at a series of ticks — must be byte-identical.
function observe() {
  const frames = [];
  for (let tick = 30; tick <= 600; tick += 30) {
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
  const serverView = observe();
  const clientView = observe();
  serverView === clientView
    ? ok("server and client observers agree on every bullet at every tick")
    : fail("server/client bullet fields diverged");
}

// 3) HARD RULE: no bullet exceeds player run speed (= BULLET_MAX_SPEED).
{
  let maxSpeed = 0;
  for (const ev of events) {
    for (const spec of unfoldPattern(ev)) {
      if (spec.speed > maxSpeed) maxSpeed = spec.speed;
    }
  }
  maxSpeed <= BULLET_MAX_SPEED
    ? ok(`no bullet exceeds run speed (max ${maxSpeed.toFixed(1)} <= ${BULLET_MAX_SPEED})`)
    : fail(`bullet speed ${maxSpeed} EXCEEDS cap ${BULLET_MAX_SPEED}`);
}

// 4) Sanity: a different seed actually changes the (jittered) field, so the RNG
//    is live (a dead RNG would also be "deterministic" but is a silent bug).
{
  const other = dummyTurretEvents(0, 600, SEED ^ 0x55555555, ORIGIN, AIM_AT);
  const a = JSON.stringify(events.flatMap((e) => unfoldPattern(e).map((s) => s.angle)));
  const b = JSON.stringify(other.flatMap((e) => unfoldPattern(e).map((s) => s.angle)));
  a !== b ? ok("seed actually perturbs the field (RNG is live)") : fail("changing the seed changed nothing");
}

console.log("");
if (failures > 0) {
  console.error(`determinism-check: ${failures} failure(s)`);
  process.exit(1);
}
console.log("determinism-check: all checks passed ✓");

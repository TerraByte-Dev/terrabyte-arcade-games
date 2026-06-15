/**
 * Platform Byte Racing — movement-sim determinism gate.
 *
 * The promise that makes ghosts, leaderboards, and server-authoritative netcode
 * exact: the same compiled sim + the same input stream → byte-identical motion,
 * everywhere, every time. Two independent observers (stand-ins for the server's
 * tick loop and a client's replay) must agree on every field at every tick.
 * Plus physical invariants: finite state, no tunneling into solids, bounded
 * speed, and a live response to the stat build. Exits non-zero on any failure.
 */

import { sim, buildDemo, embedded } from "./sim-demo.mjs";

const { makeFeelGarden, defaultStats, replay, createSim, stepSim, serializeState, parseAscii, hazardClock, HAZARD_CYCLE, FLOW_ACTIVATE_MIN, FLOW_COOLDOWN_TICKS } =
  sim;

let failures = 0;
const ok = (m) => console.log(`  ✓ ${m}`);
const bad = (m) => {
  console.error(`  ✗ ${m}`);
  failures += 1;
};

const level = makeFeelGarden();
const stats = defaultStats();
const inputs = buildDemo();

// 1) two independent observers produce the identical rolling digest
{
  const a = replay(level, stats, inputs);
  const b = replay(level, stats, inputs);
  a.digest === b.digest
    ? ok(`two observers agree (${inputs.length} ticks, digest ${a.digest})`)
    : bad(`observer digests diverged: ${a.digest} vs ${b.digest}`);
}

// 2) lockstep per-tick byte-equality (catches drift the rolling digest would hide-then-reveal)
{
  const s1 = createSim(level, stats);
  const s2 = createSim(level, stats);
  let drift = -1;
  for (let i = 0; i < inputs.length; i++) {
    stepSim(s1, inputs[i]);
    stepSim(s2, inputs[i]);
    if (serializeState(s1) !== serializeState(s2)) {
      drift = i;
      break;
    }
  }
  drift === -1 ? ok("lockstep states byte-identical at every tick") : bad(`drift at tick ${drift}`);
}

// 3) physical invariants over the whole run
{
  const s = createSim(level, stats);
  let nan = false;
  let tunnel = -1;
  let maxV = 0;
  for (let i = 0; i < inputs.length; i++) {
    stepSim(s, inputs[i]);
    const p = s.player;
    if (![p.x, p.y, p.vx, p.vy, p.flow, p.charge].every(Number.isFinite)) nan = true;
    maxV = Math.max(maxV, Math.abs(p.vx), Math.abs(p.vy));
    if (tunnel < 0 && embedded(level, p)) tunnel = i;
  }
  !nan ? ok("state stays finite (no NaN/Infinity)") : bad("NaN/Infinity in state");
  tunnel < 0 ? ok("never embedded in a solid tile (swept collision holds)") : bad(`embedded in solid at tick ${tunnel}`);
  maxV < 4000 ? ok(`speed bounded by the soft cap (peak ${maxV.toFixed(0)} px/s)`) : bad(`runaway speed ${maxV.toFixed(0)}`);
}

// 4) liveness: the stat build actually changes the outcome (sim isn't inert)
{
  const base = replay(level, stats, inputs).digest;
  const fast = replay(level, { speed: 100, accel: 50, jump: 50 }, inputs).digest;
  const grip = replay(level, { speed: 50, accel: 100, jump: 50 }, inputs).digest;
  base !== fast && base !== grip && fast !== grip
    ? ok("stat build perturbs the run (Speed/Accel/Jump are live)")
    : bad("changing stats changed nothing — sim is inert");
}

// 5) FLOW anti-spam (owner feedback): the 50% activation gate + post-use cooldown
//    actually gate the surge. Geometry-independent (a flat track), so it stays a
//    real safety net regardless of how the feel-garden demo evolves.
{
  const W = 400; // wide enough that the player never reaches the right wall (which would stall vx and stop FLOW filling)
  const flat = parseAscii("flow-gate", [".".repeat(W), ".".repeat(W), "S" + ".".repeat(W - 1), "#".repeat(W)]);
  const I = (o = {}) => ({ left: false, right: false, up: false, down: false, dash: false, flow: false, ...o });
  const run = (s, n, inp) => {
    for (let i = 0; i < n; i++) stepSim(s, I(inp));
  };

  // a) sprint on flat ground fills the meter past the gate, then a flow press ARMS a surge
  const s = createSim(flat, defaultStats());
  run(s, 240, { right: true });
  const filled = s.player.flow >= FLOW_ACTIVATE_MIN;
  let activated = false;
  let flowEvent = false;
  for (let i = 0; i < 200; i++) {
    stepSim(s, I({ right: true, flow: true }));
    if (s.player.flowActive) activated = true;
    if (s.events.includes("flow")) flowEvent = true;
    if (activated && !s.player.flowActive) break; // surge drained to empty → ended
  }
  // b) ending the surge arms the cooldown
  const armed = s.player.flowCooldown > 0;
  // c) during cooldown a refilled meter still cannot re-arm (the anti-spam rule)
  for (let i = 0; i < 200 && s.player.flow < FLOW_ACTIVATE_MIN; i++) stepSim(s, I({ right: true }));
  const refilledMidCooldown = s.player.flow >= FLOW_ACTIVATE_MIN && s.player.flowCooldown > 0;
  stepSim(s, I({ right: true, flow: true }));
  const blockedByCooldown = !s.player.flowActive;
  // d) below the gate (fresh, low meter) a flow press does NOT activate
  const s2 = createSim(flat, defaultStats());
  run(s2, 20, { right: true });
  stepSim(s2, I({ right: true, flow: true }));
  const blockedByGate = s2.player.flow < FLOW_ACTIVATE_MIN && !s2.player.flowActive;

  filled && activated && flowEvent
    ? ok(`FLOW arms past the ${Math.round(FLOW_ACTIVATE_MIN * 100)}% gate (fills then surges)`)
    : bad(`FLOW failed to arm: filled=${filled} activated=${activated} flowEvent=${flowEvent}`);
  armed && refilledMidCooldown && blockedByCooldown
    ? ok(`FLOW post-use cooldown blocks re-arm for ${FLOW_COOLDOWN_TICKS} ticks even with a full meter`)
    : bad(`FLOW cooldown gate failed: armed=${armed} refilled=${refilledMidCooldown} blocked=${blockedByCooldown}`);
  blockedByGate ? ok("FLOW stays locked below the activation gate") : bad("FLOW fired below the gate — anti-spam broken");
}

// 6) LETHAL TRAPS (owner feedback #5): the new hazard system is deterministic
//    (tick-clocked, no RNG) and actually kills. The golden/Starter never touches
//    a hazard, so this is the ONLY gate that exercises the hazard code paths.
{
  // crusher (col3, rows1-2) · laser (col2) · spike (col4), all on the run path
  const haz = parseAscii("hazards", [
    "...T......",
    "..........",
    "S.!.x.....",
    "##########"
  ]);
  const I = (o = {}) => ({ left: false, right: false, up: false, down: false, dash: false, flow: false, ...o });
  const N = HAZARD_CYCLE * 3; // span several pulse cycles so laser+crusher fire and reset

  // a) two independent observers stay byte-identical across the whole hazard run
  const run = (stats) => {
    const s = createSim(haz, stats);
    let digest = "0";
    let deaths = 0;
    let nan = false;
    for (let i = 0; i < N; i++) {
      stepSim(s, I({ right: true }));
      if (s.events.includes("death")) deaths += 1;
      const p = s.player;
      if (![p.x, p.y, p.vx, p.vy].every(Number.isFinite)) nan = true;
      digest = sim.digestState(digest, s);
    }
    return { digest, deaths, nan };
  };
  const a = run(defaultStats());
  const b = run(defaultStats());
  a.digest === b.digest
    ? ok(`hazard sim is deterministic (two observers agree over ${N} ticks, digest ${a.digest})`)
    : bad(`hazard sim diverged: ${a.digest} vs ${b.digest}`);
  !a.nan ? ok("hazard run stays finite (no NaN/Infinity)") : bad("NaN/Infinity during hazard run");
  a.deaths > 0
    ? ok(`lethal traps actually kill (player died ${a.deaths}× and respawned)`)
    : bad("ran the hazard gauntlet but never died — traps aren't lethal");

  // b) the hazard clock is a pure function of the tick (telegraph→lethal→reset)
  let pure = true;
  let sawWarn = false;
  let sawOn = false;
  for (let t = 0; t < HAZARD_CYCLE; t++) {
    const c1 = hazardClock(t);
    const c2 = hazardClock(t);
    if (c1.laser !== c2.laser || c1.crusher !== c2.crusher) pure = false;
    if (c1.laser === 1 || c1.crusher === 1) sawWarn = true;
    if (c1.laser === 2 || c1.crusher === 2) sawOn = true;
  }
  pure && sawWarn && sawOn
    ? ok("hazard clock is pure and cycles through telegraph → lethal each period")
    : bad(`hazard clock check failed: pure=${pure} warn=${sawWarn} on=${sawOn}`);
}

console.log("");
if (failures > 0) {
  console.error(`determinism-check: ${failures} failure(s)`);
  process.exit(1);
}
console.log("determinism-check: all checks passed ✓");

/**
 * Necrobyte Rivals — simulation tests (node:test, headless).
 *
 * Run via `npm test` (compiles the sim to dist-server, then runs these against
 * the compiled CommonJS — proving the sim is truly DOM-free and behaves). Covers
 * the 4-2-0 crosspath rule, stat folding, economy, the deterministic wave
 * schedule, and end-to-end combat / leak / win / eco / send on the real engine.
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  createMatch,
  applyBuild,
  applyUpgrade,
  applySell,
  applySend,
  stepMatch,
  startCountdown,
  spawnCreep,
  opponentsOf
} from "../dist-server/src/sim/engine.js";
import { isLegalConfig, canUpgrade, nextUpgradeCost, towerTotalCost, ecoIncome, towerEcoYield, sendAvailableTo, towerAuraMult } from "../dist-server/src/sim/economy.js";
import { TOWERS, SENDS, computeTowerStats, maxTierOf, geometryOf, baselineCreepFor, bossForRound, getCreepDef, leakByHp, sendChargeWait } from "../dist-server/src/sim/content/index.js";
import { START_CASH, START_LIVES, BASE_ECO, ECO_TICK_MS, MAX_ECO_RATE, TICK_DT, SEND_QUEUE_MAX, SEND_COOLDOWN_MS, SEND_SPEED } from "../dist-server/src/sim/constants.js";
import { Room } from "../dist-server/server/room.js";
import { RoomManager } from "../dist-server/server/rooms.js";

function playing(mapKey = "serpentine") {
  const m = createMatch(mapKey, 2, false);
  m.mode = "playing";
  // suppress the baseline stream so tests can isolate scenarios
  for (const s of m.sides) s.spawnTimer = 1e9;
  return m;
}
function steps(m, seconds) {
  const n = Math.round(seconds / TICK_DT);
  for (let i = 0; i < n; i += 1) stepMatch(m, TICK_DT);
}
// Give a side a tower (synthetic — bypasses placement/cash) so it OWNS the source troop. applySend
// now validates ownership (+ path-unlock for variants), so send tests must own the tower first.
function own(m, idx, towerKey, tiers = [0, 0, 0]) {
  const side = m.sides[idx];
  let t = side.towers.find((x) => x.def === towerKey);
  if (!t) {
    t = { id: side.nextTowerId++, def: towerKey, x: -100, y: -100, tiers: [...tiers], lastPath: -1, target: "first", cooldown: 0, facing: 0, flashUntil: 0, spent: 0 };
    side.towers.push(t);
  } else {
    t.tiers = [...tiers];
  }
  return t;
}
// Enqueue a send while DEFEATING the anti-spam cooldown AND ensuring ownership — these tests stack
// the queue instantly to exercise QUEUE mechanics, not real-time click pacing (cooldown + ownership
// have their own dedicated tests). Mirrors a player who built the tower and spaced their clicks.
function send(m, idx, key) {
  const side = m.sides[idx];
  side.lastSendMs = -1e9;
  const sd = SENDS[key];
  if (sd) {
    const tiers = [0, 0, 0];
    if (sd.unlock) tiers[sd.unlock.path] = sd.unlock.minTier;
    own(m, idx, sd.fromTower, tiers);
  }
  return applySend(m, idx, key);
}

// ---------------------------------------------------------------------------
// 4-2-0 crosspath rule
// ---------------------------------------------------------------------------

test("4-2-0 legality: valid and invalid configs", () => {
  const joe = TOWERS.average_joe;
  assert.equal(isLegalConfig(joe, [4, 2, 0]), true);
  assert.equal(isLegalConfig(joe, [2, 4, 0]), true);
  assert.equal(isLegalConfig(joe, [4, 0, 2]), true);
  assert.equal(isLegalConfig(joe, [0, 2, 4]) === false, true, "path C is capped at 2 so 0-2-4 is illegal for joe");
  assert.equal(isLegalConfig(joe, [3, 3, 0]), false, "two paths above tier 2");
  assert.equal(isLegalConfig(joe, [2, 2, 2]), false, "three invested paths");
  assert.equal(isLegalConfig(joe, [4, 1, 1]), false, "three invested paths");
});

test("4-2-0: capped utility path tops out at tier 2", () => {
  const joe = TOWERS.average_joe; // cappedPath = 2 (Field Kit)
  assert.equal(canUpgrade(joe, [0, 0, 0], 2), true);
  assert.equal(canUpgrade(joe, [0, 0, 1], 2), true);
  assert.equal(canUpgrade(joe, [0, 0, 2], 2), false, "Field Kit cannot exceed tier 2");
});

test("4-2-0: once a path is the ultimate, the other invested path caps at 2", () => {
  const joe = TOWERS.average_joe;
  assert.equal(canUpgrade(joe, [3, 2, 0], 1), false, "B already at 2, A is ultimate → can't raise B");
  assert.equal(canUpgrade(joe, [3, 0, 0], 1), true, "B can still go to 1");
  assert.equal(canUpgrade(joe, [3, 1, 0], 2), false, "can't open a third path");
});

// ---------------------------------------------------------------------------
// Stat folding
// ---------------------------------------------------------------------------

test("computeTowerStats folds base + tiers (damage, armorIgnore, capabilities)", () => {
  const joe = TOWERS.average_joe;
  const base = computeTowerStats(joe, [0, 0, 0]);
  assert.equal(base.damage, 8); // base-damage buff pass (was 7)
  assert.equal(base.detect, false);
  const a2 = computeTowerStats(joe, [2, 0, 0]); // 8 +3 then +5 dmg, +0.25 armorIgnore
  assert.equal(a2.damage, 16);
  assert.ok(Math.abs(a2.armorIgnore - 0.25) < 1e-9);
  const c1 = computeTowerStats(joe, [0, 0, 1]); // Spotter Scope → detect + range
  assert.equal(c1.detect, true);
  assert.equal(c1.range, 150 + 40);
});

test("computeTowerStats merges status effects (Cryomancer slow strengthens)", () => {
  const cryo = TOWERS.cryomancer;
  const base = computeTowerStats(cryo, [0, 0, 0]);
  const slow0 = base.effects.find((e) => e.kind === "slow");
  assert.ok(slow0 && Math.abs(slow0.magnitude - 0.7) < 1e-9);
  const a1 = computeTowerStats(cryo, [1, 0, 0]); // Frostbite → stronger slow (0.55)
  const slow1 = a1.effects.find((e) => e.kind === "slow");
  assert.ok(slow1 && slow1.magnitude <= 0.55 + 1e-9);
});

// ---------------------------------------------------------------------------
// Economy
// ---------------------------------------------------------------------------

test("towerTotalCost sums base + purchased tiers", () => {
  const joe = TOWERS.average_joe;
  assert.equal(towerTotalCost(joe, [0, 0, 0]), 170);
  // 170 + A1(90) + A2(180) + C1(120) = 560
  assert.equal(towerTotalCost(joe, [2, 0, 1]), 170 + 90 + 180 + 120);
});

test("nextUpgradeCost returns the next legal tier cost or null", () => {
  const joe = TOWERS.average_joe;
  assert.equal(nextUpgradeCost(joe, [0, 0, 0], 0), 90);
  assert.equal(nextUpgradeCost(joe, [0, 0, 2], 2), null, "capped path exhausted");
});

// ---------------------------------------------------------------------------
// Deterministic waves
// ---------------------------------------------------------------------------

test("wave schedule is deterministic + bosses on cadence", () => {
  assert.equal(baselineCreepFor(2, 5), baselineCreepFor(2, 5), "pure function");
  assert.equal(bossForRound(3), "marrowhulk");
  assert.equal(bossForRound(6), "bonewyrm");
  assert.equal(bossForRound(1), null);
});

// ---------------------------------------------------------------------------
// Engine — build / upgrade / sell
// ---------------------------------------------------------------------------

test("applyBuild: free placement deducts cash, validates the spot, only works while playing", () => {
  const lobby = createMatch("serpentine"); // mode lobby
  assert.equal(applyBuild(lobby, 0, "average_joe", 270, 360), false, "can't build in lobby");
  const m = playing();
  assert.equal(applyBuild(m, 0, "average_joe", 270, 360), true, "valid off-track spot");
  assert.equal(m.sides[0].cash, START_CASH - 170);
  assert.equal(m.sides[0].towers.length, 1);
  assert.equal(applyBuild(m, 0, "average_joe", 270, 360), false, "overlaps the first tower");
  assert.equal(applyBuild(m, 0, "average_joe", 270, 70), false, "on the track is illegal");
  assert.equal(applyBuild(m, 0, "average_joe", 2, 2), false, "out of bounds is illegal");
});

test("applyUpgrade enforces cash + 4-2-0; applySell refunds", () => {
  const m = playing();
  applyBuild(m, 0, "average_joe", 270, 360);
  const id = m.sides[0].towers[0].id;
  assert.equal(applyUpgrade(m, 0, id, 2), true); // Field Kit T1 (120)
  assert.equal(applyUpgrade(m, 0, id, 2), true); // Field Kit T2 (300)
  assert.equal(applyUpgrade(m, 0, id, 2), false, "capped at T2");
  const cashBefore = m.sides[0].cash;
  const spent = m.sides[0].towers[0].spent;
  assert.equal(applySell(m, 0, id), true);
  assert.equal(m.sides[0].towers.length, 0);
  assert.equal(m.sides[0].cash, cashBefore + Math.floor(spent * 0.8));
});

// ---------------------------------------------------------------------------
// Engine — combat, leak, win, eco, send
// ---------------------------------------------------------------------------

test("a tower kills a creep and the lane owner is paid the bounty", () => {
  const m = playing();
  const side = m.sides[0];
  applyBuild(m, 0, "shinobi", 180, 88); // fast piercing, placed off-track beside the lane entrance (within range)
  const cash = side.cash;
  spawnCreep(side, "ghoul", "wave", -1, 1, 0); // 18 hp at the lane entrance
  steps(m, 3);
  assert.equal(side.creeps.length, 0, "ghoul should be dead");
  assert.equal(side.cash, cash + 4, "ghoul bounty is 4");
  assert.equal(side.lives, START_LIVES, "nothing leaked");
});

test("an undefended creep leaks and costs a life", () => {
  const m = playing();
  const side = m.sides[1]; // no towers
  const geo = geometryOf(m.mapKey);
  spawnCreep(side, "crawler", "wave", -1, 1, geo.length - 4); // almost at the exit
  steps(m, 2);
  assert.equal(side.lives, START_LIVES - 1);
  assert.equal(side.creeps.length, 0);
});

test("draining a side's lives to zero ends the match for the opponent", () => {
  const m = playing();
  const side = m.sides[0];
  side.lives = 1;
  const geo = geometryOf(m.mapKey);
  spawnCreep(side, "crawler", "wave", -1, 1, geo.length - 4);
  steps(m, 2);
  assert.equal(m.mode, "over");
  assert.equal(m.winner, opponentsOf(m, 0)[0]);
  assert.equal(m.winner, 1);
});

test("eco income pays out on the eco tick", () => {
  const m = playing();
  const side = m.sides[0];
  const start = side.cash;
  steps(m, ECO_TICK_MS / 1000 + 0.05);
  assert.equal(side.cash, start + BASE_ECO, "base eco drip with no sends");
});

test("a send costs cash + bumps eco up front, queues, then deploys after its WAIT", () => {
  const m = playing();
  const from = m.sides[0];
  const target = m.sides[1];
  const cash = from.cash;
  const sc = SENDS.send_conscript; // eco-send: +ecoBump, count 4, spacing 0.35; near-instant charge (eco role)
  own(m, 0, sc.fromTower); // must own the source tower to send
  const wait = sendChargeWait(sc);
  const ok = applySend(m, 0, "send_conscript");
  assert.equal(ok, true);
  assert.equal(from.cash, cash - sc.cost, "cost charged at enqueue");
  assert.ok(Math.abs(from.ecoRate - sc.ecoBump) < 1e-9, "ecoRate bumped at enqueue");
  assert.equal(from.sendQueue.length, 1, "queued on YOUR side, not the rival's lane");
  assert.equal(target.creeps.length, 0, "nothing deployed yet — still in the wait");
  steps(m, wait + sc.count * sc.spacing + 0.2); // wait, then deploy all bodies spaced
  assert.equal(from.sendQueue.length, 0, "fully deployed → queue drained");
  assert.equal(target.creeps.filter((c) => c.type === "conscript").length, sc.count, "all bodies arrived");
});

test("send queue is SERIAL — one send deploys at a time, after its wait (anti-spam/eco-farm)", () => {
  const m = playing();
  const from = m.sides[0];
  const target = m.sides[1];
  const sc = SENDS.send_conscript;
  // ENGINE timing = role-based wait + per-body spacing, BOTH divided by the global SEND_SPEED.
  const wait = sendChargeWait(sc) / SEND_SPEED;
  const spacing = sc.spacing / SEND_SPEED;
  for (let i = 0; i < 3; i += 1) assert.equal(send(m, 0, "send_conscript"), true);
  assert.equal(from.sendQueue.length, 3, "all three queued, none deployed");
  steps(m, wait * 0.5); // before the FRONT send's first body (which deploys at `wait`)
  assert.equal(target.creeps.length, 0, "no body deploys before the wait");
  assert.equal(from.sendQueue.length, 3, "nothing finished yet");
  // finish ALL of the front send's bodies (last at wait+(count-1)*spacing) but stop BEFORE the next
  // send's first body (a further `wait` later) — window proven from the mechanics, not a fixed number.
  steps(m, (sc.count - 1) * spacing + wait * 0.8);
  assert.equal(from.sendQueue.length, 2, "exactly one send removed (serial — not all at once)");
  assert.equal(target.creeps.filter((c) => c.type === "conscript").length, sc.count, "only the first send's bodies are out");
});

test("send queue is capped — no infinite stacking", () => {
  const m = playing();
  const side = m.sides[0];
  side.cash = 100000; // plenty to pay for every send
  for (let i = 0; i < SEND_QUEUE_MAX; i += 1) assert.equal(send(m, 0, "send_conscript"), true);
  assert.equal(side.sendQueue.length, SEND_QUEUE_MAX);
  assert.equal(send(m, 0, "send_conscript"), false, "the queue is full — further sends are rejected (by the cap, not the cooldown)");
  assert.equal(side.sendQueue.length, SEND_QUEUE_MAX, "queue did not grow past the cap");
});

test("send charge WAIT is role-based — eco near-instant, power timed, rush overridden", () => {
  const eco = sendChargeWait(SENDS.send_conscript); // ecoBump > 0 → near-instant
  const power = sendChargeWait(SENDS.send_zealot); // ecoBump < 0 → timed by cost
  assert.ok(eco <= 0.5, `eco send charges near-instant (${eco})`);
  assert.ok(power >= 1.0, `power send is timed (${power})`);
  assert.ok(eco < power, "eco faster than power so you can spam to grow economy");
  // RUSH sends use an explicit short `wait` override — fast despite a high cost
  assert.equal(sendChargeWait(SENDS.send_blitz), SENDS.send_blitz.wait, "rush uses its wait override");
  assert.ok(SENDS.send_blitz.cost > SENDS.send_zealot.cost && SENDS.send_blitz.wait < power, "rush charges fast even though it costs more than a power send");
});

// ---------------------------------------------------------------------------
// Tier scaling + 5-2-0 depth + Bank + variants (this feature round)
// ---------------------------------------------------------------------------

test("TIER POWER: a tier-3 board hits ~10× a tier-2 board; tiers 0-2 unchanged", () => {
  const joe = TOWERS.average_joe;
  assert.equal(computeTowerStats(joe, [0, 0, 0]).damage, 8, "base unchanged");
  assert.equal(computeTowerStats(joe, [2, 0, 0]).damage, 16, "T2 unchanged (early game untouched)");
  const t2 = computeTowerStats(joe, [2, 0, 0]).damage;
  const t3 = computeTowerStats(joe, [3, 0, 0]).damage;
  assert.ok(t3 >= t2 * 8, `T3 (${t3}) dwarfs T2 (${t2}) — feels ~10×`);
});

test("5-2-0: an ultimate path reaches tier 5; the others still cap at 2", () => {
  const joe = TOWERS.average_joe;
  assert.equal(maxTierOf(joe, 0), 5, "Marksmanship reaches T5");
  assert.equal(maxTierOf(joe, 2), 2, "the capped utility path stays T2");
  assert.ok(isLegalConfig(joe, [5, 2, 0]), "5-2-0 legal");
  assert.ok(isLegalConfig(joe, [5, 0, 2]), "5-0-2 legal");
  assert.equal(isLegalConfig(joe, [5, 3, 0]), false, "only ONE path may pass tier 2");
  assert.equal(isLegalConfig(joe, [2, 2, 2]), false, "at most 2 paths invested");
  // climb to T5 on the real engine
  const m = playing();
  m.sides[0].cash = 1e9;
  assert.equal(applyBuild(m, 0, "average_joe", 270, 360), true);
  const id = m.sides[0].towers[0].id;
  for (let k = 0; k < 5; k += 1) applyUpgrade(m, 0, id, 0);
  assert.equal(m.sides[0].towers[0].tiers[0], 5, "reached tier 5 on the ultimate path");
});

test("Bank aura: boosts BOTH cash income (eco) and XP-rate multipliers, scaling with its paths", () => {
  const m = playing();
  const side = m.sides[0];
  const baseInc = ecoIncome(side); // no towers
  own(m, 0, "bank", [3, 0, 0]); // Capital (eco, path 0) tier 3
  const inc = ecoIncome(side);
  assert.ok(inc > baseInc, "a Bank multiplies your income");
  // mult = 1 + base 0.12 + perTier 0.08×3 = 1.36, applied to (BASE_ECO + bank ecoYield)
  assert.ok(Math.abs(inc - (BASE_ECO + TOWERS.bank.ecoYield) * 1.36) < 1, "income mult scales with Capital tier");
  // XP mult from Knowledge (path 1): 1 + 0.25 + 0.15×4 = 1.85
  const xp = towerAuraMult([{ def: "bank", tiers: [0, 4, 0] }], "xp");
  assert.ok(Math.abs(xp - 1.85) < 1e-9, "XP mult scales with Knowledge tier");
  // a normal tower has no aura → mult 1
  assert.equal(towerAuraMult([{ def: "average_joe", tiers: [4, 0, 0] }], "eco"), 1);
});

test("send availability: base sends need the tower; path-unlocked variants need the path tier", () => {
  const m = playing();
  const side = m.sides[0];
  assert.equal(sendAvailableTo(side, "send_conscript"), false, "no tower → unavailable");
  own(m, 0, "average_joe", [0, 0, 0]);
  assert.equal(sendAvailableTo(side, "send_conscript"), true, "own average_joe → base send available");
  assert.equal(sendAvailableTo(side, "send_blitz"), false, "Rapid Drill not deep enough → rush variant locked");
  own(m, 0, "average_joe", [0, 3, 0]); // Rapid Drill (path 1) → tier 3
  assert.equal(sendAvailableTo(side, "send_blitz"), true, "Rapid Drill T3 → Blitz Swarm unlocked");
  // applySend rejects a send you don't own
  side.cash = 1e9;
  side.towers = [];
  assert.equal(applySend(m, 0, "send_conscript"), false, "no tower → applySend rejects (server-authoritative)");
});

test("anti-spam: a second send within the cooldown is rejected; after it, allowed", () => {
  const m = playing();
  const side = m.sides[0];
  side.cash = 100000;
  own(m, 0, "average_joe"); // own the source tower so availability passes (isolate the cooldown)
  assert.equal(applySend(m, 0, "send_conscript"), true, "first send goes through");
  assert.equal(applySend(m, 0, "send_conscript"), false, "an immediate second send is blocked (no 3+/sec spam)");
  assert.equal(side.sendQueue.length, 1, "the blocked send never charged cash or queued");
  m.elapsed += SEND_COOLDOWN_MS + 1; // advance sim-time past the cooldown
  assert.equal(applySend(m, 0, "send_conscript"), true, "after the cooldown, sending is allowed again");
});

test("leak lives are a CLEAN HP tier (1/2/5/20) of starting HP — tanks sting, chaff barely", () => {
  assert.equal(leakByHp(9), 1, "chaff");
  assert.equal(leakByHp(40), 2, "medium");
  assert.equal(leakByHp(64), 5, "beefy");
  assert.equal(leakByHp(84), 20, "tank (zealot)");
  assert.equal(leakByHp(6200), 20, "behemoth capped at max 20");
  // a tank troop leaking the rival lane drains 20 lives (computed from def.hp, not current hp)
  const m = playing();
  const side = m.sides[1]; // no towers → it leaks
  const geo = geometryOf(m.mapKey);
  spawnCreep(side, "zealot", "send", 0, 1, geo.length - 4); // 84hp tank near the exit
  const before = side.lives;
  steps(m, 2);
  assert.equal(before - side.lives, 20, "a zealot (84hp) leaks for 20 lives");
});

test("eco is PERSISTENT — ecoRate does not decay across eco ticks", () => {
  const m = playing();
  const side = m.sides[0];
  send(m, 0, "send_frost_mote"); // a strong eco-send (own the tower + bypass cooldown)
  const rate = side.ecoRate;
  assert.ok(rate > 0);
  steps(m, (ECO_TICK_MS / 1000) * 3 + 0.05); // three full payouts
  assert.ok(Math.abs(side.ecoRate - rate) < 1e-9, "ecoRate is unchanged by income ticks (no decay)");
});

test("towers contribute passive eco — income scales with board composition", () => {
  const m = playing();
  const side = m.sides[0];
  assert.equal(towerEcoYield(side), 0, "no towers → no tower eco");
  assert.equal(ecoIncome(side), BASE_ECO, "income is just the base drip with no towers/sends");
  applyBuild(m, 0, "monk", 270, 360); // monk has the highest ecoYield
  assert.equal(towerEcoYield(side), TOWERS.monk.ecoYield);
  assert.equal(ecoIncome(side), BASE_ECO + TOWERS.monk.ecoYield, "building an eco tower raises income");
  // the eco tower's yield is actually paid out on the tick
  const before = side.cash;
  steps(m, ECO_TICK_MS / 1000 + 0.05);
  assert.equal(side.cash, before + BASE_ECO + TOWERS.monk.ecoYield);
});

test("a power send SPENDS eco (negative bump) and never drives ecoRate below 0", () => {
  const m = playing();
  const side = m.sides[0];
  assert.ok(SENDS.send_zealot.ecoBump < 0, "zealot is a power send");
  send(m, 0, "send_frost_mote"); // bank a little eco first
  const banked = side.ecoRate;
  send(m, 0, "send_zealot"); // spend eco for a tanky wall
  assert.ok(Math.abs(side.ecoRate - Math.max(0, banked + SENDS.send_zealot.ecoBump)) < 1e-9);
  // spamming power sends floors ecoRate at 0, never negative
  side.cash = 100000; // ensure cost never gates this
  for (let i = 0; i < 10; i += 1) send(m, 0, "send_zealot");
  assert.equal(side.ecoRate, 0, "ecoRate clamps at 0");
});

test("eco has NO top cap — ecoRate can grow past the old MAX_ECO_RATE", () => {
  const m = playing();
  const side = m.sides[0];
  side.cash = 1e9;
  // clear the queue each send so the per-send cap doesn't gate this (isolates eco growth)
  for (let i = 0; i < 200 && side.ecoRate <= MAX_ECO_RATE; i += 1) {
    send(m, 0, "send_frost_mote"); // strong +eco send
    side.sendQueue.length = 0;
  }
  assert.ok(side.ecoRate > MAX_ECO_RATE, `ecoRate ${side.ecoRate} should exceed the old cap ${MAX_ECO_RATE}`);
});

// ---------------------------------------------------------------------------
// Determinism
// ---------------------------------------------------------------------------

test("the sim is deterministic: same inputs → identical state", () => {
  function run() {
    const m = createMatch("crossbones", 2, false);
    m.mode = "playing";
    applyBuild(m, 0, "cannoneer", 270, 360);
    applyBuild(m, 1, "mage", 270, 360);
    for (let i = 0; i < 60 * 40; i += 1) {
      if (i === 600) applySend(m, 0, "send_powderkeg"); // side 0 built a cannoneer → owns this send
      stepMatch(m, TICK_DT);
    }
    return m;
  }
  const a = run();
  const b = run();
  assert.equal(a.sides[0].lives, b.sides[0].lives);
  assert.equal(a.sides[1].lives, b.sides[1].lives);
  assert.equal(Math.round(a.sides[0].cash), Math.round(b.sides[0].cash));
  assert.equal(a.tick, b.tick);
});

test("a built lane defends better than an empty one over time", () => {
  const m = createMatch("serpentine", 2, false);
  m.mode = "playing";
  // side 0 builds a covering splash tower; side 1 builds nothing
  applyBuild(m, 0, "bombardier", 270, 360); // central splash, lane-wide range
  // The traced serpentine lane is ~3900px (≈2× the old hand-guess), so creeps take longer to
  // reach the exit — give the empty lane enough time to start leaking (first leaks land ~110s).
  steps(m, 150);
  assert.ok(m.sides[0].lives > m.sides[1].lives, "defended lane outlasts the empty one");
});

// ---------------------------------------------------------------------------
// Anime Legends content
// ---------------------------------------------------------------------------

test("anime Legends towers + sends are wired and structurally valid", () => {
  for (const key of ["ronin", "straw_captain", "flame_ace"]) {
    const def = TOWERS[key];
    assert.ok(def, `${key} tower exists`);
    assert.equal(def.paths.length, 3);
    assert.equal(def.paths[def.cappedPath].tiers.length, 2, `${key} capped path has exactly 2 tiers`);
    // a 4-2-0 ultimate (capped path left at 0) must be legal
    const ult = [0, 0, 0];
    ult[(def.cappedPath + 1) % 3] = 4;
    ult[(def.cappedPath + 2) % 3] = 2;
    assert.ok(isLegalConfig(def, ult), `${key} 4-2-0 ultimate is legal`);
    assert.ok(computeTowerStats(def, [0, 0, 0]).damage > 0, `${key} base stats fold`);
    // its basic send resolves to a real creep
    const send = SENDS[def.basicSend];
    assert.ok(send, `${key} has a basicSend`);
    assert.ok(getCreepDef(send.creep), `${key} send creep "${send.creep}" exists`);
  }
});

test("an anime tower builds + upgrades into its elite/final-form tier", () => {
  const m = playing();
  const side = m.sides[0];
  side.cash = 100000;
  assert.equal(applyBuild(m, 0, "ronin", 270, 360), true);
  const t = side.towers[0];
  // climb path A to tier 3 (legal 4-2-0) — the elite "Asura" form (drawn elite at ≥3)
  assert.equal(applyUpgrade(m, 0, t.id, 0), true);
  assert.equal(applyUpgrade(m, 0, t.id, 0), true);
  assert.equal(applyUpgrade(m, 0, t.id, 0), true);
  assert.equal(t.tiers[0], 3, "ronin reached tier 3 (Asura)");
  const base = computeTowerStats(TOWERS.ronin, [0, 0, 0]).damage;
  const asura = computeTowerStats(TOWERS.ronin, [3, 0, 0]).damage;
  assert.ok(asura > base, "the elite tier folds in much more damage");
});

test("Soulbound life-gift troops heal the SENDER on cross and deal 0 leak damage", () => {
  for (const key of ["soulbinder", "wraithcaller", "revenant_caller"]) {
    const def = TOWERS[key];
    assert.ok(def, `${key} tower exists`);
    assert.equal(def.paths[def.cappedPath].tiers.length, 2, `${key} capped path has 2 tiers`);
    const send = SENDS[def.basicSend];
    assert.ok(send && getCreepDef(send.creep), `${key} send + creep wired`);
  }
  // mechanic: a soul_leech reaching the rival's end GIFTS the sender lives + costs the rival nothing
  const m = playing();
  const sender = m.sides[0];
  const rival = m.sides[1]; // no towers → the gift troop crosses freely
  sender.lives = 100; // damaged so the heal lands (it clamps at START_LIVES)
  const geo = geometryOf(m.mapKey);
  spawnCreep(rival, "soul_leech", "send", 0, 1, geo.length - 4); // sentBy side 0, near the rival's exit
  const senderBefore = sender.lives;
  const rivalBefore = rival.lives;
  steps(m, 2);
  assert.equal(rival.lives, rivalBefore, "the rival loses NO lives (life-gift deals 0 leak)");
  assert.equal(sender.lives, senderBefore + 5, "the SENDER gains +5 lives");
});

// ---------------------------------------------------------------------------
// Room — shared pause requires BOTH players (feedback #12)
// ---------------------------------------------------------------------------

test("a rematch starts UNPAUSED — resetForRematch clears a lingering pause (no poisoned new match)", () => {
  const m = playing();
  m.paused = true; // simulate a match that ended while flagged paused
  m.mode = "over"; // rematch is only legal from 'over'
  startCountdown(m); // → resetForRematch
  assert.equal(m.paused, false, "the new match never inherits a stale pause");
  assert.equal(m.mode, "countdown");
});

test("pause requires BOTH players — one pausing (Wii HOME / tab-away) doesn't freeze the rival", () => {
  const pauseStates = [];
  const mk = (id) => ({
    clientId: id,
    send(msg) {
      if (msg.t === "event" && msg.kind === "pause") pauseStates.push(msg.data.on);
    }
  });
  const room = new Room("t", "serpentine");
  const a = mk("A");
  const b = mk("B");
  try {
    room.connect(a, "A");
    room.connect(b, "B");
    // one player pauses → NOT unanimous → no shared pause is broadcast
    room.pause("A", true);
    assert.equal(pauseStates.includes(true), false, "one player alone can't pause the shared match");
    // both pause → unanimous → the match pauses
    room.pause("B", true);
    assert.equal(pauseStates[pauseStates.length - 1], true, "both agreed → the match pauses");
    // either resuming lifts it
    room.pause("A", false);
    assert.equal(pauseStates[pauseStates.length - 1], false, "either player resuming lifts the shared pause");
  } finally {
    room.leave("A");
    room.leave("B");
  }
});

test("pause: a fresh, un-paused joiner lifts a solo pause (no joining into a frozen match)", () => {
  const pauseStates = [];
  const stay = {
    clientId: "STAY",
    send(msg) {
      if (msg.t === "event" && msg.kind === "pause") pauseStates.push(msg.data.on);
    }
  };
  const room = new Room("t", "serpentine");
  try {
    room.connect(stay, "STAY");
    // lone human pauses (e.g. solo vs bot, opens the Wii HOME) → unanimous over the one human → paused
    room.pause("STAY", true);
    assert.equal(pauseStates[pauseStates.length - 1], true, "the lone human can pause");
    // a second player joins un-paused → no longer unanimous → the match resumes for them
    const joiner = { clientId: "JOIN", send() {} };
    room.connect(joiner, "JOIN");
    assert.equal(pauseStates[pauseStates.length - 1], false, "a fresh, un-paused joiner lifts the solo pause");
  } finally {
    room.leave("STAY");
    room.leave("JOIN");
  }
});

// ---------------------------------------------------------------------------
// RoomManager — the multiplayer LOBBY (create / join / spectate / quickplay)
// ---------------------------------------------------------------------------

function mkConn(id) {
  return {
    clientId: id,
    msgs: [],
    send(m) {
      this.msgs.push(m);
    },
    last(t) {
      for (let i = this.msgs.length - 1; i >= 0; i -= 1) if (this.msgs[i].t === t) return this.msgs[i];
      return null;
    },
    find(t) {
      return this.msgs.find((m) => m.t === t) ?? null;
    }
  };
}

test("lobby: create → join → spectate; full room not joinable; empty room is deleted", () => {
  const mgr = new RoomManager();
  const a = mkConn("A");
  const b = mkConn("B");
  const c = mkConn("C");
  const obs = mkConn("OBS"); // stays in the lobby → always receives the live room list
  try {
    mgr.enter(obs, "Obs");
    mgr.enter(a, "Alice");
    assert.ok(a.find("lobby"), "entering sends the lobby list");
    mgr.create("A", "serpentine");
    const wa = a.find("welcome");
    assert.ok(wa && wa.slot === 0 && wa.roomId, "host is seated as P1 in a new room");
    assert.equal(wa.mapKey, "serpentine", "room is on the chosen map");

    mgr.enter(b, "Bob");
    const lb = b.last("lobby");
    assert.equal(lb.rooms.length, 1, "Bob's browser shows the one room");
    assert.equal(lb.rooms[0].joinable, true, "a free slot → joinable");
    mgr.join("B", wa.roomId);
    const wb = b.find("welcome");
    assert.equal(wb.slot, 1, "Bob takes the open slot");

    mgr.enter(c, "Cy");
    mgr.join("C", wa.roomId);
    const wc = c.find("welcome");
    assert.equal(wc.slot, -1, "third joiner is a SPECTATOR (slot -1)");
    assert.equal(mgr.presence().humans, 4, "presence counts everyone online incl. the spectator + observer");

    // the room is now full → the observer (still in the lobby) sees no open slots
    const summary = (obs.last("lobby").rooms || []).find((r) => r.id === wa.roomId);
    assert.ok(summary && summary.open === 0, "no open human slots");
    assert.equal(summary.joinable, false, "a full room is not joinable");

    // everyone leaves → the room is disposed (gone from the lobby)
    mgr.leaveRoom("A");
    mgr.leaveRoom("B");
    mgr.leaveRoom("C");
    assert.equal(obs.last("lobby").rooms.length, 0, "empty room was deleted");
  } finally {
    mgr.disconnect("A");
    mgr.disconnect("B");
    mgr.disconnect("C");
    mgr.disconnect("OBS");
  }
});

test("lobby: quickplay joins an open game, else hosts one; presence aggregates", () => {
  const mgr = new RoomManager();
  const a = mkConn("A");
  const b = mkConn("B");
  const c = mkConn("C");
  try {
    mgr.enter(a, "A");
    mgr.quickplay("A"); // no rooms → creates one
    const wa = a.find("welcome");
    assert.ok(wa && wa.slot === 0, "quickplay with no rooms hosts a new game");

    mgr.enter(b, "B");
    mgr.quickplay("B"); // joins A's open room
    const wb = b.find("welcome");
    assert.equal(wb.roomId, wa.roomId, "quickplay joins the existing open game");
    assert.equal(wb.slot, 1, "as the second player");

    // a third quickplay: A's room is full → creates a fresh one
    mgr.enter(c, "C");
    mgr.quickplay("C");
    const wc = c.find("welcome");
    assert.ok(wc && wc.roomId !== wa.roomId && wc.slot === 0, "full room → quickplay hosts a new one");

    const pres = mgr.presence();
    assert.equal(pres.humans, 3, "presence counts all three online");
    assert.equal(pres.joinable, true, "the lobby is always joinable");
  } finally {
    mgr.disconnect("A");
    mgr.disconnect("B");
    mgr.disconnect("C");
  }
});

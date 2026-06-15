/**
 * Gauntlet of the Mad Byte — headless STATUS + IN-COMBAT-REGEN smoke (P1).
 *
 * Proves the new combat rules: passive HP regen is gated by the 1.5s in-combat window
 * AND by `sick`; `sick`/`weakness`/`dazed`/`blindness` stamp + surface correctly; damage
 * stamps the in-combat clock. Pure-function level (combat.ts/world.ts) + one room-level
 * check that `sick` rejects a heal potion without consuming the charge.
 *
 * Run after `npm run build:server`. Exits non-zero on any failed assertion.
 */

import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import assert from "node:assert/strict";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const W = require(path.join(root, "dist-server/src/sim/world.js"));
const Cm = require(path.join(root, "dist-server/src/sim/combat.js"));
const { Room } = require(path.join(root, "dist-server/server/room.js"));
const A = require(path.join(root, "dist-server/shared/account.js"));

let n = 0;
const ok = (m) => {
  n += 1;
  console.log(`  ✓ ${m}`);
};

const mk = () => {
  const p = W.makePlayer(0);
  p.alive = true;
  p.total.vit = 20; // strong passive regen
  p.maxHp = 500;
  p.hp = 100;
  return p;
};

// 1) IN-COMBAT regen gate
{
  const p = mk();
  W.regenPlayer(p, 1, 5000);
  p.lastDamageAt = 5000;
  const before = p.hp;
  W.regenPlayer(p, 1, 5000); // just took damage → in combat → no HP regen
  assert.equal(p.hp, before, "no passive HP regen while in combat");
  assert.equal(Cm.inCombat(p, 5000), true, "inCombat true at the moment of damage");
  W.regenPlayer(p, 1, 7000); // 2s later → out of combat → regen resumes
  assert.ok(p.hp > before, "passive HP regen resumes 1.5s after the last damage");
  assert.equal(Cm.inCombat(p, 7000), false, "inCombat false 2s after damage");
  ok("in-combat regen gate: HP regen off for 1.5s after damage, resumes after");
}

// 2) SICK blocks passive regen + lifesteal-class healing
{
  const p = mk();
  p.lastDamageAt = 0; // out of combat
  p.cond.sickUntil = 12000;
  const before = p.hp;
  W.regenPlayer(p, 1, 8000); // sick → no HP regen even out of combat
  assert.equal(p.hp, before, "SICK blocks passive HP regen");
  p.cond.sickUntil = 0;
  W.regenPlayer(p, 1, 8000);
  assert.ok(p.hp > before, "regen resumes once sick clears");
  ok("sick: passive HP regen blocked while sick");
}

// 3) status stamps + activeConditions surfacing
{
  const p = mk();
  for (const e of ["sick", "weakness", "dazed", "blindness"]) Cm.applyEffectToPlayer(p, e, 1000);
  const active = Cm.activeConditions(p, 1500);
  for (const e of ["sick", "weakness", "dazed", "blindness"]) assert.ok(active.includes(e), `${e} surfaces in activeConditions`);
  assert.ok(p.cond.weaknessUntil > 1500 && p.cond.dazedUntil > 1500 && p.cond.blindUntil > 1500 && p.cond.sickUntil > 1500, "expiries set in the future");
  // they expire
  const later = Cm.activeConditions(p, 99999);
  assert.equal(later.length, 0, "all 4 statuses expire");
  ok("sick/weakness/dazed/blindness stamp + surface in activeConditions, then expire");
}

// 4) damage stamps the in-combat clock (both plain + shot paths)
{
  const p = mk();
  Cm.applyDamageToPlayer(p, 30, 4000);
  assert.equal(p.lastDamageAt, 4000, "contact damage stamps lastDamageAt");
  Cm.applyShotToPlayer(p, 20, "sick", 6000);
  assert.equal(p.lastDamageAt, 6000, "shot damage stamps lastDamageAt");
  assert.ok(p.cond.sickUntil > 6000, "a sick-tagged shot applies sick");
  ok("damage (contact + shot) stamps the in-combat clock; tagged shot applies its status");
}

// 5) ROOM-level: sick rejects a heal potion WITHOUT consuming the charge
{
  const room = new Room();
  const conn = { clientId: "c1", send: (m) => (room.__last = m) };
  const slot = room.connect(conn, "Sicko");
  clearInterval(room.timer);
  room.timer = null;
  room.account(conn.clientId, "sick@x.vip", { v: 1, characters: [A.freshChar("wizard", 1), null], gloryCurrency: 0, vaultSlots: 4, vault: [], fame: 0, deepestLevel: 0 });
  const p = room.players[slot];
  p.alive = true;
  p.hp = 10;
  p.maxHp = 500;
  p.inv.quick[0] = { key: "hp-potion", count: 3 };
  // healthy: a heal works (charge consumed)
  room.useQuick(conn.clientId, 0);
  assert.equal(p.inv.quick[0].count, 2, "a healthy player consumes a heal charge");
  // sick: the heal is rejected, charge preserved
  p.cond.sickUntil = room.sim.elapsed + 5000;
  const events = [];
  conn.send = (m) => events.push(m);
  room.useQuick(conn.clientId, 0);
  assert.equal(p.inv.quick[0].count, 2, "SICK player does NOT consume the heal charge");
  assert.ok(events.some((m) => m.t === "event" && m.kind === "sick"), "a 'sick' event is sent on rejection");
  room.leave(conn.clientId);
  ok("room: sick rejects a heal potion without consuming the charge");
}

// 6) CONDITION_DURATION_MULT scales lingering durations at the single chokepoint
{
  const Cd = require(path.join(root, "dist-server/src/sim/conditions.js"));
  const p = mk();
  Cm.applyEffectToPlayer(p, "slow", 1000);
  const expectDur = Math.round(Cd.CONDITION_DEFS.slow.durationMs * Cd.CONDITION_DURATION_MULT);
  assert.equal(p.cond.slowUntil, 1000 + expectDur, "slow duration = base * CONDITION_DURATION_MULT");
  assert.ok(Cm.activeConditions(p, 1000 + expectDur - 1).includes("slow"), "slow still active just before expiry");
  assert.ok(!Cm.activeConditions(p, 1000 + expectDur + 1).includes("slow"), "slow cleared just after expiry");
  // instant-only effects (durationMs 0) are unaffected by the multiplier
  const mp0 = p.mp;
  Cm.applyEffectToPlayer(p, "manaDrain", 2000);
  assert.ok(p.mp < mp0 || mp0 === 0, "manaDrain (instant) still fires regardless of the multiplier");
  ok(`CONDITION_DURATION_MULT scales durations (slow → ${expectDur}ms); instant effects unaffected`);
}

console.log(`\nsmoke-conditions: all ${n} checks passed ✓`);

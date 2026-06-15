/**
 * Gauntlet of the Mad Byte — headless COMBAT-authority smoke.
 *
 * Boots the Room in-process (compiled dist-server) and proves the server is the
 * authority for damage/XP and the new systems: fire broadcasts, trust-the-client
 * enemyHit applies the server's OWN damage table → kill → XP; every monster
 * behavior steps without error and the charger telegraphs; and the boss
 * damage-GATE (≈35% outside the stagger window, full damage inside it) holds.
 *
 * Run after `npm run build:server`. Exits non-zero on any failed assertion.
 */

import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import assert from "node:assert/strict";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { Room } = require(path.join(root, "dist-server/server/room.js"));
const C = require(path.join(root, "dist-server/src/sim/constants.js"));
const monsters = require(path.join(root, "dist-server/src/sim/monsters.js"));

let n = 0;
const ok = (m) => {
  n += 1;
  console.log(`  ✓ ${m}`);
};

const room = new Room();
const msgs = [];
const conn = { clientId: "c1", send: (m) => msgs.push(m) };
const slot = room.connect(conn, "Fighter");
clearInterval(room.timer);
room.timer = null;

const p = room.players[slot];
p.zone = "realm";
p.pos = { x: 1800, y: 1300 };
p.hp = p.maxHp = 99999; // don't let contact damage end the test life
const realm = room.sim.zones.get("realm");

// --- fire broadcasts a playerFire to the zone ---
msgs.length = 0;
room.fire(conn.clientId);
assert.ok(msgs.some((m) => m.t === "playerFire" && m.slot === slot), "fire() broadcasts a playerFire");
ok("fire() broadcasts a playerFire volley");

// --- enemyHit applies authoritative damage → kill → XP ---
const bit = monsters.makeMonster(room.sim.nextMonsterId++, "bit", { x: 1820, y: 1300 }, room.tick, Math.random);
realm.monsters.push(bit);
const xp0 = p.xp;
room.enemyHit(conn.clientId, bit.id, "shot");
assert.ok(bit.hp < bit.maxHp, "enemyHit dropped the monster's HP");
room.enemyHit(conn.clientId, bit.id, "shot");
assert.equal(bit.alive, false, "two clean hits killed the bit");
assert.ok(p.xp > xp0, `kill granted XP (${xp0} → ${p.xp})`);
ok("enemyHit → server damage table → kill → XP");

// --- every behavior steps cleanly; the charger telegraphs ---
realm.monsters.length = 0;
const types = ["bit", "packet", "daemon", "sentinel", "crawler"];
const mob = types.map((t) => {
  const m = monsters.makeMonster(room.sim.nextMonsterId++, t, { x: 1800 + Math.random() * 40, y: 1100 }, room.tick, Math.random);
  realm.monsters.push(m);
  return m;
});
const start = mob.map((m) => ({ x: m.pos.x, y: m.pos.y }));
let sawTelegraph = false;
for (let i = 0; i < 200; i += 1) {
  room.step();
  if (realm.monsters.some((m) => m.type === "crawler" && m.telegraphUntil > room.sim.elapsed)) sawTelegraph = true;
}
const moved = mob.filter((m, i) => realm.monsters.includes(m) && Math.hypot(m.pos.x - start[i].x, m.pos.y - start[i].y) > 1).length;
assert.ok(moved >= 3, "behaviors produced movement");
assert.ok(sawTelegraph, "the charger entered a telegraph wind-up");
ok(`all 5 behaviors stepped; charger telegraphed (${moved}/5 moved)`);

// --- boss damage-gate: ~35% outside stagger, full inside ---
realm.monsters.length = 0;
const bossId = room.spawnBoss("realm", "chkdsk");
const boss = realm.monsters.find((m) => m.id === bossId);
assert.ok(boss && boss.boss, "boss spawned");
boss.boss.staggered = false;
const hpA = boss.hp;
room.enemyHit(conn.clientId, boss.id, "shot");
const gated = hpA - boss.hp;
boss.boss.staggered = true;
const hpB = boss.hp;
room.enemyHit(conn.clientId, boss.id, "shot");
const full = hpB - boss.hp;
assert.ok(gated > 0 && full > 0, "both hits dealt damage");
assert.ok(full > gated, `stagger window pays out: full ${full} > gated ${gated}`);
assert.ok(Math.abs(gated / full - C.NON_STAGGER_DMG_MULT) < 0.12, `gated≈${(gated / full).toFixed(2)} of full (cfg ${C.NON_STAGGER_DMG_MULT})`);
ok(`boss damage-gate holds (gated ${gated} vs full ${full})`);

// --- status effects: server applies shot effects + per-tick upkeep ---
const combat = require(path.join(root, "dist-server/src/sim/combat.js"));
const world = require(path.join(root, "dist-server/src/sim/world.js"));

const v = world.makePlayer(0);
v.stats.def = 30;
combat.recomputeStats(v);
v.hp = v.maxHp = 1000;
const plain = combat.applyShotToPlayer(v, 60, undefined, 1000); // reduced by DEF
const pierce = combat.applyShotToPlayer(v, 60, "defIgnore", 1000); // ignores DEF
const heavy = combat.applyShotToPlayer(v, 60, "heavy", 1000); // ×dmgMult
assert.ok(pierce > plain, `defIgnore pierces armor (${pierce} > ${plain})`);
assert.ok(heavy > plain, `heavy hits harder (${heavy} > ${plain})`);
ok("defIgnore pierces DEF + heavy multiplies a hit");

const v2 = world.makePlayer(1);
v2.stats.def = 30;
combat.recomputeStats(v2);
v2.hp = v2.maxHp = 1000;
combat.applyShotToPlayer(v2, 1, "armorBreak", 1000); // stamp the 4s armorBreak window
const broken = combat.applyShotToPlayer(v2, 60, undefined, 1100); // later hit lands inside it
assert.ok(broken > plain, `armorBreak makes a later plain hit ignore DEF (${broken} > ${plain})`);
const mp0 = v2.mp;
combat.applyShotToPlayer(v2, 5, "manaDrain", 1200);
assert.ok(v2.mp < mp0, "manaDrain reduces MP");
ok("armorBreak lingers across hits + manaDrain burns MP");

const v3 = world.makePlayer(2);
v3.hp = v3.maxHp = 1000;
combat.applyShotToPlayer(v3, 1, "bleed", 1000);
const hpPreBleed = v3.hp;
for (let t = 1000; t <= 3000; t += 100) combat.tickConditions(v3, t);
assert.ok(v3.hp < hpPreBleed, "bleed ticks damage over time");
combat.applyShotToPlayer(v3, 1, "paralyze", 5000);
combat.tickConditions(v3, 5100);
assert.equal(v3.moveScale, 0, "paralyze halts movement (moveScale 0)");
combat.tickConditions(v3, 9000); // paralyze (900ms) has expired
assert.equal(v3.moveScale, 1, "moveScale recovers after paralyze");
combat.applyShotToPlayer(v3, 1, "slow", 9000);
combat.tickConditions(v3, 9100);
assert.ok(v3.moveScale > 0 && v3.moveScale < 1, "slow reduces move speed");
ok("bleed DoT + paralyze/slow move-scale via tickConditions");

// --- biome bands: orientation (top y small => harder band) + monster scaling ---
assert.ok(C.bandForY(0, 2600) > C.bandForY(2600, 2600), "the TOP of the map is a higher (harder) band than the bottom");
assert.equal(C.bandForY(2600, 2600), 0, "the entrance (bottom) is the easy band 0");
const topBand = C.bandForY(100, 2600);
const bandScaled = monsters.makeMonster(9991, "bit", { x: 100, y: 100 }, 0, Math.random, {
  scale: { hp: C.REALM_BANDS[topBand].hpMult, dmg: C.REALM_BANDS[topBand].dmgMult },
  band: topBand
});
const baseBit = monsters.makeMonster(9992, "bit", { x: 100, y: 2500 }, 0, Math.random);
assert.ok(bandScaled.maxHp > baseBit.maxHp, "a top-band monster has scaled-up HP");
assert.ok(bandScaled.contactDmg > baseBit.contactDmg, "a top-band monster hits harder");
assert.equal(bandScaled.band, topBand, "the monster records its biome band");
ok("biome bands: top harder than bottom + HP/damage scale applied (orientation locked)");

// --- projectile variety: optional accel is super-linear; absent = old linear + no field (golden-safe) ---
const patterns = require(path.join(root, "dist-server/src/sim/patterns.js"));
const baseEv = { type: "radialBurst", shotId: 1, origin: { x: 0, y: 0 }, aim: 0, seed: 123, tick0: 0, dmg: 5, params: { count: 1, speed: 100 } };
const linSpec = patterns.unfoldPattern(baseEv)[0];
assert.ok(!("accel" in linSpec), "an accel-less primitive emits NO accel field (byte-shape identical → golden-safe)");
const lp1 = patterns.bulletPosition(linSpec, baseEv.origin, 30);
const lp2 = patterns.bulletPosition(linSpec, baseEv.origin, 60);
assert.ok(Math.abs(Math.hypot(lp2.x, lp2.y) - 2 * Math.hypot(lp1.x, lp1.y)) < 1e-6, "no-accel travel stays strictly linear (2t == 2×)");
const accSpec = patterns.unfoldPattern({ ...baseEv, params: { count: 1, speed: 100, accel: 200 } })[0];
assert.equal(accSpec.accel, 200, "an accel param flows onto the BulletSpec");
const ap1 = patterns.bulletPosition(accSpec, baseEv.origin, 30);
const ap2 = patterns.bulletPosition(accSpec, baseEv.origin, 60);
assert.ok(Math.hypot(ap2.x, ap2.y) > 2 * Math.hypot(ap1.x, ap1.y) + 1, "accel makes travel super-linear (2t > 2×)");
ok("projectile accel: super-linear with accel, linear + field-absent without (golden-safe)");

// --- projectile LIFETIME: optional `life` expires the bullet; absent = default + no field (golden-safe) ---
const noLifeSpec = patterns.unfoldPattern(baseEv)[0];
assert.ok(!("lifetime" in noLifeSpec), "a life-less primitive emits NO lifetime field (byte-shape identical → golden-safe)");
assert.ok(patterns.bulletAlive(noLifeSpec, baseEv.origin, 60, 1e9, 1e9), "a life-less bullet survives well past a short window (default ceiling)");
const lifeSpec = patterns.unfoldPattern({ ...baseEv, params: { count: 1, speed: 100, life: 20 } })[0];
assert.equal(lifeSpec.lifetime, 20, "a life param flows onto the BulletSpec as `lifetime`");
assert.ok(patterns.bulletAlive(lifeSpec, baseEv.origin, baseEv.tick0 + 20, 1e9, 1e9), "a lifetime bullet is alive at birth+life");
assert.ok(!patterns.bulletAlive(lifeSpec, baseEv.origin, baseEv.tick0 + 21, 1e9, 1e9), "a lifetime bullet expires after birth+life");
ok("projectile lifetime: short `life` expires the shot, field-absent without (golden-safe)");

// --- aimed radialBurst: `aimed` rotates the ring to ev.aim; absent = ring independent of aim ---
const aimRadial = patterns.unfoldPattern({ ...baseEv, aim: 1.0, params: { count: 1, speed: 100, aimed: 1 } })[0];
const fixedRadial = patterns.unfoldPattern({ ...baseEv, aim: 1.0, params: { count: 1, speed: 100 } })[0];
assert.ok(Math.abs(aimRadial.angle - 1.0) < 1e-6, "an aimed radialBurst faces ev.aim");
assert.ok(Math.abs(fixedRadial.angle - 0.0) < 1e-6, "a fixed radialBurst ignores ev.aim (old behavior, golden-safe)");
ok("aimed radialBurst rotates the ring to the target; fixed ring unchanged (golden-safe)");

// --- regen retune: ~5/s at a maxed Knight (Vit ~44), 0 below the first point, strictly linear ---
assert.equal(combat.hpRegenPerSec(0), 0, "vit 0 → no passive regen");
const regen44 = combat.hpRegenPerSec(44);
assert.ok(regen44 >= 4.3 && regen44 <= 5.5, `maxed Knight (vit 44) regen ≈5/s (got ${regen44.toFixed(2)})`);
assert.ok(Math.abs(combat.hpRegenPerSec(88) - 2 * regen44) < 1e-6, "regen is strictly linear in VIT (bonus vit gear scales it up)");
ok(`regen retune: ${regen44.toFixed(2)}/s at vit 44, linear, 0 below first point`);

room.leave(conn.clientId);
console.log(`\nsmoke-combat: all ${n} checks passed ✓`);

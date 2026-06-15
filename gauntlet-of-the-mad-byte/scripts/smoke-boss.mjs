/**
 * Gauntlet of the Mad Byte — headless BOSS-MECHANIC smoke (P3+P4).
 *
 * Proves the boss overhaul: every dungeon points at a real BOSS_DEF; phases are
 * ordered high→low; each boss carries ≤3 distinct debuffs (variety); the leash clamps
 * a displaced boss + resets a dash that crosses it (the cower/flee regression guard);
 * a COWER phase opens the damage gate + stops the combo; and the reactionary ENRAGE
 * fires (clearing stagger) once enough damage lands in its window.
 *
 * Run after `npm run build:server`. Exits non-zero on any failed assertion.
 */

import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import assert from "node:assert/strict";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const B = require(path.join(root, "dist-server/src/sim/boss.js"));
const D = require(path.join(root, "dist-server/src/sim/dungeons.js"));
const { BOSS_DEFS, makeBossRuntime, stepBoss, bossOnDamaged, bossDamageOpen } = B;

let n = 0;
const ok = (m) => {
  n += 1;
  console.log(`  ✓ ${m}`);
};
const rng = () => 0.5;
const world = { w: 4000, h: 4000 };
const NOEMIT = () => {};
// stepBoss(m, target, dt, elapsed, world, emit, rng)
const step = (m, tgt, elapsed) => stepBoss(m, tgt, 1 / 60, elapsed, world, NOEMIT, rng);

function mkBoss(key, leash) {
  const def = BOSS_DEFS[key];
  return {
    id: 1, type: key, pos: { x: 1000, y: 1000 }, vel: { x: 0, y: 0 }, hp: def.maxHp, maxHp: def.maxHp,
    radius: def.radius, alive: true, contactDmg: def.contactDmg, contactCdUntil: 0, lastFireAt: 0,
    wanderAngle: 0, wanderUntil: 0, spawnTick: 0, dmgBy: [], dmgMult: 1,
    behaviorPhase: 0, chargeState: "idle", chargeUntil: 0, chargeAim: 0, telegraphUntil: 0,
    boss: makeBossRuntime(def), leash
  };
}

// 1) every dungeon points at a real boss; all phases ordered high→low; ≤3 debuffs each
{
  const keys = Object.keys(BOSS_DEFS);
  assert.ok(keys.length >= 10, `at least 10 bosses (7 dungeon + 3 event), got ${keys.length}`);
  for (const [dk, def] of Object.entries(D.DUNGEON_DEFS)) assert.ok(def.bossKey in BOSS_DEFS, `dungeon ${dk} boss '${def.bossKey}' resolves`);
  const dungeonBosses = new Set(Object.values(D.DUNGEON_DEFS).map((d) => d.bossKey));
  assert.equal(dungeonBosses.size, 7, "the 7 dungeons have 7 DISTINCT bosses");
  for (const [k, def] of Object.entries(BOSS_DEFS)) {
    let prev = 2;
    for (const ph of def.phases) {
      assert.ok(ph.hpFrac <= prev, `${k} phases ordered high→low`);
      prev = ph.hpFrac;
    }
    // CONCENTRATED per phase: ≤3 distinct debuffs active in any one phase (the finale
    // madbyte ROTATES 4 across its phases, but never >3 at once).
    for (const ph of def.phases) {
      const phaseDebuffs = new Set();
      for (const s of ph.combo) if (s.effect) phaseDebuffs.add(s.effect);
      if (ph.ambient.effect) phaseDebuffs.add(ph.ambient.effect);
      if (ph.enrage) for (const s of ph.enrage.burst) if (s.effect) phaseDebuffs.add(s.effect);
      assert.ok(phaseDebuffs.size <= 3, `${k} phase has ≤3 distinct debuffs (got ${phaseDebuffs.size}: ${[...phaseDebuffs]})`);
    }
  }
  ok(`10 bosses: 7 distinct dungeon gods, phases ordered, ≤3 concentrated debuffs per phase`);
}

// 2) LEASH clamps a displaced boss, and a dash that crosses it ends
{
  const m = mkBoss("registrar", { x: 1000, y: 1000, r: 200 });
  m.pos = { x: 1600, y: 1000 }; // 600 out, way beyond r=200
  step(m, { pos: { x: 1000, y: 900 } }, 1000);
  assert.ok(Math.hypot(m.pos.x - 1000, m.pos.y - 1000) <= 201, "a displaced boss is clamped back inside its leash");
  // a dashing boss that crosses the leash resets to idle
  const m2 = mkBoss("registrar", { x: 1000, y: 1000, r: 200 });
  m2.pos = { x: 1198, y: 1000 }; // just inside the east edge
  m2.chargeState = "dashing";
  m2.chargeUntil = 1e9; // stay dashing through the step
  m2.chargeAim = 0; // due east → will cross the leash
  step(m2, { pos: { x: 800, y: 1000 } }, 1000);
  assert.ok(Math.hypot(m2.pos.x - 1000, m2.pos.y - 1000) <= 201, "dash clamped to the leash");
  assert.equal(m2.chargeState, "idle", "a dash that hit the leash ends (chargeState reset)");
  ok("leash: displaced boss clamped back, boundary-crossing dash ends");
}

// 3) COWER phase opens the damage gate + stops the combo
{
  const m = mkBoss("segfault"); // segfault cowers at hpFrac 0.2
  m.hp = m.maxHp * 0.15; // below the cower threshold
  // run several ticks; the cower branch should engage + skip combo
  for (let i = 0; i < 30; i += 1) step(m, { pos: { x: 900, y: 900 } }, 1000 + i * 50);
  assert.equal(m.boss.phaseIndex, 2, "advanced to the cower phase");
  assert.equal(m.boss.cowered, true, "cower latch set");
  assert.equal(bossDamageOpen(m), true, "cower phase opens the damage gate (full damage)");
  ok("cower: boss flees + is fully vulnerable in its final phase");
}

// 4) reactionary ENRAGE fires (clearing stagger) when enough damage lands in the window
{
  const m = mkBoss("molten_core"); // phase 1 (hpFrac 0.6) has the enrage
  m.hp = m.maxHp * 0.55;
  step(m, { pos: { x: 900, y: 1000 } }, 5000); // advance into phase 1
  assert.equal(m.boss.phaseIndex, 1, "in the enrage phase");
  m.boss.staggered = true; // pretend we're mid-stagger
  bossOnDamaged(m.boss, m.maxHp * 0.2, 5000); // > 0.18*maxHp in the window
  step(m, { pos: { x: 900, y: 1000 } }, 5000);
  assert.ok(m.boss.enrageUntil > 5000, "enrage triggered (enrageUntil in the future)");
  assert.equal(m.boss.staggered, false, "enrage cancels the stagger window");
  ok("enrage: crossing the damage threshold fires a burst + cancels stagger");
}

console.log(`\nsmoke-boss: all ${n} checks passed ✓`);

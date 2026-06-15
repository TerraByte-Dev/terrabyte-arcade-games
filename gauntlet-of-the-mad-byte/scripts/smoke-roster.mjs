/**
 * Gauntlet of the Mad Byte — headless ENEMY ROSTER smoke (P2).
 *
 * Proves the 20-enemy roster is internally consistent: every MonsterType has both a
 * MINIONS def and a LOOT_QUALITY entry (the TS Record types enforce this at build, but
 * assert at runtime for safety), each dungeon fields a valid 3-5 enemy roster, and a new
 * charger archetype (cinder-charger) steps through its telegraph→dash machine without
 * throwing. No two dungeons should be identical rosters (per-dungeon identity).
 *
 * Run after `npm run build:server`. Exits non-zero on any failed assertion.
 */

import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import assert from "node:assert/strict";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const C = require(path.join(root, "dist-server/src/sim/constants.js"));
const D = require(path.join(root, "dist-server/src/sim/dungeons.js"));
const MO = require(path.join(root, "dist-server/src/sim/monsters.js"));

let n = 0;
const ok = (m) => {
  n += 1;
  console.log(`  ✓ ${m}`);
};

const monKeys = Object.keys(C.MINIONS);
assert.equal(monKeys.length, 20, `20 enemy types (5 legacy + 15 new), got ${monKeys.length}`);
for (const k of monKeys) {
  assert.ok(k in C.LOOT_QUALITY, `${k} has a LOOT_QUALITY entry`);
  const d = C.MINIONS[k];
  assert.ok(d && Number.isFinite(d.maxHp) && Number.isFinite(d.contactDmg), `${k} has a valid MinionDef`);
}
for (const k of Object.keys(C.LOOT_QUALITY)) assert.ok(k in C.MINIONS, `LOOT_QUALITY ${k} has a MINIONS def`);
ok(`roster totality: 20 enemies, each with a MinionDef + LOOT_QUALITY`);

// each dungeon fields a valid 3-5 enemy roster, and the 7 rosters are distinct
const rosters = [];
for (const [key, def] of Object.entries(D.DUNGEON_DEFS)) {
  assert.ok(def.roster.length >= 3 && def.roster.length <= 5, `${key} roster is 3-5 enemies (${def.roster.length})`);
  for (const t of def.roster) assert.ok(t in C.MINIONS, `${key} roster enemy '${t}' resolves in MINIONS`);
  rosters.push(def.roster.join(","));
}
assert.equal(new Set(rosters).size, rosters.length, "all 7 dungeon rosters are distinct (per-dungeon identity)");
ok(`per-dungeon rosters: ${rosters.length} dungeons, each a valid distinct 3-5 roster`);

// a NEW charger archetype runs its telegraph→dash→cooldown machine without throwing
const m = MO.makeMonster(1, "cinder-charger", { x: 220, y: 220 }, 0, () => 0.5, { scale: { hp: 2, dmg: 2 } });
const target = { pos: { x: 460, y: 220 } };
const states = new Set();
for (let i = 0; i < 240; i += 1) {
  MO.stepMonster(m, target, 1 / 60, { w: 2000, h: 2000 }, i * 16.6, () => 0.5);
  states.add(m.chargeState);
  assert.ok(Number.isFinite(m.pos.x) && Number.isFinite(m.pos.y), "charger position stays finite");
}
assert.ok(states.has("telegraph") || states.has("dashing"), "cinder-charger actually telegraphs/dashes");
ok(`charger machine: cinder-charger ran 240 ticks, states=${[...states].join("/")}`);

console.log(`\nsmoke-roster: all ${n} checks passed ✓`);

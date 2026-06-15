/**
 * Gauntlet of the Mad Byte — ENCHANTMENT smoke (feedback #1: up to 3 super-rare enchant
 * slots on any item → god-roll hunting). Proves: the ENCHANT_DEFS table is well-formed;
 * sanitizeEnch keeps only known keys and clamps to 3 (tamper rejection); enchantMults folds
 * multiplicatively; recomputeStats lifts dmg/projSpeed/projSize multipliers from equipped
 * items; effectiveShotDamage rises with a +dmg enchant; and an enchanted item survives a
 * full account serialize→sanitize→load round-trip with unknown keys dropped + clamp-to-3.
 * (The trade dupe-conservation of enchants is covered by smoke-trade's universe multiset.)
 *
 * Run after `npm run build:server`. Exits non-zero on any failed assertion.
 */

import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import assert from "node:assert/strict";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const E = require(path.join(root, "dist-server/src/sim/enchants.js"));
const items = require(path.join(root, "dist-server/src/sim/items.js"));
const W = require(path.join(root, "dist-server/src/sim/world.js"));
const Cm = require(path.join(root, "dist-server/src/sim/combat.js"));
const { Room } = require(path.join(root, "dist-server/server/room.js"));
const A = require(path.join(root, "dist-server/shared/account.js"));

let n = 0;
const ok = (m) => {
  n += 1;
  console.log(`  ✓ ${m}`);
};

// 1) ENCHANT_DEFS is well-formed
{
  for (const [k, d] of Object.entries(E.ENCHANT_DEFS)) {
    assert.equal(d.key, k, `${k} def.key matches its map key`);
    assert.ok(d.mult && typeof d.mult === "object", `${k} carries a mult object`);
    assert.ok(E.isEnchantKey(k), `${k} is recognized by isEnchantKey`);
  }
  assert.ok(!E.isEnchantKey("not-a-real-ench"), "unknown key rejected by isEnchantKey");
  assert.equal(E.MAX_ENCHANT_SLOTS, 3, "max 3 enchant slots");
  ok(`ENCHANT_DEFS well-formed (${E.ENCHANT_KEYS.length} enchants, max ${E.MAX_ENCHANT_SLOTS} slots)`);
}

// 2) sanitizeEnch: keep only known keys, clamp to 3, reject junk
{
  assert.equal(E.sanitizeEnch(undefined), undefined, "non-array → undefined");
  assert.equal(E.sanitizeEnch([]), undefined, "empty → undefined");
  assert.deepEqual(E.sanitizeEnch(["ench-dmg", "bogus", "ench-psize"]), ["ench-dmg", "ench-psize"], "unknown keys dropped");
  const four = ["ench-dmg", "ench-psize", "ench-pspeed", "ench-dmg-major"];
  assert.equal(E.sanitizeEnch(four).length, 3, "clamped to 3 slots");
  assert.equal(E.sanitizeEnch([1, {}, "ench-dmg", null]).length, 1, "non-string entries dropped");
  // ANTI-CHEAT (review fix): a tampered blob can't stack the same enchant for a flat multiplier
  assert.deepEqual(E.sanitizeEnch(["ench-dmg-major", "ench-dmg-major", "ench-dmg-major"]), ["ench-dmg-major"], "duplicate enchant keys collapse to one (no stacking)");
  ok("sanitizeEnch: drops unknown/junk, DEDUPS, clamps to 3 (tamper rejection)");
}

// 3) enchantMults folds multiplicatively
{
  const m = E.enchantMults(["ench-dmg", "ench-dmg"]);
  assert.ok(Math.abs(m.dmg - 1.06 * 1.06) < 1e-9, "two +dmg enchants stack multiplicatively");
  assert.equal(m.projSpeed, 1, "unrelated mults stay 1");
  const m2 = E.enchantMults(["ench-pspeed", "ench-psize"]);
  assert.ok(m2.projSpeed > 1 && m2.projSize > 1 && m2.dmg === 1, "proj enchants fold their own axes");
  assert.deepEqual(E.enchantMults(undefined), { dmg: 1, projSpeed: 1, projSize: 1 }, "no enchants → identity");
  ok("enchantMults: multiplicative folding per axis");
}

// 4) recomputeStats lifts the multipliers; effectiveShotDamage rises with +dmg
{
  const plain = W.makePlayer(0);
  plain.inv.equip.weapon = items.makeItem("wand-basic", 1);
  Cm.recomputeStats(plain);
  assert.equal(plain.dmgMult, 1, "no enchant → dmgMult 1");
  const dmg0 = Cm.effectiveShotDamage(plain);

  const buffed = W.makePlayer(1);
  buffed.inv.equip.weapon = items.makeItem("wand-basic", 2, ["ench-dmg", "ench-psize"]);
  Cm.recomputeStats(buffed);
  assert.ok(buffed.dmgMult > 1, "a +dmg enchant lifts dmgMult");
  assert.ok(buffed.projSizeMult > 1, "a +size enchant lifts projSizeMult");
  assert.ok(Cm.effectiveShotDamage(buffed) > dmg0, "effectiveShotDamage rises with a +dmg enchant");
  // enchant on a NON-weapon slot still folds (enchants go on ANY item)
  const ringed = W.makePlayer(2);
  ringed.inv.equip.weapon = items.makeItem("wand-basic", 3);
  ringed.inv.equip.ring = items.makeItem("ring-clock", 4, ["ench-dmg-major"]);
  Cm.recomputeStats(ringed);
  assert.ok(Cm.effectiveShotDamage(ringed) > dmg0, "a dmg enchant on a RING still boosts shot damage");
  // ANTI-CHEAT (review fix): cross-slot stacking is CLAMPED — a tampered blob putting a dmg
  // enchant on all 4 equip slots can't compound past the hard ceiling.
  const stacked = W.makePlayer(3);
  stacked.inv.equip.weapon = items.makeItem("wand-basic", 5, ["ench-dmg-major"]);
  stacked.inv.equip.armor = items.makeItem("robe-parity", 6, ["ench-dmg-major"]);
  stacked.inv.equip.ring = items.makeItem("ring-clock", 7, ["ench-dmg-major"]);
  stacked.inv.equip.ability = items.makeItem("spell-bolt", 8, ["ench-dmg-major"]);
  Cm.recomputeStats(stacked);
  assert.ok(stacked.dmgMult <= E.MAX_ENCH_DMG_MULT + 1e-9, `dmgMult clamped to <= ${E.MAX_ENCH_DMG_MULT} (got ${stacked.dmgMult.toFixed(3)})`);
  assert.ok(1.12 ** 4 > E.MAX_ENCH_DMG_MULT, "the unclamped 4-slot stack WOULD exceed the cap (so the clamp is load-bearing)");
  ok(`recomputeStats folds enchant mults (incl. off-weapon) + CLAMPS cross-slot stacking to ${E.MAX_ENCH_DMG_MULT}`);
}

// 5) full account round-trip: enchanted item survives serialize→sanitize→load, junk dropped, clamp 3
{
  const room = new Room();
  const conn = { clientId: "e1", send: () => {} };
  const slot = room.connect(conn, "Enchanter");
  clearInterval(room.timer);
  room.timer = null;
  const char = A.freshChar("knight", 1);
  // a god-roll with a bogus + 4 keys → must sanitize to 3 known keys
  char.backpack[0] = { key: "blade-defrag", ench: ["ench-dmg", "bogus-ench", "ench-psize", "ench-pspeed", "ench-dmg-major"] };
  room.account(conn.clientId, "e@x.vip", { v: 1, characters: [char, null], gloryCurrency: 0, vaultSlots: 1, vault: [], fame: 0, deepestLevel: 0 });
  room.selectCharacter(conn.clientId, 0);
  const it = room.players[slot].inv.backpack[0];
  assert.ok(it && it.key === "blade-defrag", "the enchanted item loaded");
  assert.ok(Array.isArray(it.ench), "it carries an ench list after the round-trip");
  assert.ok(it.ench.length === 3, `ench clamped to 3 (got ${it.ench.length})`);
  assert.ok(!it.ench.includes("bogus-ench"), "the bogus enchant key was dropped");
  assert.ok(it.ench.every((k) => E.isEnchantKey(k)), "only known enchant keys survive");
  room.leave(conn.clientId);
  ok("enchanted item survives account serialize→sanitize→load (junk dropped, clamp 3)");
}

console.log(`\nsmoke-enchant: all ${n} checks passed ✓`);

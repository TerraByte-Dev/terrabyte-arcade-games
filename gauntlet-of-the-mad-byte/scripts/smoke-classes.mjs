/**
 * Gauntlet of the Mad Byte — headless CLASSES + WEAPON-TYPES smoke (P4).
 *
 * Proves the class/weapon system: each class rolls with its own base stats +
 * starter weapon; the equipped weapon's TYPE drives the shot (count / damage);
 * a class can only equip its allowed weapon types; the ability is per-class; and
 * the Nexus NPC create/select flow rolls + plays a new class. Combat math is
 * server-side and OUTSIDE the pattern VM, so check:golden is unaffected.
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
const A = require(path.join(root, "dist-server/shared/account.js"));
const classes = require(path.join(root, "dist-server/src/sim/classes.js"));
const items = require(path.join(root, "dist-server/src/sim/items.js"));
const combat = require(path.join(root, "dist-server/src/sim/combat.js"));
const world = require(path.join(root, "dist-server/src/sim/world.js"));

let n = 0;
const ok = (m) => {
  n += 1;
  console.log(`  ✓ ${m}`);
};

// 1) each class rolls with its own base stats + starter loadout
for (const cid of A.CLASS_IDS) {
  const def = classes.CLASS_DEFS[cid];
  const ch = A.freshChar(cid, 1, classes.classBase(cid), def.startWeapon, def.startAbility);
  assert.deepEqual(ch.stats, def.base, `${cid} fresh char uses its class base stats`);
  assert.equal(ch.equip.weapon.key, def.startWeapon, `${cid} starts with ${def.startWeapon}`);
  assert.ok(classes.WEAPON_TYPES[items.weaponTypeOf(def.startWeapon)], `${cid} starter weapon has a valid type`);
}
ok("each class rolls with its own base stats + starter weapon");

// boot a room + load a KNIGHT
const room = new Room();
const msgs = [];
const conn = { clientId: "c1", send: (m) => msgs.push(m) };
const slot = room.connect(conn, "Hero");
clearInterval(room.timer);
room.timer = null;
const blob = (chars) => ({ v: 1, characters: chars, gloryCurrency: 0, vaultSlots: 1, vault: [], fame: 0, deepestLevel: 0 });
const kdef = classes.CLASS_DEFS.knight;
room.account(conn.clientId, "k@x.vip", blob([A.freshChar("knight", 1, kdef.base, kdef.startWeapon, kdef.startAbility), null]));
const p = room.players[slot];
assert.equal(p.classId, "knight", "loaded the knight character");
assert.equal(p.inv.equip.weapon.key, "sword-rusty", "knight wields its starter sword");
assert.ok(p.maxHp > 150, `knight is tanky from its base HP (maxHp ${p.maxHp})`);
ok("account loads a non-wizard class with the right stats + weapon");

// 2) weapon-type fire dispatch — the sword fires a 3-shot melee arc
p.zone = "realm";
p.pos = { x: 1800, y: 1300 };
p.hp = p.maxHp = 99999;
msgs.length = 0;
room.fire(conn.clientId);
const pf = [...msgs].reverse().find((m) => m.t === "playerFire" && m.weapon === "shot");
assert.ok(pf && pf.count === classes.WEAPON_TYPES.sword.count, `the sword fires ${classes.WEAPON_TYPES.sword.count} shots (got ${pf && pf.count})`);
assert.equal(pf.range, classes.WEAPON_TYPES.sword.range, "the sword's short melee range is used");
ok("the equipped weapon TYPE drives the shot (count + range)");

// 3) equip validation — a knight can't wield a wand, but can swap to another sword
p.inv.backpack[0] = items.makeItem("wand-basic", 9001);
room.moveItem(conn.clientId, { kind: "backpack", index: 0 }, { kind: "equip", slot: "weapon" });
assert.ok(p.inv.backpack[0] && p.inv.backpack[0].key === "wand-basic", "knight CANNOT equip a wand (wrong weapon type)");
assert.equal(p.inv.equip.weapon.key, "sword-rusty", "knight keeps its sword after the rejected equip");
p.inv.backpack[1] = items.makeItem("blade-defrag", 9002);
room.moveItem(conn.clientId, { kind: "backpack", index: 1 }, { kind: "equip", slot: "weapon" });
assert.equal(p.inv.equip.weapon.key, "blade-defrag", "knight CAN equip another sword");
ok("a class only wields its allowed weapon types");

// 4) damage scales off the equipped weapon type's base (sword base > wand base)
const wiz = world.makePlayer(0); // a base wizard with the starter wand
const knight = world.makePlayer(1);
knight.classId = "knight";
knight.stats = { ...classes.classBase("knight") };
knight.inv.equip.weapon = items.makeItem("sword-rusty", 9003);
combat.recomputeStats(knight);
assert.ok(combat.effectiveShotDamage(knight) > combat.effectiveShotDamage(wiz), "a base sword out-damages a base wand per shot");
ok("damage uses the equipped weapon type's base value");

// 5) the ability is per-class
assert.equal(
  Math.round(combat.effectiveSpellDamage(p)),
  Math.round(classes.CLASS_DEFS.knight.ability.dmg * (0.5 + p.total.att / 50)),
  "ability damage = the class's own ability dmg, scaled by ATT"
);
ok("the ability fires the class's own profile");

// 6) Nexus NPC: create + play a new class in the empty 2nd slot
room.createCharacter(conn.clientId, 1, "archer");
const acct = room.accounts.get("k@x.vip");
assert.ok(acct.characters[1] && acct.characters[1].classId === "archer", "created an archer in slot 1");
assert.equal(acct.characters[1].equip.weapon.key, "bow-shortbow", "the archer starts with a bow");
assert.equal(room.activeCharOf.get(slot), 1, "createCharacter switched to the new archer");
assert.equal(room.players[slot].classId, "archer", "now playing the archer");
// switch back to the knight
room.selectCharacter(conn.clientId, 0);
assert.equal(room.players[slot].classId, "knight", "selectCharacter switches back to the knight");
ok("the NPC create/select flow rolls + plays the 2 character slots");

room.leave(conn.clientId);
console.log(`\nsmoke-classes: all ${n} checks passed ✓`);

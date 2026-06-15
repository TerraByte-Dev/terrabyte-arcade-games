/**
 * Gauntlet of the Mad Byte — headless ITEM-MOVE matrix smoke.
 *
 * Proves every drag/move interaction a player expects works through the
 * authoritative Room moveItem(): reorganize the backpack (into empty slots AND
 * swapping two filled ones), swap specific equipped pieces (backpack↔equip and
 * equip↔equip-via-backpack), grab loot from a bag, and deposit / withdraw /
 * reorder the Nexus vault. Every single move asserts the ITEM-COUNT CONSERVATION
 * invariant (a move is a pure swap — it can never mint or destroy an item),
 * which is the same discipline the P9 trade layer leans on.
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
const items = require(path.join(root, "dist-server/src/sim/items.js"));
const C = require(path.join(root, "dist-server/src/sim/constants.js"));

let n = 0;
const ok = (m) => {
  n += 1;
  console.log(`  ✓ ${m}`);
};

const room = new Room();
const conn = { clientId: "c1", send: () => {} };
const slot = room.connect(conn, "Mover");
clearInterval(room.timer);
room.timer = null;
const blob = (chars) => ({ v: 1, characters: chars, gloryCurrency: 0, vaultSlots: 4, vault: [null, null, null, null], fame: 0, deepestLevel: 0 });
room.account(conn.clientId, "mover@x.vip", blob([A.freshChar("wizard", 1), null]));
const p = room.players[slot];
const acct = room.accounts.get("mover@x.vip");

// The conservation invariant: total items across equip + backpack + vault + every
// floor bag. A move is a pure swap, so this never changes (unless we add/remove
// items out-of-band, when we re-baseline explicitly).
function totalItems() {
  let t = 0;
  for (const s of ["weapon", "ability", "armor", "ring"]) if (p.inv.equip[s]) t += 1;
  for (const it of p.inv.backpack) if (it) t += 1;
  for (const v of acct.vault) if (v) t += 1;
  for (const z of room.sim.zones.values()) for (const bag of z.loot) for (const it of bag.items) if (it) t += 1;
  return t;
}

// known starting inventory: wizard equips wand + bolt; load up the backpack.
p.inv.backpack[0] = items.makeItem("staff-sharded", 101); // wizard-usable staff (+6 ATT)
p.inv.backpack[1] = items.makeItem("ring-clock", 102);
p.inv.backpack[2] = items.makeItem("robe-parity", 103);
let baseline = totalItems();

const move = (from, to) => {
  room.moveItem(conn.clientId, from, to);
  assert.equal(totalItems(), baseline, `item count conserved after ${JSON.stringify(from)} → ${JSON.stringify(to)}`);
};

// 1) reorganize the backpack — move into an empty slot, then back
move({ kind: "backpack", index: 0 }, { kind: "backpack", index: 5 });
assert.equal(p.inv.backpack[5]?.key, "staff-sharded", "item moved into the empty backpack slot");
assert.equal(p.inv.backpack[0], null, "the source backpack slot is now empty");
move({ kind: "backpack", index: 5 }, { kind: "backpack", index: 0 });
assert.equal(p.inv.backpack[0]?.key, "staff-sharded", "item moved back to slot 0");
ok("reorganize backpack — drag an item into an empty slot (and back)");

// 2) swap two filled backpack slots
move({ kind: "backpack", index: 1 }, { kind: "backpack", index: 2 });
assert.equal(p.inv.backpack[1]?.key, "robe-parity", "slot 1 now holds the robe");
assert.equal(p.inv.backpack[2]?.key, "ring-clock", "slot 2 now holds the ring");
move({ kind: "backpack", index: 1 }, { kind: "backpack", index: 2 }); // swap back
ok("reorganize backpack — swap two filled slots");

// 3) swap a specific set piece — equip a staff over the wand (the wand returns to the bag)
const oldWeapon = p.inv.equip.weapon.key; // wand-basic
move({ kind: "backpack", index: 0 }, { kind: "equip", slot: "weapon" });
assert.equal(p.inv.equip.weapon.key, "staff-sharded", "the staff is now equipped");
assert.equal(p.inv.backpack[0]?.key, oldWeapon, "the displaced wand swapped into the backpack");
ok("swap a worn weapon by dragging a new one onto the slot");

// equip into an empty slot (armor), then unequip back to the backpack
move({ kind: "backpack", index: 2 }, { kind: "equip", slot: "armor" });
assert.equal(p.inv.equip.armor?.key, "robe-parity", "the robe is equipped into the empty armor slot");
assert.equal(p.inv.backpack[2], null, "the backpack slot it came from is empty");
move({ kind: "equip", slot: "armor" }, { kind: "backpack", index: 2 });
assert.equal(p.inv.backpack[2]?.key, "robe-parity", "the robe unequipped back into the backpack");
assert.equal(p.inv.equip.armor ?? null, null, "the armor slot is empty again");
ok("equip into an empty slot, then unequip back to the backpack");

// a same-type equip↔backpack swap (drag the equipped wand-backup onto the worn staff)
p.inv.backpack[3] = items.makeItem("wand-buffered", 104); // another wizard-usable weapon (out-of-band)
baseline = totalItems(); // re-baseline: we added an item directly
move({ kind: "backpack", index: 3 }, { kind: "equip", slot: "weapon" });
assert.equal(p.inv.equip.weapon.key, "wand-buffered", "the new wand is equipped");
assert.equal(p.inv.backpack[3]?.key, "staff-sharded", "the displaced staff is in the backpack");
ok("swap one weapon for another directly on the equip slot");

// 4) grab loot out of a bag (the chest interaction) — realm floor bag, soulbound
p.zone = "realm";
p.pos = { x: 1000, y: 1000 };
const realm = room.sim.zones.get("realm");
realm.loot.push({ id: 9991, zone: "realm", pos: { x: 1000, y: 1000 }, tier: "common", ownerSlot: slot, items: [items.makeItem("bow-shortbow", 201), items.makeItem("pot-life", 202)], spawnTick: 0 });
baseline = totalItems(); // re-baseline: we added a 2-item bag out of band
const free = p.inv.backpack.findIndex((s) => s === null);
move({ kind: "bag", bagId: 9991, index: 0 }, { kind: "backpack", index: free });
assert.equal(p.inv.backpack[free]?.key, "bow-shortbow", "grabbed the bow out of the bag");
assert.ok(realm.loot.find((b) => b.id === 9991), "the bag stays while it still holds the potion");
const free2 = p.inv.backpack.findIndex((s) => s === null);
move({ kind: "bag", bagId: 9991, index: 1 }, { kind: "backpack", index: free2 });
assert.ok(!realm.loot.find((b) => b.id === 9991), "the emptied bag was pruned");
ok("grab specific items out of a loot bag (bag pruned when empty)");

// 5) vault — deposit / withdraw / reorder (standing at the Nexus vault chest)
p.zone = "nexus";
p.pos = { x: C.NEXUS_VAULT.x, y: C.NEXUS_VAULT.y };
const depositKey = p.inv.backpack.find((it) => it)?.key;
const depositIdx = p.inv.backpack.findIndex((it) => it);
move({ kind: "backpack", index: depositIdx }, { kind: "vault", index: 0 });
assert.equal(acct.vault[0]?.key, depositKey, "deposited the item into vault slot 0");
assert.equal(p.inv.backpack[depositIdx], null, "the backpack slot it left is empty");
// deposit a second, then reorder the two vault slots
const dep2Idx = p.inv.backpack.findIndex((it) => it);
const dep2Key = p.inv.backpack[dep2Idx].key;
move({ kind: "backpack", index: dep2Idx }, { kind: "vault", index: 1 });
move({ kind: "vault", index: 0 }, { kind: "vault", index: 1 }); // swap the two vault slots
assert.equal(acct.vault[0]?.key, dep2Key, "vault slot 0 now holds the second item");
assert.equal(acct.vault[1]?.key, depositKey, "vault slot 1 now holds the first item");
// withdraw one back to the backpack
const wfree = p.inv.backpack.findIndex((s) => s === null);
move({ kind: "vault", index: 0 }, { kind: "backpack", index: wfree });
assert.equal(p.inv.backpack[wfree]?.key, dep2Key, "withdrew the item back into the backpack");
assert.equal(acct.vault[0] ?? null, null, "the vault slot it left is empty");
ok("vault — deposit, reorder vault slots, and withdraw");

// 6) a vault move is GATED on standing at the chest (walk away → rejected)
p.pos = { x: C.NEXUS_VAULT.x + 9999, y: C.NEXUS_VAULT.y };
const before = JSON.stringify(acct.vault);
const bpFree = p.inv.backpack.findIndex((it) => it);
room.moveItem(conn.clientId, { kind: "backpack", index: bpFree }, { kind: "vault", index: 0 });
assert.equal(JSON.stringify(acct.vault), before, "a vault deposit far from the chest is refused");
assert.equal(totalItems(), baseline, "no item was created or lost by the refused move");
ok("vault moves are gated on standing at the Nexus chest");

// 7) loot bags are TAKE-ONLY — a deposit INTO a bag is refused (no silent loss to a
//    TTL floor bag that pruneLoot would later age out)
p.zone = "realm";
p.pos = { x: 500, y: 500 };
p.inv.backpack = new Array(C.INVENTORY_SLOTS).fill(null);
p.inv.backpack[0] = items.makeItem("robe-parity", 301);
realm.loot.push({ id: 9992, zone: "realm", pos: { x: 500, y: 500 }, tier: "common", ownerSlot: slot, items: [items.makeItem("bow-shortbow", 302)], spawnTick: 0 });
baseline = totalItems();
const bagBefore = JSON.stringify(realm.loot.find((b) => b.id === 9992).items.map((it) => it && it.key));
room.moveItem(conn.clientId, { kind: "backpack", index: 0 }, { kind: "bag", bagId: 9992, index: 0 });
assert.equal(p.inv.backpack[0]?.key, "robe-parity", "the backpack item did NOT move into the bag");
assert.equal(JSON.stringify(realm.loot.find((b) => b.id === 9992).items.map((it) => it && it.key)), bagBefore, "the bag contents are unchanged by the deposit attempt");
assert.equal(totalItems(), baseline, "no item created or destroyed by the refused bag deposit");
ok("loot bags are take-only — depositing into a bag is refused (no item loss)");

// 8) out-of-range container indices are rejected (no sparse-array item loss)
const lenBefore = p.inv.backpack.length;
room.moveItem(conn.clientId, { kind: "backpack", index: 0 }, { kind: "backpack", index: 50 });
assert.equal(p.inv.backpack[0]?.key, "robe-parity", "an out-of-range target index is refused — the item stays put");
assert.equal(p.inv.backpack.length, lenBefore, "the backpack array did not grow sparse");
assert.equal(p.inv.backpack[50], undefined, "nothing was written at the out-of-range index");
assert.equal(totalItems(), baseline, "no item created or lost by the refused out-of-range move");
ok("out-of-range backpack indices are rejected (no sparse-array item loss)");

// 9) swap a worn weapon directly with one sitting in the vault (vault ↔ equip)
p.zone = "nexus";
p.pos = { x: C.NEXUS_VAULT.x, y: C.NEXUS_VAULT.y };
p.inv.equip.weapon = items.makeItem("wand-basic", 303);
acct.vault = [{ key: "wand-buffered" }, null, null, null];
baseline = totalItems();
room.moveItem(conn.clientId, { kind: "vault", index: 0 }, { kind: "equip", slot: "weapon" });
assert.equal(p.inv.equip.weapon.key, "wand-buffered", "equipped the weapon straight out of the vault");
assert.equal(acct.vault[0]?.key, "wand-basic", "the displaced weapon swapped into the vault slot");
assert.equal(totalItems(), baseline, "the vault↔equip swap conserved the item count");
ok("swap a worn weapon directly with one in the vault");

room.leave(conn.clientId);
console.log(`\nsmoke-move: all ${n} checks passed ✓`);

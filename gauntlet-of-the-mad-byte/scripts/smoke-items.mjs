/**
 * Gauntlet of the Mad Byte — headless ITEMS + DROP-TABLE smoke (P5).
 *
 * Proves the gear-progression layer: every weapon type + armor + ring has a
 * common→uncommon→white ladder; every item key is wired in the sprite manifest
 * (drop-in art invariant); `rollItem` honors its contract (white bags → white
 * gear, never potions/abilities; tougher monsters bias toward uncommons; weapon
 * drops bias toward the owner-class's usable types); rolled gear equips and folds
 * its mods into `total`; and class equip-validation rejects the wrong weapon type.
 *
 * Combat/stat math is server-side and OUTSIDE the pattern VM, so check:golden is
 * unaffected. Run after `npm run build:server`. Exits non-zero on any failure.
 */

import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { Room } = require(path.join(root, "dist-server/server/room.js"));
const C = require(path.join(root, "dist-server/src/sim/constants.js"));
const A = require(path.join(root, "dist-server/shared/account.js"));
const classes = require(path.join(root, "dist-server/src/sim/classes.js"));
const items = require(path.join(root, "dist-server/src/sim/items.js"));
const combat = require(path.join(root, "dist-server/src/sim/combat.js"));

let n = 0;
const ok = (m) => {
  n += 1;
  console.log(`  ✓ ${m}`);
};

const DEFS = items.ITEM_DEFS;
const byKey = new Map(DEFS.map((d) => [d.key, d]));

// 1) every item key is wired in the sprite manifest (the drop-in art invariant)
const manifestSrc = readFileSync(path.join(root, "src/render/sprite-manifest.ts"), "utf8");
const missing = DEFS.filter((d) => !manifestSrc.includes(`key: "${d.key}"`));
assert.equal(missing.length, 0, `every ITEM_DEFS key has a sprite-manifest entry (missing: ${missing.map((d) => d.key).join(", ")})`);
ok(`all ${DEFS.length} item keys are wired in the sprite manifest (placeholders auto-render)`);

// 2) every weapon TYPE + armor + ring has a full common→uncommon→white ladder
for (const wt of classes.WEAPON_TYPES_IDS) {
  const tiers = new Set(DEFS.filter((d) => d.weaponType === wt).map((d) => d.rarity));
  for (const r of ["common", "uncommon", "rare", "epic", "legendary"]) assert.ok(tiers.has(r), `weapon type ${wt} has a ${r} tier`);
}
for (const slot of ["armor", "ring"]) {
  const tiers = new Set(DEFS.filter((d) => d.slot === slot && d.kind === "gear").map((d) => d.rarity));
  for (const r of ["common", "uncommon", "rare", "epic", "legendary"]) assert.ok(tiers.has(r), `${slot} has a ${r} tier`);
}
ok("each weapon type + armor + ring spans common → uncommon → rare → epic → legendary");

// 3) top-tier (white) bags always yield a LEGENDARY GEAR item — never a potion or an ability
for (let s = 1; s <= 3000; s += 1) {
  const it = items.rollItem(s, { white: true }, s);
  assert.equal(it.rarity, "legendary", "a top-tier bag rolls a legendary item");
  assert.equal(it.kind, "gear", "a top-tier bag never rolls a consumable");
  assert.ok(it.slot === "weapon" || it.slot === "armor" || it.slot === "ring", "a top-tier bag rolls weapon/armor/ring only");
}
ok("top-tier bags always roll a legendary weapon/armor/ring (never potions/abilities)");

// 4) normal drops: never white, never an ability item; both potions AND gear appear
let potions = 0;
let gear = 0;
for (let s = 1; s <= 4000; s += 1) {
  const it = items.rollItem(s, { quality: 0 }, s);
  assert.notEqual(it.rarity, "legendary", "a normal (quality-0) drop is never legendary");
  assert.notEqual(it.slot, "ability", "a normal drop is never a class ability");
  if (it.kind === "consumable") potions += 1;
  else gear += 1;
}
assert.ok(potions > 0 && gear > 0, `normal drops mix potions (${potions}) and gear (${gear})`);
ok(`normal drops never legendary/ability and mix potions + gear (${potions} potions, ${gear} gear)`);

// 5) tier-weighting: tougher kills (quality 1) drop more HIGH-tier gear (rare+) than weak ones (quality 0)
const RANK = { common: 0, uncommon: 1, rare: 2, epic: 3, legendary: 4 };
const highTierFrac = (q) => {
  let gearN = 0;
  let highN = 0;
  for (let s = 1; s <= 6000; s += 1) {
    const it = items.rollItem(s * 7 + 3, { quality: q }, s);
    if (it.kind !== "gear") continue;
    gearN += 1;
    if (RANK[it.rarity] >= 2) highN += 1; // rare or better
  }
  return highN / Math.max(1, gearN);
};
const lowQ = highTierFrac(0);
const highQ = highTierFrac(1);
assert.ok(highQ > lowQ + 0.2, `monster quality lifts the rare+ rate (q0 ${lowQ.toFixed(2)} → q1 ${highQ.toFixed(2)})`);
ok(`tougher kills tier up: rare+ rate ${(lowQ * 100) | 0}% → ${(highQ * 100) | 0}%`);

// 6) class bias: among WEAPON drops, the owner-class's usable type dominates vs an unbiased roll
const swordFracOfWeapons = (classId) => {
  let weapons = 0;
  let swords = 0;
  for (let s = 1; s <= 8000; s += 1) {
    const it = items.rollItem(s * 13 + 1, { quality: 0.3, classId }, s);
    if (it.slot !== "weapon") continue;
    weapons += 1;
    if (items.weaponTypeOf(it.key) === "sword") swords += 1;
  }
  return swords / Math.max(1, weapons);
};
const biased = swordFracOfWeapons("knight"); // knight wields swords only
const unbiased = swordFracOfWeapons(undefined);
assert.ok(biased > 0.4, `a knight's weapon drops are mostly swords (${(biased * 100) | 0}%)`);
assert.ok(biased > unbiased * 1.5, `class bias raises the usable-weapon share (knight ${(biased * 100) | 0}% vs unbiased ${(unbiased * 100) | 0}%)`);
ok(`weapon drops bias toward the owner-class's usable types (knight swords ${(biased * 100) | 0}% vs ${(unbiased * 100) | 0}%)`);

// 7) + 8) equip a NEW tiered item through the authoritative Room: mods fold; wrong type rejected
const room = new Room();
const conn = { clientId: "c1", send: () => {} };
const slot = room.connect(conn, "Looter");
clearInterval(room.timer);
room.timer = null;
const blob = (chars) => ({ v: 1, characters: chars, gloryCurrency: 0, vaultSlots: 1, vault: [], fame: 0, deepestLevel: 0 });
room.account(conn.clientId, "looter@x.vip", blob([A.freshChar("wizard", 1), null]));
const p = room.players[slot];

// a wizard CAN equip a staff (uncommon staff-cascade: +ATT/+WIS) → mods fold into total
const att0 = p.total.att;
const wis0 = p.total.wis;
const permAtt0 = p.stats.att;
p.inv.backpack[0] = items.makeItem("staff-cascade", 7001);
room.moveItem(conn.clientId, { kind: "backpack", index: 0 }, { kind: "equip", slot: "weapon" });
assert.equal(p.inv.equip.weapon.key, "staff-cascade", "wizard equipped the uncommon staff");
const cascadeMods = byKey.get("staff-cascade").mods;
assert.equal(p.total.att, att0 + cascadeMods.att, "the staff's +ATT folded into total");
assert.equal(p.total.wis, wis0 + cascadeMods.wis, "the staff's +WIS folded into total");
assert.equal(p.stats.att, permAtt0, "gear does NOT change the permanent stat");
ok("a rolled/tiered weapon equips and folds its mods into total");

// a white ring stacks on top (ring-overclock: +ATT/+DEX), proving multi-slot mod folding
const attBeforeRing = p.total.att;
const dexBeforeRing = p.total.dex;
p.inv.backpack[1] = items.makeItem("ring-overclock", 7002);
room.moveItem(conn.clientId, { kind: "backpack", index: 1 }, { kind: "equip", slot: "ring" });
const ringMods = byKey.get("ring-overclock").mods;
assert.equal(p.total.att, attBeforeRing + ringMods.att, "the ring's +ATT stacks onto the staff's");
assert.equal(p.total.dex, dexBeforeRing + ringMods.dex, "the ring's +DEX folds in");
ok("gear mods stack across equip slots");

// a wizard CANNOT equip a sword (wrong weapon type) — equip-validation holds
p.inv.backpack[2] = items.makeItem("sword-checksum", 7003);
room.moveItem(conn.clientId, { kind: "backpack", index: 2 }, { kind: "equip", slot: "weapon" });
assert.ok(p.inv.backpack[2] && p.inv.backpack[2].key === "sword-checksum", "the sword stayed in the backpack");
assert.equal(p.inv.equip.weapon.key, "staff-cascade", "the wizard kept its staff after the rejected sword");
ok("class equip-validation rejects a weapon type the class can't wield");

// 9) drag-to-ground: drop a backpack item into a PUBLIC bag, then pick it back up.
//    The whole universe (inventory + equip + ground bags) must be conserved — the
//    drop is the dupe surface that mirrors trade's same-object-move discipline.
const zoneLoot = () => room.sim.zones.get(p.zone)?.loot ?? [];
const countUniverse = () => {
  let c = 0;
  for (const it of p.inv.backpack) if (it) c += 1;
  for (const k of Object.keys(p.inv.equip)) if (p.inv.equip[k]) c += 1;
  for (const b of zoneLoot()) c += b.items.filter((it) => it).length;
  return c;
};
p.inv.backpack[3] = items.makeItem("ring-cache", 7100);
const universe0 = countUniverse();
room.dropItem(conn.clientId, { kind: "backpack", index: 3 });
assert.equal(p.inv.backpack[3], null, "the dropped item left the backpack");
const pub = zoneLoot().find((b) => b.ownerSlot === -1 && b.items.some((it) => it && it.key === "ring-cache"));
assert.ok(pub, "a PUBLIC ground bag (ownerSlot -1) now holds the dropped item");
assert.equal(countUniverse(), universe0, "dropping conserves the universe (inventory + ground)");
ok("drag-to-ground drops into a public bag (no item lost or duped)");

const takeIdx = pub.items.findIndex((it) => it && it.key === "ring-cache");
const free = p.inv.backpack.findIndex((s) => s === null);
room.moveItem(conn.clientId, { kind: "bag", bagId: pub.id, index: takeIdx }, { kind: "backpack", index: free });
assert.ok(p.inv.backpack[free] && p.inv.backpack[free].key === "ring-cache", "anyone in range can take from a public bag");
assert.ok(!zoneLoot().some((b) => b.id === pub.id), "the emptied public bag is pruned");
assert.equal(countUniverse(), universe0, "pickup conserves the universe");
ok("a public ground bag is takeable + prunes when emptied (universe conserved)");

// 9b) a bag holds at most LOOT_BAG_SLOTS (4×2) — overflow spills into a NEW bag, so the
//     ground-bag UI stays a tidy grid instead of one row growing off the panel.
for (const b of [...zoneLoot()]) room.sim.zones.get(p.zone).loot.splice(0); // clear the ground
const N = C.LOOT_BAG_SLOTS + 1; // one past a full bag
for (let i = 0; i < N; i += 1) p.inv.backpack[i] = items.makeItem("ring-cache", 7200 + i);
for (let i = 0; i < N; i += 1) room.dropItem(conn.clientId, { kind: "backpack", index: i });
const pubBags = zoneLoot().filter((b) => b.ownerSlot === -1);
assert.equal(pubBags.length, 2, `${N} dropped items spill into 2 bags (not 1 overgrown row)`);
assert.ok(pubBags.every((b) => b.items.length <= C.LOOT_BAG_SLOTS), "no bag exceeds LOOT_BAG_SLOTS (4×2)");
assert.equal(pubBags.reduce((s, b) => s + b.items.length, 0), N, "every dropped item landed in a bag (none lost)");
ok(`a bag caps at ${C.LOOT_BAG_SLOTS}; overflow spills into a new bag`);

// 10) multi-item loot bags: a high-quality kill can drop a bag with >1 item
const lootZone = room.sim.zones.get(p.zone);
lootZone.loot.length = 0;
for (let k = 0; k < 80; k += 1) room.dropBag(p.zone, slot, { x: 700, y: 760 }, { quality: 1 });
const maxBagItems = lootZone.loot.reduce((m, b) => Math.max(m, b.items.length), 0);
assert.ok(maxBagItems > 1, `a high-quality bag can hold multiple items (saw up to ${maxBagItems})`);
ok("loot bags can contain more than one item (chance scales with quality)");

room.leave(conn.clientId);
console.log(`\nsmoke-items: all ${n} checks passed ✓`);

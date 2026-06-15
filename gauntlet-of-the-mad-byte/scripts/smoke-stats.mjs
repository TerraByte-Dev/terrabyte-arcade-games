/**
 * Gauntlet of the Mad Byte — headless 8-STAT smoke (P3).
 *
 * Proves the RotMG stat system the combat now runs on: ATT scales weapon damage,
 * DEX scales fire rate, DEF mitigates incoming damage, VIT/WIS drive regen, HP/MP
 * stats ARE max HP/MP, gear stat-mods fold into `total`, stat potions raise a
 * PERMANENT stat toward its cap (and persist into the account), a capped potion is
 * refused, consumables can't be equipped, and leveling raises the permanent stats.
 *
 * The determinism firewall is proven separately (check:golden): the stat math is
 * server-side and OUTSIDE the pattern VM, so none of this touches golden-replay.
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
const A = require(path.join(root, "dist-server/shared/account.js"));
const combat = require(path.join(root, "dist-server/src/sim/combat.js"));
const world = require(path.join(root, "dist-server/src/sim/world.js"));
const items = require(path.join(root, "dist-server/src/sim/items.js"));

let n = 0;
const ok = (m) => {
  n += 1;
  console.log(`  ✓ ${m}`);
};

// --- pure stat curves (combat.ts) ------------------------------------------------
const base = world.makePlayer(0);
assert.equal(Math.round(combat.effectiveShotDamage(base)), Math.round(C.WIZARD_SHOT.dmg * (0.5 + A.BASE_STATS.att / 50)), "base shot damage follows ATT (0.5 + att/50)");
assert.ok(Math.abs(combat.effectiveFireRate(base) - C.WIZARD_SHOT.fireRate) < 1e-9, "base fire rate = weapon base (DEX 0)");
ok("base ATT/DEX produce the expected damage + fire rate");

// ATT scales damage; DEX scales fire rate (both monotonic up to the cap)
const dmgBase = combat.effectiveShotDamage(base);
const rateBase = combat.effectiveFireRate(base);
base.stats.att = A.STAT_CAPS.att; // 75
base.stats.dex = A.STAT_CAPS.dex; // 75
combat.recomputeStats(base);
assert.ok(combat.effectiveShotDamage(base) > dmgBase, "more ATT → more damage");
assert.equal(Math.round(combat.effectiveShotDamage(base)), Math.round(C.WIZARD_SHOT.dmg * 2), "ATT 75 → 2× weapon damage");
assert.ok(combat.effectiveFireRate(base) > rateBase, "more DEX → faster fire");
ok("ATT/DEX scale damage + fire rate up the curve");

// DEF mitigates raw damage (the armor lever)
const tank = world.makePlayer(1);
tank.stats.def = 10;
combat.recomputeStats(tank);
assert.equal(combat.applyDamageToPlayer(tank, 30), 20, "DEF 10 turns a 30 hit into 20");
assert.equal(combat.applyDamageToPlayer(tank, 5), 1, "damage floors at 1 even when DEF exceeds it");
ok("DEF mitigates incoming damage (floored at 1)");

// VIT/WIS drive regen; HP/MP stats ARE the max pools
assert.ok(combat.hpRegenPerSec(60) > combat.hpRegenPerSec(0), "VIT raises HP regen");
assert.ok(combat.mpRegenPerSec(60) > combat.mpRegenPerSec(0), "WIS raises MP regen");
const pool = world.makePlayer(2);
assert.equal(pool.maxHp, A.BASE_STATS.hp, "HP stat IS max HP");
assert.equal(pool.maxMp, A.BASE_STATS.mp, "MP stat IS max MP");
pool.stats.hp = 300;
combat.recomputeStats(pool);
assert.equal(pool.maxHp, 300, "raising the HP stat raises max HP");
ok("VIT/WIS regen + HP/MP stats map to the pools");

// gear stat-mods fold into `total` (without touching permanent stats)
const geared = world.makePlayer(3);
geared.inv.equip.weapon = items.makeItem("staff-sharded", 1); // { att: 6 }
combat.recomputeStats(geared);
assert.equal(geared.total.att, A.BASE_STATS.att + 6, "gear ATT mod folds into total");
assert.equal(geared.stats.att, A.BASE_STATS.att, "gear does NOT change the permanent stat");
const ks = items.makeItem("kernel-core", 2); // extraShots: 1 (a FLAG, not a stat)
geared.inv.equip.weapon = ks;
combat.recomputeStats(geared);
assert.equal(geared.extraShots, 1, "extraShots is folded from the gear flag");
ok("gear stat-mods fold into total; flags (extraShots) apply");

// leveling raises the permanent stats (clamped to the cap)
const lvl = world.makePlayer(4);
const attL1 = lvl.stats.att;
combat.grantXp(lvl, 1_000_000);
assert.ok(lvl.level > 1, "a big XP grant leveled the character up");
assert.ok(lvl.stats.att > attL1, "leveling raised the permanent ATT");
for (const k of A.STAT_KEYS) assert.ok(lvl.stats[k] <= A.STAT_CAPS[k], `leveled ${k} stays within its cap`);
ok("leveling raises permanent stats within the caps");

// --- potions through the authoritative Room (raise + persist) --------------------
const room = new Room();
const conn = { clientId: "c1", send: () => {} };
const slot = room.connect(conn, "Sipper");
clearInterval(room.timer);
room.timer = null;
room.account(conn.clientId, "sipper@x.vip", {
  v: 1,
  characters: [A.freshChar("wizard", 1), null],
  gloryCurrency: 0,
  vaultSlots: 1,
  vault: [],
  fame: 0,
  deepestLevel: 0
});
const p = room.players[slot];

const att0 = p.stats.att;
p.inv.backpack[0] = items.makeItem("pot-att", 9001);
room.usePotion(conn.clientId, { kind: "backpack", index: 0 });
assert.equal(p.stats.att, att0 + 2, "drinking a Potion of Attack raised permanent ATT by 2");
assert.equal(p.inv.backpack[0], null, "the potion was consumed");
const acct = room.accounts.get("sipper@x.vip");
const cIdx = room.activeCharOf.get(slot);
assert.equal(acct.characters[cIdx].stats.att, att0 + 2, "the raised stat was persisted into the account");
ok("usePotion raises a permanent stat and persists it");

// a capped stat refuses the potion (no consume, no overflow)
p.stats.att = A.STAT_CAPS.att;
combat.recomputeStats(p);
p.inv.backpack[0] = items.makeItem("pot-att", 9002);
room.usePotion(conn.clientId, { kind: "backpack", index: 0 });
assert.ok(p.inv.backpack[0] && p.inv.backpack[0].key === "pot-att", "a capped potion is NOT consumed");
assert.equal(p.stats.att, A.STAT_CAPS.att, "a capped stat does not overflow");
ok("a capped stat refuses the potion (no consume, no overflow)");

// instant-heal consumables (HP/MP potions) restore the pool, capped, and are consumed
p.stats.att = att0; // (cap test above left att maxed; reset so recompute is clean)
combat.recomputeStats(p);
p.hp = 1;
p.inv.backpack[0] = items.makeItem("hp-potion", 9100);
room.usePotion(conn.clientId, { kind: "backpack", index: 0 });
assert.ok(p.hp > 1, "drinking a Health Potion restored HP");
assert.ok(p.hp <= p.maxHp, "a Health Potion never overheals past maxHp");
assert.equal(p.inv.backpack[0], null, "the Health Potion was consumed");
ok("HP/MP consumables restore the pool (capped) and are consumed");

// drinking at full HP is refused (no waste)
p.hp = p.maxHp;
p.inv.backpack[0] = items.makeItem("hp-potion", 9101);
room.usePotion(conn.clientId, { kind: "backpack", index: 0 });
assert.ok(p.inv.backpack[0] && p.inv.backpack[0].key === "hp-potion", "a Health Potion is NOT wasted at full HP");
ok("a full-pool drink is refused (no waste)");

// a consumable can never be equipped
p.inv.backpack[1] = items.makeItem("pot-def", 9003);
room.moveItem(conn.clientId, { kind: "backpack", index: 1 }, { kind: "equip", slot: "weapon" });
assert.ok(p.inv.backpack[1] && p.inv.backpack[1].key === "pot-def", "the consumable stays in the backpack");
assert.ok(!p.inv.equip.weapon || p.inv.equip.weapon.kind === "gear", "the weapon slot never holds a consumable");
ok("consumables cannot be equipped");

// --- consumable quick-slots (F/V): load → stack → use → persist ---
p.inv.backpack[0] = items.makeItem("hp-potion", 9200);
p.inv.backpack[1] = items.makeItem("hp-potion", 9201);
// the snap flags heal potions `quick` so the client routes a CLICK to load them into an
// F/V slot (stack), instead of drinking them like a stat potion — the discoverable path.
const qsnap = room.selfSnap(p);
assert.equal(qsnap.inv.backpack[0]?.quick, true, "heal potion is flagged quick in the snap (click → F/V)");
assert.ok(!qsnap.inv.equip.weapon?.quick, "gear is NOT flagged quick");
ok("snap flags heal potions as quick-slottable (click-to-load)");
room.moveItem(conn.clientId, { kind: "backpack", index: 0 }, { kind: "quick", index: 0 });
assert.ok(p.inv.quick[0] && p.inv.quick[0].key === "hp-potion" && p.inv.quick[0].count === 1, "a potion loads into a quick-slot");
assert.equal(p.inv.backpack[0], null, "the loaded potion left the backpack");
room.moveItem(conn.clientId, { kind: "backpack", index: 1 }, { kind: "quick", index: 0 });
assert.equal(p.inv.quick[0].count, 2, "a same-key potion stacks in the quick-slot");
p.hp = 1;
room.useQuick(conn.clientId, 0);
assert.ok(p.hp > 1, "useQuick restored HP");
assert.equal(p.inv.quick[0].count, 1, "useQuick decremented the stack");
ok("quick-slots load, stack, and consume on use (F/V)");

// persistence: the quick stack round-trips; sanitize rejects non-consumables + clamps count
const cIdx2 = room.activeCharOf.get(slot);
const stored = room.serializeChar(p, room.accounts.get("sipper@x.vip").characters[cIdx2]);
const round = room.sanitizeChar(stored);
assert.ok(round.quick && round.quick[0] && round.quick[0].key === "hp-potion" && round.quick[0].count === 1, "the quick-slot stack round-trips through persistence");
const tampered = { ...stored, quick: [{ key: "wand-basic", count: 3 }, { key: "hp-potion", count: 99 }] };
const clean = room.sanitizeChar(tampered);
assert.equal(clean.quick[0], null, "a non-consumable key is dropped from a quick-slot");
assert.equal(clean.quick[1].count, 5, "a quick-slot count is clamped to the max (5)");
ok("quick-slot persistence validates consumable-only keys + clamps the count");

room.leave(conn.clientId);
console.log(`\nsmoke-stats: all ${n} checks passed ✓`);

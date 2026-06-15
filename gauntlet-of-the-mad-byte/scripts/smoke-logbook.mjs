/**
 * Gauntlet of the Mad Byte — per-dungeon LOOT + collection LOGBOOK smoke (Batch 5).
 *
 * Proves: (1) rollItem honors a per-dungeon `pool` whitelist and falls back to the
 * full tier pool on an empty intersection (never returns nothing); (2) dropBag in a
 * dungeon room records the owner's `discovered` logbook (count + the dungeon source,
 * +"boss" on boss drops); (3) the gossiped logbook is re-validated — unknown item
 * keys dropped, counts clamped, sources filtered to the known vocabulary. The
 * logbook is a pure counter (never an item), so it carries no dupe risk.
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

let n = 0;
const ok = (m) => {
  n += 1;
  console.log(`  ✓ ${m}`);
};

// 1) per-dungeon pool whitelist (applyPool intersect + empty-intersection fallback)
const inPool = items.rollItem(12345, { white: true, pool: ["wand-quantum"] }, 1);
assert.equal(inPool.key, "wand-quantum", "white roll restricted to the one-key pool returns that key");
const fallback = items.rollItem(777, { white: true, pool: ["NOT_A_REAL_KEY"] }, 2);
assert.equal(fallback.rarity, "legendary", "empty-intersection pool falls back to the full legendary tier (never nothing)");
ok("rollItem honors the per-dungeon pool whitelist + falls back cleanly");

// 2) dropBag records the owner's discovered logbook (source = dungeon key, +boss)
const room = new Room();
const conn = { clientId: "c1", send: () => {} };
const slot = room.connect(conn, "Logger");
clearInterval(room.timer);
room.timer = null;
room.account(conn.clientId, "logger@terrabyte.vip", { v: 1, characters: [A.freshChar("wizard", 1), null], gloryCurrency: 0, vaultSlots: 4, vault: [], fame: 0, deepestLevel: 0 });
const acct = room.accounts.get("logger@terrabyte.vip");

const inst = room.openDungeon("foundry", 1);
const zoneId = inst.zoneId;
for (let i = 0; i < 25; i += 1) room.dropBag(zoneId, slot, { x: 500, y: 500 }, { quality: 1 });
const keys = Object.keys(acct.discovered);
assert.ok(keys.length > 0, "dropBag populated the discovered logbook");
assert.ok(keys.every((k) => acct.discovered[k].sources.includes("foundry")), "every logged item is sourced to the dungeon (foundry)");
const totalCount = keys.reduce((s, k) => s + acct.discovered[k].count, 0);
assert.ok(totalCount >= 25, "counts accumulate across drops");
// a boss drop tags "boss" too
room.dropBag(zoneId, slot, { x: 400, y: 400 }, { quality: 1, boss: true });
assert.ok(Object.values(acct.discovered).some((e) => e.sources.includes("boss")), "boss drops tag the 'boss' source");
ok(`logbook recorded ${keys.length} keys (${totalCount} drops) sourced to foundry + boss`);

// 3) gossiped logbook is re-validated (unknown keys dropped, counts clamped, sources filtered)
const room2 = new Room();
const c2 = { clientId: "c2", send: () => {} };
room2.connect(c2, "Tamper");
clearInterval(room2.timer);
room2.timer = null;
room2.account(c2.clientId, "tamper@terrabyte.vip", {
  v: 1,
  characters: [A.freshChar("wizard", 1), null],
  gloryCurrency: 0,
  vaultSlots: 4,
  vault: [],
  fame: 0,
  deepestLevel: 0,
  discovered: {
    "wand-basic": { count: 999999999, sources: ["foundry", "HACKZONE", "realm", "boss"] },
    NOT_A_REAL_KEY: { count: 5, sources: ["foundry"] },
    "ring-clock": { count: -3, sources: 1234 }
  }
});
const d = room2.accounts.get("tamper@terrabyte.vip").discovered;
assert.equal(d["NOT_A_REAL_KEY"], undefined, "unknown item key dropped on hydrate");
assert.ok(d["wand-basic"].count <= 9999999, "absurd count clamped to the ceiling");
assert.deepEqual(d["wand-basic"].sources.sort(), ["boss", "foundry", "realm"], "bad source (HACKZONE) filtered, valid ones kept");
assert.equal(d["ring-clock"].count, 0, "negative count clamped to 0");
assert.deepEqual(d["ring-clock"].sources, [], "non-array sources coerced to empty");
ok("server re-validates the gossiped logbook (bad keys/counts/sources scrubbed)");

room.leave(conn.clientId);
room2.leave(c2.clientId);
console.log(`\nsmoke-logbook: all ${n} checks passed ✓`);

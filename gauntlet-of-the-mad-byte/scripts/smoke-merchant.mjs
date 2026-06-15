/**
 * Gauntlet of the Mad Byte — GLORY MERCHANT smoke (sell unwanted gear for glory currency).
 *
 * The merchant destroys gear for spendable glory, so it's an economy faucet — server-
 * authoritative + atomic. Proves: a sale consumes exactly the sold gear and credits the
 * EXACT def-priced payout (rarity + per-enchant bonus, legendary = the headline); the credit
 * clamps at CURRENCY_CAP; and EVERY rejection (empty / non-gear / OOB / duplicate index,
 * away-from-merchant, not-Nexus, dead, mid-trade) sells nothing and pays nothing.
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
const C = require(path.join(root, "dist-server/src/sim/constants.js"));
const items = require(path.join(root, "dist-server/src/sim/items.js"));

let n = 0;
const ok = (m) => {
  n += 1;
  console.log(`  ✓ ${m}`);
};

const room = new Room();
const conn = { clientId: "s1", send: () => {} };
const slot = room.connect(conn, "Seller");
clearInterval(room.timer);
room.timer = null;
room.account(conn.clientId, "mer@x.vip", { v: 1, characters: [A.freshChar("wizard", 1), null], gloryCurrency: 0, vaultSlots: 1, vault: [], fame: 0, deepestLevel: 0 });
room.selectCharacter(conn.clientId, 0);
const acct = room.accounts.get("mer@x.vip");
const p = room.players[slot];
p.alive = true;
p.zone = "nexus";
p.pos = { x: C.NEXUS_MERCHANT.x, y: C.NEXUS_MERCHANT.y }; // stand AT the merchant

let seq = 1;
const setBag = (specs) => {
  p.inv.backpack = new Array(16).fill(null);
  specs.forEach((s, i) => (p.inv.backpack[i] = items.makeItem(s.key, seq++, s.ench)));
};
const count = () => p.inv.backpack.filter(Boolean).length;
const sig = () => p.inv.backpack.map((it) => (it ? it.key : "-")).join(",");

// 1) SUCCESS: sell a legendary → exact glory payout, item consumed
setBag([{ key: "blade-defrag" }, { key: "wand-buffered" }, { key: "wand-basic" }]); // legendary, rare, common
acct.gloryCurrency = 0;
room.sellItems(conn.clientId, [0]);
assert.equal(acct.gloryCurrency, C.SELL_PRICE.legendary, `legendary pays ${C.SELL_PRICE.legendary} glory`);
assert.equal(p.inv.backpack[0], null, "the sold legendary is consumed");
assert.equal(count(), 2, "only the sold item was removed");
ok(`sells a legendary for ${C.SELL_PRICE.legendary} glory (consumed)`);

// 2) bulk + enchant bonus: sell rare + common; enchanted item pays the bonus
setBag([{ key: "wand-buffered" }, { key: "wand-basic" }]);
acct.gloryCurrency = 0;
room.sellItems(conn.clientId, [0, 1]);
assert.equal(acct.gloryCurrency, C.SELL_PRICE.rare + C.SELL_PRICE.common, "bulk sale sums each item's def price");
setBag([{ key: "bow-longscan", ench: ["ench-dmg-major", "ench-psize"] }]); // legendary + 2 enchants
acct.gloryCurrency = 0;
room.sellItems(conn.clientId, [0]);
assert.equal(acct.gloryCurrency, C.SELL_PRICE.legendary + C.SELL_ENCHANT_BONUS * 2, "enchanted item pays rarity + per-enchant bonus");
ok(`bulk pricing + enchant bonus (legendary+2 ench = ${C.SELL_PRICE.legendary + C.SELL_ENCHANT_BONUS * 2})`);

// 3) currency CLAMPS at the cap (no overflow)
setBag([{ key: "blade-defrag" }]);
acct.gloryCurrency = A.CURRENCY_CAP - 10;
room.sellItems(conn.clientId, [0]);
assert.equal(acct.gloryCurrency, A.CURRENCY_CAP, "glory currency clamps at CURRENCY_CAP");
ok("glory credit clamps at the currency cap");

// 4) non-gear is unsellable (the merchant only buys gear) — a potion at [0]
setBag([{ key: "hp-potion" }, { key: "wand-basic" }]);
acct.gloryCurrency = 500;
let s0 = sig();
room.sellItems(conn.clientId, [0]); // potion
assert.equal(sig(), s0, "selling a potion is refused (gear only)");
assert.equal(acct.gloryCurrency, 500, "no glory for a refused non-gear sale");
// a MIXED batch (gear + potion) is all-or-nothing → nothing moves
room.sellItems(conn.clientId, [0, 1]);
assert.equal(sig(), s0, "a mixed gear+potion batch is rejected atomically (nothing sold)");
assert.equal(acct.gloryCurrency, 500, "no partial payout on a mixed batch");
ok("non-gear refused; mixed gear+non-gear batch is atomic (nothing moves)");

// 5) every other REJECTION (using a standard gear bag) sells nothing + pays nothing
const rejects = [
  ["empty indices", () => room.sellItems(conn.clientId, [])],
  ["out-of-range index", () => room.sellItems(conn.clientId, [99])],
  ["duplicate index", () => room.sellItems(conn.clientId, [0, 0])],
  ["empty slot index", () => room.sellItems(conn.clientId, [9])],
  ["away from merchant", () => { p.pos = { x: 9999, y: 9999 }; room.sellItems(conn.clientId, [0]); p.pos = { x: C.NEXUS_MERCHANT.x, y: C.NEXUS_MERCHANT.y }; }],
  ["not in the Nexus", () => { p.zone = "realm"; room.sellItems(conn.clientId, [0]); p.zone = "nexus"; }],
  ["dead", () => { p.alive = false; room.sellItems(conn.clientId, [0]); p.alive = true; }],
  ["mid-trade (frozen)", () => { room.trades.set(slot, {}); room.sellItems(conn.clientId, [0]); room.trades.delete(slot); }]
];
for (const [name, run] of rejects) {
  setBag([{ key: "blade-defrag" }, { key: "wand-basic" }]);
  acct.gloryCurrency = 500;
  const before = sig();
  run();
  assert.equal(sig(), before, `REJECT ${name}: backpack unchanged`);
  assert.equal(acct.gloryCurrency, 500, `REJECT ${name}: no glory paid`);
}
ok(`every rejection sells nothing + pays nothing (${rejects.length} cases)`);

room.leave(conn.clientId);
console.log(`\nsmoke-merchant: all ${n} checks passed ✓`);

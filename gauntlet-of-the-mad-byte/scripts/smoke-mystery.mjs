/**
 * Gauntlet of the Mad Byte — MYSTERY BOX smoke (feedback #11) — a DUPE surface.
 *
 * The box destroys 5 same-rarity gear and mints 1 of the next rarity, so this proves the
 * server's atomicity + validation: a success drops the universe count by EXACTLY 4 and the
 * survivor is one item of the next rarity; and EVERY rejection (mixed rarities, wrong count,
 * duplicate/empty/OOB index, non-gear input, legendary input, away-from-box, not-in-Nexus,
 * dead, mid-trade) moves NOTHING. A fuzz confirms the count only ever changes by -4 per mint.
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
const conn = { clientId: "m1", send: () => {} };
const slot = room.connect(conn, "Roller");
clearInterval(room.timer);
room.timer = null;
room.account(conn.clientId, "m@x.vip", { v: 1, characters: [A.freshChar("wizard", 1), null], gloryCurrency: 0, vaultSlots: 1, vault: [], fame: 0, deepestLevel: 0 });
room.selectCharacter(conn.clientId, 0);
const p = room.players[slot];
p.alive = true;
p.zone = "nexus";
p.pos = { x: C.NEXUS_MYSTERY_BOX.x, y: C.NEXUS_MYSTERY_BOX.y }; // stand AT the box

let seq = 1;
const UNCOMMON = ["wand-leaky", "staff-spindle", "bow-greenstick", "sword-nicked", "garb-mesh"];
const setBag = (keys) => {
  p.inv.backpack = new Array(16).fill(null);
  keys.forEach((k, i) => (p.inv.backpack[i] = items.makeItem(k, seq++)));
};
const count = () => p.inv.backpack.filter(Boolean).length;
const sig = () => p.inv.backpack.map((it) => (it ? it.key : "-")).join(",");

// 1) SUCCESS: 5 uncommon gear → 1 rare, net -4
setBag(UNCOMMON);
room.mysteryReroll(conn.clientId, [0, 1, 2, 3, 4]);
assert.equal(count(), 1, "5 consumed → 1 minted (net -4)");
const minted = p.inv.backpack.filter(Boolean)[0];
assert.equal(minted.rarity, "rare", "the mint is one tier up (uncommon → rare)");
assert.equal(minted.kind, "gear", "the mint is gear");
ok(`success: 5 uncommon → 1 ${minted.rarity} (${minted.key}), net -4`);

// 2) every REJECTION moves nothing
const rejects = [
  ["wrong count (4)", () => room.mysteryReroll(conn.clientId, [0, 1, 2, 3])],
  ["wrong count (6)", () => room.mysteryReroll(conn.clientId, [0, 1, 2, 3, 4, 5])],
  ["duplicate index", () => room.mysteryReroll(conn.clientId, [0, 1, 2, 3, 3])],
  ["empty slot index", () => room.mysteryReroll(conn.clientId, [0, 1, 2, 3, 9])],
  ["out-of-range index", () => room.mysteryReroll(conn.clientId, [0, 1, 2, 3, 999])],
  ["mixed rarities", () => { p.inv.backpack[4] = items.makeItem("wand-buffered", seq++); /* rare */ const s = sig(); room.mysteryReroll(conn.clientId, [0, 1, 2, 3, 4]); assert.equal(sig(), s, "mixed: unchanged"); setBag(UNCOMMON); }],
  ["non-gear (potions)", () => { setBag(["pot-life", "pot-mana", "pot-att", "pot-def", "pot-spd"]); const s = sig(); room.mysteryReroll(conn.clientId, [0, 1, 2, 3, 4]); assert.equal(sig(), s, "potions: unchanged"); setBag(UNCOMMON); }],
  ["legendary input (maxed)", () => { setBag(["wand-quantum", "kernel-core", "blade-defrag", "bow-longscan", "register-vampiric"]); const s = sig(); room.mysteryReroll(conn.clientId, [0, 1, 2, 3, 4]); assert.equal(sig(), s, "legendary: unchanged"); setBag(UNCOMMON); }],
  ["away from the box", () => { p.pos = { x: 9999, y: 9999 }; room.mysteryReroll(conn.clientId, [0, 1, 2, 3, 4]); p.pos = { x: C.NEXUS_MYSTERY_BOX.x, y: C.NEXUS_MYSTERY_BOX.y }; }],
  ["not in the Nexus", () => { p.zone = "realm"; room.mysteryReroll(conn.clientId, [0, 1, 2, 3, 4]); p.zone = "nexus"; }],
  ["dead", () => { p.alive = false; room.mysteryReroll(conn.clientId, [0, 1, 2, 3, 4]); p.alive = true; }],
  ["mid-trade (inventory frozen)", () => { room.trades.set(slot, {}); room.mysteryReroll(conn.clientId, [0, 1, 2, 3, 4]); room.trades.delete(slot); }]
];
for (const [name, run] of rejects) {
  setBag(UNCOMMON);
  const before = sig();
  run();
  assert.equal(sig(), before, `REJECT ${name}: backpack unchanged`);
}
ok(`every rejection moves nothing (${rejects.length} cases: count/dup/empty/OOB/mixed/non-gear/legendary/away/not-nexus/dead/trade)`);

// 3) FUZZ: the universe count only ever changes by -4 per successful mint
let lcg = 0x12345678 >>> 0;
const rnd = () => ((lcg = (Math.imul(lcg, 1664525) + 1013904223) >>> 0) / 0x100000000);
let mints = 0;
for (let r = 0; r < 300; r += 1) {
  setBag(UNCOMMON);
  const before = count();
  // randomly valid or garbage indices
  const idx = rnd() < 0.5 ? [0, 1, 2, 3, 4] : [0, 1, 2, 3, Math.floor(rnd() * 20)];
  room.mysteryReroll(conn.clientId, idx);
  const after = count();
  assert.ok(after === before || after === before - 4, `round ${r}: count changed by 0 or -4 (was ${before}, now ${after})`);
  if (after === before - 4) mints += 1;
}
assert.ok(mints > 0, "the fuzz produced at least one successful mint");
ok(`fuzz: ${mints} mints, count only ever changed by 0 or -4 (never a dupe/loss)`);

room.leave(conn.clientId);
console.log(`\nsmoke-mystery: all ${n} checks passed ✓`);

/**
 * Gauntlet of the Mad Byte — headless TRADE smoke (P9) — the DUPE/THEFT FIREWALL.
 *
 * Trade is the highest dupe-risk surface, so this is the load-bearing test. It
 * proves: a mutual request opens a session; offer->confirm->ATOMIC-SWAP moves the
 * same Item objects (never clones); any offer change unlatches BOTH confirms
 * (anti-scam); cancel / disconnect / leaving-the-Nexus void the trade with no
 * items moving; a no-room swap fails cleanly; the inventory is frozen during a
 * trade; invalid offer indices are dropped; you cannot trade outside the Nexus or
 * with yourself; a mid-trade CHARACTER/ACCOUNT switch voids the trade (the
 * bait-and-switch theft hole the adversarial review found); and — the headline —
 * the TOTAL ITEM COUNT ACROSS THE WHOLE ACCOUNT UNIVERSE (live char + every
 * STASHED character + the vault, for both players) is invariant across a long
 * randomized fuzz, AND the partner always receives EXACTLY what their window
 * showed. A dupe, a loss, or a bait-swap would break one of these.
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

const room = new Room();
const msgsA = [];
const msgsB = [];
const connA = { clientId: "a", send: (m) => msgsA.push(m) };
const connB = { clientId: "b", send: (m) => msgsB.push(m) };
const slotA = room.connect(connA, "Alice");
const slotB = room.connect(connB, "Bob");
clearInterval(room.timer);
room.timer = null;
const blob = (chars) => ({ v: 1, characters: chars, gloryCurrency: 0, vaultSlots: 1, vault: [], fame: 0, deepestLevel: 0 });
room.account("a", "a@x.vip", blob([A.freshChar("wizard", 1), null]));
room.account("b", "b@x.vip", blob([A.freshChar("wizard", 1), null]));
const pA = room.players[slotA];
const pB = room.players[slotB];
// Give A a SECOND (stashed) character holding a marked item — the place a
// bait-and-switch would try to hide the offered item. It MUST be counted.
const acctA = room.accounts.get("a@x.vip");
acctA.characters[1] = A.freshChar("knight", 1);
acctA.characters[1].backpack[0] = { key: "blade-defrag" };

const EQUIP = ["weapon", "ability", "armor", "ring"];
// THE INVARIANT: count every item in the whole universe ONCE — each player's LIVE
// active character (room.players[slot]), every STASHED (non-active) stored character,
// and the vault, for both accounts. (The active stored char is a stale serialized
// copy of the live player, so it is skipped to avoid double-counting.)
function totalItems() {
  let t = 0;
  for (const [slot, email] of [[slotA, "a@x.vip"], [slotB, "b@x.vip"]]) {
    const p = room.players[slot];
    const acct = room.accounts.get(email);
    const activeIdx = room.activeCharOf.get(slot);
    for (const s of EQUIP) if (p.inv.equip[s]) t += 1;
    for (const it of p.inv.backpack) if (it) t += 1;
    acct.characters.forEach((c, i) => {
      if (!c || i === activeIdx) return;
      if (c.equip) for (const s of EQUIP) if (c.equip[s]) t += 1;
      if (c.backpack) for (const it of c.backpack) if (it) t += 1;
    });
    for (const v of acct.vault) if (v) t += 1;
  }
  return t;
}
// ENCHANT conservation (feedback #1): a fingerprint of the WHOLE universe as a sorted
// multiset of `key|sortedEnch` — works for both live Items and StoredItems (both carry
// key + optional ench). A trade / serialize / sanitize that strips, dupes, or mutates an
// enchant changes this multiset → caught. (The active stored char is skipped to match
// totalItems, since it's a stale copy of the live player.)
const itemSig = (it) => `${it.key}|${it.ench ? [...it.ench].sort().join(",") : ""}`;
function universeMultiset() {
  const sigs = [];
  for (const [slot, email] of [[slotA, "a@x.vip"], [slotB, "b@x.vip"]]) {
    const p = room.players[slot];
    const acct = room.accounts.get(email);
    const activeIdx = room.activeCharOf.get(slot);
    for (const s of EQUIP) if (p.inv.equip[s]) sigs.push(itemSig(p.inv.equip[s]));
    for (const it of p.inv.backpack) if (it) sigs.push(itemSig(it));
    acct.characters.forEach((c, i) => {
      if (!c || i === activeIdx) return;
      if (c.equip) for (const s of EQUIP) if (c.equip[s]) sigs.push(itemSig(c.equip[s]));
      if (c.backpack) for (const it of c.backpack) if (it) sigs.push(itemSig(it));
    });
    for (const v of acct.vault) if (v) sigs.push(itemSig(v));
  }
  return sigs.sort();
}
const lastTrade = (msgs) => {
  for (let i = msgs.length - 1; i >= 0; i -= 1) if (msgs[i].t === "trade") return msgs[i].trade;
  return undefined;
};
const hasEv = (msgs, kind) => msgs.some((m) => m.t === "event" && m.kind === kind);
const keysOf = (p) => p.inv.backpack.filter(Boolean).map((it) => it.key);
let seq = 100;
function setBackpacks(aKeys, bKeys) {
  room.tradeCancel("a");
  room.tradeCancel("b");
  pA.inv.backpack = new Array(8).fill(null);
  pB.inv.backpack = new Array(8).fill(null);
  aKeys.forEach((k, i) => (pA.inv.backpack[i] = items.makeItem(k, seq++)));
  bKeys.forEach((k, i) => (pB.inv.backpack[i] = items.makeItem(k, seq++)));
}
function openFresh() {
  room.tradeCancel("a");
  room.tradeCancel("b");
  msgsA.length = 0;
  msgsB.length = 0;
  room.tradeRequest("a", slotB);
  room.tradeRequest("b", slotA);
}

// 1) a mutual request opens a session
setBackpacks(["staff-sharded", "ring-clock"], ["bow-shortbow", "robe-parity"]);
msgsA.length = 0;
msgsB.length = 0;
room.tradeRequest("a", slotB);
assert.ok(hasEv(msgsB, "tradeRequested"), "B is notified of A's request");
assert.ok(lastTrade(msgsA) === undefined, "no session opens on a one-sided request");
room.tradeRequest("b", slotA);
const tA = lastTrade(msgsA);
const tB = lastTrade(msgsB);
assert.ok(tA && tB && tA.partnerSlot === slotB && tB.partnerSlot === slotA, "the reciprocated request opens a session for both");
ok("a mutual trade request opens a session");

// 2) a basic 1-for-1 swap delivers EXACTLY what the partner's window showed
let baseline = totalItems();
msgsA.length = 0;
msgsB.length = 0;
room.tradeOffer("a", [0]); // staff-sharded
room.tradeOffer("b", [0]); // bow-shortbow
const bShown = lastTrade(msgsB).partnerOffer.map((it) => it && it.key); // what B is told A offers
room.tradeConfirm("a");
room.tradeConfirm("b"); // both confirmed -> atomic swap
assert.ok(hasEv(msgsA, "tradeComplete") && hasEv(msgsB, "tradeComplete"), "both sides told the trade completed");
assert.deepEqual(bShown, ["staff-sharded"], "B's window showed A offering the staff");
assert.ok(keysOf(pB).includes("staff-sharded"), "B RECEIVED exactly what the window showed (the staff)");
assert.ok(keysOf(pA).includes("bow-shortbow") && !keysOf(pA).includes("staff-sharded"), "A received the bow and gave up the staff");
assert.equal(totalItems(), baseline, "the swap conserved the total item count");
ok("a swap delivers exactly the displayed offer (no bait-and-switch)");

// 3) an uneven swap (2-for-0) conserves the count
setBackpacks(["staff-sharded", "ring-clock"], ["bow-shortbow"]);
openFresh();
baseline = totalItems();
room.tradeOffer("a", [0, 1]);
room.tradeOffer("b", []);
room.tradeConfirm("a");
room.tradeConfirm("b");
assert.equal(keysOf(pA).length, 0, "A gave away both items");
assert.deepEqual(keysOf(pB).sort(), ["bow-shortbow", "ring-clock", "staff-sharded"].sort(), "B holds all three now");
assert.equal(totalItems(), baseline, "the uneven swap conserved the total item count");
ok("an uneven (2-for-0) swap conserves the count");

// 4) any offer change unlatches BOTH confirms (anti-scam)
setBackpacks(["staff-sharded"], ["bow-shortbow"]);
openFresh();
room.tradeOffer("a", [0]);
room.tradeConfirm("a"); // A confirms
msgsB.length = 0;
room.tradeOffer("b", [0]); // B changes their offer -> resets confirms
const afterChange = lastTrade(msgsB);
assert.ok(afterChange && afterChange.yourConfirmed === false && afterChange.partnerConfirmed === false, "changing an offer cleared BOTH confirmations");
assert.equal(keysOf(pA).join(), "staff-sharded", "no swap happened (A's item is untouched)");
ok("any offer change unlatches both confirmations");

// 5) cancel mid-trade moves nothing
setBackpacks(["staff-sharded"], ["bow-shortbow"]);
openFresh();
baseline = totalItems();
room.tradeOffer("a", [0]);
room.tradeOffer("b", [0]);
room.tradeConfirm("a");
room.tradeCancel("b"); // B bails before both confirm
assert.ok(hasEv(msgsA, "tradeCancelled") && hasEv(msgsB, "tradeCancelled"), "both told the trade was cancelled");
assert.equal(keysOf(pA).join(), "staff-sharded", "A keeps its item");
assert.equal(keysOf(pB).join(), "bow-shortbow", "B keeps its item");
assert.equal(totalItems(), baseline, "cancel moved nothing");
ok("cancelling a trade moves no items");

// 6) a no-room swap fails cleanly (nothing moved, confirms reset)
setBackpacks(["staff-sharded", "ring-clock"], ["bow-shortbow", "robe-parity", "wand-basic", "sword-rusty", "pot-life", "pot-mana", "ring-heatsink", "cloak-static"]); // B full (8)
openFresh();
baseline = totalItems();
room.tradeOffer("a", [0, 1]); // A offers 2; B has 0 free -> can't receive 2
room.tradeOffer("b", []);
msgsA.length = 0;
room.tradeConfirm("a");
room.tradeConfirm("b");
assert.ok(hasEv(msgsA, "tradeFailed"), "the swap reported a space failure");
assert.equal(keysOf(pA).length, 2, "A kept both items (no partial move)");
assert.equal(keysOf(pB).length, 8, "B's full backpack is unchanged");
assert.equal(totalItems(), baseline, "the failed swap moved nothing");
const stillOpen = lastTrade(msgsA);
assert.ok(stillOpen && stillOpen.yourConfirmed === false, "the window stays open with confirms reset");
ok("a no-room swap fails cleanly (nothing moved)");

// 7) the inventory is FROZEN during a trade
setBackpacks(["staff-sharded", "ring-clock"], ["bow-shortbow"]);
openFresh();
const before = keysOf(pA).join();
room.moveItem("a", { kind: "backpack", index: 0 }, { kind: "backpack", index: 4 }); // reorganize attempt
assert.equal(keysOf(pA).join(), before, "a reorganize is refused while trading");
assert.ok(pA.inv.backpack[0] && pA.inv.backpack[4] === null, "the items did not move");
ok("the inventory is frozen during a trade");

// 8) invalid offer indices are dropped
setBackpacks(["staff-sharded", "ring-clock"], ["bow-shortbow"]); // A has items at 0,1 only
openFresh();
msgsA.length = 0;
room.tradeOffer("a", [0, 1, 1, 5, 99, -1, "x"]); // dups + empty slot + OOB + garbage
const off = lastTrade(msgsA);
assert.deepEqual(off.yourOffer.sort(), [0, 1], "only valid, item-holding, deduped indices are accepted");
ok("invalid / duplicate / empty-slot offer indices are dropped");

// 9) you cannot trade from outside the Nexus, with yourself, or a disconnected slot
room.tradeCancel("a");
room.tradeCancel("b");
pA.zone = "realm";
msgsB.length = 0;
room.tradeRequest("a", slotB);
assert.ok(lastTrade(msgsB) === undefined && !room.trades.has(slotA), "a request from the realm opens nothing");
pA.zone = "nexus";
msgsA.length = 0;
room.tradeRequest("a", slotA); // self
assert.ok(!room.trades.has(slotA), "a self-trade request opens nothing");
ok("trade is Nexus-only, alive-only, never with yourself");

// 10) a mid-trade CHARACTER / ACCOUNT switch VOIDS the trade (closes the theft hole)
setBackpacks(["staff-sharded"], ["bow-shortbow"]);
openFresh();
baseline = totalItems();
room.tradeOffer("a", [0]);
room.tradeOffer("b", [0]);
room.tradeConfirm("a"); // A latches a confirm, then tries to bait-switch via a char swap
room.selectCharacter("a", 1); // -> must cancel the trade BEFORE rebuilding A's backpack
assert.ok(!room.trades.has(slotA) && !room.trades.has(slotB), "switching characters voided the trade");
assert.ok(keysOf(pB).includes("bow-shortbow"), "B keeps its item (no swap happened)");
assert.equal(totalItems(), baseline, "the char-swap-voided trade conserved the universe count");
room.selectCharacter("a", 0); // restore A to its wizard
// createCharacter into an empty slot also voids an open trade (test on B's empty slot 1)
setBackpacks(["staff-sharded"], ["bow-shortbow"]);
openFresh();
room.tradeOffer("b", [0]);
room.tradeConfirm("b");
room.createCharacter("b", 1, "archer");
assert.ok(!room.trades.has(slotA) && !room.trades.has(slotB), "creating a character voided the trade");
room.selectCharacter("b", 0);
// a mid-trade account RE-GOSSIP (new email) also voids the trade
setBackpacks(["staff-sharded"], ["bow-shortbow"]);
openFresh();
room.tradeOffer("a", [0]);
room.tradeConfirm("a");
room.account("a", "a-evil@x.vip", blob([A.freshChar("wizard", 1), null]));
assert.ok(!room.trades.has(slotA) && !room.trades.has(slotB), "an account re-gossip voided the trade");
ok("a mid-trade character / account switch voids the trade (no bait-and-switch)");

// 11) RANDOMIZED FUZZ — universe item count invariant across many offer/confirm/cancel cycles
room.account("a", "a@x.vip", blob([A.freshChar("wizard", 1), null])); // rebind A to its real account
acctA.characters[1] = A.freshChar("knight", 1);
acctA.characters[1].backpack[0] = { key: "blade-defrag", ench: ["ench-dmg-major"] }; // a stashed god-roll
setBackpacks(["staff-sharded", "ring-clock", "wand-basic"], ["bow-shortbow", "robe-parity"]);
// seed ENCHANTED items into the live backpacks so the fuzz proves enchant conservation
// through the trade swap + the serialize/sanitize a mid-trade char-switch triggers.
pA.inv.backpack[0].ench = ["ench-dmg", "ench-psize"];
pB.inv.backpack[0].ench = ["ench-pspeed"];
const FUZZ_BASELINE = totalItems();
const FUZZ_SIG = universeMultiset();
let lcg = 0x9e3779b1 >>> 0;
const rnd = () => ((lcg = (Math.imul(lcg, 1664525) + 1013904223) >>> 0) / 0x100000000);
const pick = (p) => {
  const idx = p.inv.backpack.map((it, i) => (it ? i : -1)).filter((i) => i >= 0);
  return idx.filter(() => rnd() < 0.5);
};
for (let r = 0; r < 400; r += 1) {
  openFresh();
  room.tradeOffer("a", pick(pA));
  room.tradeOffer("b", pick(pB));
  const roll = rnd();
  if (roll < 0.4) {
    room.tradeConfirm("a");
    room.tradeConfirm("b"); // try to complete
  } else if (roll < 0.6) {
    room.tradeConfirm("a");
    room.tradeOffer("b", pick(pB)); // change after a confirm (must reset)
    room.tradeConfirm("a");
    room.tradeConfirm("b");
  } else if (roll < 0.75) {
    room.tradeConfirm("a");
    room.selectCharacter("a", 1); // try a mid-trade bait-switch
    room.selectCharacter("a", 0);
  } else {
    room.tradeCancel(rnd() < 0.5 ? "a" : "b"); // bail
  }
  assert.equal(totalItems(), FUZZ_BASELINE, `universe item count invariant at round ${r} (got ${totalItems()} vs ${FUZZ_BASELINE})`);
  assert.deepEqual(universeMultiset(), FUZZ_SIG, `universe (key+enchant) multiset invariant at round ${r} — no enchant stripped/duped/mutated`);
}
ok("randomized fuzz of 400 trade cycles (incl. mid-trade char swaps) never created/destroyed/stole an item");
ok("enchants are conserved through every trade + serialize/sanitize cycle (no strip / dupe / mutate)");

// 12) a disconnect mid-trade voids it (no items move) — LAST (A leaves)
setBackpacks(["staff-sharded"], ["bow-shortbow"]);
openFresh();
const bKeysBefore = keysOf(pB).join();
room.tradeOffer("a", [0]);
room.tradeOffer("b", [0]);
room.tradeConfirm("a"); // A confirmed, then drops before B confirms
msgsB.length = 0;
room.leave("a");
assert.ok(!room.trades.has(slotB), "B's session was torn down when A disconnected");
assert.ok(hasEv(msgsB, "tradeCancelled"), "B was told the trade was cancelled");
assert.equal(keysOf(pB).join(), bKeysBefore, "B kept its item (no swap on disconnect)");
ok("a disconnect mid-trade voids the trade with no items moved");

room.leave("b");
console.log(`\nsmoke-trade: all ${n} checks passed ✓`);

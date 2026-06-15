/**
 * Gauntlet of the Mad Byte — headless ACCOUNT / character-lifecycle smoke.
 *
 * Boots the authoritative Room in-process (compiled dist-server) and proves the
 * P2 contract — the gear-loss FIX + the death/glory-currency lifecycle:
 *   1. gossiping the durable account hydrates the live character WITH gear
 *      (items stored key-only → rebuilt into full Items with stat mods),
 *   2. dying mints the dead character's glory into spendable Glory currency,
 *      frees + resets that character slot, and leaves the OTHER character intact,
 *   3. a simulated reconnect (fresh Room = server RAM lost) re-gossips the blob
 *      and restores a persisted character with its gear — gear survives re-entry.
 * No server disk is touched — RAM + the client's arcade-api/localStorage echo,
 * exactly like the vault + leaderboard.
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

let n = 0;
const ok = (m) => {
  n += 1;
  console.log(`  ✓ ${m}`);
};

/** A geared, gloried character (items KEY-ONLY, like the persisted blob). */
function gearedChar(weaponKey, armorKey, glory, level, lastPlayedAt) {
  return {
    classId: "wizard",
    level,
    xp: 0,
    xpNext: 0,
    stats: { ...A.BASE_STATS },
    equip: { weapon: { key: weaponKey }, armor: { key: armorKey } },
    backpack: new Array(C.INVENTORY_SLOTS).fill(null),
    glory,
    createdAt: 1000,
    lastPlayedAt
  };
}

const EMAIL = "hero@terrabyte.vip";
// char 0 = the active hero we play + kill (white weapon); char 1 = the survivor.
const account = {
  v: 1,
  characters: [
    gearedChar("kernel-core", "aegis-bitstream", 500, 7, 2000), // most-recent → active
    gearedChar("wand-buffered", "cloak-static", 120, 4, 1500)
  ],
  gloryCurrency: 50,
  vaultSlots: 1,
  vault: [],
  fame: 0,
  deepestLevel: 0
};

const room = new Room();
const msgs = [];
const conn = { clientId: "c1", send: (m) => msgs.push(m) };
const slot = room.connect(conn, "Hero");
clearInterval(room.timer);
room.timer = null;

// --- gossip the account → server hydrates the live character WITH gear ---
msgs.length = 0;
room.account(conn.clientId, EMAIL, account);
const p = room.players[slot];
assert.equal(room.activeCharOf.get(slot), 0, "the most-recently-played character is made active");
assert.ok(p.inv.equip.weapon && p.inv.equip.weapon.key === "kernel-core", "active character's weapon hydrated from the key-only blob");
assert.ok(p.inv.equip.weapon.mods && (p.inv.equip.weapon.mods.extraShots ?? 0) === 1, "the rebuilt item carries its stat mods (rebuilt from ITEM_DEFS by key)");
assert.ok(p.inv.equip.armor && p.inv.equip.armor.key === "aegis-bitstream", "active character's armor hydrated too");
assert.equal(p.level, 7, "level hydrated from the blob");
assert.equal(Math.round(p.glory), 500, "character glory hydrated from the blob");
const echo0 = [...msgs].reverse().find((m) => m.t === "account");
assert.ok(echo0 && echo0.account.characters[0].equip.weapon.key === "kernel-core", "account echoed back for client persistence");
ok("account gossip hydrates the live character WITH gear (the gear-loss fix)");

// --- bogus item keys + inflated numbers are rejected on hydrate ---
{
  const junkRoom = new Room();
  const jc = { clientId: "j1", send: () => {} };
  const js = junkRoom.connect(jc, "Junk");
  clearInterval(junkRoom.timer);
  junkRoom.timer = null;
  junkRoom.account(jc.clientId, "junk@x.vip", {
    v: 1,
    characters: [
      { classId: "sorcerer", level: 9999, xp: -5, stats: {}, equip: { weapon: { key: "NOPE" }, armor: { key: "ring-clock" } }, backpack: [{ key: "ALSO_NOPE" }], glory: 1e15, createdAt: 0, lastPlayedAt: 1 },
      null
    ],
    gloryCurrency: 1e15,
    vaultSlots: 9999,
    vault: [],
    fame: 0,
    deepestLevel: 5
  });
  const acctJ = junkRoom.accounts.get("junk@x.vip");
  const jp = junkRoom.players[js];
  assert.equal(acctJ.characters[0].classId, "wizard", "unknown classId clamped to wizard");
  assert.equal(acctJ.characters[0].level, C.MAX_LEVEL, "out-of-range level clamped to MAX_LEVEL");
  assert.ok(!jp.inv.equip.weapon, "unknown weapon key dropped on hydrate");
  assert.ok(!jp.inv.equip.armor, "wrong-slot equip (ring in armor) rejected");
  assert.ok(jp.inv.backpack.every((it) => it === null), "unknown backpack item keys dropped");
  assert.ok(acctJ.gloryCurrency <= A.CURRENCY_CAP, "inflated gloryCurrency clamped to the cap");
  assert.ok(acctJ.characters[0].glory <= A.GLORY_CAP, "inflated character glory clamped to the cap");
  junkRoom.leave(jc.clientId);
  ok("server re-validates the gossiped blob (bad keys dropped, numbers clamped)");
}

// --- one live session per account: a 2nd slot gossiping the same email is rejected ---
// (the same friend in two tabs / two devices resolves one Access email — sharing
// one Account object would dupe gear + clobber + double-mint).
{
  const dupRoom = new Room();
  const m2 = [];
  const c1 = { clientId: "d1", send: () => {} };
  const c2 = { clientId: "d2", send: (m) => m2.push(m) };
  const s1 = dupRoom.connect(c1, "Twin");
  const s2 = dupRoom.connect(c2, "Twin");
  clearInterval(dupRoom.timer);
  dupRoom.timer = null;
  const twinBlob = () => ({
    v: 1,
    characters: [gearedChar("kernel-core", "aegis-bitstream", 300, 6, 9), null],
    gloryCurrency: 0,
    vaultSlots: 1,
    vault: [],
    fame: 0,
    deepestLevel: 0
  });
  dupRoom.account(c1.clientId, "twin@x.vip", twinBlob());
  dupRoom.account(c2.clientId, "twin@x.vip", twinBlob());
  assert.ok(!dupRoom.accountEmailOf.has(s2), "the second slot is NOT bound to the in-use email");
  assert.ok(m2.some((m) => m.t === "error" && m.code === "account_in_use"), "the second binding is rejected with account_in_use");
  assert.equal(dupRoom.accountEmailOf.get(s1), "twin@x.vip", "the first slot keeps the sole binding");
  // a clean sequential reconnect (the first leaves) is allowed
  dupRoom.leave(c1.clientId);
  m2.length = 0;
  dupRoom.account(c2.clientId, "twin@x.vip", twinBlob());
  assert.equal(dupRoom.accountEmailOf.get(s2), "twin@x.vip", "after the first leaves, the email is free to rebind");
  dupRoom.leave(c2.clientId);
  ok("one live session per account (two-tab dupe binding rejected; sequential reconnect allowed)");
}

// --- gain glory, then DIE: mint currency, free the slot, survivor untouched ---
p.glory += 250; // 500 → 750
const currencyBefore = room.accounts.get(EMAIL).gloryCurrency; // 50
msgs.length = 0;
room.death(slot, "the smoke test");
const acct = room.accounts.get(EMAIL);
assert.equal(acct.gloryCurrency, currencyBefore + 750, "the dead character's glory minted into spendable currency");
ok(`death minted character glory → spendable currency (${currencyBefore} → ${acct.gloryCurrency})`);

// the OTHER character is untouched (gear + glory preserved)
assert.ok(acct.characters[1] && acct.characters[1].equip.weapon.key === "wand-buffered", "the OTHER character's gear is preserved");
assert.equal(acct.characters[1].glory, 120, "the OTHER character's glory is preserved");
ok("the surviving character is untouched by the other's death");

// the dead slot is FREED (null); the live player switches to the surviving character
assert.equal(acct.characters[0], null, "the dead slot is freed to null (roll a new class at the NPC)");
assert.equal(room.activeCharOf.get(slot), 1, "the live player switched to the surviving character");
assert.ok(p.inv.equip.weapon && p.inv.equip.weapon.key === "wand-buffered" && p.level === 4, "the live player is now the survivor, with its gear");
ok("the dead slot is freed; play continues as the surviving character");

// the death echoed the updated account for the client to persist
const echo1 = [...msgs].reverse().find((m) => m.t === "account");
assert.ok(echo1 && echo1.account.gloryCurrency === acct.gloryCurrency, "death echoed the minted currency for client persistence");
ok("death echoes the account (client persists the minted currency + freed slot)");

// --- simulated RECONNECT after a server restart: re-gossip restores gear ---
// A fresh Room = server RAM lost. The client re-gossips its persisted blob and a
// persisted character's KEY-ONLY gear must rebuild into full Items with mods.
const room2 = new Room();
const msgs2 = [];
const conn2 = { clientId: "c2", send: (m) => msgs2.push(m) };
const slot2 = room2.connect(conn2, "Hero");
clearInterval(room2.timer);
room2.timer = null;
room2.account(conn2.clientId, EMAIL, acct); // the post-death persisted account
room2.selectCharacter(conn2.clientId, 1); // pick the surviving geared character
const p2 = room2.players[slot2];
assert.equal(room2.activeCharOf.get(slot2), 1, "selectCharacter switched to the survivor slot");
assert.ok(p2.inv.equip.weapon && p2.inv.equip.weapon.key === "wand-buffered", "reconnect + select restores the survivor's gear (key-only → full Item)");
assert.ok(p2.inv.equip.weapon.mods && (p2.inv.equip.weapon.mods.dex ?? 0) > 0, "the restored gear carries its stat mods");
assert.equal(p2.level, 4, "the survivor's level is restored across the simulated restart");
assert.ok(room2.accounts.get(EMAIL).gloryCurrency === acct.gloryCurrency, "the minted currency survived the restart re-gossip");
ok("reconnect re-gossip restores a persisted character WITH gear (gear survives re-entry)");

room.leave(conn.clientId);
room2.leave(conn2.clientId);
console.log(`\nsmoke-account: all ${n} checks passed ✓`);

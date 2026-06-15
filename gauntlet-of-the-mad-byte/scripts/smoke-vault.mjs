/**
 * Gauntlet of the Mad Byte — headless VAULT smoke (durable, account-backed).
 *
 * The vault now lives INSIDE the durable per-game account blob (arcade-api,
 * blueprint 07) — not localStorage. This proves the contract: deposit gear → it
 * SURVIVES perma-death (account-scoped, not character-scoped) → withdraw restores
 * the item WITH its stat mods (rebuilt from ITEM_DEFS by key) → glory currency
 * buys vault slots on a cost curve (refused when too poor) → bogus item keys are
 * rejected on the gossiped blob → moves are gated on standing at the Nexus vault.
 * No server disk + no localStorage — the vault rides the account echo the client
 * persists to arcade-api.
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
const items = require(path.join(root, "dist-server/src/sim/items.js"));

let n = 0;
const ok = (m) => {
  n += 1;
  console.log(`  ✓ ${m}`);
};

const EMAIL = "vaulter@terrabyte.vip";
function acctBlob(vaultSlots, gloryCurrency, vault) {
  return { v: 1, characters: [A.freshChar("wizard", 1), null], gloryCurrency, vaultSlots, vault: vault ?? [], fame: 0, deepestLevel: 0 };
}

const room = new Room();
const conn = { clientId: "c1", send: () => {} };
const slot = room.connect(conn, "Vaulter");
clearInterval(room.timer);
room.timer = null;
room.account(conn.clientId, EMAIL, acctBlob(4, 500, []));
const p = room.players[slot];
const acct = room.accounts.get(EMAIL);
assert.equal(acct.vault.length, 4, "vault sized to the account's vaultSlots");
ok("account gossip created a durable vault inside the save blob");

// stand at the Nexus vault + deposit a known white item
p.zone = "nexus";
p.pos = { x: C.NEXUS_VAULT.x, y: C.NEXUS_VAULT.y };
p.inv.backpack[0] = items.makeItem("kernel-core", 9001);
room.moveItem(conn.clientId, { kind: "backpack", index: 0 }, { kind: "vault", index: 0 });
assert.ok(acct.vault[0] && acct.vault[0].key === "kernel-core", "item deposited into the durable vault (stored key-only)");
assert.equal(p.inv.backpack[0], null, "item left the backpack");
ok("deposited gear into the durable account vault");

// PERMA-DEATH must not touch the vault (only the character slot is freed/reset)
room.death(slot, "the smoke test");
assert.ok(room.accounts.get(EMAIL).vault[0]?.key === "kernel-core", "VAULT SURVIVED perma-death (account-scoped)");
assert.equal(p.level, 1, "respawned as a fresh character");
ok("vault survives perma-death (it lives in the account, not the character)");

// withdraw restores the item WITH its mods (rebuilt from the key)
p.pos = { x: C.NEXUS_VAULT.x, y: C.NEXUS_VAULT.y };
room.moveItem(conn.clientId, { kind: "vault", index: 0 }, { kind: "backpack", index: 0 });
const back = p.inv.backpack[0];
assert.ok(back && back.key === "kernel-core", "item withdrawn back into the backpack");
assert.equal(back.mods.extraShots, 1, "withdrawn item kept its stat mods (rebuilt from key)");
assert.equal(room.accounts.get(EMAIL).vault[0], null, "vault slot cleared after withdraw");
ok("withdrew the item with its stat mods intact");

// buy a vault slot: debits glory currency, grows the vault
const before = room.accounts.get(EMAIL).gloryCurrency;
const slots0 = room.accounts.get(EMAIL).vault.length;
const cost = A.vaultSlotCost(slots0);
room.buyVaultSlot(conn.clientId);
assert.equal(room.accounts.get(EMAIL).vault.length, slots0 + 1, "vault grew by one slot");
assert.equal(room.accounts.get(EMAIL).gloryCurrency, before - cost, "glory currency debited the slot cost");
ok(`bought a vault slot (${slots0} → ${slots0 + 1}, spent ${cost} glory)`);

// too poor → no purchase, no overspend
room.accounts.get(EMAIL).gloryCurrency = 0;
const slotsNow = room.accounts.get(EMAIL).vault.length;
room.buyVaultSlot(conn.clientId);
assert.equal(room.accounts.get(EMAIL).vault.length, slotsNow, "no slot bought when too poor");
assert.equal(room.accounts.get(EMAIL).gloryCurrency, 0, "currency not driven negative");
ok("buying a vault slot is refused without enough glory currency");

// bogus item keys rejected on the gossiped vault (server re-validation)
const room2 = new Room();
const c2 = { clientId: "c2", send: () => {} };
room2.connect(c2, "V2");
clearInterval(room2.timer);
room2.timer = null;
room2.account(c2.clientId, "junk@x.vip", acctBlob(4, 0, [{ key: "NOT_A_REAL_KEY" }, { key: "kernel-core" }, null, null]));
const j = room2.accounts.get("junk@x.vip");
assert.equal(j.vault[0], null, "bogus vault item key dropped on hydrate");
assert.ok(j.vault[1] && j.vault[1].key === "kernel-core", "valid vault item key kept");
ok("server re-validates the gossiped vault (bad keys dropped)");

// range gating: away from the vault, deposits are no-ops
p.pos = { x: 200, y: 200 };
p.inv.backpack[1] = items.makeItem("robe-parity", 9002);
room.moveItem(conn.clientId, { kind: "backpack", index: 1 }, { kind: "vault", index: 2 });
assert.ok(p.inv.backpack[1] && p.inv.backpack[1].key === "robe-parity", "deposit blocked away from the vault");
ok("vault moves gated on standing at the Nexus vault");

room.leave(conn.clientId);
room2.leave(c2.clientId);
console.log(`\nsmoke-vault: all ${n} checks passed ✓`);

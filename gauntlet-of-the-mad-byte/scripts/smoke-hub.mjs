/**
 * Gauntlet of the Mad Byte — headless dungeon-HUB smoke (glory-gated entry).
 *
 * Boots the authoritative Room and drives the hub deterministically: walk
 * nexus → hub → a dungeon portal you can AFFORD debits exactly its gloryCost,
 * opens a FRESH instance, and drops you into room 0; a portal you CAN'T afford
 * refuses (tooPoor event, no debit, no zone change, no instance); the return
 * portal walks you back to the Nexus. Currency is server-authoritative (the
 * buyVaultSlot pattern), so the debit can't be spoofed.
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
const D = require(path.join(root, "dist-server/src/sim/dungeons.js"));

let n = 0;
const ok = (m) => {
  n += 1;
  console.log(`  ✓ ${m}`);
};

const EMAIL = "diver@terrabyte.vip";
const room = new Room();
const msgs = [];
const conn = { clientId: "c1", send: (m) => msgs.push(m) };
const slot = room.connect(conn, "Diver");
clearInterval(room.timer);
room.timer = null;
room.account(conn.clientId, EMAIL, { v: 1, characters: [A.freshChar("wizard", 1), null], gloryCurrency: 30000, vaultSlots: 4, vault: [], fame: 0, deepestLevel: 0 });
const p = room.players[slot];
const acct = room.accounts.get(EMAIL);
ok("account bound with 30000 glory currency");

// nexus → hub (walk the hub portal)
p.zone = "nexus";
p.pos = { x: C.NEXUS_HUB_PORTAL.x, y: C.NEXUS_HUB_PORTAL.y };
room.step();
assert.equal(p.zone, "hub", "walking the nexus hub portal enters the hub");
ok("nexus → dungeon hub");

// affordable dungeon portal → exact debit + fresh instance + into room 0
const layout = D.hubPortalLayout(C.ZONE_SIZE.hub);
const breach = layout.find((q) => q.defKey === "breach");
const cost = D.dungeonGloryCost(D.DUNGEON_DEFS["breach"]); // honors the testing discount
const before = acct.gloryCurrency;
const instCountBefore = room.dungeons.size;
p.pos = { x: breach.x, y: breach.y };
room.step();
assert.equal(acct.gloryCurrency, before - cost, `glory debited exactly the dungeon cost (${cost})`);
assert.equal(room.dungeons.size, instCountBefore + 1, "a fresh dungeon instance was created");
const inst = [...room.dungeons.values()].at(-1);
assert.equal(p.zone, inst.zoneId, "dropped into the new continuous dungeon zone");
ok(`affordable portal: debited ${cost}, opened instance, entered the dungeon`);

// broke → refused (tooPoor, no debit, no zone change, no new instance)
p.zone = "hub";
p.pos = { x: C.ZONE_SPAWN.hub.x, y: C.ZONE_SPAWN.hub.y };
acct.gloryCurrency = 0; // below any dungeon cost (≥ 1 even with the testing discount)
const finale = layout.find((q) => q.defKey === "shatters");
const gloryBefore = acct.gloryCurrency;
const instBefore = room.dungeons.size;
msgs.length = 0;
p.pos = { x: finale.x, y: finale.y };
room.step();
assert.equal(p.zone, "hub", "broke player stays in the hub");
assert.equal(acct.gloryCurrency, gloryBefore, "no glory debited when too poor");
assert.equal(room.dungeons.size, instBefore, "no instance created when too poor");
assert.ok(msgs.some((m) => m.t === "event" && m.kind === "tooPoor"), "tooPoor nudge sent");
ok("unaffordable portal refused (tooPoor, no debit, no instance)");

// hub → nexus (return portal)
p.pos = { x: C.HUB_RETURN_PORTAL.x, y: C.HUB_RETURN_PORTAL.y };
room.step();
assert.equal(p.zone, "nexus", "return portal walks back to the Nexus");
ok("hub → nexus return portal");

room.leave(conn.clientId);
console.log(`\nsmoke-hub: all ${n} checks passed ✓`);

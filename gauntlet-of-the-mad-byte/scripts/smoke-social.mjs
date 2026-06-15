/**
 * Gauntlet of the Mad Byte — headless SOCIAL smoke (P8).
 *
 * Proves the teleport-to-player + whisper + Hall-of-Fame layer: teleport moves
 * you onto a same-zone ally, is refused across zones, and is cooldown-gated;
 * whisper routes a sanitized line to exactly one slot (and echoes a "sent" to the
 * sender), stripping control/non-ASCII chars, collapsing whitespace, and capping
 * length; the live HoF ranks connected players by glory and drops the dead.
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

let n = 0;
const ok = (m) => {
  n += 1;
  console.log(`  ✓ ${m}`);
};
const hypot = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const ev = (msgs, kind) => msgs.find((m) => m.t === "event" && m.kind === kind);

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
room.account("a", "alice@x.vip", blob([A.freshChar("wizard", 1), null]));
room.account("b", "bob@x.vip", blob([A.freshChar("wizard", 1), null]));
const pA = room.players[slotA];
const pB = room.players[slotB];

// connect pushed an initial HoF to each player
assert.ok(msgsA.some((m) => m.t === "hof"), "a new connection receives the current HoF");
ok("connecting pushes the live Hall-of-Fame to the client");

// 1) teleport to a same-zone ally lands you next to them
pA.zone = "realm";
pA.pos = { x: 100, y: 100 };
pB.zone = "realm";
pB.pos = { x: 2000, y: 1500 };
msgsA.length = 0;
room.teleport("a", slotB);
assert.ok(hypot(pA.pos, pB.pos) < 60, `teleport placed Alice next to Bob (dist ${hypot(pA.pos, pB.pos).toFixed(1)})`);
assert.ok(ev(msgsA, "teleported"), "the teleporter is told it worked");
ok("teleport to a same-zone ally lands you beside them");

// 2) teleport across zones is refused (and you don't move)
pB.zone = "nexus";
pB.pos = { x: 700, y: 760 };
room.lastTeleportAt.delete(slotA); // isolate the zone check from the cooldown
const beforeX = pA.pos.x;
const beforeY = pA.pos.y;
msgsA.length = 0;
room.teleport("a", slotB);
assert.ok(pA.pos.x === beforeX && pA.pos.y === beforeY, "a cross-zone teleport does not move you");
assert.ok(ev(msgsA, "teleportFail"), "a cross-zone teleport reports a failure");
ok("teleport across zones is refused");

// 3) teleport is cooldown-gated
pB.zone = "realm";
pB.pos = { x: 2000, y: 1500 };
room.lastTeleportAt.delete(slotA);
room.teleport("a", slotB); // success -> arms the cooldown
const afterX = pA.pos.x;
const afterY = pA.pos.y;
msgsA.length = 0;
room.teleport("a", slotB); // immediately again -> blocked
assert.ok(ev(msgsA, "teleportCooldown"), "a second immediate teleport is refused on cooldown");
assert.ok(pA.pos.x === afterX && pA.pos.y === afterY, "the cooldown-blocked teleport did not move you");
ok("teleport is cooldown-gated");

// 4) whisper routes a sanitized line to one slot (strips control + non-ASCII, collapses ws)
msgsA.length = 0;
msgsB.length = 0;
room.whisper("a", slotB, "hello\x07 bob \t  extra");
const wb = ev(msgsB, "whisper");
assert.ok(wb && wb.data.from === "Alice", "Bob received the whisper, attributed to Alice");
assert.equal(wb.data.text, "hello bob extra", "non-printable chars stripped + whitespace collapsed");
const sent = ev(msgsA, "whisperSent");
assert.ok(sent && sent.data.to === "Bob", "Alice got a 'sent' echo naming Bob");
ok("whisper routes a sanitized line to one slot (+ a sent echo)");

// 4b) an overlong whisper is capped to WHISPER_MAX_LEN
msgsB.length = 0;
room.whisper("a", slotB, "x".repeat(500));
const capped = ev(msgsB, "whisper");
assert.ok(capped && capped.data.text.length === C.WHISPER_MAX_LEN, `an overlong whisper is capped to ${C.WHISPER_MAX_LEN} (got ${capped?.data.text.length})`);
ok("overlong whispers are capped to the max length");

// 5) whisper to yourself / an all-garbage message is refused
msgsA.length = 0;
room.whisper("a", slotA, "talking to myself");
assert.ok(!ev(msgsA, "whisper") && !ev(msgsA, "whisperSent"), "a self-whisper is dropped");
msgsB.length = 0;
room.whisper("a", slotB, "\x01\x02\x7f"); // only non-printable -> empty after sanitize
assert.ok(!ev(msgsB, "whisper"), "an all-garbage whisper is dropped (nothing delivered)");
ok("self-whispers and all-garbage whispers are refused");

// 6) the live HoF ranks connected players by glory and excludes the dead
pA.glory = 500;
pB.glory = 1200;
const hof = room.computeHof();
assert.equal(hof.length, 2, "both living players are in the HoF");
assert.ok(hof[0].slot === slotB && hof[0].glory === 1200, "the higher-glory player ranks first");
assert.ok(hof[1].slot === slotA, "the lower-glory player ranks second");
room.hofJson = ""; // force a change so the broadcast fires
msgsA.length = 0;
msgsB.length = 0;
room.broadcastHofIfChanged();
assert.ok(msgsA.some((m) => m.t === "hof") && msgsB.some((m) => m.t === "hof"), "a changed HoF is broadcast to everyone");
pA.alive = false;
const hof2 = room.computeHof();
assert.ok(hof2.length === 1 && hof2[0].slot === slotB, "a dead character drops out of the live HoF");
pA.alive = true;
ok("the live HoF ranks by glory and drops the dead");

room.leave("a");
room.leave("b");
console.log(`\nsmoke-social: all ${n} checks passed ✓`);

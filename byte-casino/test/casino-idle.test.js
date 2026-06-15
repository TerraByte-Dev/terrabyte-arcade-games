import { test } from "node:test";
import assert from "node:assert/strict";

import { Casino, IDLE_CLOSE_MS } from "../lib/casino.js";

const noop = () => {};

// The TABLE LIFECYCLE change: empty ephemeral tables no longer vanish the instant
// they empty — a casino should let you leave an Uno/Craps room open and wander back.
// They auto-close ONLY after IDLE_CLOSE_MS of no activity, swept on the existing
// low-freq (~30s, tickCount % 120) tick cadence. Seed/persistent tables never sweep.
//
// The sweep cadence fires every 120 ticks, so each test advances virtual time via the
// injected now() and runs 120 ticks to trigger one sweep pass.
const SWEEP_TICKS = 120;
const runSweepTick = (c) => {
  for (let i = 0; i < SWEEP_TICKS; i++) c.tick();
};

test("idle sweep: an empty ephemeral table SURVIVES a sweep tick when activity is recent", () => {
  let t = 1_000_000_000_000;
  const c = new Casino({ seed: false, now: () => t });
  c.hello("c1", noop, { email: "a@x", chips: 1000 });
  const r = c.createTable("c1", { name: "Stay Open" });
  assert.equal(r.ok, true);
  const id = c.byConn.get("c1").tableId;

  // leave → the room is now empty, but the leave itself just stamped activity
  c.leaveTable("c1");
  assert.equal(c.tables.has(id), true, "persists immediately after going empty");

  // advance LESS than the idle window, then run a sweep-cadence tick → must stay open
  t += IDLE_CLOSE_MS - 1000;
  runSweepTick(c);
  assert.equal(c.tables.has(id), true, "still open — last activity is within IDLE_CLOSE_MS");
});

test("idle sweep: the same empty ephemeral table IS reaped once now() passes IDLE_CLOSE_MS", () => {
  let t = 1_000_000_000_000;
  const c = new Casino({ seed: false, now: () => t });
  c.hello("c1", noop, { email: "a@x", chips: 1000 });
  c.createTable("c1", { name: "Will Close" });
  const id = c.byConn.get("c1").tableId;
  c.leaveTable("c1"); // empty + stamps the last activity

  // push past the idle window, then a sweep-cadence tick must close it
  t += IDLE_CLOSE_MS + 1;
  runSweepTick(c);
  assert.equal(c.tables.has(id), false, "auto-closed after IDLE_CLOSE_MS of no activity");
});

test("idle sweep: a seed (non-ephemeral) table is NEVER reaped, even empty + long idle", () => {
  let t = 1_000_000_000_000;
  const c = new Casino({ seed: false, now: () => t });
  // a seeded-style persistent table (addTable defaults ephemeral:false) with nobody in it
  c.addTable({ id: "house", name: "The House" });
  const tb = c.tables.get("house");
  assert.equal(tb.ephemeral, false);
  assert.equal(tb.members.size, 0); // empty from the start

  t += IDLE_CLOSE_MS * 10; // wildly past the idle window
  runSweepTick(c);
  assert.equal(c.tables.has("house"), true, "persistent tables are never swept");
});

test("idle sweep: a table with a CONNECTED member is never reaped, even when idle", () => {
  let t = 1_000_000_000_000;
  const c = new Casino({ seed: false, now: () => t });
  c.hello("c1", noop, { email: "a@x", chips: 1000 });
  c.createTable("c1", { name: "Occupied" });
  const id = c.byConn.get("c1").tableId;
  const tb = c.tables.get(id);
  assert.ok(tb.members.has(c.byConn.get("c1")), "the creator is seated");

  // sit idle WAY past the window but stay connected at the table → must NOT close
  t += IDLE_CLOSE_MS * 5;
  runSweepTick(c);
  assert.equal(c.tables.has(id), true, "an occupied table is never swept (members present)");
});

test("idle sweep: a returning player still finds a just-empty room (reconnect-grace persists)", () => {
  // The whole point of the lifecycle change: a room that just went empty must persist
  // so a player who wanders away and comes back finds it exactly where they left it.
  let t = 1_000_000_000_000;
  const c = new Casino({ seed: false, now: () => t });
  c.hello("c1", noop, { email: "a@x", chips: 1000 });
  c.createTable("c1", { name: "Come Back" });
  const id = c.byConn.get("c1").tableId;
  c.leaveTable("c1"); // wander off to the lobby

  // a sweep tick well within the window can't take the room
  t += 60_000; // 1 min
  runSweepTick(c);
  assert.equal(c.tables.has(id), true);

  // …and the player can re-join the very same room
  const jr = c.joinTable("c1", id);
  assert.equal(jr.ok, true);
  assert.equal(c.byConn.get("c1").tableId, id, "resumed at the same room");
});

// Manual close (right-click an open table in the lobby): same gate as the idle sweep,
// but on demand — so you can clear a lingering empty room now instead of waiting 30 min.
test("manual close: an EMPTY ephemeral table closes immediately (no idle wait)", () => {
  const c = new Casino({ seed: false, now: () => 1_000_000_000_000 });
  c.hello("c1", noop, { email: "a@x", chips: 1000 });
  c.createTable("c1", { name: "Close Me" });
  const id = c.byConn.get("c1").tableId;
  c.leaveTable("c1"); // creator goes back to the lobby → room is empty
  assert.equal(c.tables.has(id), true, "persists while empty");

  const r = c.closeTable("c1", id); // right-click → close, no IDLE_CLOSE_MS wait
  assert.equal(r.ok, true);
  assert.equal(r.closed, id);
  assert.equal(c.tables.has(id), false, "gone immediately on manual close");
});

test("manual close: an OCCUPIED table is NOT closed (a player is present)", () => {
  const c = new Casino({ seed: false, now: () => 1_000_000_000_000 });
  c.hello("c1", noop, { email: "a@x", chips: 1000 }); // creator stays seated
  c.createTable("c1", { name: "In Use" });
  const id = c.byConn.get("c1").tableId;
  c.hello("c2", noop, { email: "b@x", chips: 1000 }); // a lobby onlooker tries to close it
  const r = c.closeTable("c2", id);
  assert.equal(r.error, "occupied");
  assert.equal(c.tables.has(id), true, "occupied table stays put");
});

test("manual close: a seed (non-ephemeral) table cannot be closed", () => {
  const c = new Casino({ seed: false });
  c.addTable({ id: "house", name: "The House" }); // ephemeral:false
  c.hello("c1", noop, { email: "a@x", chips: 1000 });
  const r = c.closeTable("c1", "house");
  assert.equal(r.error, "cannot_close");
  assert.equal(c.tables.has("house"), true);
});

test("manual close: closing a missing table is a harmless no-op", () => {
  const c = new Casino({ seed: false });
  c.hello("c1", noop, { email: "a@x", chips: 1000 });
  assert.equal(c.closeTable("c1", "nope").ok, true);
});

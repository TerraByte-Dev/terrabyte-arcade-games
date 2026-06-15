/**
 * Gauntlet of the Mad Byte — headless CONTINUOUS-MAP dungeon smoke.
 *
 * Boots the authoritative Room and drives the rebuilt dungeon model: open a dungeon
 * (realm rift) → it is ONE continuous tiled zone (rooms + corridors carved from solid
 * rock), NOT a graph of square rooms → the roster scatters on reachable floor + a boss
 * sits in its carved arena → walk the rift in → the per-snap descriptor (dungeonSeed +
 * exit) re-derives the IDENTICAL whole-map grid the server built (the invisible-wall
 * desync guard) → kill the boss (loot + bossDown + glory) → the EXIT portal returns to
 * the realm → empty-instance teardown deletes the single zone + clears the rift.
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
const D = require(path.join(root, "dist-server/src/sim/dungeons.js"));
const DM = require(path.join(root, "dist-server/src/sim/dungeon-map.js"));
const M = require(path.join(root, "dist-server/src/sim/maze.js"));

let n = 0;
const ok = (m) => {
  n += 1;
  console.log(`  ✓ ${m}`);
};

const room = new Room();
const msgs = [];
const conn = { clientId: "c1", send: (m) => msgs.push(m) };
const slot = room.connect(conn, "Tester");
assert.equal(slot, 0, "first client gets slot 0");
clearInterval(room.timer);
room.timer = null;
ok("connected + welcomed (timer detached for deterministic stepping)");

// put the player in the realm and open a continuous dungeon rift next to them
const p = room.players[slot];
p.zone = "realm";
p.pos = { x: 1800, y: 1300 };
const opened = room.openRealmRift("breach", { x: p.pos.x + 50, y: p.pos.y }, 1);
assert.ok(opened, "openRealmRift built a continuous dungeon + anchored the rift");

assert.equal(room.dungeons.size, 1, "exactly one live dungeon instance");
const [seq, inst] = [...room.dungeons.entries()][0];
const zoneId = inst.zoneId;
assert.equal(zoneId, `dungeon:${seq}`, "the instance is ONE zone (not a room graph)");
assert.ok(room.rift && room.rift.dungeonId === zoneId, "rift points at the dungeon zone");

const z = room.sim.zones.get(zoneId);
assert.equal(z.kind, "dungeon");
assert.ok(z.walls && z.walls.cells.length > 0, "the zone carries one whole-map wall grid");
assert.ok(z.element, "the zone carries an element theme");
assert.ok(z.exitPortal && z.exitPortal.r > 0, "an EXIT portal was placed");
assert.ok(z.monsters.length > 0, "the roster spawned");
const boss = z.monsters.find((m) => m.boss);
assert.ok(boss, "a boss spawned in its arena");
assert.ok(z.monsters.every((m) => !M.isWall(z.walls, m.pos.x, m.pos.y)), "every monster (incl. boss) is on FLOOR, not inside a wall");
ok(`generated "${D.DUNGEON_DEFS["breach"].name}": 1 continuous zone, ${z.monsters.length} monsters all on floor, boss in arena`);

// boss + exit are clear of walls (a portal/boss never lands in solid rock)
assert.ok(!M.isWall(z.walls, z.exitPortal.x, z.exitPortal.y), "exit portal is on floor");

// walk onto the rift → enter the continuous zone
p.pos = { x: room.rift.x, y: room.rift.y };
room.step();
assert.equal(p.zone, zoneId, "walking the rift entered the continuous dungeon zone");

// snapshot: zoneKind dungeon + the continuous-map descriptor (dungeonSeed + exit), and
// the client re-derives the IDENTICAL whole-map grid the server holds (zero drift).
msgs.length = 0;
room.step();
room.step();
const snap = [...msgs].reverse().find((m) => m.t === "snap");
assert.ok(snap && snap.zoneKind === "dungeon", "got a dungeon snapshot");
assert.equal(snap.zoneDef, "breach", "snap carries the dungeon def key");
assert.equal(snap.dungeonSeed, z.mapSeed, "snap carries the map seed (the whole descriptor)");
assert.ok(snap.exit && snap.exit.r > 0, "snap carries the EXIT portal");
assert.deepEqual(snap.zoneSize, z.size, "snap carries the full map size");
const reMap = DM.generateDungeonMap(D.dungeonMapOpts(D.DUNGEON_DEFS["breach"]), snap.dungeonSeed);
assert.equal(reMap.walls.cells.length, z.walls.cells.length, "re-derived grid matches the server's dimensions");
let drift = 0;
for (let i = 0; i < reMap.walls.cells.length; i += 1) if (reMap.walls.cells[i] !== z.walls.cells[i]) drift += 1;
assert.equal(drift, 0, "client re-derived continuous map is BYTE-IDENTICAL to the server's (no invisible-wall desync)");
assert.ok(snap.boss && snap.boss.maxHp > 0, "boss bar present (boss always streamed)");
ok("entered the zone; descriptor (dungeonSeed+exit) re-derives the SAME map, 0 drift");

// kill the boss → guaranteed loot + bossDown + glory
boss.dmgBy[slot] = boss.maxHp;
msgs.length = 0;
room.killMonster(boss, zoneId, slot);
assert.equal(boss.alive, false, "boss is dead");
assert.ok(z.loot.length >= 1, "boss dropped at least one soulbound bag");
assert.ok(msgs.some((m) => m.t === "event" && m.kind === "bossDown"), "bossDown event broadcast");
assert.ok(p.glory > 0, "killer banked glory");
ok(`boss felled: ${z.loot.length} bag(s), glory=${Math.round(p.glory)}`);

// boss-kill EXIT portal (#18): spawns AT the boss, offset clear of the loot bags, on floor
assert.ok(z.bossExitPortal && z.bossExitPortal.r > 0, "a boss-kill exit portal was spawned");
const bx = z.bossExitPortal;
const bossDist = Math.hypot(bx.x - boss.pos.x, bx.y - boss.pos.y);
assert.ok(bossDist >= 85, `boss exit is offset from the boss/loot scatter (${Math.round(bossDist)}px)`);
assert.ok(!M.isWall(z.walls, bx.x, bx.y), "boss exit is on FLOOR, not buried in a wall");
const bags = z.loot.filter((b) => b && b.pos);
const minBagDist = bags.length ? Math.min(...bags.map((b) => Math.hypot(bx.x - b.pos.x, bx.y - b.pos.y))) : Infinity;
assert.ok(minBagDist >= 40, `boss exit does not sit over a loot bag (nearest ${Math.round(minBagDist)}px)`);
assert.ok(z.exitPortal && z.exitPortal.r > 0, "the start-room exit still exists (retreat valve kept)");
ok(`boss-kill exit: ${Math.round(bossDist)}px off boss, ${Math.round(minBagDist)}px off nearest bag, on floor`);

// EXIT portal → realm (arms after you step off the spawn, then fires on the exit)
p.pos = { x: boss.pos.x, y: boss.pos.y }; // far from the exit → arms it
room.step();
p.pos = { x: z.exitPortal.x, y: z.exitPortal.y };
room.step();
assert.equal(p.zone, "realm", "the EXIT portal returned the player to the realm");
ok("EXIT portal returns to the realm (after arming off the spawn)");

// empty instance → teardown deletes the single zone + clears the rift
room.maintainDungeons(); // empty now → arms the ~12s teardown countdown
room.sim.elapsed += 30000;
msgs.length = 0;
room.maintainDungeons();
assert.ok(!room.sim.zones.has(zoneId), "the dungeon zone was torn down");
assert.ok(!room.dungeons.has(seq), "instance removed from the dungeons map");
assert.equal(room.rift, null, "rift cleared on teardown");
assert.ok(msgs.some((m) => m.t === "event" && m.kind === "dungeonExpired"), "dungeonExpired broadcast");
ok("empty dungeon torn down; the zone + rift cleared");

assert.ok(room.sim.zones.has("nexus") && room.sim.zones.has("realm"), "permanent zones intact");
ok("nexus + realm permanent zones intact");

room.leave(conn.clientId);
console.log(`\nsmoke-dungeon: all ${n} checks passed ✓`);

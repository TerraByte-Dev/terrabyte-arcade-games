/**
 * Gauntlet of the Mad Byte — headless ELEMENT HAZARD-TILE smoke (P5).
 *
 * Proves the hazard floor: a player standing on a HAZARD cell takes the zone element's
 * status (+ chip damage for lava/toxic) on cadence and stays in-combat; HAZARD tiles are
 * WALKABLE (collision/reachability unchanged); and the entrance + boss arena are NEVER
 * hazardous (so you can always stage safely).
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
const Cm = require(path.join(root, "dist-server/src/sim/combat.js"));

let n = 0;
const ok = (m) => {
  n += 1;
  console.log(`  ✓ ${m}`);
};

function firstHazard(g) {
  for (let i = 0; i < g.cells.length; i += 1) if (g.cells[i] === DM.TILE.HAZARD) {
    const cx = i % g.cols;
    const cy = (i - cx) / g.cols;
    return { x: (cx + 0.5) * g.tile, y: (cy + 0.5) * g.tile };
  }
  return null;
}

// open a dungeon, drop the player on a hazard cell, and step the room
function hazardRun(defKey) {
  const room = new Room();
  const conn = { clientId: "c1", send: () => {} };
  const slot = room.connect(conn, "Tester");
  clearInterval(room.timer);
  room.timer = null;
  const inst = room.openDungeon(defKey, 1);
  const z = room.sim.zones.get(inst.zoneId);
  const hz = firstHazard(z.walls);
  return { room, slot, z, hz, zoneId: inst.zoneId };
}

// 1) LAVA (foundry): bleed + chip damage + in-combat
{
  const { room, slot, z, hz, zoneId } = hazardRun("foundry");
  assert.ok(hz, "the lava dungeon generated at least one HAZARD cell");
  assert.equal(z.element, "lava", "foundry zone element is lava");
  const p = room.players[slot];
  p.alive = true;
  p.hp = 400;
  p.maxHp = 400;
  p.zone = zoneId;
  p.pos = { x: hz.x, y: hz.y };
  const before = p.hp;
  room.step(); // first hazard tick fires immediately
  assert.ok(p.hp < before, "standing on lava deals chip damage");
  assert.ok(p.cond.bleedUntil > room.sim.elapsed, "lava applies bleed");
  assert.equal(Cm.inCombat(p, room.sim.elapsed), true, "hazard damage keeps you in combat");
  room.leave("c1");
  ok("lava hazard: chip damage + bleed + in-combat");
}

// 2) TOXIC (leak): sick + chip damage
{
  const { room, slot, z, hz, zoneId } = hazardRun("leak");
  assert.equal(z.element, "toxic", "leak zone element is toxic");
  const p = room.players[slot];
  p.alive = true;
  p.hp = 400;
  p.maxHp = 400;
  p.zone = zoneId;
  p.pos = { x: hz.x, y: hz.y };
  const before = p.hp;
  room.step();
  assert.ok(p.cond.sickUntil > room.sim.elapsed, "toxic applies sick");
  assert.ok(p.hp < before, "toxic deals chip damage");
  room.leave("c1");
  ok("toxic hazard: sick + chip damage (no out-healing)");
}

// 3) HAZARD is walkable + reachable; 4) entrance + boss arena are hazard-free
{
  const { room, z, zoneId } = hazardRun("foundry");
  const g = z.walls;
  const hz = firstHazard(g);
  assert.equal(M.isWall(g, hz.x, hz.y), false, "a HAZARD cell is walkable (not solid)");
  const reach = M.reachableFrom(g, z.spawn.x, z.spawn.y);
  const cx = Math.floor(hz.x / g.tile);
  const cy = Math.floor(hz.y / g.tile);
  assert.equal(reach[cy * g.cols + cx], 1, "a HAZARD cell is reachable from spawn");
  // re-derive the map metadata to check start/boss room rects
  const map = DM.generateDungeonMap(D.dungeonMapOpts(D.DUNGEON_DEFS["foundry"]), z.mapSeed);
  for (const r of map.rooms) {
    if (r.kind !== "start" && r.kind !== "boss") continue;
    let hazardInRoom = 0;
    for (let yy = r.cy; yy < r.cy + r.ch; yy += 1) for (let xx = r.cx; xx < r.cx + r.cw; xx += 1) if (g.cells[yy * g.cols + xx] === DM.TILE.HAZARD) hazardInRoom += 1;
    assert.equal(hazardInRoom, 0, `the ${r.kind} room has NO hazard cells (safe staging)`);
  }
  void zoneId;
  ok("hazard tiles walkable + reachable; entrance + boss arena are hazard-free");
}

console.log(`\nsmoke-hazard: all ${n} checks passed ✓`);

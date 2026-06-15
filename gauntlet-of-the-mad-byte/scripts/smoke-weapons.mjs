/**
 * Gauntlet of the Mad Byte — WEAPON IDENTITY smoke (#23: pierce / wall-bounce / arcs).
 *
 * Player shots live OUTSIDE the danmaku VM (a separate playerFire path), so this never
 * touches the golden replay. Proves: (1) resolveShotIdentity merges weapon-type defaults
 * with per-item overrides identically (the client predicts + the server broadcasts off the
 * same fn); (2) the pure arc-offset + axis-separated wall reflection math; (3) the server
 * enemyHit hit-cap scales by (1+pierce) so a piercing weapon's extra REAL hits aren't
 * silently dropped (the dupe-of-damage / lost-hit guard).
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
const items = require(path.join(root, "dist-server/src/sim/items.js"));
const shots = require(path.join(root, "dist-server/src/sim/shots.js"));
const monsters = require(path.join(root, "dist-server/src/sim/monsters.js"));
const combat = require(path.join(root, "dist-server/src/sim/combat.js"));

let n = 0;
const ok = (m) => {
  n += 1;
  console.log(`  ✓ ${m}`);
};

// 1) resolveShotIdentity: weapon-type defaults + per-item overrides
{
  const bow = items.resolveShotIdentity("bow-shortbow", "archer");
  assert.equal(bow.pierce, 2, "bow type pierces 2 by default");
  assert.equal(bow.bounce, 0, "bow doesn't bounce");
  const staff = items.resolveShotIdentity("staff-sharded", "wizard");
  assert.equal(staff.bounce, 1, "staff type ricochets 1 by default");
  const sword = items.resolveShotIdentity("sword-rusty", "knight");
  assert.equal(sword.arc, "sine", "sword type weaves (sine arc)");
  assert.ok(sword.arcAmp > 0 && sword.arcFreq > 0, "sword arc carries amp + freq");
  const wand = items.resolveShotIdentity("wand-basic", "wizard");
  assert.ok(wand.pierce === 0 && wand.bounce === 0 && !wand.arc, "plain wand is a straight shot");
  // per-item legendary OVERRIDES beat the type default
  assert.equal(items.resolveShotIdentity("bow-longscan", "archer").pierce, 4, "legendary bow overrides pierce → 4");
  assert.equal(items.resolveShotIdentity("kernel-core", "wizard").bounce, 2, "legendary staff overrides bounce → 2");
  assert.equal(items.resolveShotIdentity("blade-defrag", "knight").arc, "boomerang", "legendary blade overrides arc → boomerang");
  // unknown/empty weapon → class default weapon, still resolves
  const dflt = items.resolveShotIdentity(undefined, "wizard");
  assert.ok(typeof dflt.pierce === "number" && typeof dflt.bounce === "number", "undefined weapon falls back to the class default");
  ok("resolveShotIdentity: type defaults + per-item overrides (client + server agree)");
}

// 2) arc offset: 0 at segment start, bounded by amp; boomerang bulges then returns
{
  assert.equal(shots.shotArcOffset("sine", 20, 0.05, 100, 0), 0, "sine offset is 0 at segStart");
  for (let d = 0; d <= 200; d += 7) {
    assert.ok(Math.abs(shots.shotArcOffset("sine", 20, 0.05, 100, d)) <= 20 + 1e-9, "sine offset never exceeds amp");
  }
  assert.equal(shots.shotArcOffset("boomerang", 30, 0, 100, 0), 0, "boomerang offset is 0 at launch");
  assert.ok(Math.abs(shots.shotArcOffset("boomerang", 30, 0, 100, 100)) < 1e-6, "boomerang offset returns to ~0 by end of range");
  assert.ok(Math.abs(shots.shotArcOffset("boomerang", 30, 0, 100, 50) - 30) < 1e-6, "boomerang bulges to amp at mid-range");
  assert.equal(shots.shotArcOffset(undefined, 20, 0.05, 100, 33), 0, "a straight shot has no offset");
  ok("arc offset: sine bounded by amp, boomerang bulges then returns, straight = 0");
}

// 3) axis-separated wall reflection (exact for the tile world)
{
  // 5×5 grid, tile 48: a solid wall COLUMN at cx=2 and wall ROW at cy=2.
  const cols = 5, rows = 5, tile = 48;
  const cells = new Uint8Array(cols * rows);
  for (let cy = 0; cy < rows; cy += 1) for (let cx = 0; cx < cols; cx += 1) if (cx === 2 || cy === 2) cells[cy * cols + cx] = 1;
  const grid = { cols, rows, tile, cells };
  // moving RIGHT from (72,72)[cx1,cy1 floor] into (108,72)[cx2 wall] → flip vx only
  const v = shots.reflectVelocity(grid, 108, 72, 72, 72, 200, 0);
  assert.equal(v.vx, -200, "vertical wall flips vx");
  assert.equal(v.vy, 0, "vertical wall leaves vy");
  // moving DOWN from (72,72) into (72,108)[cy2 wall] → flip vy only
  const h = shots.reflectVelocity(grid, 72, 108, 72, 72, 0, 200);
  assert.equal(h.vx, 0, "horizontal wall leaves vx");
  assert.equal(h.vy, -200, "horizontal wall flips vy");
  // diagonal into the corner cell (cx2,cy2) → flip both
  const c = shots.reflectVelocity(grid, 108, 108, 72, 72, 200, 200);
  assert.equal(c.vx, -200, "corner flips vx");
  assert.equal(c.vy, -200, "corner flips vy");
  ok("wall reflection: vertical flips vx, horizontal flips vy, corner flips both");
}

// 4) server enemyHit cap scales by (1+pierce) — a piercing weapon's real extra hits land
{
  const room = new Room();
  const conn = { clientId: "w1", send: () => {} };
  const slot = room.connect(conn, "Bowman");
  clearInterval(room.timer);
  room.timer = null;
  const p = room.players[slot];
  p.zone = "realm";
  p.alive = true;
  p.hp = p.maxHp = 99999;
  const realm = room.sim.zones.get("realm");

  const capHits = (weaponKey) => {
    realm.monsters.length = 0;
    const ids = [];
    for (let k = 0; k < 600; k += 1) {
      const mm = monsters.makeMonster(room.sim.nextMonsterId++, "bit", { x: 1800, y: 1300 }, room.tick, Math.random);
      mm.hp = mm.maxHp = 1e9; // never dies → isolate the cap from kills
      realm.monsters.push(mm);
      ids.push(mm.id);
    }
    p.inv.equip.weapon = weaponKey ? items.makeItem(weaponKey, room.sim.nextItemId++) : null;
    combat.recomputeStats(p);
    const cm = room.combat[slot];
    cm.hitWindowStart = room.sim.elapsed; // one fresh 1s window (elapsed isn't advanced)
    cm.hitCount = 0;
    let landed = 0;
    for (const id of ids) {
      const m = realm.monsters.find((e) => e.id === id);
      const before = m.hp;
      room.enemyHit(conn.clientId, id, "shot");
      if (m.hp < before) landed += 1;
    }
    return landed;
  };

  const wandHits = capHits("wand-basic"); // pierce 0
  const bowHits = capHits("bow-shortbow"); // pierce 2 → ~3× cap
  assert.ok(wandHits > 0 && bowHits > 0, "both weapons land some hits in a window");
  assert.ok(bowHits > wandHits * 1.6, `pierce raises the hit cap (bow ${bowHits} > wand ${wandHits}) — no silently-dropped pierce hits`);

  // funnel guard (review fix): hammering ONE target with a piercing weapon is capped at the
  // SAME per-target base rate as a wand — pierce can't be funneled onto a single boss.
  const oneTargetHits = (weaponKey) => {
    realm.monsters.length = 0;
    const mm = monsters.makeMonster(room.sim.nextMonsterId++, "bit", { x: 1800, y: 1300 }, room.tick, Math.random);
    mm.hp = mm.maxHp = 1e9;
    realm.monsters.push(mm);
    p.inv.equip.weapon = items.makeItem(weaponKey, room.sim.nextItemId++);
    combat.recomputeStats(p);
    const cm = room.combat[slot];
    cm.hitWindowStart = room.sim.elapsed;
    cm.hitCount = 0;
    cm.hitByTarget.clear();
    let landed = 0;
    for (let k = 0; k < 600; k += 1) {
      const before = mm.hp;
      room.enemyHit(conn.clientId, mm.id, "shot");
      if (mm.hp < before) landed += 1;
    }
    return landed;
  };
  const wandOne = oneTargetHits("wand-basic");
  const bowOne = oneTargetHits("bow-shortbow"); // pierce 2 — but single-target capped at base
  assert.ok(bowOne <= wandOne + 1, `pierce does NOT funnel onto one target (bow ${bowOne} ≈ wand ${wandOne} single-target)`);
  assert.ok(bowOne < bowHits, `single-target bow (${bowOne}) is well under its multi-target global cap (${bowHits})`);
  room.leave(conn.clientId);
  ok(`enemyHit cap: pierce raises GLOBAL cap (wand ${wandHits}→bow ${bowHits}) but per-target is bounded (bow one-target ${bowOne})`);
}

console.log(`\nsmoke-weapons: all ${n} checks passed ✓`);

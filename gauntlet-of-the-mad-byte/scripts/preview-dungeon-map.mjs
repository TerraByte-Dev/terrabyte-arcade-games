/**
 * Gauntlet of the Mad Byte — ASCII PREVIEW of the continuous-map generator (Phase 0).
 *
 * Prints generated dungeon maps to the terminal so you can SEE the layout (rooms +
 * corridors + dead-ends + loops carved out of solid rock) BEFORE any game rewiring.
 *   █ = solid wall   ' ' = room floor   · = corridor   ▓ = boss arena   S = entrance   B = boss
 *
 * Run after `npm run build:server`:  node scripts/preview-dungeon-map.mjs [seed]
 */

import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { generateDungeonMap, TILE } = require(path.join(root, "dist-server/src/sim/dungeon-map.js"));

const GLYPH = { [TILE.WALL]: "█", [TILE.FLOOR]: " ", [TILE.CORRIDOR]: "·", [TILE.BOSS]: "▓" };

function render(map) {
  const g = map.walls;
  const rowsArr = [];
  for (let cy = 0; cy < g.rows; cy += 1) {
    let line = "";
    for (let cx = 0; cx < g.cols; cx += 1) line += GLYPH[g.cells[cy * g.cols + cx]] ?? "?";
    rowsArr.push(line.split(""));
  }
  const mark = (wx, wy, ch) => {
    const cx = Math.floor(wx / g.tile);
    const cy = Math.floor(wy / g.tile);
    if (rowsArr[cy] && rowsArr[cy][cx] !== undefined) rowsArr[cy][cx] = ch;
  };
  mark(map.spawn.x, map.spawn.y, "S");
  mark(map.bossAnchor.x, map.bossAnchor.y, "B");
  return rowsArr.map((r) => r.join("")).join("\n");
}

const base = Number(process.argv[2]) || 7;
const presets = [
  { name: "BREACH-ish (small, wide halls)", opts: { w: 2800, h: 2100, rooms: 9, roomMin: 4, roomMax: 10, corridorWidth: 3, loops: 0.15 } },
  { name: "FOUNDRY-ish (tight rooms, narrow halls)", opts: { w: 3000, h: 2300, rooms: 13, roomMin: 4, roomMax: 8, corridorWidth: 2, loops: 0.1 } },
  { name: "SHATTERS-ish (big, many rooms, loops)", opts: { w: 3600, h: 2700, rooms: 16, roomMin: 5, roomMax: 12, corridorWidth: 2, loops: 0.25 } }
];

for (let i = 0; i < presets.length; i += 1) {
  const seed = (base + i * 97) * 2654435761 >>> 0;
  const map = generateDungeonMap(presets[i].opts, seed);
  const g = map.walls;
  let wall = 0;
  for (let k = 0; k < g.cells.length; k += 1) if (g.cells[k] === TILE.WALL) wall += 1;
  console.log(`\n=== ${presets[i].name} ===`);
  console.log(`grid ${g.cols}x${g.rows}  ·  ${map.rooms.length} rooms  ·  wall ${(100 * wall / g.cells.length) | 0}%  ·  seed ${seed}`);
  console.log(render(map));
}
console.log("\nlegend:  █ wall   (space) room floor   · corridor   ▓ boss arena   S entrance   B boss\n");

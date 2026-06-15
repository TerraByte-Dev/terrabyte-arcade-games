/**
 * Platform Byte Racing — level representation + the STEP 1/3 starter track.
 *
 * A level is a row-major tile grid. Two ways to build one:
 *   - parseAscii(name, rows[])  — readable, hand-editable (used by the harness).
 *   - makeFeelGarden()          — a programmatic, *completable* track that runs
 *                                 left→right to a Finish, exercising every verb.
 *                                 Completable by run+jump alone; dash / FLOW /
 *                                 super-jump / wall-jump reward better times.
 *                                 The real editor + authored tracks arrive STEP 4.
 */

import { Tile, type Crusher, type Level, type Medals, type TileId } from "./types";
import { TILE, BODY_W, BODY_H, CRUSHER_REACH } from "./constants";

const CHAR_TO_TILE: Record<string, TileId> = {
  ".": Tile.Empty,
  " ": Tile.Empty,
  "#": Tile.Solid,
  "=": Tile.Ice,
  "C": Tile.Checkpoint,
  "F": Tile.Finish,
  "^": Tile.Pad,
  "S": Tile.Empty, // spawn marker → empty tile (records spawn separately)
  // lethal traps (feedback #5)
  "x": Tile.Spike,
  "*": Tile.Saw,
  "!": Tile.Laser,
  "T": Tile.Crusher
};

const TILE_TO_CHAR: Record<number, string> = {
  [Tile.Empty]: ".",
  [Tile.Solid]: "#",
  [Tile.Ice]: "=",
  [Tile.Checkpoint]: "C",
  [Tile.Finish]: "F",
  [Tile.Pad]: "^",
  [Tile.Spike]: "x",
  [Tile.Saw]: "*",
  [Tile.Laser]: "!",
  [Tile.Crusher]: "T"
};

/**
 * Serialize a Level back to the ASCII rows parseAscii reads (spawn written as
 * "S"). Round-trips a programmatic level (e.g. makeFeelGarden) into the shared
 * wire format so the multiplayer room can broadcast any track to every client.
 */
export function levelToAscii(level: Level): string[] {
  const spawnCol = Math.round((level.spawnX - (TILE - BODY_W) / 2) / TILE);
  const spawnRow = Math.round((level.spawnY + BODY_H) / TILE) - 1;
  const rows: string[] = [];
  for (let r = 0; r < level.rows; r++) {
    let line = "";
    for (let c = 0; c < level.cols; c++) {
      line += r === spawnRow && c === spawnCol ? "S" : TILE_TO_CHAR[level.tiles[r * level.cols + c]] ?? ".";
    }
    rows.push(line);
  }
  return rows;
}

export function tileAt(level: Level, col: number, row: number): TileId {
  if (col < 0 || row < 0 || col >= level.cols || row >= level.rows) {
    return Tile.Solid; // out-of-bounds (sides/top) is solid; the kill-floor handles the bottom
  }
  return level.tiles[row * level.cols + col] as TileId;
}

export function isSolid(level: Level, col: number, row: number): boolean {
  // The bottom edge of the grid is open (you fall to the kill-floor); sides/top solid.
  if (row >= level.rows) return false;
  const t = tileAt(level, col, row);
  // Ice is a SOLID floor that happens to be slippery — you stand on it, not fall
  // through it (friction handling lives in player.ts via onIce). Lethal traps are
  // NON-solid — you pass into them and die, so collision is untouched.
  return t === Tile.Solid || t === Tile.Ice;
}

/** Find every Crusher anchor and how far its head can slam (down to the first
 * solid below it, capped at CRUSHER_REACH). Pure, parse-time derived data. */
function computeCrushers(tiles: Uint8Array, cols: number, rows: number): Crusher[] {
  const out: Crusher[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      if (tiles[row * cols + col] !== Tile.Crusher) continue;
      let depth = 0;
      for (let r = row + 1; r < rows && depth < CRUSHER_REACH; r++) {
        const t = tiles[r * cols + col];
        if (t === Tile.Solid || t === Tile.Ice) break; // slams onto the floor
        depth += 1;
      }
      out.push({ col, topRow: row, depth });
    }
  }
  return out;
}

/** Standing position (player top-left) centered on a tile, feet at its base. */
function standOn(col: number, row: number): { x: number; y: number } {
  return {
    x: col * TILE + (TILE - BODY_W) / 2,
    y: (row + 1) * TILE - BODY_H
  };
}

const DEFAULT_MEDALS: Medals = { author: 20, gold: 26, silver: 36 };

export function parseAscii(name: string, rows: string[], medals: Medals = DEFAULT_MEDALS): Level {
  const r = rows.length;
  const cols = Math.max(...rows.map((s) => s.length));
  const tiles = new Uint8Array(cols * r);
  let spawnCol = 1;
  let spawnRow = 1;
  for (let row = 0; row < r; row++) {
    const line = rows[row];
    for (let col = 0; col < cols; col++) {
      const ch = col < line.length ? line[col] : ".";
      const t = CHAR_TO_TILE[ch] ?? Tile.Empty;
      tiles[row * cols + col] = t;
      if (ch === "S") {
        spawnCol = col;
        spawnRow = row;
      }
    }
  }
  const spawn = standOn(spawnCol, spawnRow);
  return {
    name,
    cols,
    rows: r,
    tiles,
    spawnX: spawn.x,
    spawnY: spawn.y,
    killY: r * TILE + 96,
    medals,
    crushers: computeCrushers(tiles, cols, r)
  };
}

// --------------------------------------------------------------- starter track

export function makeFeelGarden(): Level {
  const COLS = 150;
  const ROWS = 22;
  const TOP = 18; // ground surface row
  const grid: string[][] = Array.from({ length: ROWS }, () => Array.from({ length: COLS }, () => "."));

  const put = (row: number, col: number, ch: string) => {
    if (row >= 0 && row < ROWS && col >= 0 && col < COLS) grid[row][col] = ch;
  };
  const rect = (r0: number, r1: number, c0: number, c1: number, ch: string) => {
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) put(r, c, ch);
  };
  const ground = (c0: number, c1: number, top = TOP, ch = "#") => rect(top, ROWS - 1, c0, c1, ch);
  const carve = (c0: number, c1: number) => rect(TOP, ROWS - 1, c0, c1, "."); // a pit

  // continuous floor the whole way; we carve pits + lay ice on top of it
  ground(0, COLS - 1);

  // pits (jumpable; the wide one rewards speed/dash) — all clearable by run+jump
  carve(16, 18);
  carve(38, 40);
  carve(66, 69); // the wide one (rewards carried speed)
  carve(104, 106);
  carve(128, 130);

  // 3) ICE stretch (slippery solid floor) — feel Acceleration as the friction knob
  rect(TOP, ROWS - 1, 24, 36, "=");

  // spawn + the home straight (run + build FLOW)
  put(17, 3, "S");
  put(17, 10, "C");

  // checkpoints along the route (on solid ground, clear of set-pieces; one sits
  // just before the wide gap so a missed jump doesn't loop far back)
  put(17, 44, "C");
  put(17, 60, "C");
  put(17, 92, "C");
  put(17, 120, "C");

  // 5) boost PAD on the route → optional launch to a high platform (the STACK toy)
  put(17, 50, "^");
  rect(10, 10, 48, 58, "#");

  // 7) a raised plateau you jump up onto and run across — its left face is also a
  //    wall-jump surface (jump / super-jump / wall-jump all work here)
  rect(15, ROWS - 1, 74, 88, "#");

  // 8) an optional high reward ledge above the route (hanging — you pass under it
  //    at ground level; reach it by super-jump or wall-jumping the plateau)
  rect(8, 8, 100, 112, "#");

  // 9) FINISH curtain at the far right — a full-height trigger so you can't fly
  //    over it mid-jump (a single floor tile would be missed while airborne)
  ground(132, COLS - 1);
  rect(8, 17, 140, 140, "F");

  const rows = grid.map((r) => r.join(""));
  // medals calibrated from a measured run (a brisk hold-right + jump + dash auto-run
  // clocked 7.63s): author = near-optimal (clean FLOW/dash lines), gold = skilled,
  // silver = a clean completion. Easy to retune in one edit (HUD-only; no re-bless).
  return parseAscii("Starter Circuit", rows, { author: 7.0, gold: 9.0, silver: 14.0 });
}

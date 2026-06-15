/**
 * Gauntlet of the Mad Byte — dungeon TILE / WALL engine (the maze keystone).
 *
 * Before this, dungeon rooms were open squares with a door. Now each room carries
 * a deterministic WALL GRID — a real layout of corridors, chambers, pillars and
 * chokepoints. Like the danmaku VM (patterns.ts), the server ships only a compact
 * DESCRIPTOR (the instance `wallSeed` + the room index; the size is already in the
 * snap) and BOTH ends call `generateWalls` to unfold the SAME grid locally. The
 * grid is never transmitted — identical seed ⇒ identical bytes on server + client,
 * so movement collision and shot occlusion agree without bandwidth.
 *
 * Walls block MOVEMENT (players + monsters slide along them, via `slideMove`) and
 * SHOTS (the client point-tests each bullet against `isWall` and culls it — RotMG
 * line-of-sight / cover). Pure + DOM-free, with NO patterns.ts coupling, so the
 * golden danmaku replay is byte-identical (the determinism gate is untouched).
 *
 * Generation guarantees a connected room: a carved "spine + cross" of corridors
 * always links the spawn pad, the three forward-door positions, the back portal,
 * and the boss anchor; obstacle scatter fills the quadrants with cover. The key
 * positions match dungeons.ts (`dungeonSpawn`/`dungeonBack`/`doorAt`/
 * `dungeonBossAnchor`) so a portal never opens inside a wall.
 */

import { mulberry32, hashSeeds } from "./rng";

/** World px per wall cell. Roomy vs the 8px player hitbox (RotMG draws big over a small hitbox). */
export const WALL_TILE = 48;

export interface WallGrid {
  cols: number;
  rows: number;
  /** World px per cell. */
  tile: number;
  /** Row-major cols*rows; 1 = wall, 0 = floor. */
  cells: Uint8Array;
}

// --- key-point geometry (MUST match dungeons.ts so portals land on carved floor) ---
// doorAt: up=(w/2,70) left=(70,h/2) right=(w-70,h/2); dungeonBack=(w/2,h-70);
// dungeonSpawn=(w/2,h-170); dungeonBossAnchor=(w/2,210).

/** Does this WORLD point sit inside a wall cell? Outside the grid reads as open
 *  (the room's hard bounds-clamp owns the true edge). Only WALL (===1) is solid;
 *  FLOOR/CORRIDOR/HAZARD/BOSS are all walkable. */
export function isWall(g: WallGrid, x: number, y: number): boolean {
  const cx = Math.floor(x / g.tile);
  const cy = Math.floor(y / g.tile);
  if (cx < 0 || cy < 0 || cx >= g.cols || cy >= g.rows) return false;
  return g.cells[cy * g.cols + cx] === 1;
}

/** The raw tile VALUE at a world point (0 outside the grid). Used to resolve hazard floors. */
export function tileAt(g: WallGrid, x: number, y: number): number {
  const cx = Math.floor(x / g.tile);
  const cy = Math.floor(y / g.tile);
  if (cx < 0 || cy < 0 || cx >= g.cols || cy >= g.rows) return 0;
  return g.cells[cy * g.cols + cx];
}

/** Does a circle (world cx,cy,r) overlap ANY wall cell? (player/monster body vs walls). */
export function circleHitsWall(g: WallGrid, cx: number, cy: number, r: number): boolean {
  const x0 = Math.floor((cx - r) / g.tile);
  const x1 = Math.floor((cx + r) / g.tile);
  const y0 = Math.floor((cy - r) / g.tile);
  const y1 = Math.floor((cy + r) / g.tile);
  for (let ty = y0; ty <= y1; ty += 1) {
    if (ty < 0 || ty >= g.rows) continue;
    for (let tx = x0; tx <= x1; tx += 1) {
      if (tx < 0 || tx >= g.cols) continue;
      if (g.cells[ty * g.cols + tx] !== 1) continue;
      // closest point on the tile rect to the circle centre, then distance test
      const rx0 = tx * g.tile;
      const ry0 = ty * g.tile;
      const nx = Math.max(rx0, Math.min(cx, rx0 + g.tile));
      const ny = Math.max(ry0, Math.min(cy, ry0 + g.tile));
      const ddx = cx - nx;
      const ddy = cy - ny;
      if (ddx * ddx + ddy * ddy <= r * r) return true;
    }
  }
  return false;
}

/**
 * Resolve a desired move from (x,y) by (dx,dy) for a body of radius r, SLIDING
 * along walls (axis-separated: keep the axis that doesn't collide). Always clamps
 * to the room's hard bounds. With `g` null/undefined it is exactly the old
 * clamp-only move (the realm/nexus/hub have no walls → identical behaviour, so
 * existing callers are unchanged). Pure — same on the server + the predicted client.
 */
export function slideMove(
  g: WallGrid | null | undefined,
  x: number,
  y: number,
  dx: number,
  dy: number,
  r: number,
  worldW: number,
  worldH: number
): { x: number; y: number } {
  const cxw = (v: number): number => Math.max(r, Math.min(worldW - r, v));
  const cyw = (v: number): number => Math.max(r, Math.min(worldH - r, v));
  if (!g) return { x: cxw(x + dx), y: cyw(y + dy) };
  let nx = cxw(x + dx);
  if (circleHitsWall(g, nx, y, r)) nx = x; // X blocked → hold x, keep sliding on y
  let ny = cyw(y + dy);
  if (circleHitsWall(g, nx, ny, r)) ny = y; // Y blocked → hold y
  return { x: nx, y: ny };
}

// --- generation ------------------------------------------------------------

/**
 * Unfold a room's wall grid from its compact descriptor. PURE + deterministic:
 * the same (wallSeed, roomIndex, w, h, isBoss) yields byte-identical cells on the
 * server and on every client, so collision + occlusion never disagree.
 */
export function generateWalls(wallSeed: number, roomIndex: number, w: number, h: number, isBoss: boolean): WallGrid {
  const tile = WALL_TILE;
  const cols = Math.max(10, Math.floor(w / tile));
  const rows = Math.max(10, Math.floor(h / tile));
  const cells = new Uint8Array(cols * rows);
  const rng = mulberry32(hashSeeds(wallSeed, roomIndex, cols, rows));
  const set = (cx: number, cy: number, v: number): void => {
    if (cx >= 0 && cy >= 0 && cx < cols && cy < rows) cells[cy * cols + cx] = v as number;
  };
  const ri = (lo: number, hi: number): number => lo + Math.floor(rng() * (hi - lo + 1));

  // 1) solid border ring (the room walls); carved discs below punch the door gaps.
  for (let cx = 0; cx < cols; cx += 1) {
    set(cx, 0, 1);
    set(cx, rows - 1, 1);
  }
  for (let cy = 0; cy < rows; cy += 1) {
    set(0, cy, 1);
    set(cols - 1, cy, 1);
  }

  // 2) interior obstacle scatter — rectangular blocks (cover). Boss rooms get fewer,
  //    smaller blocks so the danmaku arena stays readable.
  const blocks = isBoss ? ri(2, 3) : ri(4, 8);
  for (let b = 0; b < blocks; b += 1) {
    const bw = ri(1, isBoss ? 2 : 3);
    const bh = ri(1, isBoss ? 2 : 3);
    const bx = ri(2, Math.max(2, cols - 3 - bw));
    const by = ri(3, Math.max(3, rows - 4 - bh));
    for (let yy = by; yy < by + bh; yy += 1) for (let xx = bx; xx < bx + bw; xx += 1) set(xx, yy, 1);
  }

  // 3) dividers — a partial wall line with a threadable gap (corridors / chambers).
  if (!isBoss) {
    const dividers = ri(1, 2);
    for (let d = 0; d < dividers; d += 1) {
      if (rng() < 0.5) {
        // horizontal divider
        const yy = ri(3, rows - 4);
        const x0 = ri(1, Math.max(1, Math.floor(cols * 0.35)));
        const x1 = Math.min(cols - 2, x0 + ri(Math.floor(cols * 0.3), Math.floor(cols * 0.6)));
        const gap = ri(x0, x1);
        for (let xx = x0; xx <= x1; xx += 1) if (xx !== gap) set(xx, yy, 1);
      } else {
        // vertical divider
        const xx = ri(2, cols - 3);
        const y0 = ri(2, Math.max(2, Math.floor(rows * 0.3)));
        const y1 = Math.min(rows - 2, y0 + ri(Math.floor(rows * 0.3), Math.floor(rows * 0.55)));
        const gap = ri(y0, y1);
        for (let yy = y0; yy <= y1; yy += 1) if (yy !== gap) set(xx, yy, 1);
      }
    }
  }

  // 4) carve clear discs around the key points (spawn / back / 3 doors / boss). These
  //    punch through the border to make the portal doorways and clear the landing pads.
  const carve = (wx: number, wy: number, rad: number): void => {
    const ccx = wx / tile;
    const ccy = wy / tile;
    const rc = rad / tile;
    for (let cy = Math.floor(ccy - rc); cy <= Math.ceil(ccy + rc); cy += 1) {
      for (let cx = Math.floor(ccx - rc); cx <= Math.ceil(ccx + rc); cx += 1) {
        const ex = cx + 0.5 - ccx;
        const ey = cy + 0.5 - ccy;
        if (ex * ex + ey * ey <= rc * rc) set(cx, cy, 0);
      }
    }
  };
  carve(w / 2, h - 170, 70); // spawn pad
  carve(w / 2, h - 70, 70); // back portal (punches the bottom border)
  carve(w / 2, 70, 70); // up door (punches the top border)
  carve(70, h / 2, 70); // left door
  carve(w - 70, h / 2, 70); // right door
  carve(w / 2, 210, isBoss ? 170 : 100); // boss anchor — a roomy clearing for the fight

  // 5) guaranteed corridors (the connectivity backbone). A vertical SPINE links
  //    spawn ↔ back ↔ up-door ↔ boss; a horizontal LANE links the left ↔ right doors
  //    and crosses the spine. Both are 2 cells wide (jittered) so they read as halls,
  //    never a hairline. Carved LAST so nothing can re-seal a required route.
  const spineX = Math.max(1, Math.min(cols - 2, Math.round(cols / 2) + ri(-1, 1)));
  for (let cy = 1; cy < rows - 1; cy += 1) {
    set(spineX, cy, 0);
    set(spineX + 1, cy, 0);
  }
  const laneY = Math.max(1, Math.min(rows - 2, Math.round(rows / 2) + ri(-1, 1)));
  for (let cx = 1; cx < cols - 1; cx += 1) {
    set(cx, laneY, 0);
    set(cx, laneY + 1, 0);
  }

  return { cols, rows, tile, cells };
}

/**
 * Flood-fill reachability from the spawn cell — used by the smoke + by the server
 * when placing monsters (only on floor reachable from spawn, so nothing spawns in a
 * sealed pocket). Returns a Uint8Array (1 = reachable floor).
 */
export function reachableFrom(g: WallGrid, wx: number, wy: number): Uint8Array {
  const seen = new Uint8Array(g.cols * g.rows);
  let sx = Math.floor(wx / g.tile);
  let sy = Math.floor(wy / g.tile);
  sx = Math.max(0, Math.min(g.cols - 1, sx));
  sy = Math.max(0, Math.min(g.rows - 1, sy));
  if (g.cells[sy * g.cols + sx] === 1) return seen; // spawn somehow walled → nothing reachable
  const stack: number[] = [sy * g.cols + sx];
  seen[sy * g.cols + sx] = 1;
  while (stack.length) {
    const idx = stack.pop() as number;
    const cx = idx % g.cols;
    const cy = (idx - cx) / g.cols;
    const nbr = [
      [cx + 1, cy],
      [cx - 1, cy],
      [cx, cy + 1],
      [cx, cy - 1]
    ];
    for (const [nx, ny] of nbr) {
      if (nx < 0 || ny < 0 || nx >= g.cols || ny >= g.rows) continue;
      const ni = ny * g.cols + nx;
      if (seen[ni] || g.cells[ni] === 1) continue;
      seen[ni] = 1;
      stack.push(ni);
    }
  }
  return seen;
}

/**
 * Reachable-floor cell CENTRES (world coords), optionally restricted to a vertical
 * band [yFrac0, yFrac1] of the room. The server uses this to scatter a room's roster
 * only on floor that connects to the spawn — so a monster never spawns sealed inside
 * a wall or in an unreachable pocket. Excludes the 1-cell border.
 */
export function floorPoints(g: WallGrid, reach: Uint8Array, yFrac0 = 0, yFrac1 = 1): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  const r0 = Math.max(1, Math.floor(yFrac0 * g.rows));
  const r1 = Math.min(g.rows - 1, Math.ceil(yFrac1 * g.rows));
  for (let cy = r0; cy < r1; cy += 1) {
    for (let cx = 1; cx < g.cols - 1; cx += 1) {
      if (reach[cy * g.cols + cx] === 1) out.push({ x: (cx + 0.5) * g.tile, y: (cy + 0.5) * g.tile });
    }
  }
  return out;
}

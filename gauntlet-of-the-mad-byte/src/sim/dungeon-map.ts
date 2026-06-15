/**
 * Gauntlet of the Mad Byte — CONTINUOUS dungeon MAP generator (Phase 0).
 *
 * The rebuild keystone. Where the old model was "a graph of separate square rooms
 * joined by teleport portals, each an open box with pillars sprinkled in," this
 * builds ONE continuous tiled map — exactly like the realm — whose grid is
 * DEFAULT SOLID WALL with rooms + corridors carved INTO it. The negative space (the
 * rooms and the halls between them) IS the level; you walk it end-to-end.
 *
 * Pipeline (the "TinyKeep / Vazgriz" recipe, deterministic from a seed):
 *   1. scatter non-overlapping rooms of VARIED shape (rect / ellipse / rounded),
 *   2. connect their centres with a Kruskal MST (guarantees connectivity → no
 *      stranded pocket, no soft-lock) + a few extra LOOP edges (flank routes),
 *   3. carve each edge as a width-N corridor with deterministic A* (cost favours
 *      reusing existing corridors so halls merge into believable junctions),
 *   4. pick the entrance (bottom-most room) + the boss arena (the room graph-
 *      farthest from it), enlarged into an ellipse you arrive at.
 *
 * The result is a `WallGrid` (default WALL, carved FLOOR/CORRIDOR/BOSS) reusing the
 * maze.ts collision/reachability primitives unchanged (they treat cell===WALL as
 * solid), plus room/spawn/boss metadata. PURE + DOM-free; imports only rng + maze
 * types → never touches patterns.ts, so the golden danmaku replay is untouched.
 *
 * Phase 0 ships the "rooms + corridors" backbone (the universal generator). The
 * per-dungeon archetypes (caves, prefab set-pieces) + gates + hazard tiles branch
 * off this in later phases. Generation is SERVER-SIDE-only and the finished grid is
 * shipped once on entry (load time is acceptable), so this never needs to be
 * byte-identical across JS engines — only stable for one engine (the smoke guards it).
 */

import { mulberry32 } from "./rng";
import { WALL_TILE, type WallGrid } from "./maze";

/** Tile vocabulary. WALL stays === 1 so maze.ts isWall/circleHitsWall/slideMove/
 *  reachableFrom work on this grid unchanged (only WALL is solid; everything else
 *  is walkable floor). Richer types (gate/hazard/pit) drop in later phases. */
export const TILE = {
  FLOOR: 0, // carved room floor
  WALL: 1, // solid rock — the DEFAULT fill
  CORRIDOR: 2, // carved hallway (distinct for rendering; walkable)
  HAZARD: 3, // element danger floor (walkable; the room applies a status/DoT — P5)
  BOSS: 9 // boss-arena floor (walkable; marks the arena for theming)
} as const;

export type RoomShape = "rect" | "ellipse" | "rounded";
export type RoomKind = "start" | "combat" | "boss";

export interface RoomMeta {
  id: number;
  kind: RoomKind;
  shape: RoomShape;
  /** Cell-space bounds. */
  cx: number;
  cy: number;
  cw: number;
  ch: number;
  /** World-space centre. */
  center: { x: number; y: number };
}

export interface DungeonMap {
  size: { w: number; h: number };
  walls: WallGrid;
  rooms: RoomMeta[];
  /** World-space entry (centre of the start room). */
  spawn: { x: number; y: number };
  /** World-space boss anchor (centre of the boss arena). */
  bossAnchor: { x: number; y: number };
}

export interface DungeonMapOpts {
  w: number;
  h: number;
  /** Target room count (placement is best-effort; MST connects whatever lands). */
  rooms: number;
  /** Room size range, in CELLS. */
  roomMin: number;
  roomMax: number;
  /** Corridor width in cells (2–3 reads as a hall, 1 as a crawlspace). */
  corridorWidth: number;
  /** Fraction of non-tree edges added back as loops (0 = pure tree/dead-ends, 0.2 = a few flanks). */
  loops: number;
  /** Fraction of combat-room interior FLOOR cells turned into element HAZARD floor (0 = none).
   *  Applied AFTER the layout is final, so it never perturbs rooms/corridors/spawn/boss — the
   *  map structure is identical with or without it. The room (server) resolves the effect. */
  hazard?: number;
}

const ri = (rng: () => number, lo: number, hi: number): number => lo + Math.floor(rng() * (hi - lo + 1));

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
const rectsOverlap = (a: Rect, b: Rect, pad: number): boolean =>
  a.x - pad < b.x + b.w && a.x + a.w + pad > b.x && a.y - pad < b.y + b.h && a.y + a.h + pad > b.y;

/** Deterministic union-find for Kruskal's MST. */
function makeDSU(n: number): { find: (x: number) => number; union: (a: number, b: number) => boolean } {
  const p = Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => {
    while (p[x] !== x) {
      p[x] = p[p[x]];
      x = p[x];
    }
    return x;
  };
  const union = (a: number, b: number): boolean => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return false;
    p[ra] = rb;
    return true;
  };
  return { find, union };
}

/**
 * Build a continuous dungeon map. Pure + deterministic for a given (opts, seed):
 * the same inputs always produce the identical grid + metadata on the same engine.
 */
export function generateDungeonMap(opts: DungeonMapOpts, seed: number): DungeonMap {
  const tile = WALL_TILE;
  const cols = Math.max(20, Math.floor(opts.w / tile));
  const rows = Math.max(20, Math.floor(opts.h / tile));
  const cells = new Uint8Array(cols * rows).fill(TILE.WALL); // DEFAULT SOLID — floor is carved into it
  const rng = mulberry32(seed >>> 0);
  const at = (cx: number, cy: number): number => cy * cols + cx;
  const set = (cx: number, cy: number, v: number): void => {
    if (cx >= 0 && cy >= 0 && cx < cols && cy < rows) cells[at(cx, cy)] = v;
  };

  // --- 1. place non-overlapping rooms of varied shape -----------------------
  const placed: Rect[] = [];
  const shapes: RoomShape[] = [];
  const tries = opts.rooms * 14;
  for (let t = 0; t < tries && placed.length < opts.rooms; t += 1) {
    const cw = ri(rng, opts.roomMin, opts.roomMax);
    const ch = ri(rng, opts.roomMin, opts.roomMax);
    const cx = ri(rng, 2, Math.max(2, cols - cw - 2));
    const cy = ri(rng, 2, Math.max(2, rows - ch - 2));
    const rect = { x: cx, y: cy, w: cw, h: ch };
    if (placed.some((p) => rectsOverlap(p, rect, 2))) continue; // 2-cell gap → walls between rooms
    placed.push(rect);
    // varied silhouette: bigger-ish rooms can be ellipse/rounded (octagonal feel)
    const r = rng();
    shapes.push(Math.min(cw, ch) >= 5 ? (r < 0.4 ? "ellipse" : r < 0.65 ? "rounded" : "rect") : "rect");
  }
  if (placed.length < 2) {
    // pathological tiny map — carve one fallback room so callers never get an empty map
    placed.length = 0;
    shapes.length = 0;
    placed.push({ x: 2, y: 2, w: Math.min(8, cols - 4), h: Math.min(8, rows - 4) });
    shapes.push("rect");
  }

  // entrance = the bottom-most room (you enter from the bottom, like the realm);
  // boss = the room whose centre is FARTHEST from the entrance (you arrive at it).
  const centerCell = (r: Rect): { cx: number; cy: number } => ({ cx: Math.floor(r.x + r.w / 2), cy: Math.floor(r.y + r.h / 2) });
  let startIdx = 0;
  for (let i = 1; i < placed.length; i += 1) if (centerCell(placed[i]).cy > centerCell(placed[startIdx]).cy) startIdx = i;
  const sC = centerCell(placed[startIdx]);
  let bossIdx = startIdx;
  let bossD = -1;
  for (let i = 0; i < placed.length; i += 1) {
    const c = centerCell(placed[i]);
    const d = (c.cx - sC.cx) ** 2 + (c.cy - sC.cy) ** 2;
    if (i !== startIdx && d > bossD) {
      bossD = d;
      bossIdx = i;
    }
  }
  // enlarge the boss room into a roomy ellipse arena (clamped to the map)
  if (bossIdx !== startIdx) {
    const b = placed[bossIdx];
    const grow = 3;
    b.x = Math.max(2, b.x - grow);
    b.y = Math.max(2, b.y - grow);
    b.w = Math.min(cols - 2 - b.x, b.w + grow * 2);
    b.h = Math.min(rows - 2 - b.y, b.h + grow * 2);
    shapes[bossIdx] = "ellipse";
  }

  // --- 2. carve each room's floor in its shape ------------------------------
  const carveRoom = (r: Rect, shape: RoomShape, fill: number): void => {
    const ccx = r.x + r.w / 2;
    const ccy = r.y + r.h / 2;
    const rx = r.w / 2;
    const ry = r.h / 2;
    for (let y = r.y; y < r.y + r.h; y += 1) {
      for (let x = r.x; x < r.x + r.w; x += 1) {
        if (shape === "ellipse") {
          const ex = (x + 0.5 - ccx) / rx;
          const ey = (y + 0.5 - ccy) / ry;
          if (ex * ex + ey * ey > 1) continue;
        } else if (shape === "rounded") {
          const corner = 1;
          const nearL = x < r.x + corner;
          const nearR = x >= r.x + r.w - corner;
          const nearT = y < r.y + corner;
          const nearB = y >= r.y + r.h - corner;
          if ((nearL || nearR) && (nearT || nearB)) continue; // clip the 4 corners → octagonal
        }
        set(x, y, fill);
      }
    }
  };
  placed.forEach((r, i) => carveRoom(r, shapes[i], i === bossIdx ? TILE.BOSS : TILE.FLOOR));

  // --- 3. connect room centres: Kruskal MST + a few loop edges --------------
  const centers = placed.map(centerCell);
  const edges: { a: number; b: number; d: number }[] = [];
  for (let i = 0; i < centers.length; i += 1) {
    for (let j = i + 1; j < centers.length; j += 1) {
      const dx = centers[i].cx - centers[j].cx;
      const dy = centers[i].cy - centers[j].cy;
      edges.push({ a: i, b: j, d: dx * dx + dy * dy });
    }
  }
  // deterministic ordering: by distance, then by endpoints
  edges.sort((e1, e2) => e1.d - e2.d || e1.a - e2.a || e1.b - e2.b);
  const dsu = makeDSU(placed.length);
  const chosen: { a: number; b: number }[] = [];
  const leftovers: { a: number; b: number }[] = [];
  for (const e of edges) {
    if (dsu.union(e.a, e.b)) chosen.push({ a: e.a, b: e.b });
    else leftovers.push({ a: e.a, b: e.b });
  }
  // add back a few of the SHORTEST non-tree edges as loops (flank routes)
  const loopCount = Math.round(opts.loops * placed.length);
  for (let i = 0; i < Math.min(loopCount, leftovers.length); i += 1) chosen.push(leftovers[i]);

  // --- 4. carve corridors (deterministic A*) --------------------------------
  for (const e of chosen) {
    const path = astar(cells, cols, rows, centers[e.a], centers[e.b]);
    carvePath(cells, cols, rows, path, opts.corridorWidth);
  }

  // --- 4.5 element HAZARD floor (P5): a minority of combat-room INTERIOR floor cells become
  // danger floor. Runs AFTER the layout is final → rooms/corridors/spawn/boss are unchanged
  // (HAZARD is walkable, so connectivity/collision are unaffected). Only consumes rng when
  // hazard > 0, so hazard-free callers (the smoke/preview) regenerate byte-identical maps. ---
  const hazardFrac = opts.hazard ?? 0;
  if (hazardFrac > 0) {
    placed.forEach((r, i) => {
      if (i === startIdx || i === bossIdx) return; // never the entrance or the boss arena
      for (let y = r.y + 1; y < r.y + r.h - 1; y += 1) {
        for (let x = r.x + 1; x < r.x + r.w - 1; x += 1) {
          if (cells[at(x, y)] === TILE.FLOOR && rng() < hazardFrac) set(x, y, TILE.HAZARD);
        }
      }
    });
  }

  // --- 5. metadata ----------------------------------------------------------
  const rooms: RoomMeta[] = placed.map((r, i) => ({
    id: i,
    kind: i === startIdx ? "start" : i === bossIdx ? "boss" : "combat",
    shape: shapes[i],
    cx: r.x,
    cy: r.y,
    cw: r.w,
    ch: r.h,
    center: { x: (centers[i].cx + 0.5) * tile, y: (centers[i].cy + 0.5) * tile }
  }));
  const walls: WallGrid = { cols, rows, tile, cells };
  return {
    size: { w: cols * tile, h: rows * tile },
    walls,
    rooms,
    spawn: { x: (sC.cx + 0.5) * tile, y: (sC.cy + 0.5) * tile },
    bossAnchor: rooms[bossIdx].center
  };
}

/**
 * Deterministic 4-neighbour A* over the cell grid. Cost favours REUSING existing
 * corridor cells (so halls merge into junctions) and lightly penalises plowing
 * through room floor; carving a fresh wall is the baseline. Ties break by lowest
 * cell index, so the path is stable for a given start/goal/grid.
 */
function astar(cells: Uint8Array, cols: number, rows: number, a: { cx: number; cy: number }, b: { cx: number; cy: number }): number[] {
  const start = a.cy * cols + a.cx;
  const goal = b.cy * cols + b.cx;
  const h = (i: number): number => {
    const x = i % cols;
    const y = (i - x) / cols;
    return Math.abs(x - b.cx) + Math.abs(y - b.cy);
  };
  const enterCost = (i: number): number => {
    const v = cells[i];
    return v === TILE.CORRIDOR ? 1 : v === TILE.WALL ? 4 : v === TILE.FLOOR || v === TILE.BOSS ? 6 : 3;
  };
  const g = new Map<number, number>([[start, 0]]);
  const f = new Map<number, number>([[start, h(start)]]);
  const came = new Map<number, number>();
  const open: number[] = [start];
  const inOpen = new Set<number>([start]);
  const closed = new Set<number>();
  while (open.length) {
    // pop the lowest f (deterministic tie-break: lowest cell index)
    let bi = 0;
    for (let k = 1; k < open.length; k += 1) {
      const fk = f.get(open[k]) ?? Infinity;
      const fb = f.get(open[bi]) ?? Infinity;
      if (fk < fb || (fk === fb && open[k] < open[bi])) bi = k;
    }
    const cur = open.splice(bi, 1)[0];
    inOpen.delete(cur);
    if (cur === goal) {
      const path: number[] = [cur];
      let c = cur;
      while (came.has(c)) {
        c = came.get(c) as number;
        path.push(c);
      }
      return path.reverse();
    }
    closed.add(cur);
    const cx = cur % cols;
    const cy = (cur - cx) / cols;
    const nbrs = [
      [cx + 1, cy],
      [cx - 1, cy],
      [cx, cy + 1],
      [cx, cy - 1]
    ];
    for (const [nx, ny] of nbrs) {
      if (nx < 1 || ny < 1 || nx >= cols - 1 || ny >= rows - 1) continue; // keep a 1-cell border wall
      const ni = ny * cols + nx;
      if (closed.has(ni)) continue;
      const tentative = (g.get(cur) ?? Infinity) + enterCost(ni);
      if (tentative < (g.get(ni) ?? Infinity)) {
        came.set(ni, cur);
        g.set(ni, tentative);
        f.set(ni, tentative + h(ni));
        if (!inOpen.has(ni)) {
          open.push(ni);
          inOpen.add(ni);
        }
      }
    }
  }
  return []; // unreachable (shouldn't happen on a bordered grid)
}

/** Carve a path into the grid as a width-N corridor (WALL → CORRIDOR; room floor is kept). */
function carvePath(cells: Uint8Array, cols: number, rows: number, path: number[], width: number): void {
  const w = Math.max(1, Math.floor(width));
  const half = Math.floor((w - 1) / 2);
  for (const i of path) {
    const px = i % cols;
    const py = (i - px) / cols;
    for (let dy = -half; dy < w - half; dy += 1) {
      for (let dx = -half; dx < w - half; dx += 1) {
        const x = px + dx;
        const y = py + dy;
        if (x < 1 || y < 1 || x >= cols - 1 || y >= rows - 1) continue;
        const idx = y * cols + x;
        if (cells[idx] === TILE.WALL) cells[idx] = TILE.CORRIDOR; // don't overwrite room/boss floor
      }
    }
  }
}

/**
 * Necrobyte Rivals — geometric maps (tracks + build nodes + Bloons-style themes).
 *
 * A track is a polyline in canonical lane space (LANE_W x LANE_H from constants).
 * Creeps advance by ARC LENGTH (`prog` px) along the polyline; `pointAt` maps that
 * 1D progress back to an (x,y). Build nodes are fixed points beside the track. Each
 * map carries a visual `theme` (biome palette) the renderer reads. Both server and
 * client import this — it is the coordinate contract for lanes.
 *
 * Map art is PATH-FIRST (inverted pipeline, feedback #15): this `path` is the SOURCE of truth
 * and the backdrop art is generated to MATCH it — not the reverse. Flow:
 *   node scripts/export_paths.mjs   (this path → scripts/_paths.json)
 *   → generate a themed biome TERRAIN plate per map (gpt-image, no road)
 *   → python scripts/compose_maps.py   (carves the AUTHORED road onto it at path×2)
 *   → drop the result in art/sprites/maps/<key>.png
 * The procedural track (drawn here from the SAME path) lands dead-on the painted road BY
 * CONSTRUCTION — no tracing, no drift. To re-theme a map: regenerate its terrain plate, re-run
 * compose_maps.py. (The legacy trace_maps.py / baked-green flow is retired — see SPRITE-SPEC §v6.)
 */

import { LANE_W, LANE_H, TOWER_RADIUS, TOWER_SPACING, TRACK_CLEARANCE } from "../constants";
import type { Vec2 } from "../math";
import type { MapDef, MapGeometry, MapTheme } from "../types";

const V = (x: number, y: number): Vec2 => ({ x, y });

export const DEFAULT_THEME: MapTheme = {
  track: "#241d3a",
  trackEdge: "#0a0a12",
  bgTop: "#1a1840",
  bgBot: "#0a0a16",
  nodeTint: "#8fd3ff",
  atmosphere: "The dead march."
};

// ---------------------------------------------------------------------------
// Map 1 — "Boneyard" (serpentine snake). Five horizontal passes; mid-column
// towers rake several rows. Splash-friendly, long exposure. The teaching map.
// ---------------------------------------------------------------------------

const SERPENTINE: MapDef = {
  key: "serpentine",
  name: "Boneyard",
  blurb: "A winding graveyard trail — four rounded passes follow the path carved into the boneyard itself.",
  // Smooth serpentine traced onto the backdrop's winding trail (rounded U-turns,
  // not the old right-angle zigzag). Free placement — build anywhere off this path.
  // Traced from the green guide line in sprites/maps/serpentine.png (4 rounded passes).
  path: [
    V(57.5, 55), V(465.5, 55.5), V(481.5, 119.5), V(66, 120.5), V(49.5, 180.5), V(469, 186),
    V(486, 250), V(63.5, 253), V(49, 322), V(469.5, 326), V(483.5, 393.5), V(67.5, 395),
    V(49.5, 463.5), V(58, 470), V(458, 470), V(465, 471.5), V(481, 542), V(70, 547),
    V(55, 560), V(45, 642.5)
  ],
  nodes: [], // free placement — fixed build nodes are no longer used
  theme: { track: "#3a4a3f", trackEdge: "#16201a", bgTop: "#1a2440", bgBot: "#0a0e18", nodeTint: "#7fffd4", atmosphere: "Pale moonlight over a fog of restless graves." }
};

// ---------------------------------------------------------------------------
// Map 2 — "Crypt Cross" (self-crossing bowtie). Two diagonals cross at center;
// one stacked splash core can cover both passes. Rewards a concentrated core.
// ---------------------------------------------------------------------------

const CROSSBONES: MapDef = {
  key: "crossbones",
  name: "Crypt Cross",
  blurb: "Two corridors meet dead center. One stacked splash core can cover the whole track — if it holds.",
  // Traced from the green guide line in sprites/maps/crossbones.png (self-crossing bolt/X).
  path: [V(40, 45), V(108, 175), V(185, 112), V(485, 515), V(450, 445), V(300, 350), V(40, 650)],
  nodes: [
    V(270, 360), V(190, 250), V(350, 250), V(190, 470), V(350, 470),
    V(120, 360), V(420, 360), V(270, 170), V(270, 550), V(70, 360),
    V(470, 360), V(160, 110), V(380, 110)
  ],
  theme: { track: "#2e2740", trackEdge: "#120e1c", bgTop: "#241830", bgBot: "#0d0a14", nodeTint: "#c8a8ff", atmosphere: "Two corridors meet beneath the cathedral; the center is everything." }
};

// ---------------------------------------------------------------------------
// Map 3 — "Emberfall" (volcanic figure-8). Two pinch points let concentrated
// towers double-dip on the fire river.
// ---------------------------------------------------------------------------

const EMBERFALL: MapDef = {
  key: "emberfall",
  name: "Emberfall",
  blurb: "Ash rains over a river of fire — two pinch points let concentrated towers double-dip.",
  // Traced from the green guide line in sprites/maps/emberfall.png (3 switchback sweeps).
  path: [
    V(52.5, 55), V(474.5, 54.5), V(483.5, 141), V(483.5, 149), V(475.5, 149.5), V(62, 153),
    V(49, 241), V(53, 252.5), V(474.5, 252), V(484, 355.5), V(65, 361.5), V(49.5, 472),
    V(473.5, 472.5), V(484.5, 574), V(66.5, 635.5), V(77.6, 661)
  ],
  nodes: [
    V(270, 50), V(180, 150), V(360, 150), V(290, 250), V(120, 360), V(420, 360),
    V(290, 470), V(180, 570), V(360, 570), V(270, 670), V(60, 360), V(480, 360), V(270, 360), V(270, 160)
  ],
  theme: { track: "#ff5a1f", trackEdge: "#1a0a04", bgTop: "#2a0e08", bgBot: "#0e0604", nodeTint: "#ffb05a", atmosphere: "Ash rains over a river of fire; the dead march through cinders." }
};

// ---------------------------------------------------------------------------
// Map 4 — "Frostmaw" (frozen spiral). A central core gets enormous uptime.
// ---------------------------------------------------------------------------

const FROSTMAW: MapDef = {
  key: "frostmaw",
  name: "Frostmaw",
  blurb: "A glacier spiral — a single central core gets enormous uptime. Rewards Arcane/Cryo.",
  // Traced from the green guide line in sprites/maps/frostmaw.png (square spiral inward to center).
  path: [
    V(50, 55), V(482, 55.5), V(485, 636.5), V(52, 635.5), V(53.5, 126), V(421.5, 125),
    V(424.5, 553.5), V(120.5, 553.5), V(121, 196), V(353, 195.5), V(354, 464), V(186, 464),
    V(184.5, 274.5), V(290.5, 274), V(282.5, 277.5), V(287, 357), V(270, 360)
  ],
  nodes: [
    V(270, 120), V(120, 360), V(420, 360), V(270, 600), V(420, 120), V(120, 120), V(270, 240),
    V(120, 540), V(270, 480), V(240, 360), V(330, 360), V(180, 420), V(360, 240), V(180, 240)
  ],
  theme: { track: "#bfe9ff", trackEdge: "#2a4458", bgTop: "#0e2a44", bgBot: "#07131f", nodeTint: "#d6f5ff", atmosphere: "An aurora burns cold over a glacier where even the dead slow down." }
};

// ---------------------------------------------------------------------------
// Map 5 — "Toxmire" (winding plague fen). V(270,360) is the premium splash knee.
// ---------------------------------------------------------------------------

const TOXMIRE: MapDef = {
  key: "toxmire",
  name: "Toxmire",
  blurb: "A poison fen — the path itself festers; the center knee is the premium splash seat.",
  // Traced from the green guide line in sprites/maps/toxmire.png (winding S / lightning).
  path: [
    V(270, 40), V(248.5, 50.5), V(247.5, 59.5), V(234, 58), V(122.5, 116), V(99, 206.5),
    V(427, 370), V(420, 395), V(400.5, 407), V(361, 459), V(167, 517), V(142.5, 591.5),
    V(146, 610.5), V(159, 609), V(270, 675)
  ],
  nodes: [
    V(190, 100), V(110, 240), V(190, 360), V(270, 200), V(350, 300), V(430, 480), V(350, 600),
    V(270, 520), V(190, 460), V(110, 400), V(430, 240), V(190, 600), V(270, 360), V(350, 160)
  ],
  theme: { track: "#4a5a2a", trackEdge: "#1f2810", bgTop: "#1a2a14", bgBot: "#0a1208", nodeTint: "#d4ff7a", atmosphere: "A poison fen where the rot feels at home — the path itself festers." }
};

// ---------------------------------------------------------------------------
// Map 6 — "Cathedral" (a vaulted nave). Four full-width sweeps down the hall;
// central towers rake every pew. Grand + symmetric, long exposure.
// ---------------------------------------------------------------------------

const CATHEDRAL: MapDef = {
  key: "cathedral",
  name: "Cathedral",
  blurb: "A ruined nave — four full-width sweeps file past the pews. Central splash rakes the whole hall.",
  // Traced from the green guide line in sprites/maps/cathedral.png (4 full-width nave sweeps).
  path: [
    V(270, 40), V(54, 84.5), V(482, 85), V(492.5, 91), V(491.5, 194), V(47.5, 199),
    V(49, 309.5), V(492.5, 314.5), V(491, 424), V(47.5, 429.5), V(49, 539.5), V(488.5, 540),
    V(270, 675)
  ],
  nodes: [],
  theme: { track: "#5a4a2a", trackEdge: "#241c10", bgTop: "#241a30", bgBot: "#0c0a14", nodeTint: "#ffd98a", atmosphere: "Moonlight through shattered stained glass; the dead file between the pews." }
};

// ---------------------------------------------------------------------------
// Map 7 — "Chasm Bridge" (diagonal switchbacks across the abyss). Long open
// diagonals — favors range + anti-air over a bottomless red drop.
// ---------------------------------------------------------------------------

const CHASM: MapDef = {
  key: "chasm",
  name: "Chasm Bridge",
  blurb: "A bone bridge zig-zags across a bottomless red chasm — long diagonals reward range and anti-air.",
  // Traced from the green guide line in sprites/maps/chasm.png (full-width zig-zag diagonals).
  path: [
    V(55, 52.5), V(484, 135), V(53.5, 235), V(484, 337.5), V(56.5, 437.5), V(481, 537.5),
    V(57.5, 610), V(463.5, 660), V(468.5, 655)
  ],
  nodes: [],
  theme: { track: "#3a1f24", trackEdge: "#180a0c", bgTop: "#1c0e12", bgBot: "#080406", nodeTint: "#ff8a7a", atmosphere: "A narrow span over a red abyss — the dead don't fear the fall." }
};

// ---------------------------------------------------------------------------
// Map 8 — "Catacombs" (tight rectilinear maze). Many short corners pack the
// lane densely — a smaller, busier board where compact cores shine.
// ---------------------------------------------------------------------------

const CATACOMB: MapDef = {
  key: "catacomb",
  name: "Catacombs",
  blurb: "Cramped ossuary tunnels — many tight corners pack the lane dense. A smaller, busier board.",
  // Traced from the green guide line in sprites/maps/catacomb.png (tight right-angle maze).
  path: [
    V(52.5, 55), V(179.5, 56.5), V(176, 124.5), V(96.5, 125.5), V(96.5, 194.5), V(260, 199.5),
    V(255.5, 267), V(167.5, 267.5), V(166.5, 344.5), V(366.5, 346), V(366.5, 416.5), V(233, 419),
    V(232.5, 491), V(420.5, 495), V(425, 562.5), V(125.5, 567.5), V(119, 633), V(47.5, 652.5)
  ],
  nodes: [],
  theme: { track: "#4a3a2a", trackEdge: "#1c150e", bgTop: "#1a160f", bgBot: "#0a0806", nodeTint: "#e8d2a0", atmosphere: "Cramped ossuary tunnels; the walls are built from the fallen." }
};

// ---------------------------------------------------------------------------
// Registry + geometry helpers
// ---------------------------------------------------------------------------

export const MAP_LIST: MapDef[] = [SERPENTINE, CROSSBONES, EMBERFALL, FROSTMAW, TOXMIRE, CATHEDRAL, CHASM, CATACOMB];
export const MAPS: Record<string, MapDef> = Object.fromEntries(MAP_LIST.map((m) => [m.key, m]));
export const DEFAULT_MAP = SERPENTINE.key;

/** Precompute cumulative arc lengths for fast pointAt lookups. */
export function buildGeometry(def: MapDef): MapGeometry {
  const cum: number[] = [0];
  let total = 0;
  for (let i = 1; i < def.path.length; i += 1) {
    const a = def.path[i - 1];
    const b = def.path[i];
    total += Math.hypot(b.x - a.x, b.y - a.y);
    cum.push(total);
  }
  return { def, cum, length: total };
}

const GEO_CACHE = new Map<string, MapGeometry>();
export function geometryOf(mapKey: string): MapGeometry {
  let g = GEO_CACHE.get(mapKey);
  if (!g) {
    const def = MAPS[mapKey] ?? MAP_LIST[0];
    g = buildGeometry(def);
    GEO_CACHE.set(mapKey, g);
  }
  return g;
}

/** Map an arc-length progress (px) to an (x,y) on the track. Clamped to [0,length]. */
export function pointAt(geo: MapGeometry, prog: number): Vec2 {
  const path = geo.def.path;
  if (prog <= 0) return { ...path[0] };
  if (prog >= geo.length) return { ...path[path.length - 1] };
  const cum = geo.cum;
  let lo = 0;
  let hi = cum.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= prog) lo = mid;
    else hi = mid;
  }
  const a = path[lo];
  const b = path[lo + 1];
  const segLen = cum[lo + 1] - cum[lo] || 1;
  const t = (prog - cum[lo]) / segLen;
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/** 0..1 fraction of the way along the track. */
export function progressFrac(geo: MapGeometry, prog: number): number {
  return geo.length > 0 ? Math.min(1, Math.max(0, prog / geo.length)) : 0;
}

// ---------------------------------------------------------------------------
// Free placement geometry (shared by the server validator, client click, and
// the renderer's placement ghost — one source of truth for "can a tower go here").
// ---------------------------------------------------------------------------

/** Min distance from (x,y) to the track polyline (closest point over all segments). */
export function distToTrack(geo: MapGeometry, x: number, y: number): number {
  const path = geo.def.path;
  let best = Infinity;
  for (let i = 1; i < path.length; i += 1) {
    const a = path[i - 1];
    const b = path[i];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy || 1;
    let t = ((x - a.x) * dx + (y - a.y) * dy) / len2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const d = Math.hypot(x - (a.x + dx * t), y - (a.y + dy * t));
    if (d < best) best = d;
  }
  return best;
}

/**
 * Can a tower be placed at (x,y)? Inside the lane (with a margin), clear of the
 * track, and not overlapping an existing tower. `towers` is the placing side's
 * current towers (server passes Side.towers; client passes the snapshot's).
 */
export function isPlaceable(
  geo: MapGeometry,
  towers: ReadonlyArray<{ x: number; y: number }>,
  x: number,
  y: number
): boolean {
  if (x < TOWER_RADIUS || x > LANE_W - TOWER_RADIUS || y < TOWER_RADIUS || y > LANE_H - TOWER_RADIUS) return false;
  if (distToTrack(geo, x, y) < TRACK_CLEARANCE) return false;
  for (const t of towers) {
    const dx = t.x - x;
    const dy = t.y - y;
    if (dx * dx + dy * dy < TOWER_SPACING * TOWER_SPACING) return false;
  }
  return true;
}

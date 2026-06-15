/**
 * Platform Byte Racing — curated built-in tracks.
 *
 * A small pool of hand-authored race tracks (the multiplayer map pool + solo
 * variety) on top of the Starter Circuit. Built programmatically into the same
 * ASCII the canonical parser reads, so they replay byte-identically for every
 * client. Each is proven run+jump-completable by scripts/track-check.mjs (a
 * hold-right + auto-jump bot), which also calibrates the medal times below.
 */

import { parseAscii, makeFeelGarden } from "./level";
import type { Level, Medals } from "./types";

type Grid = string[][];

function grid(cols: number, rows: number): Grid {
  return Array.from({ length: rows }, () => Array.from({ length: cols }, () => "."));
}
function rect(g: Grid, r0: number, r1: number, c0: number, c1: number, ch: string): void {
  for (let r = r0; r <= r1; r++) {
    if (!g[r]) continue;
    for (let c = c0; c <= c1; c++) if (c >= 0 && c < g[r].length) g[r][c] = ch;
  }
}
function toRows(g: Grid): string[] {
  return g.map((r) => r.join(""));
}
function finishCol(g: Grid, col: number): void {
  for (let r = 0; r < g.length; r++) g[r][col] = "F";
}

// ---------------------------------------------------------------- Neon Sprint
// Flat, fast, a few jumpable gaps + an ice stretch + a boost pad. Rewards Speed.
function neonSprint(): Level {
  const COLS = 140;
  const ROWS = 20;
  const TOP = 16;
  const g = grid(COLS, ROWS);
  rect(g, TOP, ROWS - 1, 0, COLS - 1, "#"); // floor the whole way
  // jumpable gaps
  rect(g, TOP, ROWS - 1, 24, 26, ".");
  rect(g, TOP, ROWS - 1, 50, 52, ".");
  rect(g, TOP, ROWS - 1, 86, 88, ".");
  rect(g, TOP, ROWS - 1, 112, 114, ".");
  // ice cruise
  rect(g, TOP, ROWS - 1, 60, 78, "=");
  // boost pad up onto a small reward ledge
  g[TOP - 1][38] = "^";
  rect(g, TOP - 5, TOP - 5, 40, 46, "#");
  // checkpoints + spawn
  g[TOP - 1][3] = "S";
  g[TOP - 1][22] = "C";
  g[TOP - 1][84] = "C";
  g[TOP - 1][120] = "C";
  finishCol(g, COLS - 4);
  return parseAscii("Neon Sprint", toRows(g), { author: 9, gold: 12, silver: 18 });
}

// ---------------------------------------------------------------- Big Air
// Progressively wider bottomless gaps — carry speed (and dash / double jump) to
// clear the long leaps. A missed jump just costs a checkpoint respawn.
function bigAir(): Level {
  const COLS = 150;
  const ROWS = 20;
  const TOP = 16;
  const g = grid(COLS, ROWS);
  rect(g, TOP, ROWS - 1, 0, COLS - 1, "#"); // floor
  const gaps: [number, number][] = [
    [24, 26], // 3
    [48, 51], // 4
    [74, 78], // 5
    [100, 104], // 5
    [126, 130] // 5
  ];
  for (const [a, b] of gaps) rect(g, TOP, ROWS - 1, a, b, ".");
  g[TOP - 1][3] = "S";
  g[TOP - 1][40] = "C";
  g[TOP - 1][66] = "C";
  g[TOP - 1][92] = "C";
  g[TOP - 1][118] = "C";
  finishCol(g, COLS - 4);
  return parseAscii("Big Air", toRows(g), { author: 10, gold: 13, silver: 20 });
}

// ---------------------------------------------------------------- Slipstream
// Long low-friction ice with solid launch lips before each gap. Rewards Accel
// control (and carried momentum). Solid pads bracket the gaps so a bot/human
// always has grippy footing to jump from.
function slipstream(): Level {
  const COLS = 140;
  const ROWS = 20;
  const TOP = 16;
  const g = grid(COLS, ROWS);
  rect(g, TOP, ROWS - 1, 0, COLS - 1, "="); // ice floor
  // solid launch/landing lips bracketing each gap (and the start)
  const gaps = [34, 70, 104];
  rect(g, TOP, ROWS - 1, 0, 8, "#");
  for (const c of gaps) {
    rect(g, TOP, ROWS - 1, c - 5, c - 1, "#"); // takeoff lip
    rect(g, TOP, ROWS - 1, c, c + 2, "."); // the gap
    rect(g, TOP, ROWS - 1, c + 3, c + 7, "#"); // landing lip
  }
  g[TOP - 1][3] = "S";
  g[TOP - 1][52] = "C";
  g[TOP - 1][88] = "C";
  finishCol(g, COLS - 4);
  return parseAscii("Slipstream", toRows(g), { author: 10, gold: 13, silver: 20 });
}

// ---------------------------------------------------------------- Gauntlet Demo
// A short showcase of all four lethal traps (owner feedback #5): spike strip,
// sawblades, a strobing laser gate, and Thwomp crushers. Every hazard sits ABOVE
// a continuous floor and telegraphs before it kills, so it's threadable by
// careful run+jump+timing (a death just respawns you at the last checkpoint —
// time, not elimination). NOT in the TRACKS pool: the run+jump completability
// bot (scripts/track-check) can't time hazards, so this is human-curated and is
// reachable from the menu's Solo list + the multiplayer Custom lineup instead.
export function makeGauntletDemo(): Level {
  const COLS = 98;
  const ROWS = 20;
  const TOP = 16; // ground surface row; the body runs at row TOP-1
  const SURF = TOP - 1; // the row a standing byte occupies
  const g = grid(COLS, ROWS);
  rect(g, TOP, ROWS - 1, 0, COLS - 1, "#"); // continuous floor — always somewhere to land

  const put = (r: number, c: number, ch: string) => {
    if (g[r] && c >= 0 && c < COLS) g[r][c] = ch;
  };

  g[SURF][3] = "S";
  g[SURF][9] = "C";

  // 1) SPIKE strip — jump the 3-wide bed of spikes
  for (const c of [16, 17, 18]) put(SURF, c, "x");
  g[SURF][23] = "C";

  // 2) SAWS — single blades with landing gaps between them
  for (const c of [28, 33, 38]) put(SURF, c, "*");
  g[SURF][43] = "C";

  // 3) LASER gate — two strobing beams (3 tall); run through during the OFF window
  for (let r = SURF - 2; r <= SURF; r++) {
    put(r, 48, "!");
    put(r, 52, "!");
  }
  g[SURF][57] = "C"; // wait-here checkpoint before the crushers

  // 4) CRUSHERS / Thwomps — slam down through the gap; pass under when retracted
  put(SURF - 4, 61, "T");
  put(SURF - 4, 66, "T");
  g[SURF][72] = "C";

  // 5) finishing straight + a last spike hop into the gate
  for (const c of [80, 81]) put(SURF, c, "x");
  finishCol(g, COLS - 4);

  return parseAscii("⚠ Gauntlet Demo", toRows(g), { author: 16, gold: 24, silver: 40 });
}

export interface TrackDef {
  id: string;
  name: string;
  make: () => Level;
}

/** The pickable track pool (Starter first, then the curated set). */
export const TRACKS: TrackDef[] = [
  { id: "starter", name: "Starter Circuit", make: makeFeelGarden },
  { id: "sprint", name: "Neon Sprint", make: neonSprint },
  { id: "bigair", name: "Big Air", make: bigAir },
  { id: "slip", name: "Slipstream", make: slipstream }
];

export function getTrack(id: string): Level {
  return (TRACKS.find((t) => t.id === id) ?? TRACKS[0]).make();
}

export type { Medals };

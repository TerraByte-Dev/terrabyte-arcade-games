/**
 * Sudoku — the skill-based reward generator + verifier.
 *
 * Pure + server-only: the server generates a puzzle (many givens), keeps the
 * givens, and verifies the player's submission. Verification checks (a) the givens
 * are unchanged and (b) every row/column/box is a permutation of 1–N — so a client
 * can't just claim "solved"; it has to actually solve it. We never need to store
 * the full solution (any valid completion respecting the givens wins).
 *
 * Multiple sizes so it's actually approachable: a 4×4 "tiny", a 6×6 "easy", and the
 * classic 9×9 (now with MORE givens than before). Each level has its own box
 * geometry (bh = box height in rows, bw = box width in cols; grid side n = bh*bw)
 * and a scaled CYCLES prize.
 */

import { SUDOKU_LEVELS, DEFAULT_LEVEL, levelOf } from "../public/spins.js";

export { SUDOKU_LEVELS, DEFAULT_LEVEL, levelOf };

function shuffle(arr, rng) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const range = (n) => [...Array(n).keys()];

/**
 * Generate a random puzzle at `levelKey`. Starts from a known-valid base grid (the
 * standard pattern construction, valid for any box geometry) and applies only
 * validity-preserving transforms (digit relabel + band/stack shuffles), then blanks
 * cells. `rng` defaults to Math.random (injected in tests).
 * @returns {{ puzzle:number[], solution:number[], n, bh, bw, level, prize }} flat n*n arrays (0 = blank)
 */
export function generate(levelKey = DEFAULT_LEVEL, rng = Math.random) {
  const lvl = levelOf(levelKey);
  const { n, bh, bw, blanks } = lvl;

  // 1. base solved grid — pattern shift (r*bw + floor(r/bh) + c) mod n is a valid
  //    Latin/box square for any n = bh*bw.
  let g = [];
  for (let r = 0; r < n; r++) {
    g[r] = [];
    for (let c = 0; c < n; c++) g[r][c] = ((r * bw + Math.floor(r / bh) + c) % n) + 1;
  }
  // 2. relabel digits (permute 1–n)
  const perm = shuffle(range(n).map((i) => i + 1), rng);
  g = g.map((row) => row.map((v) => perm[v - 1]));
  // 3. permute rows: shuffle bands (groups of bh rows), then rows within each band
  const rowOrder = [];
  for (const b of shuffle(range(n / bh), rng)) for (const i of shuffle(range(bh), rng)) rowOrder.push(b * bh + i);
  g = rowOrder.map((r) => g[r]);
  // 4. permute columns: shuffle stacks (groups of bw cols), then cols within each stack
  const colOrder = [];
  for (const s of shuffle(range(n / bw), rng)) for (const i of shuffle(range(bw), rng)) colOrder.push(s * bw + i);
  g = g.map((row) => colOrder.map((c) => row[c]));

  const solution = [].concat(...g);
  const puzzle = solution.slice();
  for (const pos of shuffle(range(n * n), rng).slice(0, blanks)) puzzle[pos] = 0;
  return { puzzle, solution, n, bh, bw, level: lvl.key, prize: lvl.prize };
}

/**
 * Verify a submitted grid against the stored puzzle (the givens). Returns true only
 * when the givens are intact AND every row/column/box is a permutation of 1–n.
 */
export function verify(grid, puzzle, n = 9, bh = 3, bw = 3) {
  const cells = n * n;
  if (!Array.isArray(grid) || grid.length !== cells || !Array.isArray(puzzle) || puzzle.length !== cells) return false;
  for (let i = 0; i < cells; i++) {
    const v = grid[i];
    if (!Number.isInteger(v) || v < 1 || v > n) return false;
    if (puzzle[i] && puzzle[i] !== v) return false; // a given was tampered with
  }
  for (let i = 0; i < n; i++) {
    const row = new Set();
    const col = new Set();
    for (let j = 0; j < n; j++) {
      row.add(grid[i * n + j]);
      col.add(grid[j * n + i]);
    }
    if (row.size !== n || col.size !== n) return false;
  }
  // boxes: bh rows × bw cols each
  for (let br = 0; br < n / bh; br++) {
    for (let bc = 0; bc < n / bw; bc++) {
      const box = new Set();
      for (let r = 0; r < bh; r++) for (let c = 0; c < bw; c++) box.add(grid[(br * bh + r) * n + (bc * bw + c)]);
      if (box.size !== n) return false;
    }
  }
  return true;
}

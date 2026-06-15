/**
 * Spin / rewards definitions — the shared CYCLES top-up system.
 *
 * Pure + framework-free so it is BOTH served to the browser (it lives in
 * /public) AND imported by the casino server + the Node tests: the wheels,
 * cooldowns, and roll logic have ONE source of truth, so the prize the server
 * grants is always a real segment the client can animate to.
 *
 * Two spins build the bankroll back up so a bankrupt player can keep going
 * (works across every Byte Casino game, since they all wager the one bankroll):
 *   - a REGULAR spin every 30 min  (top prize 10,000)
 *   - a SUPER  spin every  6 hours (top prize 100,000)
 */

export const REGULAR_SPIN_MS = 30 * 60 * 1000; // 30 minutes
export const SUPER_SPIN_MS = 6 * 60 * 60 * 1000; // 6 hours
export const SUDOKU_MS = 60 * 60 * 1000; // a fresh sudoku puzzle every hour

// Sudoku difficulty levels — the single source of truth shared by client + server.
// Each has its box geometry (box bh×bw, grid side n = bh*bw), how many cells to
// blank, and a scaled CYCLES prize. The default is the 4×4 "tiny" so it's actually
// approachable (the old 9×9-only puzzle was brutal).
export const SUDOKU_LEVELS = {
  tiny: { key: "tiny", n: 4, bh: 2, bw: 2, blanks: 6, prize: 8000, label: "Tiny", grid: "4×4" },
  easy: { key: "easy", n: 6, bh: 2, bw: 3, blanks: 16, prize: 15000, label: "Easy", grid: "6×6" },
  classic: { key: "classic", n: 9, bh: 3, bw: 3, blanks: 30, prize: 30000, label: "Classic", grid: "9×9" },
};
export const DEFAULT_LEVEL = "tiny";
export const levelOf = (k) => SUDOKU_LEVELS[k] || SUDOKU_LEVELS[DEFAULT_LEVEL];

// Weighted prize wheels — 7 segments each, big prizes rare. The LAST segment is
// the advertised maximum (regular 10k, super 100k).
export const REGULAR_WHEEL = [
  { amount: 200, weight: 24 },
  { amount: 400, weight: 22 },
  { amount: 750, weight: 18 },
  { amount: 1500, weight: 15 },
  { amount: 3000, weight: 11 },
  { amount: 5000, weight: 7 },
  { amount: 10000, weight: 3 },
];

export const SUPER_WHEEL = [
  { amount: 7500, weight: 24 },
  { amount: 15000, weight: 22 },
  { amount: 25000, weight: 18 },
  { amount: 40000, weight: 15 },
  { amount: 60000, weight: 11 },
  { amount: 80000, weight: 7 },
  { amount: 100000, weight: 3 },
];

export const wheelFor = (kind) => (kind === "super" ? SUPER_WHEEL : REGULAR_WHEEL);
export const cooldownFor = (kind) => (kind === "super" ? SUPER_SPIN_MS : REGULAR_SPIN_MS);
export const isSpinKind = (k) => k === "regular" || k === "super";

/**
 * Roll a weighted wheel. `rnd` defaults to Math.random (injected in tests for
 * determinism). Returns { index, amount } — index lets the client spin the wheel
 * to the exact winning segment the server chose.
 */
export function rollWheel(kind, rnd = Math.random) {
  const wheel = wheelFor(kind);
  const total = wheel.reduce((a, w) => a + w.weight, 0);
  let r = rnd() * total;
  for (let i = 0; i < wheel.length; i++) {
    if ((r -= wheel[i].weight) < 0) return { index: i, amount: wheel[i].amount };
  }
  return { index: wheel.length - 1, amount: wheel[wheel.length - 1].amount };
}

/** ms until a spin of `kind` is available again, given its last-spin timestamp. */
export function readyInMs(kind, lastAt, now) {
  return Math.max(0, cooldownFor(kind) - (now - (lastAt || 0)));
}

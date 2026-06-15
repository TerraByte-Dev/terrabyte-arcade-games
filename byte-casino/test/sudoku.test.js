import { test } from "node:test";
import assert from "node:assert/strict";

import { generate, verify, SUDOKU_LEVELS, DEFAULT_LEVEL, levelOf } from "../lib/sudoku.js";

// a tiny deterministic rng for reproducible puzzles
const lcg = (seed) => () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);

test("every level generates a valid, solvable puzzle with the right givens count", () => {
  for (const lvl of Object.values(SUDOKU_LEVELS)) {
    const g = generate(lvl.key, lcg(12345));
    const cells = lvl.n * lvl.n;
    assert.equal(g.puzzle.length, cells, `${lvl.key} puzzle length`);
    assert.equal(g.solution.length, cells, `${lvl.key} solution length`);
    assert.equal(g.n, lvl.n);
    assert.equal(g.prize, lvl.prize);
    assert.equal(g.puzzle.filter((v) => v !== 0).length, cells - lvl.blanks, `${lvl.key} givens`);
    for (let i = 0; i < cells; i++) if (g.puzzle[i]) assert.equal(g.puzzle[i], g.solution[i]); // givens match
    assert.equal(verify(g.solution, g.puzzle, g.n, g.bh, g.bw), true, `${lvl.key} solution solves it`);
  }
});

test("the default level is the easy 4×4 tiny", () => {
  assert.equal(DEFAULT_LEVEL, "tiny");
  assert.equal(levelOf("tiny").n, 4);
  assert.equal(levelOf("bogus").key, "tiny"); // unknown → default
});

test("verify rejects an invalid completion, a tampered given, and a malformed grid (per level)", () => {
  for (const lvl of Object.values(SUDOKU_LEVELS)) {
    const { puzzle, solution, n, bh, bw } = generate(lvl.key, lcg(99));
    assert.equal(verify(solution, puzzle, n, bh, bw), true);

    // change a NON-given cell to a wrong value → breaks a row/col/box
    const blank = puzzle.findIndex((v) => v === 0);
    const badValidity = solution.slice();
    badValidity[blank] = (solution[blank] % n) + 1;
    assert.equal(verify(badValidity, puzzle, n, bh, bw), false, `${lvl.key} bad completion`);

    // change a GIVEN → caught by the givens check
    const given = puzzle.findIndex((v) => v !== 0);
    const tampered = solution.slice();
    tampered[given] = (puzzle[given] % n) + 1;
    assert.equal(verify(tampered, puzzle, n, bh, bw), false, `${lvl.key} tampered given`);

    // malformed: a blank, out of range, wrong length
    const withBlank = solution.slice();
    withBlank[0] = 0;
    assert.equal(verify(withBlank, puzzle, n, bh, bw), false);
    const outOfRange = solution.slice();
    outOfRange[0] = n + 1;
    assert.equal(verify(outOfRange, puzzle, n, bh, bw), false);
    assert.equal(verify(solution.slice(0, n * n - 1), puzzle, n, bh, bw), false);
  }
});

test("different seeds produce different puzzles", () => {
  assert.notDeepEqual(generate("classic", lcg(1)).solution, generate("classic", lcg(2)).solution);
});

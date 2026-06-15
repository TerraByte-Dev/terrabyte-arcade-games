/**
 * Shared rig for the determinism + golden-replay harness.
 *
 * Loads the COMPILED sim (dist-server/src/sim/index.js — the exact byte the
 * server runs, proven DOM-free by tsconfig.server's Node-only lib set) and
 * builds one deterministic input stream that exercises every movement verb.
 */

import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";

const require = createRequire(import.meta.url);
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const sim = require(path.join(ROOT, "dist-server/src/sim/index.js"));

const I = (o = {}) => ({ left: false, right: false, up: false, down: false, dash: false, flow: false, ...o });

/** A fixed ~700-tick demo: run, FLOW, jump+cut, charge super-jump, dash, slide, turn, idle. */
export function buildDemo() {
  const inputs = [];
  const rep = (n, mk) => {
    for (let i = 0; i < n; i++) inputs.push(mk(i));
  };

  rep(90, () => I({ right: true })); // sprint to build FLOW
  // flow held here, but on this pit-broken garden the meter rarely clears the 50%
  // gate before a respawn, so this mostly exercises input-packing + the gate's
  // "locked" path. FLOW *activation*/cooldown is asserted directly in
  // determinism-check.mjs (a flat track), independent of this geometry.
  rep(60, () => I({ right: true, flow: true }));
  inputs.push(I({ right: true, up: true })); // jump press
  rep(8, () => I({ right: true, up: true })); // hold (full height)
  rep(18, () => I({ right: true })); // release mid-air (no extra cut since apex passed)
  rep(24, () => I({})); // decelerate to ~stationary
  rep(46, () => I({ down: true })); // charge super-jump (rooted)
  inputs.push(I({})); // release → launch
  rep(20, () => I({ right: true })); // air-control right (rising)
  inputs.push(I({ right: true, up: true })); // DOUBLE JUMP mid-air (after super-jump)
  rep(14, () => I({ right: true })); // ride it (release up → variable-height cut applies)
  inputs.push(I({ right: true, dash: true })); // mid-air dash (chains after the double jump)
  rep(26, () => I({ right: true })); // ride the dash
  rep(44, () => I({ right: true })); // sprint again
  rep(30, () => I({ right: true, down: true })); // slide (carry momentum)
  rep(40, () => I({ left: true })); // hard turn (turn-assist)
  rep(40, () => I({})); // idle skid
  inputs.push(I({ up: true })); // hop
  inputs.push(I({ left: true, down: true, dash: true })); // diagonal dash
  rep(70, () => I({ left: true }));
  rep(60, () => I({ right: true, flow: true })); // flow held again (see gate note above)
  return inputs;
}

export function embedded(level, p) {
  const { TILE, isSolid } = sim;
  const pts = [
    [p.x + 3, p.y + 3],
    [p.x + p.w - 3, p.y + 3],
    [p.x + 3, p.y + p.h - 3],
    [p.x + p.w - 3, p.y + p.h - 3],
    [p.x + p.w / 2, p.y + p.h / 2]
  ];
  for (const [px, py] of pts) {
    if (isSolid(level, Math.floor(px / TILE), Math.floor(py / TILE))) return true;
  }
  return false;
}

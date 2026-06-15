/**
 * Platform Byte Racing — GOLDEN-REPLAY gate.
 *
 * Pins the EXACT outcome of a fixed input stream against the compiled sim. This
 * is the "the editor playtest is your first ghost, for free" guarantee: a
 * recorded run must reproduce to the bit, or replays/ghosts would desync.
 *
 *   node scripts/golden-replay.mjs           compare against scripts/golden.json
 *   node scripts/golden-replay.mjs --bless    (re-)record after intentional tuning
 *
 * Intentional feel changes MOVE the golden (that's correct — re-bless + commit).
 * Unintended drift (a refactor that changes motion) FAILS here.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { sim, buildDemo, ROOT } from "./sim-demo.mjs";

const { makeFeelGarden, defaultStats, replay } = sim;
const GOLDEN = path.join(ROOT, "scripts", "golden.json");

const level = makeFeelGarden();
const r = replay(level, defaultStats(), buildDemo());
const p = r.state.player;
const actual = {
  ticks: r.state.tick,
  digest: r.digest,
  finalX: Math.round(p.x * 64),
  finalY: Math.round(p.y * 64),
  finalVX: Math.round(p.vx * 64),
  finishTick: r.finishTick
};

const bless = process.argv.includes("--bless");

if (bless || !existsSync(GOLDEN)) {
  writeFileSync(GOLDEN, JSON.stringify(actual, null, 2) + "\n");
  console.log(`golden-replay: ${bless ? "re-blessed" : "no golden found — recorded"} → scripts/golden.json`);
  console.log(`  digest=${actual.digest}  finalX=${actual.finalX}  finalY=${actual.finalY}`);
  process.exit(0);
}

const golden = JSON.parse(readFileSync(GOLDEN, "utf8"));
const fields = ["ticks", "digest", "finalX", "finalY", "finalVX"];
const diffs = fields.filter((f) => golden[f] !== actual[f]);

if (diffs.length === 0) {
  console.log(`golden-replay: GATE PASSED ✓ (digest ${actual.digest}, ${actual.ticks} ticks)`);
} else {
  console.error("golden-replay: DRIFT — the sim's output changed:");
  for (const f of diffs) console.error(`  ${f}: golden=${golden[f]}  actual=${actual[f]}`);
  console.error("\nIf this was an intentional feel change, re-bless:\n  npm run bless:golden  (then commit scripts/golden.json)");
  process.exit(1);
}

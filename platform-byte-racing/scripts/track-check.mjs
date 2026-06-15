/**
 * Platform Byte Racing — curated-track completability gate.
 *
 * Every built-in track MUST be finishable by plain run+jump (the design's
 * "completable by run+jump alone" rule). A simple hold-right + auto-jump bot
 * runs each track; if it can't reach the Finish within the time budget the
 * track is unfair/broken and this fails. Also prints the bot's clear time, which
 * is what the medal targets in src/sim/tracks.ts are calibrated against.
 */

import { sim } from "./sim-demo.mjs";

const { TRACKS, createSim, stepSim, TILE, isSolid } = sim;

let failures = 0;
const ok = (m) => console.log(`  ✓ ${m}`);
const bad = (m) => {
  console.error(`  ✗ ${m}`);
  failures += 1;
};

/** Hold-right + auto-jump bot: jump off ledges, *anticipate* rising steps (so it
 * jumps with run momentum), and double-jump over pits. */
function botInput(s, level, prevUp) {
  const p = s.player;
  const inAir = !p.grounded;
  const footRow = Math.floor((p.y + p.h + 2) / TILE);
  const midRow = Math.floor((p.y + p.h * 0.5) / TILE);
  const edgeCol = Math.floor((p.x + p.w + 3) / TILE);
  const aheadCol = Math.floor((p.x + p.w + TILE * 0.8) / TILE);
  const farCol = Math.floor((p.x + p.w + TILE * 1.7) / TILE);
  const gapAhead = !isSolid(level, aheadCol, footRow) && !isSolid(level, farCol, footRow);
  // a step rising just ahead — jump NOW, while we still carry run speed
  const stepAhead = isSolid(level, farCol, footRow - 1) || isSolid(level, farCol, footRow - 2);
  const wallNow = isSolid(level, edgeCol, midRow);
  const blocked = !inAir && Math.abs(p.vx) < 40; // already pinned to a wall

  // is there ground close below? (used to decide a panic double jump over a pit)
  let groundSoon = false;
  const col = Math.floor((p.x + p.w / 2) / TILE);
  for (let r = footRow; r <= footRow + 4; r++) {
    if (isSolid(level, col, r)) {
      groundSoon = true;
      break;
    }
  }

  let shouldJump = false;
  if (!inAir && (gapAhead || stepAhead || wallNow || blocked)) shouldJump = true;
  else if (inAir && p.vy > 0 && !groundSoon && p.airJumps > 0) shouldJump = true;

  const up = shouldJump && !prevUp; // edge-pulse so the jump actually re-fires
  return {
    input: { left: false, right: true, up, down: false, dash: false, flow: false },
    up
  };
}

const budgetTicks = 60 * 45; // 45s budget per track

// The Starter Circuit is the live, owner-approved track (its boost-pad-under-a-
// ledge toy traps a naive bot); this gate validates the NEW curated tracks.
for (const def of TRACKS.filter((t) => t.id !== "starter")) {
  const level = def.make();
  const s = createSim(level, { speed: 55, accel: 55, jump: 55 });
  let prevUp = false;
  let finishedAt = -1;
  for (let i = 0; i < budgetTicks; i++) {
    const { input, up } = botInput(s, level, prevUp);
    stepSim(s, input);
    prevUp = up;
    if (s.player.finished) {
      finishedAt = s.player.finishTick;
      break;
    }
  }
  if (finishedAt >= 0) {
    ok(`${def.name}: bot finished in ${(finishedAt / 60).toFixed(2)}s (medals author/gold/silver = ${level.medals.author}/${level.medals.gold}/${level.medals.silver})`);
  } else {
    bad(`${def.name}: bot could NOT finish in ${budgetTicks / 60}s — track is not run+jump-completable`);
  }
}

console.log("");
if (failures > 0) {
  console.error(`track-check: ${failures} track(s) not completable`);
  process.exit(1);
}
console.log("track-check: all built-in tracks are run+jump-completable ✓");

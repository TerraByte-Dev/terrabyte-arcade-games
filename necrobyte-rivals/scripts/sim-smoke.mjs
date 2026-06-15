/**
 * Necrobyte Rivals — headless match smoke test.
 *
 * Runs a full bot-vs-bot match to a winner (or a time cap) with zero browser /
 * server — proof the pure sim drives a complete game — then replays it to confirm
 * determinism. Run via `npm run smoke`.
 */

import { createMatch, startCountdown, stepMatch } from "../dist-server/src/sim/engine.js";
import { stepBot, freshBot } from "../dist-server/server/bot.js";
import { roundOf } from "../dist-server/src/sim/content/index.js";
import { TICK_DT } from "../dist-server/src/sim/constants.js";

function runMatch(maxSeconds = 600) {
  const m = createMatch("serpentine", 2, false);
  startCountdown(m);
  const bots = [freshBot(), freshBot()];
  const maxTicks = Math.round(maxSeconds / TICK_DT);
  let towersBuilt = [0, 0];
  let sends = [0, 0];
  for (let i = 0; i < maxTicks; i += 1) {
    for (let s = 0; s < 2; s += 1) stepBot(m, s, bots[s], TICK_DT);
    stepMatch(m, TICK_DT);
    if (m.mode === "over") break;
  }
  towersBuilt = m.sides.map((s) => s.towers.length);
  return {
    winner: m.winner,
    mode: m.mode,
    seconds: Math.round(m.elapsed / 1000),
    round: roundOf(m.elapsed),
    lives: m.sides.map((s) => s.lives),
    cash: m.sides.map((s) => Math.round(s.cash)),
    eco: m.sides.map((s) => Math.round(s.ecoRate)),
    towers: towersBuilt
  };
}

const a = runMatch();
console.log("Match result:", JSON.stringify(a, null, 2));

// determinism: a second identical run must match
const b = runMatch();
const same = JSON.stringify(a) === JSON.stringify(b);
console.log(`Determinism: ${same ? "OK — identical replay" : "FAIL — diverged"}`);

if (a.mode !== "over") {
  console.log("WARN: match hit the time cap without a winner (bots stalemated). Not necessarily a bug, but worth a look.");
}
if (!same) process.exit(1);

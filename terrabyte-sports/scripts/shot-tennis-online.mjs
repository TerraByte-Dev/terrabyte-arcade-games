/**
 * Visual smoke for ONLINE tennis (M2): boot the built server, connect TWO clients
 * to a tennis match (room switches to tennis, bots fill the partner seats → 2v2),
 * and screenshot BOTH perspectives. Run after a build: node scripts/shot-tennis-online.mjs
 */
import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

const PORT = 3401;
const srv = spawn(process.execPath, ["dist-server/server/index.js"], {
  env: { ...process.env, PORT: String(PORT) },
  stdio: "ignore"
});

try {
  await sleep(1500);
  const browser = await chromium.launch({
    args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"]
  });
  const a = await browser.newPage({ viewport: { width: 960, height: 600 } });
  const b = await browser.newPage({ viewport: { width: 960, height: 600 } });
  for (const p of [a, b]) {
    await p.goto(`http://localhost:${PORT}/?e2e=1`);
    await p.waitForFunction(() => !!window.__ts, null, { timeout: 20000 });
  }
  await a.evaluate(() => window.__ts.startOnlineSport("tennis"));
  await sleep(600);
  await b.evaluate(() => window.__ts.startOnlineSport("tennis"));
  await sleep(600);
  await a.evaluate(() => window.__ts.ready(true));
  await b.evaluate(() => window.__ts.ready(true));
  await sleep(6500); // through countdown into a live point

  const sa = await a.evaluate(() => window.__ts.state());
  console.log("A:", JSON.stringify({ slot: sa.slot, mode: sa.mode, sport: sa.sport, phase: sa.view?.phase, n: sa.view?.players?.length }));
  await a.screenshot({ path: "playtest-tennis-online-a.png" }); // seat 0 (bottom)
  await b.screenshot({ path: "playtest-tennis-online-b.png" }); // seat 1 (top)

  await browser.close();
} finally {
  srv.kill();
}

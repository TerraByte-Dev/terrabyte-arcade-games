/**
 * Visual smoke for Tennis (M1): boot the built server, drive the channel into a
 * Tennis-vs-CPU match, and screenshot the live top-down court. Run after a build:
 *   node scripts/shot-tennis.mjs
 */
import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

const PORT = 3399;
const srv = spawn(process.execPath, ["dist-server/server/index.js"], {
  env: { ...process.env, PORT: String(PORT) },
  stdio: "ignore"
});

try {
  await sleep(1500);
  // The headless shell needs software WebGL (swiftshader) so Phaser's framebuffers work.
  const browser = await chromium.launch({
    args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"]
  });
  const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
  page.on("pageerror", (e) => console.error("PAGEERROR:", e.message));
  await page.goto(`http://localhost:${PORT}/?e2e=1`);
  await page.waitForFunction(() => !!window.__ts, null, { timeout: 20000 });

  // Channel → Tennis vs CPU, then ready up.
  await page.evaluate(() => window.__ts.startSport("tennis"));
  await sleep(300);
  await page.screenshot({ path: "playtest-tennis-lobby.png" });
  await page.evaluate(() => window.__ts.ready(true));
  await sleep(5200); // through the 3-2-1 countdown into a live point

  const state = await page.evaluate(() => {
    const s = window.__ts.state();
    return { screen: s.screen, mode: s.mode, phase: s.view?.phase, scoreA: s.view?.scoreA, scoreB: s.view?.scoreB };
  });
  console.log("STATE:", JSON.stringify(state));
  await page.screenshot({ path: "playtest-tennis.png" });

  // AIM CHECK: move the mouse to the OLD bug spot (bottom-center = your half) — the
  // crosshair must now sit on the opponent court (shallow), NOT pin to the net.
  await page.mouse.move(480, 505);
  await sleep(120);
  await page.screenshot({ path: "playtest-tennis-aim-short.png" });
  // ...then to the top-left — the crosshair must move DEEP + left (proves the mapping).
  await page.mouse.move(300, 170);
  await sleep(120);
  await page.screenshot({ path: "playtest-tennis-aim-deep.png" });

  // let a few points play out (the bot serves + rallies), then shoot again
  await sleep(6000);
  const state2 = await page.evaluate(() => {
    const s = window.__ts.state();
    return { phase: s.view?.phase, scoreA: s.view?.scoreA, scoreB: s.view?.scoreB };
  });
  console.log("STATE2:", JSON.stringify(state2));
  await page.screenshot({ path: "playtest-tennis-rally.png" });

  await browser.close();
} finally {
  srv.kill();
}

// Visual check for the Wii-style game CHANNEL overhaul: left detail + game list,
// live /presence roster, lobby match-settings, trimmed M menu. Spawns the built
// server, screenshots each surface. Run AFTER `npm run build`. Throwaway dev tool.
import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

const server = spawn("node", ["dist-server/server/index.js"], { stdio: "ignore", env: { ...process.env, PORT: "3000" } });
let browser;
try {
  await sleep(1500);
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 980, height: 640 } });
  await page.goto("http://localhost:3000/", { waitUntil: "load" });
  await sleep(2200); // Phaser boot
  await page.screenshot({ path: "playtest-channel-home.png" });

  // Browse the list with the keyboard → a coming-soon detail.
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await sleep(350);
  await page.screenshot({ path: "playtest-channel-browse.png" });
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await sleep(200);

  // A SECOND client joins online + readies → the home /presence roster fills in.
  const page2 = await browser.newPage({ viewport: { width: 980, height: 640 } });
  await page2.goto("http://localhost:3000/?e2e=1", { waitUntil: "load" });
  await sleep(2000);
  await page2.evaluate(() => window.__ts.startOnline());
  await sleep(1200);
  await page2.evaluate(() => window.__ts.ready(true));
  await sleep(3200); // let page1's /presence poll pick up the seated player
  await page.screenshot({ path: "playtest-channel-roster.png" });

  // Start vs CPU → the lobby (match settings now live HERE, not in M).
  const canvas = await page.$("canvas");
  const box = await canvas.boundingBox();
  const at = (gx, gy) => ({ x: box.x + box.width * (gx / 960), y: box.y + box.height * (gy / 600) });
  const playCpu = at(564, 450); // "Play vs CPU" button center
  await page.mouse.click(playCpu.x, playCpu.y);
  await sleep(900);
  await page.screenshot({ path: "playtest-channel-lobby.png" });

  // M = trimmed per-user menu (no innings / CPU difficulty).
  await page.keyboard.press("m");
  await sleep(450);
  await page.screenshot({ path: "playtest-channel-mmenu.png" });

  console.log("VERIFY_OK — channel-home, -browse, -roster, -lobby, -mmenu written");
} catch (e) {
  console.error("VERIFY_FAIL", e);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  server.kill();
}

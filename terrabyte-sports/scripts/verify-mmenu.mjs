// Visual + interaction check for the M menu (settings + records). Spawns the
// built server, opens the page, screenshots home → M menu, clicks Music to prove
// the menu is live. Run AFTER `npm run build`. Throwaway dev verification.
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
  await sleep(2200); // let Phaser boot the scene
  await page.screenshot({ path: "playtest-home.png" });

  // M opens this game's own menu.
  await page.keyboard.press("m");
  await sleep(450);
  await page.screenshot({ path: "playtest-mmenu.png" });

  // Click the Music row (game coords 480,191 → mapped through the canvas box).
  const canvas = await page.$("canvas");
  const box = await canvas.boundingBox();
  const at = (gx, gy) => ({ x: box.x + box.width * (gx / 960), y: box.y + box.height * (gy / 600) });
  const music = at(480, 191);
  await page.mouse.click(music.x, music.y);
  await page.mouse.click(music.x, music.y);
  await sleep(300);
  await page.screenshot({ path: "playtest-mmenu-music.png" });

  // M closes it again.
  await page.keyboard.press("m");
  await sleep(400);
  await page.screenshot({ path: "playtest-mmenu-closed.png" });

  console.log("VERIFY_OK — screenshots written: playtest-home, -mmenu, -mmenu-music, -mmenu-closed");
} catch (e) {
  console.error("VERIFY_FAIL", e);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  server.kill();
}

/**
 * Verify the UI feedback round: filled (non-blue) page background + the channel's
 * click-to-select / hover-to-highlight. WIDE viewport so the letterbox/dead space
 * around the 960×600 canvas is visible. Run after a build.
 */
import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

const PORT = 3402;
const srv = spawn(process.execPath, ["dist-server/server/index.js"], {
  env: { ...process.env, PORT: String(PORT) },
  stdio: "ignore"
});
try {
  await sleep(1500);
  const browser = await chromium.launch({
    args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"]
  });
  // Wider than the 1.6:1 canvas → side dead-space shows the page background.
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on("pageerror", (e) => console.error("PAGEERROR:", e.message));
  await page.goto(`http://localhost:${PORT}/`, { waitUntil: "load" });
  await sleep(2400); // Phaser boot
  await page.screenshot({ path: "playtest-ui-home.png" }); // background + default selection (Baseball)

  // Hover the Tennis row WITHOUT clicking — it should highlight, but Baseball stays
  // the committed selection (detail panel still Baseball). Canvas is centered+scaled;
  // find it and map game coords (960×600) to screen.
  const canvas = await page.$("#game-root canvas");
  const box = await canvas.boundingBox();
  const at = (gx, gy) => ({ x: box.x + box.width * (gx / 960), y: box.y + box.height * (gy / 600) });
  const tennisRow = at(680, 228); // 3rd row in the list (Tennis)
  await page.mouse.move(tennisRow.x, tennisRow.y);
  await sleep(250);
  await page.screenshot({ path: "playtest-ui-hover.png" }); // Tennis highlighted, Baseball still selected

  await browser.close();
} finally {
  srv.kill();
}

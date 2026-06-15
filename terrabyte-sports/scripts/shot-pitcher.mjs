// Visual check for the PITCHER duel HUD: the graded timing meter (green/yellow/red/
// black zones, feedback #19) + the scale-to-fit break-preview diagram for a big-break
// pitch aimed at an edge (no more clipping, feedback #20). Spawns the built server and
// joins TWO online clients — the second seat pitches in the top of the 1st, so we grab
// it directly (no half-flip needed). Selects the SLIDER (biggest lateral break) and aims
// at a corner. Run AFTER `npm run build`.
import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

const PORT = process.env.PORT || "3311";
const server = spawn("node", ["dist-server/server/index.js"], { stdio: "ignore", env: { ...process.env, PORT } });
let browser;
try {
  await sleep(1500);
  browser = await chromium.launch();
  const open = async () => {
    const page = await browser.newPage({ viewport: { width: 960, height: 600 }, deviceScaleFactor: 2 });
    await page.goto(`http://localhost:${PORT}/?e2e=1`, { waitUntil: "load" });
    await page.waitForFunction(() => !!window.__ts, null, { timeout: 20000 });
    await sleep(400);
    return page;
  };
  const p1 = await open();
  await p1.evaluate(() => window.__ts.startOnline());
  await sleep(800);
  const p2 = await open();
  await p2.evaluate(() => window.__ts.startOnline());
  await sleep(800);
  await p1.evaluate(() => window.__ts.ready(true));
  await p2.evaluate(() => window.__ts.ready(true));

  // Find whichever page is the PITCHER (role "pitch") once the match is playing.
  const roleOf = (pg) => pg.evaluate(() => window.__ts.state());
  let pitcher = null;
  const end = Date.now() + 25000;
  while (Date.now() < end && !pitcher) {
    for (const pg of [p1, p2]) {
      const s = await roleOf(pg);
      if (s?.mode === "playing" && s.role === "pitch") {
        pitcher = pg;
        break;
      }
    }
    await sleep(120);
  }
  if (!pitcher) {
    await p2.screenshot({ path: "playtest-pitcher-hud.png" });
    console.log("[shot-pitcher] never saw a pitcher role; captured a fallback frame");
  } else {
    const box = await (await pitcher.$("canvas")).boundingBox();
    const at = (gx, gy) => ({ x: box.x + box.width * (gx / 960), y: box.y + box.height * (gy / 600) });
    await pitcher.keyboard.press("3"); // SLIDER — biggest lateral break (worst case for clipping)
    const c = at(480 + 1.35 * 96, 300 - 1.35 * 120); // aim top-right corner (aimX≈+1.35, aimY≈−1.35)
    await pitcher.mouse.move(c.x, c.y);
    await sleep(600); // let the meter sweep + the diagram settle on the new aim/type
    await pitcher.screenshot({ path: "playtest-pitcher-hud.png" });
    const clip = (gx, gy, gw, gh) => ({
      x: box.x + box.width * (gx / 960),
      y: box.y + box.height * (gy / 600),
      width: box.width * (gw / 960),
      height: box.height * (gh / 600)
    });
    // Zoomed crops (deviceScaleFactor 2): the pitch panel (incl. the break diagram) and
    // the timing meter, so the zone colors + the full un-clipped slider arc are legible.
    await pitcher.screenshot({ path: "playtest-pitcher-panel.png", clip: clip(8, 132, 206, 406) });
    await pitcher.screenshot({ path: "playtest-pitcher-bar.png", clip: clip(330, 480, 300, 70) });
    console.log("[shot-pitcher] captured pitcher HUD + panel + bar crops");
  }
} finally {
  if (browser) await browser.close().catch(() => {});
  server.kill();
}

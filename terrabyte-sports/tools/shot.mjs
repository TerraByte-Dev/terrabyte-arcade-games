/**
 * Playtest screenshotter — boots the built game in headless chromium and grabs
 * the channel menu, the behind-the-plate DUEL view (a pitch in flight), and the
 * field view. Requires the server running. Saves PNGs to the game root.
 */
import { chromium } from "@playwright/test";

const base = process.env.BASE || "http://localhost:3211";
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1024, height: 720 } });

await page.goto(base + "/?e2e=1");
await page.waitForFunction(() => !!window.__ts, null, { timeout: 20000 });
await page.waitForTimeout(600);
await page.screenshot({ path: "playtest-home.png" });

await page.evaluate(() => window.__ts.startLocal());
await page.evaluate(() => window.__ts.ready(true));
await page.waitForFunction(() => window.__ts.state().mode === "playing", null, { timeout: 20000 });

let duel = false;
let field = false;
const end = Date.now() + 14000;
while (Date.now() < end && !(duel && field)) {
  const s = await page.evaluate(() => window.__ts.state());
  if (s?.mode === "playing") {
    // Capture the duel view mid-pitch (the new behind-the-plate read), then swing.
    if (!duel && s.role === "bat" && s.view?.pitch && s.view.pitch.u > 0.4 && s.view.pitch.u < 0.82) {
      await page.screenshot({ path: "playtest-duel.png" });
      duel = true;
    }
    if (!field && s.view?.live) {
      await page.screenshot({ path: "playtest-field.png" });
      field = true;
    }
    await page.evaluate(() => {
      const ts = window.__ts;
      const st = ts.state();
      if (st.role === "pitch") ts.pitch();
      else if (st.role === "bat") ts.swing();
    });
  }
  await page.waitForTimeout(45);
}
if (!duel) await page.screenshot({ path: "playtest-duel.png" });
if (!field) await page.screenshot({ path: "playtest-field.png" });

await browser.close();
console.log(`[shot] home + duel(${duel}) + field(${field})`);

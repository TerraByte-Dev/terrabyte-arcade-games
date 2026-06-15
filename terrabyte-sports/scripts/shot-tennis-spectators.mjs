/**
 * Visual smoke for the TENNIS SPECTATOR feature: one player starts an online
 * tennis match (bots fill the other seats); a handful of watchers connect as raw
 * WebSocket clients (no browser → no WebGL strain) and send {hello} with distinct
 * names+avatars. They seat as SPECTATORS (slot −1) and their Byte "pfp" should
 * appear in the PLAYER's stands. Screenshots the player's view.
 *   node scripts/shot-tennis-spectators.mjs
 */
import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { WebSocket } from "ws";

const PORT = 3408;
const srv = spawn(process.execPath, ["dist-server/server/index.js"], {
  env: { ...process.env, PORT: String(PORT) },
  stdio: "ignore"
});
const GL = ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"];

const WATCHERS = [
  { name: "Ava", avatar: { color: 0, cap: 1, skin: 2 } },
  { name: "Bodhi", avatar: { color: 1, cap: 3, skin: 0 } },
  { name: "Cleo", avatar: { color: 2, cap: 5, skin: 4 } },
  { name: "Dax", avatar: { color: 3, cap: 2, skin: 1 } },
  { name: "Esme", avatar: { color: 1, cap: 7, skin: 5 } }
];

let browser;
const sockets = [];
try {
  await sleep(1500);
  browser = await chromium.launch({ args: GL });
  const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
  await page.goto(`http://localhost:${PORT}/?e2e=1`);
  await page.waitForFunction(() => !!window.__ts, null, { timeout: 20000 });

  // PLAYER: online tennis vs bots, ready up, into a live rally.
  await page.evaluate(() => window.__ts.startOnlineSport("tennis"));
  await sleep(900);
  await page.evaluate(() => window.__ts.ready(true));
  await sleep(5200);

  // WATCHERS: raw WS clients connect mid-match → spectators (slot −1).
  for (const w of WATCHERS) {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
    await new Promise((res, rej) => {
      ws.on("open", res);
      ws.on("error", rej);
    });
    ws.send(JSON.stringify({ t: "hello", name: w.name, avatar: w.avatar }));
    sockets.push(ws);
    await sleep(200);
  }
  await sleep(2000); // let the player's room broadcast pick up the watchers + render

  const pstate = await page.evaluate(() => {
    const s = window.__ts.state();
    return { mode: s.mode, slot: s.slot, sport: s.sport, phase: s.view?.phase };
  });
  console.log("PLAYER:", JSON.stringify(pstate), "watchers:", sockets.length);

  await page.screenshot({ path: "playtest-tennis-spectators.png" });
} finally {
  sockets.forEach((w) => {
    try {
      w.close();
    } catch {}
  });
  if (browser) await browser.close();
  srv.kill();
}

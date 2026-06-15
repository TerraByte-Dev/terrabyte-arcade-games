import { test, expect, type Page } from "@playwright/test";

/**
 * Two real browser clients play an online match end-to-end. Proves: client boot,
 * the WebSocket session FSM (seat → ready → countdown → playing), the
 * authoritative sim, and that snapshots + events propagate IDENTICALLY to both
 * clients. A third client connecting mid-match is correctly a spectator.
 *
 * The client exposes a tiny gated hook (window.__ts) only with ?e2e in the URL.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
type TsState = {
  screen: string;
  mode?: string;
  slot?: number;
  role?: string;
  joinPending?: boolean;
  view?: { scoreAway: number; scoreHome: number; inning: number; outs: number } | null;
};

const state = (p: Page): Promise<TsState | null> => p.evaluate(() => (window as any).__ts?.state?.() ?? null);

async function boot(p: Page): Promise<void> {
  await p.goto("/?e2e=1");
  await p.waitForFunction(() => !!(window as any).__ts, null, { timeout: 25_000 });
}

async function driveOnce(p: Page): Promise<void> {
  await p.evaluate(() => {
    const ts = (window as any).__ts;
    const s = ts?.state?.();
    if (!s || s.mode !== "playing") return;
    if (s.role === "pitch") ts.pitch();
    else if (s.role === "bat") ts.swing();
  });
}

test("two clients play; authoritative state propagates identically; a third is a spectator", async ({ browser }) => {
  const a = await browser.newPage();
  const b = await browser.newPage();
  await boot(a);
  await boot(b);

  // Seat both as humans (first takes slot 0; second takes the bot's slot).
  await a.evaluate(() => (window as any).__ts.startOnline());
  await expect.poll(async () => (await state(a))?.slot ?? -2).toBeGreaterThanOrEqual(0);
  await b.evaluate(() => (window as any).__ts.startOnline());
  await expect.poll(async () => (await state(b))?.slot ?? -2).toBeGreaterThanOrEqual(0);

  // Ready up → countdown → playing on BOTH.
  await a.evaluate(() => (window as any).__ts.ready(true));
  await b.evaluate(() => (window as any).__ts.ready(true));
  await expect.poll(async () => (await state(a))?.mode).toBe("playing");
  await expect.poll(async () => (await state(b))?.mode).toBe("playing");

  // A third client connecting mid-match is a spectator (slot −1).
  const c = await browser.newPage();
  await boot(c);
  await c.evaluate(() => (window as any).__ts.startOnline());
  await expect.poll(async () => (await state(c))?.slot ?? 99).toBe(-1);

  // Drive both clients (pitch + swing) until the game has clearly progressed.
  const deadline = Date.now() + 18_000;
  while (Date.now() < deadline) {
    await driveOnce(a);
    await driveOnce(b);
    const sa = await state(a);
    const v = sa?.view;
    if (v && v.scoreAway + v.scoreHome + v.outs + (v.inning - 1) >= 1) break;
    await a.waitForTimeout(55);
  }

  const sa = await state(a);
  const sb = await state(b);
  const sc = await state(c);
  expect(sa?.view).toBeTruthy();

  // The game progressed (an out, a run, or an inning advance)…
  const va = sa!.view!;
  expect(va.scoreAway + va.scoreHome + va.outs + (va.inning - 1)).toBeGreaterThan(0);

  // …and every connected client sees the SAME authoritative state (propagation).
  for (const sx of [sb, sc]) {
    expect(sx!.view!.scoreAway).toBe(va.scoreAway);
    expect(sx!.view!.scoreHome).toBe(va.scoreHome);
    expect(sx!.view!.inning).toBe(va.inning);
    expect(sx!.view!.outs).toBe(va.outs);
  }

  await a.close();
  await b.close();
  await c.close();
});

import { test, expect, type Page } from "@playwright/test";

/**
 * Two clients play TENNIS online. Proves the single room SWITCHES to the tennis
 * sport (a connecting client asks for it), seats up to the sport's count (bots fill
 * the partner seats), runs the authoritative TennisSim, and propagates the tennis
 * view identically. We verify the match runs + propagates, not a full point.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
type TState = {
  screen: string;
  mode?: string;
  slot?: number;
  sport?: string;
  view?: { phase: string; scoreA: number; scoreB: number } | null;
};

const state = (p: Page): Promise<TState | null> => p.evaluate(() => (window as any).__ts?.state?.() ?? null);

async function boot(p: Page): Promise<void> {
  await p.goto("/?e2e=1");
  await p.waitForFunction(() => !!(window as any).__ts, null, { timeout: 25_000 });
}

test("two clients play tennis online; the room runs tennis; state propagates", async ({ browser }) => {
  const a = await browser.newPage();
  const b = await browser.newPage();
  await boot(a);
  await boot(b);

  // A asks the room to run tennis, then seats; wait until the room is actually tennis
  // BEFORE B joins (so B lands in the tennis room, not a stale baseball one).
  await a.evaluate(() => (window as any).__ts.startOnlineSport("tennis"));
  await expect.poll(async () => (await state(a))?.slot ?? -2).toBeGreaterThanOrEqual(0);
  await expect.poll(async () => (await state(a))?.sport).toBe("tennis");

  await b.evaluate(() => (window as any).__ts.startOnlineSport("tennis"));
  await expect.poll(async () => (await state(b))?.slot ?? -2).toBeGreaterThanOrEqual(0);
  await expect.poll(async () => (await state(b))?.sport).toBe("tennis");

  // Ready up → countdown → playing on both (bots fill the other seats).
  await a.evaluate(() => (window as any).__ts.ready(true));
  await b.evaluate(() => (window as any).__ts.ready(true));
  await expect.poll(async () => (await state(a))?.mode).toBe("playing");
  await expect.poll(async () => (await state(b))?.mode).toBe("playing");

  // Let the authoritative (bot-driven) match run a bit, then compare both views.
  await a.waitForTimeout(4500);
  const sa = await state(a);
  const sb = await state(b);
  expect(sa?.view).toBeTruthy();
  expect(["serve", "rally", "pointBreak", "gameOver"]).toContain(sa!.view!.phase);
  // Both connected clients see the SAME authoritative score (propagation).
  expect(sb!.view!.scoreA).toBe(sa!.view!.scoreA);
  expect(sb!.view!.scoreB).toBe(sa!.view!.scoreB);

  await a.close();
  await b.close();
});

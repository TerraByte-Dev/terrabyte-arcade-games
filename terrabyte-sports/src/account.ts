/**
 * Durable per-account store via arcade-api (see blueprints/07). Same-origin
 * `/api/*` (Caddy proxies it on every game subdomain, carrying the Cloudflare
 * Access email), so the same Google account = same record on any device.
 *
 *  - GET /api/profile   → the hub-chosen display name (read-only; the hub owns it)
 *  - GET /api/character  → our save blob ({ account } | null)
 *  - POST /api/character → our save blob (must be { v:1, … }, < ~24 KB)
 *
 * We store a tiny PvP win-loss record. EVERY call is best-effort: the game must
 * play fine offline and in local dev (where `/api/*` 404s) — never block on it.
 */

const VERSION = 1 as const;

export interface WinLoss {
  v: typeof VERSION;
  wins: number;
  losses: number;
}

export const emptyWinLoss = (): WinLoss => ({ v: VERSION, wins: 0, losses: 0 });

/** Adopt the hub display name so the player keeps one identity across every game. */
export async function adoptArcadeName(fallback: string): Promise<string> {
  try {
    const res = await fetch("/api/profile", { cache: "no-store" });
    if (!res.ok) return fallback;
    const { displayName } = (await res.json()) as { displayName?: string };
    return (typeof displayName === "string" && displayName.trim()) || fallback;
  } catch {
    return fallback; // offline / local dev — never block the game
  }
}

/** Load our durable W-L (survives cache-clears + new devices). Defaults on a miss. */
export async function loadWinLoss(): Promise<WinLoss> {
  try {
    const res = await fetch("/api/character", { cache: "no-store" });
    const { account } = (await res.json()) as { account?: Partial<WinLoss> | null };
    if (account && account.v === VERSION && typeof account.wins === "number" && typeof account.losses === "number") {
      return { v: VERSION, wins: Math.max(0, account.wins | 0), losses: Math.max(0, account.losses | 0) };
    }
    return emptyWinLoss();
  } catch {
    return emptyWinLoss();
  }
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;

/** Persist the W-L (debounced; keepalive so it flushes if the tab closes). Best-effort. */
export function saveWinLoss(rec: WinLoss): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fetch("/api/character", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ account: { v: VERSION, wins: rec.wins, losses: rec.losses } }),
      keepalive: true
    }).catch(() => {});
  }, 800);
}

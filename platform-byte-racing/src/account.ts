/**
 * Platform Byte Racing — durable per-user best-times store (arcade-api client).
 *
 * Mirrors the blueprint-07 pattern (the same shape as gauntlet's account.ts):
 * every game subdomain proxies /api/* to the shared arcade-api, which trusts the
 * Cloudflare Access email. So the client can, same-origin:
 *   GET  /api/whoami    -> { email }        the stable per-player key
 *   GET  /api/profile   -> { displayName }  the Wii/hub name
 *   GET  /api/character -> { account }       this game's durable save blob
 *   POST /api/character { account }          persist it back
 *
 * Our blob holds the player's BEST time per map (+ the build that set it) keyed by
 * the canonical mapKey, plus their last name/colour/build. It does NOT hold ghost
 * replay inputs — those stay in localStorage (pbr:pb:*), too big for the 24 KB cap.
 * Casual trust model (friends arcade): the client owns its own numbers.
 *
 * Local dev / standalone has no /api/* route, so every fetch 404s/errors — we fall
 * back to a per-browser uuid + a localStorage-cached blob. The game always boots.
 */

import type { Stats } from "./sim";
import type { Medal } from "./ghost";

const KEY_ID = "pbr:account-id"; // local-dev fallback identity
const KEY_CACHE = "pbr:account-cache"; // soft mirror of the server blob
const GAME_ID = "platform-byte-racing"; // explicit scope (correct in local dev too)

export interface PbrBest {
  time: number; // seconds (finishTick / 60)
  finishTick: number; // exact tick — the authoritative PB comparison
  stats: Stats; // the 215-pt build that set it
  medal: Medal;
  at: number; // epoch ms (stamped by the caller)
}
export interface PbrAccount {
  v: 1;
  name?: string;
  color?: string;
  build?: Stats;
  bests: Record<string, PbrBest>; // keyed by mapKey()
  plays?: Record<string, number>; // cumulative play count per mapKey (drives hub ordering)
  xp?: number; // cumulative XP (drives the universal level + cosmetic unlocks)
}

export function emptyAccount(): PbrAccount {
  return { v: 1, bests: {}, plays: {}, xp: 0 };
}

// ---- universal level / XP (max 100; an unlock every 5 levels; cosmetic only) ----
export const MAX_LEVEL = 100;
const XP_BASE = 150; // XP for level 1→2
const XP_STEP = 25; // added to each subsequent level-up requirement

/** Cumulative XP needed to REACH level L (level 1 = 0 XP). */
export function xpForLevel(L: number): number {
  const n = Math.max(0, Math.min(L, MAX_LEVEL) - 1);
  return n * XP_BASE + (XP_STEP * n * (n - 1)) / 2;
}
const XP_MAX = xpForLevel(MAX_LEVEL);

export function levelForXp(xp: number): number {
  let L = 1;
  while (L < MAX_LEVEL && xp >= xpForLevel(L + 1)) L++;
  return L;
}

/** Level + progress within the current level (for the XP bar). */
export function levelProgress(xp: number): { level: number; into: number; need: number; max: boolean } {
  const x = Math.max(0, Math.min(xp || 0, XP_MAX));
  const level = levelForXp(x);
  if (level >= MAX_LEVEL) return { level: MAX_LEVEL, into: 1, need: 1, max: true };
  const cur = xpForLevel(level);
  const next = xpForLevel(level + 1);
  return { level, into: x - cur, need: next - cur, max: false };
}

/** XP earned for one finished hub race. */
export function computeRunXp(o: { medal: Medal; isPB: boolean; won: boolean }): number {
  let xp = 50; // finishing
  if (o.medal === "author") xp += 120;
  else if (o.medal === "gold") xp += 60;
  else if (o.medal === "silver") xp += 25;
  if (o.isPB) xp += 40;
  if (o.won) xp += 40; // 1st across a multiplayer race
  return xp;
}

/** Add XP (capped at the level-100 ceiling). Returns the new total. */
export function awardXp(acc: PbrAccount, gain: number): number {
  acc.xp = Math.min((acc.xp ?? 0) + Math.max(0, Math.floor(gain)), XP_MAX);
  return acc.xp;
}

let _email: string | null = null;
let _saveTimer: ReturnType<typeof setTimeout> | null = null;
let _pending: PbrAccount | null = null;

async function getJson(url: string): Promise<Record<string, unknown> | null> {
  try {
    const r = await fetch(url, { headers: { Accept: "application/json" } });
    if (!r.ok) return null;
    return (await r.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Resolve + cache the player's account key (verified email, else local uuid). */
export async function resolveIdentity(): Promise<string> {
  const who = await getJson("/api/whoami");
  if (who && typeof who.email === "string" && who.email) {
    _email = who.email;
    return who.email;
  }
  return fallbackId();
}

/** Did /api/whoami confirm a verified arcade identity? (Then a failed character
 *  load = backend hiccup → protect the save, not "brand-new player".) */
export function hasVerifiedIdentity(): boolean {
  return _email !== null;
}

function fallbackId(): string {
  let id = "";
  try {
    id = localStorage.getItem(KEY_ID) ?? "";
  } catch {
    /* ignore */
  }
  if (!id) {
    id = cryptoId();
    try {
      localStorage.setItem(KEY_ID, id);
    } catch {
      /* ignore */
    }
  }
  return id;
}

/** The Wii/hub display name, or "" if none set / local dev. */
export async function resolveName(): Promise<string> {
  const p = await getJson("/api/profile");
  return p && typeof p.displayName === "string" ? p.displayName.trim() : "";
}

export type AccountLoad =
  | { status: "loaded"; account: PbrAccount; live: boolean } // live: from backend (vs cache mirror)
  | { status: "empty" } // backend AFFIRMATIVELY confirmed no save (brand-new player)
  | { status: "failed" }; // backend unreadable + no cache — know nothing; do not clobber

/** Fetch the durable blob. arcade-api answers 200 `{ account: <blob>|null }`, so
 *  null is a CONFIRMED "no save"; a 5xx / network error / local-dev HTML response
 *  yields no parseable account and falls back to the cache, else "failed". */
export async function fetchAccount(): Promise<AccountLoad> {
  const r = await getJson(`/api/character?gameId=${encodeURIComponent(GAME_ID)}&clientId=${encodeURIComponent(fallbackId())}`);
  if (r && "account" in r) {
    const a = (r as Record<string, unknown>).account;
    if (a && typeof a === "object") {
      saveCache(a);
      return { status: "loaded", account: normalize(a), live: true };
    }
    return { status: "empty" };
  }
  const cached = loadCache();
  return cached ? { status: "loaded", account: cached, live: false } : { status: "failed" };
}

const MAX_BESTS = 150; // keep the blob well under arcade-api's ~24 KB cap

/** Drop the oldest bests (by `at`) if the map count grows past the budget, so the
 *  blob never silently exceeds the arcade-api body cap (a heavy editor user could
 *  otherwise accumulate hundreds of ugc-* keys and have saves silently rejected). */
function pruneBests(account: PbrAccount): void {
  const keys = Object.keys(account.bests);
  if (keys.length <= MAX_BESTS) return;
  keys
    .sort((a, b) => (account.bests[a].at || 0) - (account.bests[b].at || 0))
    .slice(0, keys.length - MAX_BESTS)
    .forEach((k) => delete account.bests[k]);
}

/** Persist the blob back to arcade-api (+ local cache). Debounced. */
export function saveAccount(account: PbrAccount): void {
  pruneBests(account);
  saveCache(account);
  _pending = account;
  if (_saveTimer) return;
  _saveTimer = setTimeout(() => {
    _saveTimer = null;
    const a = _pending;
    _pending = null;
    if (a) flush(a);
  }, 2000);
}

function flush(account: PbrAccount): void {
  try {
    void fetch("/api/character", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ account, gameId: GAME_ID, clientId: fallbackId() }),
      keepalive: true
    }).catch(() => {
      /* offline / backend down — the localStorage cache still holds it */
    });
  } catch {
    /* fetch unavailable — ignore */
  }
}

/** The stable per-browser id (durable in localStorage) — used as the player key
 *  when aggregating play counts server-side (survives reconnects on this browser). */
export function browserId(): string {
  return fallbackId();
}

/** Bump a map's cumulative play count. Returns the new total. */
export function recordPlay(acc: PbrAccount, key: string): number {
  if (!acc.plays) acc.plays = {};
  acc.plays[key] = (acc.plays[key] || 0) + 1;
  return acc.plays[key];
}

/** Update a map's best IF this run is faster (or first). Returns true if stored. */
export function recordBest(acc: PbrAccount, key: string, best: PbrBest): boolean {
  const prev = acc.bests[key];
  if (prev && prev.finishTick <= best.finishTick) return false;
  acc.bests[key] = best;
  return true;
}

/** Cosmetic rank derived purely from earned medals (no content gating). */
export function deriveRank(acc: PbrAccount): { label: string; tier: number } {
  let a = 0;
  let g = 0;
  let s = 0;
  for (const k in acc.bests) {
    const m = acc.bests[k].medal;
    if (m === "author") a++;
    else if (m === "gold") g++;
    else if (m === "silver") s++;
  }
  const score = a * 3 + g * 2 + s;
  if (score >= 16) return { label: "Legend", tier: 4 };
  if (score >= 9) return { label: "Ace", tier: 3 };
  if (score >= 4) return { label: "Pro", tier: 2 };
  if (score >= 1) return { label: "Racer", tier: 1 };
  return { label: "Rookie", tier: 0 };
}

/** Defensive: coerce an unknown blob into a valid PbrAccount (drops junk). */
function normalize(a: unknown): PbrAccount {
  const acc = emptyAccount();
  if (!a || typeof a !== "object") return acc;
  const o = a as Record<string, unknown>;
  if (typeof o.name === "string") acc.name = o.name;
  if (typeof o.color === "string") acc.color = o.color;
  if (typeof o.xp === "number" && Number.isFinite(o.xp) && o.xp >= 0) acc.xp = Math.min(Math.floor(o.xp), xpForLevel(MAX_LEVEL));
  if (o.build && typeof o.build === "object") acc.build = o.build as Stats;
  if (o.plays && typeof o.plays === "object") {
    acc.plays = {};
    for (const [k, v] of Object.entries(o.plays as Record<string, unknown>)) {
      const n = Number(v);
      if (Number.isFinite(n) && n > 0) acc.plays[k] = Math.floor(n);
    }
  }
  if (o.bests && typeof o.bests === "object") {
    for (const [k, v] of Object.entries(o.bests as Record<string, unknown>)) {
      if (v && typeof v === "object") {
        const b = v as Record<string, unknown>;
        // require a finite, positive finishTick — reject NaN/Infinity/≤0 junk so a
        // corrupt/hand-edited blob can't surface a garbage "best" time in the UI.
        if (typeof b.finishTick === "number" && Number.isFinite(b.finishTick) && b.finishTick > 0 && b.stats && typeof b.stats === "object") {
          const time = typeof b.time === "number" && Number.isFinite(b.time) && b.time > 0 ? b.time : b.finishTick / 60;
          acc.bests[k] = {
            time,
            finishTick: b.finishTick,
            stats: b.stats as Stats,
            medal: (b.medal as Medal) ?? "none",
            at: typeof b.at === "number" && Number.isFinite(b.at) ? b.at : 0
          };
        }
      }
    }
  }
  return acc;
}

function saveCache(a: unknown): void {
  try {
    localStorage.setItem(KEY_CACHE, JSON.stringify(a));
  } catch {
    /* private mode / quota */
  }
}
function loadCache(): PbrAccount | null {
  try {
    const s = localStorage.getItem(KEY_CACHE);
    return s ? normalize(JSON.parse(s)) : null;
  } catch {
    return null;
  }
}
function cryptoId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `acct-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
  }
}

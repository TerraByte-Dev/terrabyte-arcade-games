/**
 * Necrobyte Rivals — per-user progression (client-side, localStorage).
 *
 * The arcade server is RAM-only, so progression lives in the browser (mirrors the
 * gauntlet's account/vault pattern): a stable per-browser uuid + profile holding
 * spendable XP, lifetime XP (drives account level), unlocked towers, and per-tower
 * mastery (gates the T3/T4 ultimate rows). "Unlock the few you want fast; master
 * all takes a while." Pure data + localStorage — no DOM, no network.
 */

const KEY_ID = "nbr:account-id";
const KEY_PROFILE = "nbr:profile";

export interface Profile {
  v: 1; // save-blob schema version (durable store requires v===1)
  uuid: string;
  name: string;
  xp: number; // spendable bank (unlocks + mastery draw from this)
  lifetimeXp: number; // never spent; drives account level
  level: number;
  unlockedTowers: string[];
  mastery: Record<string, number>; // towerKey -> 0 | 1 (Adept/T3) | 2 (Master/T4)
  lastWinDay: string;
  stats: { matches: number; wins: number; kills: number; bestRound: number };
}

/** Free from day one — one role each so the game is winnable immediately. */
export const STARTERS = ["average_joe", "cannoneer", "mage", "plague_doctor"];

/** XP to unlock each non-starter tower. */
export const UNLOCK_COST: Record<string, number> = {
  shinobi: 250,
  monk: 300,
  cryomancer: 400,
  renegade: 450,
  pyromancer: 550,
  crusader: 650,
  bombardier: 800,
  droid: 1000,
  // Anime Legends — premium hero unlocks
  ronin: 900,
  flame_ace: 1000,
  straw_captain: 1200,
  // Soulbound — premium life-gift unlocks
  soulbinder: 1000,
  wraithcaller: 1100,
  revenant_caller: 1300,
  // Bank — premium economy engine (dual XP + cash aura)
  bank: 1400
};

/** Mastery: Adept opens the T3 rows, Master opens T4. */
export const MASTERY_COST = [0, 350, 900]; // index by target tier (1=Adept, 2=Master)

// XP earn rates (awarded client-side off already-broadcast sim events). 4× pass per
// hub feedback "Increase XP gain rate by x4" — unlock/master towers a lot faster.
export const XP = {
  trashKill: 2,
  miniBossKill: 20,
  behemothKill: 60,
  roundSurvived: 16,
  matchWin: 320,
  matchLoss: 140,
  firstWinOfDay: 600
};

function cryptoId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `id-${Math.floor(Math.random() * 1e9).toString(36)}`;
  }
}
function read<T>(key: string): T | null {
  try {
    const s = localStorage.getItem(key);
    return s ? (JSON.parse(s) as T) : null;
  } catch {
    return null;
  }
}
function write(key: string, val: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    /* ignore */
  }
}
function accountId(): string {
  let id = read<string>(KEY_ID);
  if (!id) {
    id = cryptoId();
    write(KEY_ID, id);
  }
  return id;
}

/** Cumulative XP to reach a level: 150·(L-1) + 25·(L-1)². */
export function xpForLevel(level: number): number {
  const n = Math.max(0, level - 1);
  return 150 * n + 25 * n * n;
}
export function levelForXp(lifetimeXp: number): number {
  let lvl = 1;
  while (xpForLevel(lvl + 1) <= lifetimeXp) lvl += 1;
  return lvl;
}
/** {level, into this level, needed for next} for an XP bar. */
export function levelProgress(lifetimeXp: number): { level: number; into: number; need: number } {
  const level = levelForXp(lifetimeXp);
  const base = xpForLevel(level);
  const next = xpForLevel(level + 1);
  return { level, into: lifetimeXp - base, need: next - base };
}

function normStats(s: unknown): Profile["stats"] {
  const r = (s && typeof s === "object" ? s : {}) as Record<string, unknown>;
  return {
    matches: Math.max(0, Number(r.matches) || 0),
    wins: Math.max(0, Number(r.wins) || 0),
    kills: Math.max(0, Number(r.kills) || 0),
    bestRound: Math.max(0, Number(r.bestRound) || 0)
  };
}

/**
 * Build a valid in-memory Profile from any partial source — the localStorage
 * cache OR a durable blob from arcade-api (which omits uuid/name). Starters are
 * always re-added (the game must stay winnable), level is recomputed from
 * lifetimeXp, and mastery is clamped to {1,2}.
 */
function coerceProfile(raw: unknown, defaultName: string): Profile {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const lifetimeXp = Math.max(0, Number(r.lifetimeXp) || 0);
  const unlocked = Array.isArray(r.unlockedTowers)
    ? (r.unlockedTowers as unknown[]).filter((t): t is string => typeof t === "string")
    : [];
  for (const s of STARTERS) if (!unlocked.includes(s)) unlocked.push(s);
  const mastery: Record<string, number> = {};
  if (r.mastery && typeof r.mastery === "object") {
    for (const [k, v] of Object.entries(r.mastery as Record<string, unknown>)) {
      const n = Number(v);
      if (n === 1 || n === 2) mastery[k] = n;
    }
  }
  return {
    v: 1,
    uuid: typeof r.uuid === "string" && r.uuid ? r.uuid : accountId(),
    name: typeof r.name === "string" && r.name ? r.name : defaultName,
    xp: Math.max(0, Number(r.xp) || 0),
    lifetimeXp,
    level: levelForXp(lifetimeXp),
    unlockedTowers: unlocked,
    mastery,
    lastWinDay: typeof r.lastWinDay === "string" ? r.lastWinDay : "",
    stats: normStats(r.stats)
  };
}

/** Instant, synchronous boot profile from the localStorage cache (or a fresh one). */
export function loadProfile(defaultName: string): Profile {
  const p = coerceProfile(read<Record<string, unknown>>(KEY_PROFILE) ?? {}, defaultName);
  write(KEY_PROFILE, p);
  return p;
}

/** Persist progression: instant localStorage cache + debounced durable POST. */
export function saveProfile(p: Profile): void {
  p.v = 1;
  write(KEY_PROFILE, p); // instant per-browser cache (also the offline fallback)
  queueDurableSave(p); // debounced cross-device save to arcade-api
}

// --- queries ---
export function isStarter(key: string): boolean {
  return STARTERS.includes(key);
}
export function isUnlocked(p: Profile, key: string): boolean {
  return p.unlockedTowers.includes(key);
}
export function unlockCost(key: string): number {
  return UNLOCK_COST[key] ?? 0;
}
export function masteryTier(p: Profile, key: string): number {
  return p.mastery[key] ?? 0;
}
/** Highest upgrade TIER buyable on `key` given mastery: T1/T2 always; T3 needs Adept; the T4+T5
 *  ultimates need Master (the 5-2-0 cap raise — Master unlocks the whole ultimate path). */
export function maxBuyableTier(p: Profile, key: string): number {
  const mt = masteryTier(p, key);
  return mt >= 2 ? 5 : 2 + mt; // 0->2, Adept->3, Master->5
}

// --- mutations (caller saves) ---
export function addXp(p: Profile, amount: number): void {
  if (amount <= 0) return;
  p.xp += amount;
  p.lifetimeXp += amount;
  p.level = levelForXp(p.lifetimeXp);
}
export function tryUnlock(p: Profile, key: string): boolean {
  if (isUnlocked(p, key)) return false;
  const cost = unlockCost(key);
  if (p.xp < cost) return false;
  p.xp -= cost;
  p.unlockedTowers.push(key);
  return true;
}
export function tryMastery(p: Profile, key: string): boolean {
  const cur = masteryTier(p, key);
  if (cur >= 2 || !isUnlocked(p, key)) return false;
  const cost = MASTERY_COST[cur + 1];
  if (p.xp < cost) return false;
  p.xp -= cost;
  p.mastery[key] = cur + 1;
  return true;
}

/** today's date key for first-win-of-day. */
export function todayKey(): string {
  try {
    return new Date().toISOString().slice(0, 10);
  } catch {
    return "0";
  }
}

// ---------------------------------------------------------------------------
// Durable, cross-device save via arcade-api (same-origin /api/*, behind Caddy).
//
// The backend keys each save by ${verified-Access-email}::${gameId-from-subdomain},
// so the client sends NO identity and NO game id — just GET/POST /api/character.
// The stored blob is PROGRESSION ONLY: the verified email is the key (uuid dropped)
// and the display name comes from /api/profile (name dropped). In local dev /api/*
// 404s, every call no-ops, and the localStorage cache is the only store. Trust
// model: casual/solo progression → the client blob is trusted, no re-validation.
// ---------------------------------------------------------------------------

const VERSION = 1 as const;

/** The progression-only durable blob (no uuid/name; identity is the server key). */
interface SaveBlob {
  v: 1;
  xp: number;
  lifetimeXp: number;
  unlockedTowers: string[];
  mastery: Record<string, number>;
  lastWinDay: string;
  stats: Profile["stats"];
}

let _email: string | null = null;
let _persist = true; // gated off only when a VERIFIED backend's load failed (protect the save)
let _saveTimer: ReturnType<typeof setTimeout> | null = null;
let _pending: Profile | null = null;

async function getJson(url: string): Promise<Record<string, unknown> | null> {
  try {
    const r = await fetch(url, { headers: { Accept: "application/json" }, cache: "no-store" });
    if (!r.ok) return null;
    return (await r.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Resolve the verified arcade email (present in prod, absent in local dev). */
export async function resolveIdentity(): Promise<void> {
  const who = await getJson("/api/whoami");
  _email = who && typeof who.email === "string" && who.email ? who.email : null;
}

/** True once /api/whoami confirmed a verified identity (i.e. a real durable backend exists). */
export function hasVerifiedIdentity(): boolean {
  return _email !== null;
}

/** The hub display name the player chose, or "" if none set / local dev. */
export async function resolveName(): Promise<string> {
  const p = await getJson("/api/profile");
  return p && typeof p.displayName === "string" ? p.displayName.trim() : "";
}

export type ProfileLoad =
  | { status: "loaded"; raw: unknown } // backend returned a real save blob (or its mirror)
  | { status: "empty" } // backend AFFIRMATIVELY confirmed no save for this identity
  | { status: "failed" }; // backend unreadable — caller must NOT clobber a real save

/**
 * GET the durable save. arcade-api answers 200 `{account:<blob>|null}`, so
 * `account:null` is a CONFIRMED empty; a 404 / 5xx / local-dev HTML response
 * yields no parseable body (getJson→null) and is treated as a failure.
 */
export async function fetchDurable(): Promise<ProfileLoad> {
  const r = await getJson("/api/character");
  if (r && "account" in r) {
    const a = (r as Record<string, unknown>).account;
    if (a && typeof a === "object") return { status: "loaded", raw: a };
    return { status: "empty" };
  }
  return { status: "failed" };
}

/** Reconstruct an in-memory Profile from a durable blob + the hub name; refresh the cache. */
export function profileFromDurable(raw: unknown, name: string): Profile {
  const p = coerceProfile(raw, name);
  write(KEY_PROFILE, p);
  return p;
}

/** Stop durable POSTs for this session (a verified backend's load failed → don't overwrite it). */
export function disableDurablePersist(): void {
  _persist = false;
}

function toBlob(p: Profile): SaveBlob {
  return {
    v: VERSION,
    xp: p.xp,
    lifetimeXp: p.lifetimeXp,
    unlockedTowers: p.unlockedTowers,
    mastery: p.mastery,
    lastWinDay: p.lastWinDay,
    stats: p.stats
  };
}

function queueDurableSave(p: Profile): void {
  if (!_persist) return;
  _pending = p;
  if (_saveTimer) return;
  _saveTimer = setTimeout(() => {
    _saveTimer = null;
    const a = _pending;
    _pending = null;
    if (a) flushDurable(a);
  }, 1500);
}

function flushDurable(p: Profile): void {
  try {
    void fetch("/api/character", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ account: toBlob(p) }), // server keys by identity::game
      keepalive: true // still flushes if the tab is closing
    }).catch(() => {
      /* offline / backend down — the localStorage cache still holds it */
    });
  } catch {
    /* fetch unavailable — ignore */
  }
}

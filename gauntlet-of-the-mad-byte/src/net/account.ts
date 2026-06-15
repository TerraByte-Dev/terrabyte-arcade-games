/**
 * Gauntlet of the Mad Byte — account identity + durable store (arcade-api client).
 *
 * In the live arcade every game subdomain proxies /api/* to the shared arcade-api
 * (Caddy `import arcade_home`), which trusts the Cloudflare Access email. So the
 * CLIENT can, same-origin:
 *   GET  /api/whoami    -> { email }        the stable per-player account key
 *   GET  /api/profile   -> { displayName }  the Wii/hub name
 *   GET  /api/character -> { account }       this game's durable save blob
 *   POST /api/character { account }          persist it back
 * The game SERVER is network-isolated from arcade-api, so the client mediates and
 * gossips the blob to the server (same trust model as the vault).
 *
 * Local dev / standalone has no /api/* route, so every fetch 404s/errors — we
 * fall back to a per-browser uuid + a localStorage-cached blob. The game must
 * always boot. P1 wires this in (identity + name + durable store) WITHOUT
 * consuming the blob into gameplay yet; later phases consume it.
 */

import type { Account } from "../../shared/account";

const KEY_ID = "gmb:account-id"; // local-dev fallback identity
const KEY_CACHE = "gmb:account-cache"; // soft mirror of the server blob
/**
 * This game's id — arcade-api scopes the durable save per game (key =
 * email::gameId, blueprint 07). In production the subdomain provides it, but we
 * also pass it EXPLICITLY so the scope is correct in local dev (no subdomain).
 */
const GAME_ID = "gauntlet-of-the-mad-byte";

let _email: string | null = null;
let _saveTimer: ReturnType<typeof setTimeout> | null = null;
let _pending: Account | null = null;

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

/**
 * Did /api/whoami confirm a verified arcade identity? When true there IS a
 * durable backend, so a failed `/api/character` load means "backend hiccup —
 * protect the save", NOT "brand-new player". When false we're standalone/local
 * (the localStorage cache is the only store) and may start fresh safely.
 */
export function hasVerifiedIdentity(): boolean {
  return _email !== null;
}

/** The account key resolved by resolveIdentity() (email or local uuid). */
export function accountKey(): string {
  return _email ?? fallbackId();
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

/**
 * The outcome of trying to load the durable save — DISTINGUISHING a confirmed
 * "no save yet" from a "couldn't reach the backend". This matters because the
 * caller gossips the account to the game server, which then echoes it and the
 * client PERSISTS it back (a destructive write). Gossiping an EMPTY account on a
 * transient failure would overwrite a real save with a fresh level-1 wizard — the
 * exact inverse of "gear survives re-entry". So a failed load must NOT become an
 * empty persist.
 */
export type AccountLoad =
  | { status: "loaded"; account: Account; live: boolean } // live: read from the backend (vs the cache mirror)
  | { status: "empty" } // backend AFFIRMATIVELY confirmed this identity has no save (brand-new player)
  | { status: "failed" }; // backend unreadable + no cache — we know nothing; do not clobber

/**
 * Fetch the durable account blob. arcade-api always answers 200 with
 * `{ account: <blob> | null }`, so `account:null` is a CONFIRMED "no save"; a
 * 5xx / network error / local-dev SPA-HTML response yields no parseable account
 * (getJson → null) and is treated as a failure (cache fallback, else "failed").
 */
export async function fetchAccount(): Promise<AccountLoad> {
  // Pass the SAME clientId fallback the POST uses, so GET/POST key identically when
  // there is no verified email (the verified email always wins in production and
  // ignores the clientId, so this is harmless there).
  const r = await getJson(`/api/character?gameId=${encodeURIComponent(GAME_ID)}&clientId=${encodeURIComponent(fallbackId())}`);
  if (r && "account" in r) {
    const a = (r as Record<string, unknown>).account;
    if (a && typeof a === "object") {
      saveCache(a);
      return { status: "loaded", account: a as Account, live: true };
    }
    return { status: "empty" }; // arcade-api confirmed: no save for this identity
  }
  // Backend unreadable (5xx / network / local-dev HTML fallback). Prefer the soft
  // cache mirror so a returning player keeps their gear through a backend blip;
  // only "failed" when we truly have nothing to go on. live:false flags that this
  // came from the cache, NOT a confirmed backend read (the legacy-vault migration
  // must not run/clear off a cache read during an outage).
  const cached = loadCache();
  return cached ? { status: "loaded", account: cached, live: false } : { status: "failed" };
}

/** Persist the account blob back to arcade-api (+ local cache). Debounced. */
export function saveAccount(account: Account): void {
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

function flush(account: Account): void {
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

function saveCache(a: unknown): void {
  try {
    localStorage.setItem(KEY_CACHE, JSON.stringify(a));
  } catch {
    /* private mode / quota */
  }
}
function loadCache(): Account | null {
  try {
    const s = localStorage.getItem(KEY_CACHE);
    return s ? (JSON.parse(s) as Account) : null;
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

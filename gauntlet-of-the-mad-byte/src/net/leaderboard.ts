/**
 * Gauntlet of the Mad Byte — client-side leaderboard + account (localStorage).
 *
 * Durable state lives ENTIRELY client-side (perma-death / no-DB). The shared
 * board is gossiped: on connect we send our stored board, the server union-merges
 * by per-life uuid and re-broadcasts; we persist every broadcast. Best-effort by
 * design — never "fixed" with a volume.
 */

import type { BoardEntry } from "../../shared/protocol";

const KEY_BOARD = "gmb:board";
const KEY_ACCOUNT = "gmb:account";

export interface Account {
  fame: number;
  bestLife: number;
  highestLevel: number;
  graveyard: BoardEntry[];
}

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private mode / quota */
  }
}

export function loadBoard(): BoardEntry[] {
  const b = read<BoardEntry[]>(KEY_BOARD, []);
  return Array.isArray(b) ? b : [];
}
export function saveBoard(entries: BoardEntry[]): void {
  write(KEY_BOARD, entries.slice(0, 50));
}
export function mergeBoard(local: BoardEntry[], incoming: BoardEntry[]): BoardEntry[] {
  const seen = new Map<string, BoardEntry>();
  for (const e of [...local, ...incoming]) if (e && typeof e.uuid === "string" && !seen.has(e.uuid)) seen.set(e.uuid, e);
  return [...seen.values()].sort((a, b) => b.glory - a.glory).slice(0, 50);
}

export function loadAccount(): Account {
  const a = read<Account>(KEY_ACCOUNT, { fame: 0, bestLife: 0, highestLevel: 0, graveyard: [] });
  return {
    fame: a.fame || 0,
    bestLife: a.bestLife || 0,
    highestLevel: a.highestLevel || 0,
    graveyard: Array.isArray(a.graveyard) ? a.graveyard : []
  };
}
export function saveAccount(a: Account): void {
  write(KEY_ACCOUNT, a);
}
export function recordLife(entry: BoardEntry): Account {
  const a = loadAccount();
  a.fame += entry.glory;
  a.bestLife = Math.max(a.bestLife, entry.glory);
  a.highestLevel = Math.max(a.highestLevel, entry.level);
  a.graveyard.unshift(entry);
  a.graveyard = a.graveyard.slice(0, 20);
  saveAccount(a);
  return a;
}

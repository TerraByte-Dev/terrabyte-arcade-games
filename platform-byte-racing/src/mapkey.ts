/**
 * Platform Byte Racing — the ONE canonical map key.
 *
 * There is no `Level.id` — PBs key on `level.name`, curated tracks carry a stable
 * `TrackDef.id`, and editor / gauntlet maps have only a name. This helper is the
 * single keying authority shared by the durable per-user best store, the friends
 * best-times gossip protocol, and the map-card lookups. If any of those keyed by
 * something else, "your best" and "friends best" would silently desync.
 *
 * Curated tracks → their `TrackDef.id` ("starter" / "sprint" / …). Everything
 * else (gauntlet demo, editor maps) → a `ugc-<slug>` so it can never collide with
 * a curated id.
 */

import { TRACKS } from "./sim";

export function slug(s: string): string {
  // Cap at 44 so "ugc-" + slug stays ≤ 48 chars — the server's board key validator
  // (BOARD_KEY_RE) rejects anything longer, which would silently desync a long-named
  // UGC map's friends-board row from its (locally-stored) durable best.
  const base = s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "map";
  return base.slice(0, 44).replace(/-+$/g, "") || "map";
}

const NAME_TO_ID = new Map(TRACKS.map((t) => [t.name, t.id]));

export function mapKey(name: string): string {
  return NAME_TO_ID.get(name) ?? "ugc-" + slug(name);
}

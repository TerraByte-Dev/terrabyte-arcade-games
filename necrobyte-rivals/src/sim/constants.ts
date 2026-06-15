/**
 * Necrobyte Rivals — simulation tunables (sim space, DOM-free).
 *
 * Every number the game balances lives here or in src/sim/content/*. Values obey
 * the design bible's "Canon & reconciliation" decisions: persistent eco rate with
 * decay + soft cap, startCash 650,
 * startLives 200, send floor 10, sacrifice lockout 45s.
 *
 * COORDINATE CONTRACT: each lane is simulated in a fixed canonical box
 * (LANE_W x LANE_H). The server simulates there always; the client maps that box
 * into whatever screen space the lane panel occupies. Both ends import these.
 */

export const TICK_HZ = 60;
export const TICK_DT = 1 / TICK_HZ;
export const SNAP_HZ = 30;

/** Max humans sharing a match container: 2 (1v1) or 4 (2v2). */
export const MAX_PLAYERS = 4;

// ---------------------------------------------------------------------------
// Lane geometry (canonical, shared by server + client)
// ---------------------------------------------------------------------------

/** Canonical lane box. A map's track polyline + build nodes live in this space. */
export const LANE_W = 540;
export const LANE_H = 720;

// ---------------------------------------------------------------------------
// Match flow
// ---------------------------------------------------------------------------

export const COUNTDOWN_SECS = 3; // ready-up 3-2-1 before a match starts
export const PAUSE_BUDGET_MS = 60_000; // per-player HOME-pause budget per match

// ---------------------------------------------------------------------------
// Economy (eco rework: PERSISTENT eco — no decay; income = base + ecoRate +
// the sum of your towers' ecoYield. ecoRate grows from eco-sends and is SPENT by
// negative-eco "power" sends; towers add passive eco by composition. See
// economy.ts `ecoIncome()` + content/sends.ts + content/towers.ts `ecoYield`.)
// ---------------------------------------------------------------------------

export const START_CASH = 900; // open with two towers
export const START_LIVES = 200; // 1v1, per player
export const START_TEAM_LIVES = 250; // 2v2, shared (reserved for the 2v2 build)

export const ECO_TICK_MS = 4000; // pay income every 4s — faster, more payout events
export const BASE_ECO = 100; // guaranteed drip per tick even with zero sends/towers (= $25/s, paid every 4s)
export const MAX_ECO_RATE = 300; // NO LONGER ENFORCED — eco has no top cap (feedback); kept for reference/tests. ecoRate is only floored at 0.
export const SEND_FLOOR = 15; // cheapest legal send cost (anti-spam vs the bigger wallet)

// Send queue (BTD-Battles anti-spam): clicking SEND enqueues on YOUR side (cost + eco
// charged up front); the queue is drained SERIALLY — each send WAITS a charge time, then
// deploys its bodies one per `spacing` (deployment time) into the rival's lane, then the
// next begins. So sending costs real time (no instant spam / infinite-eco farm). Hidden
// from the rival (sender-only). Per-send spacing lives in content/sends.ts.
export const SEND_QUEUE_MAX = 16; // most sends you can have stacked in the queue at once (raised — less eco jail)

// Anti-spam click floor: the minimum real time between two of YOUR sends. Very light — just enough
// to stop a literal double-fire, not to gate eco. Enforced on BOTH ends (client + engine.applySend).
export const SEND_COOLDOWN_MS = 40;

// Global send SPEED multiplier (feedback: "troops should send 3× faster"). The engine divides BOTH
// the charge wait AND the per-body deploy spacing by this, so the whole send pipeline is N× faster
// while keeping each send's relative pacing. One dial — bump it to make sending snappier still.
export const SEND_SPEED = 3;

// Send CHARGE WAIT depends on the send's ROLE (content/sends.ts `sendChargeWait(send)`):
//   • ECO sends (ecoBump > 0): NEAR-INSTANT — spam them to grow economy fast.
//   • POWER / GIFT sends (ecoBump ≤ 0): timed by cost — they can't be machine-gunned.
//   • RUSH sends: an explicit short `wait` override (fast despite high cost) — the all-in play.
export const SEND_WAIT_ECO_MIN = 0.15; // cheapest eco send charges this fast
export const SEND_WAIT_ECO_MAX = 0.5; // even a pricey eco send stays snappy
export const SEND_WAIT_ECO_PER_COST = 0.004; // tiny cost slope for eco sends
export const SEND_WAIT_POWER_MIN = 1.0; // a power/gift send is never faster than this
export const SEND_WAIT_POWER_MAX = 2.8; // ceiling for the priciest power/gift sends
export const SEND_WAIT_POWER_PER_COST = 0.05; // cost slope for power/gift sends

// Tier POWER multiplier (feedback: "a tier-3 upgrade should feel like 10× a tier-2"). Indexed by a
// tower's HIGHEST invested tier, multiplied into its folded damage + DoT magnitudes. Tiers 0–2 are
// untouched (early game unchanged); the jump lands at tier 3 (~10× a tier-2 board) and ramps to T5.
export const TIER_POWER = [1, 1, 1, 6.5, 18, 45] as const;

export const SELL_REFUND = 0.8; // fraction of spent cash returned when selling a tower
export const SACRIFICE_LOCKOUT_MS = 45_000; // per-player cooldown between sacrifice sends (reserved)

// ---------------------------------------------------------------------------
// Free placement (BTD6-style — place towers anywhere off the track)
// ---------------------------------------------------------------------------

export const TOWER_RADIUS = 20; // tower footprint radius in lane units (also the build margin from lane edges)
export const TOWER_SPACING = 38; // min center-to-center distance between two towers
export const TRACK_CLEARANCE = 30; // min distance from a tower center to the track centerline (keeps it off the path)

// ---------------------------------------------------------------------------
// Waves (deterministic baseline stream — identical & mirrored for both sides)
// ---------------------------------------------------------------------------

export const ROUND_SECS = 26; // a "round" of pacing; difficulty steps each round (longer = gentler escalation, feedback: slower game)
export const SPAWN_GAP_START = 1.6; // seconds between baseline spawns at round 0 (slower opening)
export const SPAWN_GAP_MIN = 0.5; // floor on spawn gap as rounds escalate
export const SPAWN_GAP_DECAY = 0.95; // gap *= this each round (gentler ramp)
export const HP_RAMP_PER_ROUND = 0.16; // baseline creep HP scales +16%/round (compounding)

// ---------------------------------------------------------------------------
// Status-effect bookkeeping
// ---------------------------------------------------------------------------

export const POISON_MAX_STACKS = 6; // cap on simultaneous poison stacks per creep
export const STATUS_NONE_SLOW = 1; // slowFactor when unaffected

// ---------------------------------------------------------------------------
// Detection / sabotage
// ---------------------------------------------------------------------------

/** A sent troop's detection-jam lasts this long on the defender's lane. */
export const DETECTION_JAM_MS = 4500;

// ---------------------------------------------------------------------------
// 4-2-0 crosspath rule
// ---------------------------------------------------------------------------

export const MAX_TIER_PRIMARY = 5; // a full (ultimate) path can reach tier 5 (raised 4→5; legality is data-driven via path length)
export const MAX_TIER_CAPPED = 2; // the designated utility path caps at tier 2
export const MAX_TIER_SECONDARY = 2; // the non-primary invested path caps at tier 2

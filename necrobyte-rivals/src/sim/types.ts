/**
 * Necrobyte Rivals — simulation type model (DOM-free, shared server + client).
 *
 * Three layers live here:
 *   1. CONTENT definitions (TowerDef, CreepDef, SendDef, MapDef) — static data
 *      authored in src/sim/content/*. Pure data, no behavior.
 *   2. RUNTIME state (Tower, Creep, Side, MatchState) — what the sim mutates.
 *   3. SimEvent — fire-and-forget cues the step emits for client sound/fx.
 */

import type { Vec2 } from "./math";

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------

export type DamageType =
  | "physical"
  | "pierce"
  | "arcane"
  | "holy"
  | "fire"
  | "cold"
  | "lightning"
  | "poison"
  | "true";

export type TargetMode = "first" | "last" | "strong" | "close";

export type CreepProp =
  | "camo" // needs a detector tower in range to be targeted
  | "armored" // reduces physical/pierce damage by `armor`
  | "regen" // heals over time
  | "flying" // only anti-air towers can hit it
  | "fortified" // (flavor / extra-hp marker)
  | "swarm" // many cheap bodies
  | "boss"
  | "behemoth";

export type Category = "marksmen" | "siege" | "arcane" | "shadow" | "support";

export type Origin = "wave" | "send";

export type EffectKind = "slow" | "freeze" | "burn" | "poison" | "curse" | "mark";

// ---------------------------------------------------------------------------
// 1. CONTENT — tower definitions & upgrade trees
// ---------------------------------------------------------------------------

/** A status effect a tower applies on hit. */
export interface AppliedEffect {
  kind: EffectKind;
  durationMs: number;
  /** slowFactor (0..1) for slow; dps for burn/poison; amp (>1) for curse/mark. */
  magnitude: number;
}

/** Fully-resolved combat stats for a tower at a given upgrade configuration. */
export interface TowerStats {
  damage: number;
  dmgType: DamageType;
  rate: number; // shots per second
  range: number; // px (also the detection radius when `detect`)
  pierce: number; // number of creeps one shot passes through (1 = single target)
  splash: number; // AoE radius around the struck creep (0 = none)
  detect: boolean; // sees camo creeps
  antiAir: boolean; // can target flying creeps
  bossBonus: number; // damage multiplier vs boss/behemoth (1 = none)
  armorIgnore: number; // 0..1 fraction of a creep's armor ignored
  effects: AppliedEffect[]; // statuses applied on hit
  // Support auras — buffs this tower grants to OTHER friendly towers in range.
  auraRange: number; // 0 = grants no aura
  auraDmgMul: number; // damage multiplier given to towers in aura range (1 = none)
  auraRateMul: number; // fire-rate multiplier given to towers in aura range (1 = none)
}

/** A single upgrade tier: a declarative patch over the tower's stats. */
export interface TierEffect {
  name: string;
  cost: number;
  desc: string;
  add?: Partial<
    Pick<
      TowerStats,
      | "damage"
      | "rate"
      | "range"
      | "pierce"
      | "splash"
      | "bossBonus"
      | "armorIgnore"
      | "auraRange"
      | "auraDmgMul"
      | "auraRateMul"
    >
  >;
  mul?: Partial<Pick<TowerStats, "damage" | "rate" | "range" | "splash">>;
  set?: Partial<Pick<TowerStats, "detect" | "antiAir" | "dmgType">>;
  /** Effects this tier grants. Merged by kind (strongest magnitude/duration wins). */
  effects?: AppliedEffect[];
}

export interface PathDef {
  name: string;
  /** An ultimate path holds up to 5 tiers (5-2-0 rule); the tower's `cappedPath` has exactly 2. */
  tiers: TierEffect[];
}

export interface TowerDef {
  key: string;
  name: string;
  category: Category;
  cost: number;
  /**
   * Passive eco this tower adds to its owner's income each eco tick, while built.
   * The strategic lever: cheap/support towers out-economize elite damage towers,
   * so your board composition is itself an economy choice. Folded into income by
   * `ecoIncome()` (no decay) — selling the tower removes the contribution.
   */
  ecoYield: number;
  base: TowerStats;
  /** Paths A, B, C. */
  paths: [PathDef, PathDef, PathDef];
  /** Index (0/1/2) of the utility path that can only reach tier 2. */
  cappedPath: number;
  /** Key into the SENDS registry — this tower's Basic attack-troop. */
  basicSend: string;
  blurb: string;
  /** Single-glyph placeholder shown on the category token until art exists. */
  token: string;
  /** Bank-style support: while built, boosts the owner's CASH income (eco). `base` applies just for
   *  owning one; `perTier` scales with the eco path's invested tier. Folded by `ecoIncome()`. */
  ecoAura?: { base: number; perTier: number; path: number };
  /** Bank-style support: while built, boosts the owner's XP GAIN rate (read client-side from the
   *  snapshot). `base` applies for owning one; `perTier` scales with the XP path's invested tier. */
  xpAura?: { base: number; perTier: number; path: number };
}

// ---------------------------------------------------------------------------
// 1. CONTENT — creeps (undead bestiary + sent troops)
// ---------------------------------------------------------------------------

export interface CreepDef {
  key: string;
  name: string;
  hp: number;
  speed: number; // px/s along the track
  armor: number; // 0..1 reduction vs physical/pierce
  regen: number; // hp/s (0 if none)
  props: CreepProp[];
  bounty: number;
  leak: number; // lives lost if it reaches the end
  /** Life-GIFT troops (soul-leech family): deal 0 leak damage to the rival, but GIVE the
   *  SENDER this many lives when they reach the rival's end. The enemy can let them pass
   *  for free — but it heals the sender. */
  lifeGainOnLeak?: number;
  splitInto?: string; // on death, spawn children
  splitCount?: number;
  /** Sent-troop sabotage applied to the DEFENDER's lane while this troop lives. */
  sabotage?: "jamDetection";
  token: string; // placeholder glyph
  color: string; // render fill
  radius: number; // render + splash hit size
}

// ---------------------------------------------------------------------------
// 1. CONTENT — sends (basic attack-troops)
// ---------------------------------------------------------------------------

export interface SendDef {
  key: string;
  name: string;
  fromTower: string; // tower key whose troop this is
  cost: number; // sendCost (>= SEND_FLOOR)
  ecoBump: number; // ecoRate gained per send
  creep: string; // CreepDef key spawned in the opponent lane
  count: number; // bodies per send
  spacing: number; // DEPLOYMENT time — seconds between each body once deploying
  desc: string;
  // Charge WAIT before deploying is normally derived by ROLE (content/sends.ts `sendChargeWait()`):
  // eco sends near-instant, power/gift sends timed by cost. `wait` here is an OPTIONAL OVERRIDE used
  // by RUSH sends (fast despite high cost).
  wait?: number;
  // Display/feel tag for the send card. "rush" = pricey massive fast wave that tanks your eco.
  tag?: "eco" | "power" | "gift" | "rush";
  // Path-unlocked VARIANT: this send only becomes available once you own `fromTower` AND it has
  // invested `unlock.path` to at least `unlock.minTier`. Base sends (no unlock) are always available
  // once you own the tower.
  unlock?: { path: number; minTier: number };
}

// ---------------------------------------------------------------------------
// 1. CONTENT — maps (geometric tracks)
// ---------------------------------------------------------------------------

/** Per-map visual theme (Bloons-style biome). Renderer reads it; pure data. */
export interface MapTheme {
  track: string; // track surface fill
  trackEdge: string; // dark casing under the track
  bgTop: string; // lane background gradient top
  bgBot: string; // lane background gradient bottom
  nodeTint: string; // build-node accent
  atmosphere: string; // one-line flavor
}

export interface MapDef {
  key: string;
  name: string;
  /** Track polyline in canonical lane space (LANE_W x LANE_H). */
  path: Vec2[];
  /** Build node positions beside the track. */
  nodes: Vec2[];
  blurb: string;
  theme?: MapTheme;
}

/** Precomputed geometry for a map (cumulative arc lengths). */
export interface MapGeometry {
  def: MapDef;
  cum: number[]; // cumulative length up to each path vertex
  length: number; // total track length
}

// ---------------------------------------------------------------------------
// 2. RUNTIME — status, creeps, towers, sides, match
// ---------------------------------------------------------------------------

export interface PoisonStack {
  until: number; // ms timestamp
  dps: number;
}

export interface CreepStatus {
  slowFactor: number; // 1 normal; <1 slowed
  slowUntil: number;
  freezeUntil: number; // frozen (no movement) while now < this
  burnUntil: number;
  burnDps: number;
  poison: PoisonStack[];
  curseUntil: number;
  curseAmp: number; // incoming damage multiplier (>1)
  markUntil: number;
  markAmp: number;
}

export interface Creep {
  id: number;
  type: string; // CreepDef key
  origin: Origin;
  sentBy: number; // side that sent it (origin "send"); -1 for waves
  prog: number; // arc-length progress along the track (px)
  hp: number;
  hpMax: number;
  speed: number;
  armor: number;
  regen: number;
  props: CreepProp[];
  bounty: number;
  leak: number;
  lifeGainOnLeak: number; // 0 normally; >0 for soul-leech troops (heal the sender on leak)
  status: CreepStatus;
  splitInto?: string;
  splitCount?: number;
  sabotage?: "jamDetection";
  radius: number;
  alive: boolean;
}

export interface Tower {
  id: number;
  def: string; // TowerDef key
  x: number; // free-placement position in canonical lane space
  y: number;
  tiers: [number, number, number]; // invested tier per path (A,B,C)
  lastPath: number; // last path upgraded (0/1/2; -1 if none) — render picks the dominant path's sprite
  target: TargetMode;
  cooldown: number; // seconds until the tower can fire again
  facing: number; // angle to last target (render)
  flashUntil: number; // ms; muzzle-flash timer for render
  spent: number; // total cash sunk (for sell refund)
}

/** A send queued on YOUR side (hidden from the rival). Cash + ecoBump are paid at enqueue.
 *  The queue is processed SERIALLY: the FRONT item waits `timer` (its troop's wait time),
 *  then deploys its bodies one per `spacing` (deployment time) directly into the rival's
 *  lane; only when it finishes does the next queued send begin its own wait. */
export interface QueuedSend {
  sendKey: string; // SendDef key
  targetIdx: number; // opponent side it deploys into
  remaining: number; // bodies left to deploy
  timer: number; // seconds until the next action (wait elapses → first deploy; then spacing between bodies)
}

export interface Side {
  idx: number;
  ally: number; // teammate side index in 2v2, else -1
  lives: number;
  cash: number;
  ecoRate: number;
  towers: Tower[];
  creeps: Creep[];
  sendQueue: QueuedSend[]; // your pending sends (hidden from the rival), drained SERIALLY (front item only)
  nextCreepId: number;
  nextTowerId: number;
  spawnTimer: number; // seconds until next baseline spawn
  spawnCount: number; // baseline creeps spawned so far
  detectionJamUntil: number; // ms; sabotage active while now < this
  connected: boolean;
  name: string;
  pauseBudgetMs: number;
  lastSendMs: number; // sim-time (ms) of your last accepted send — the anti-spam cooldown floor reads this
}

export type MatchMode = "lobby" | "countdown" | "playing" | "over";

export interface Tracer {
  side: number;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  dmgType: DamageType;
  power: number; // firing tower's top invested tier (0..4) — render scales the bolt by it
  until: number; // ms
}

export interface MatchState {
  mapKey: string;
  sides: Side[];
  teamMode: boolean; // false = 1v1, true = 2v2
  tick: number;
  elapsed: number; // ms
  mode: MatchMode;
  countdown: number; // seconds remaining
  winner: number; // -1 none; in 2v2 this is the winning TEAM's lead side idx
  ecoAccum: number; // ms accumulator for the eco tick
  tracers: Tracer[];
  paused: boolean;
}

// ---------------------------------------------------------------------------
// 3. SimEvent — client cues
// ---------------------------------------------------------------------------

export type SimEvent =
  | { kind: "leak"; side: number; amount: number; boss: boolean }
  | { kind: "kill"; side: number; x: number; y: number; boss: boolean }
  | { kind: "sendArrived"; side: number; creep: string; sentBy: number }
  | { kind: "round"; round: number }
  | { kind: "win"; winner: number };

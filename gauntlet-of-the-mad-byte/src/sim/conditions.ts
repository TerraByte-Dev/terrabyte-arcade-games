/**
 * Gauntlet of the Mad Byte — enemy SHOT EFFECTS / player CONDITIONS (RotMG).
 *
 * Pure tuning data. This module holds NO bullet geometry (patterns.ts only ever
 * imports the ShotEffect TYPE, which erases at compile — the deterministic VM
 * never sees this file at runtime, so golden-replay is untouched) and NO DOM.
 * All effect MATH resolves server-side in combat.ts / room.ts. A shot carries an
 * optional `effect` tag: the client uses it ONLY to color the bullet; the server
 * uses it to debuff the player it hits.
 */

/** The status a shot (or hazard tile) can inflict (player feedback: RotMG-style varied shots). */
export type ShotEffect =
  | "armorBreak" // DEF treated as 0 for a few seconds
  | "defIgnore" // this single hit ignores DEF (no lingering debuff)
  | "bleed" // damage-over-time
  | "paralyze" // can't move briefly
  | "slow" // reduced move speed
  | "manaDrain" // drains MP on hit
  | "heavy" // hits much harder (raw-damage multiplier)
  | "sick" // blocks ALL healing (potions / passive regen / lifesteal) while active
  | "weakness" // reduces the player's OUTGOING damage while active
  | "dazed" // your shots fire with randomized (wild) spread while active
  | "blindness"; // heavy vision-obstructing vignette while active

export interface ConditionDef {
  /** How long the debuff lasts (ms). 0 = instant-only (defIgnore / manaDrain / heavy). */
  durationMs: number;
  /** heavy: raw-damage multiplier applied BEFORE armor. */
  dmgMult?: number;
  /** slow: move-speed multiplier while active. */
  moveScale?: number;
  /** manaDrain: MP removed on the hit. */
  manaDrain?: number;
  /** bleed: damage per tick + ms between ticks (ignores DEF). */
  bleedPerTick?: number;
  bleedEveryMs?: number;
  /** weakness: multiply the player's outgoing damage (0.6 = −40%). */
  outDmgMult?: number;
  /** dazed: extra random spread (rad) added per fired bullet (client-side). */
  dazeSpread?: number;
}

/**
 * Global "across the board" duration scaler (player feedback #24: "I want a lot of
 * them to last a bit longer; or better yet, that should be a variable that can be
 * tweaked across the board"). Multiplies every lingering condition's durationMs at
 * the single application chokepoint (combat.ts applyEffectToPlayer). The per-effect
 * `durationMs` below stays the readable identity; this is the one live knob to scale
 * them all. >1 = longer debuffs. Instant-only effects (durationMs 0) are unaffected.
 */
export const CONDITION_DURATION_MULT = 1.0;

export const CONDITION_DEFS: Record<ShotEffect, ConditionDef> = {
  // Durations nudged toward RotMG (player feedback: "a lot of them should last
  // a bit longer"). Tune globally via CONDITION_DURATION_MULT, per-effect here.
  armorBreak: { durationMs: 5000 },
  defIgnore: { durationMs: 0 },
  bleed: { durationMs: 4500, bleedPerTick: 9, bleedEveryMs: 500 },
  paralyze: { durationMs: 1300 }, // hard CC — kept short even after the bump
  slow: { durationMs: 4000, moveScale: 0.5 },
  manaDrain: { durationMs: 0, manaDrain: 40 },
  heavy: { durationMs: 0, dmgMult: 1.8 },
  sick: { durationMs: 5500 },
  weakness: { durationMs: 5000, outDmgMult: 0.6 },
  dazed: { durationMs: 4500, dazeSpread: 0.5 }, // ±0.25 rad/shot
  blindness: { durationMs: 5000 }
};

/**
 * Gauntlet of the Mad Byte — data-driven event bosses (the "gods").
 *
 * A boss is a Monster carrying a BossRuntime. The STATIC definition lives here
 * (phases, each a named combo of pattern-VM primitives + one unclearable ambient
 * drip); the room advances the runtime each tick via stepBoss. The Oryx-3 rhythm:
 * run the phase's combo → completing it opens a STAGGER window (full damage; the
 * boss only drips ambient) → outside stagger the boss is damage-resistant
 * (NON_STAGGER_DMG_MULT). Bullets are NEVER instantiated here — stepBoss only
 * EMITS PatternEvents through the same shared VM both ends unfold, so a boss adds
 * zero per-bullet server cost and stays golden-replay safe.
 */

import type { Vec2 } from "./math";
import { TAU } from "./math";
import { STAGGER_SECONDS } from "./constants";
import type { BossRuntime, ElementId, Monster, SimPlayer } from "./types";
import type { PatternType } from "./patterns";
import type { ShotEffect } from "./conditions";

/** Every boss identity. chkdsk/k3rn3l/root_kit are realm EVENT gods; the other 7 are the
 *  one-per-dungeon gods. (The plan's P3 table calling breach→chkdsk is an internal slip —
 *  the canonical naming makes chkdsk/k3rn3l event-only and breach gets `segfault`.) */
export type BossKey =
  | "chkdsk" | "k3rn3l" | "root_kit" // realm event gods
  | "segfault" | "molten_core" | "hydra_cache" | "registrar" | "leak_lord" | "null_oracle" | "madbyte"; // 7 dungeon gods
export type BossBehavior = "stationary" | "drift" | "teleport";

/** One volley in a phase's combo. */
export interface BossComboStep {
  type: PatternType;
  params: Record<string, number>;
  /** ms to wait after firing this step before the next combo volley. */
  gapMs: number;
  /** point the volley at the current target (aimed primitives). */
  aimAtTarget?: boolean;
  /** self-hit damage per bullet. */
  dmg: number;
  /** optional RotMG status this volley inflicts. */
  effect?: ShotEffect;
}

export interface BossPhase {
  /** Enter this phase when hp/maxHp <= hpFrac (phases ordered high→low). */
  hpFrac: number;
  combo: BossComboStep[];
  /** The unclearable pressure layer, dripping the whole phase. */
  ambient: { type: PatternType; params: Record<string, number>; everyMs: number; dmg: number; effect?: ShotEffect };
  /** "cower": the boss flees + stops attacking + is fully vulnerable (lore/character).
   *  Omitted = a normal combo phase. */
  special?: "cower";
  /** Reactionary ENRAGE: take dmgPct of maxHp within windowMs → fire `burst` immediately +
   *  speed up the combo for enrageMs. */
  enrage?: { windowMs: number; dmgPct: number; enrageMs: number; burst: BossComboStep[] };
}

export interface BossDef {
  key: BossKey;
  name: string;
  maxHp: number;
  radius: number;
  contactDmg: number;
  speed: number;
  behavior: BossBehavior;
  /** Endgame element pressure (cosmetic accent + the element this god's late volleys lean on). */
  accentEl?: ElementId;
  phases: BossPhase[];
  staggerSeconds: number;
}

/** Callback the room injects — it stamps shotId/seed/tick0 and broadcasts. */
export type BossEmit = (ev: { type: PatternType; origin: Vec2; aim: number; dmg: number; params: Record<string, number>; effect?: ShotEffect }) => void;

// ---------------------------------------------------------------------------
// The pool. Two bosses (spec MVP): CHKDSK.EXE teaches, K3RN3L P4N1C is marquee.
// All speeds are clamped to run speed inside the VM, so these params can't
// produce an undodgeable bullet — intensify with density + geometry.
// ---------------------------------------------------------------------------

export const BOSS_DEFS: Record<BossKey, BossDef> = {
  chkdsk: {
    key: "chkdsk",
    name: "CHKDSK.EXE",
    maxHp: 4200,
    radius: 46,
    contactDmg: 22,
    speed: 26,
    behavior: "drift",
    staggerSeconds: STAGGER_SECONDS,
    phases: [
      {
        hpFrac: 1.0,
        combo: [
          { type: "aimedShotgun", aimAtTarget: true, dmg: 14, gapMs: 950, params: { count: 7, spread: 0.8, speed: 160, speedJitter: 16 } },
          { type: "waveSweep", aimAtTarget: true, dmg: 13, gapMs: 1300, params: { count: 20, arc: TAU, speed: 140, sweepTicks: 40 } }
        ],
        ambient: { type: "bulletWallWithGap", dmg: 11, everyMs: 2300, effect: "armorBreak", params: { count: 14, spread: 2.4, speed: 120, gapWidth: 4 } }
      },
      {
        hpFrac: 0.66,
        combo: [
          { type: "radialBurst", aimAtTarget: true, dmg: 13, gapMs: 800, params: { count: 18, speed: 150, jitter: 0.05, aimed: 1 } },
          { type: "aimedShotgun", aimAtTarget: true, dmg: 15, gapMs: 800, params: { count: 9, spread: 0.9, speed: 170 } },
          { type: "waveSweep", aimAtTarget: true, dmg: 13, gapMs: 1200, params: { count: 26, arc: TAU, speed: 150, sweepTicks: 36 } }
        ],
        ambient: { type: "bulletWallWithGap", dmg: 12, everyMs: 2000, params: { count: 16, spread: 2.6, speed: 130, gapWidth: 4 } }
      },
      {
        hpFrac: 0.33,
        combo: [
          { type: "radialBurst", aimAtTarget: true, dmg: 14, gapMs: 700, params: { count: 24, speed: 160, jitter: 0.05, aimed: 1 } },
          { type: "rotatingSpokes", dmg: 13, gapMs: 900, params: { arms: 5, perArm: 6, speed: 150, spin: 0.14, gapTicks: 3 } },
          { type: "aimedShotgun", aimAtTarget: true, dmg: 16, gapMs: 700, params: { count: 11, spread: 1.0, speed: 180 } }
        ],
        ambient: { type: "radialBurst", dmg: 11, everyMs: 1700, params: { count: 10, speed: 120 } }
      }
    ]
  },
  k3rn3l: {
    key: "k3rn3l",
    name: "K3RN3L P4N1C",
    maxHp: 5600,
    radius: 44,
    contactDmg: 26,
    speed: 30,
    behavior: "teleport",
    staggerSeconds: STAGGER_SECONDS,
    phases: [
      {
        hpFrac: 1.0,
        combo: [
          { type: "spiralArms", dmg: 13, gapMs: 1100, params: { count: 36, speed: 140, turn: 0.4, gapTicks: 2, arms: 2 } },
          { type: "aimedShotgun", aimAtTarget: true, dmg: 15, gapMs: 900, params: { count: 7, spread: 0.7, speed: 170 } }
        ],
        ambient: { type: "radialBurst", dmg: 11, everyMs: 2100, params: { count: 12, speed: 120 } }
      },
      {
        hpFrac: 0.75,
        combo: [
          { type: "rotatingSpokes", dmg: 14, gapMs: 900, params: { arms: 6, perArm: 6, speed: 150, spin: 0.16, gapTicks: 2 } },
          { type: "bulletWallWithGap", aimAtTarget: true, dmg: 15, gapMs: 1000, params: { count: 18, spread: 2.6, speed: 150, gapWidth: 3 } }
        ],
        ambient: { type: "radialBurst", dmg: 12, everyMs: 1900, params: { count: 14, speed: 130 } }
      },
      {
        hpFrac: 0.5,
        combo: [
          { type: "spiralArms", dmg: 14, gapMs: 900, effect: "slow", params: { count: 48, speed: 150, turn: 0.34, gapTicks: 2, arms: 3 } },
          { type: "radialBurst", aimAtTarget: true, dmg: 14, gapMs: 800, params: { count: 22, speed: 160, jitter: 0.04, aimed: 1 } }
        ],
        ambient: { type: "rotatingSpokes", dmg: 11, everyMs: 2000, params: { arms: 3, perArm: 4, speed: 120, spin: 0.1, gapTicks: 3 } }
      },
      {
        hpFrac: 0.25,
        combo: [
          { type: "radialBurst", aimAtTarget: true, dmg: 15, gapMs: 650, params: { count: 28, speed: 170, jitter: 0.05, aimed: 1 } },
          { type: "spiralArms", dmg: 14, gapMs: 750, params: { count: 56, speed: 160, turn: 0.3, gapTicks: 1, arms: 3 } },
          { type: "aimedShotgun", aimAtTarget: true, dmg: 17, gapMs: 650, effect: "heavy", params: { count: 13, spread: 1.1, speed: 185 } }
        ],
        ambient: { type: "radialBurst", dmg: 12, everyMs: 1500, params: { count: 16, speed: 140 } }
      }
    ]
  },

  // ===================== 7 DUNGEON GODS (one per dungeon) =====================
  // Each uses a CONCENTRATED primitive subset, ≤3 debuffs, and ≥1 of counter/cower/element.
  // maxHp is BASE — the room scales it by dungeonTierScale + bossHpScale(party).

  // breach — "the First Fault" (circuit). Debuffs: armorBreak. COWERS at low HP (first-kill payoff).
  segfault: {
    key: "segfault", name: "SEGFAULT", maxHp: 3600, radius: 44, contactDmg: 18, speed: 24, behavior: "drift", staggerSeconds: STAGGER_SECONDS,
    phases: [
      {
        hpFrac: 1.0,
        combo: [
          { type: "aimedShotgun", aimAtTarget: true, dmg: 13, gapMs: 1000, params: { count: 7, spread: 0.8, speed: 150 } },
          { type: "radialBurst", dmg: 13, gapMs: 1200, params: { count: 14, speed: 130 } }
        ],
        ambient: { type: "bulletWallWithGap", dmg: 11, everyMs: 2600, effect: "armorBreak", params: { count: 12, spread: 2.4, gapWidth: 5, speed: 110 } }
      },
      {
        hpFrac: 0.5,
        combo: [
          { type: "radialBurst", dmg: 14, gapMs: 800, params: { count: 20, speed: 150, jitter: 0.05 } },
          { type: "aimedShotgun", aimAtTarget: true, dmg: 14, gapMs: 800, params: { count: 9, spread: 0.9, speed: 160 } }
        ],
        ambient: { type: "radialBurst", dmg: 11, everyMs: 2000, params: { count: 10, speed: 120 } }
      },
      {
        hpFrac: 0.2,
        special: "cower",
        combo: [{ type: "radialBurst", dmg: 8, gapMs: 1400, params: { count: 6, speed: 120 } }],
        ambient: { type: "radialBurst", dmg: 8, everyMs: 2400, params: { count: 6, speed: 120 } }
      }
    ]
  },

  // foundry — "the Overclock" (lava). Debuffs: bleed, heavy. ENRAGE (Overheat) at 0.6.
  molten_core: {
    key: "molten_core", name: "MOLTEN CORE", maxHp: 5200, radius: 50, contactDmg: 24, speed: 0, behavior: "stationary", accentEl: "lava", staggerSeconds: STAGGER_SECONDS,
    phases: [
      {
        hpFrac: 1.0,
        combo: [
          { type: "rotatingSpokes", dmg: 14, gapMs: 900, params: { arms: 5, perArm: 6, spin: 0.14, speed: 150 } },
          { type: "bulletWallWithGap", aimAtTarget: true, dmg: 15, gapMs: 1100, effect: "bleed", params: { count: 16, spread: 2.4, gapWidth: 4, speed: 140, accel: 30 } }
        ],
        ambient: { type: "rotatingSpokes", dmg: 12, everyMs: 2200, params: { arms: 3, perArm: 4, spin: 0.1, speed: 140 } }
      },
      {
        hpFrac: 0.6,
        enrage: { windowMs: 4000, dmgPct: 0.18, enrageMs: 6000, burst: [
          { type: "radialBurst", dmg: 16, gapMs: 0, params: { count: 28, speed: 160 } },
          { type: "bulletWallWithGap", dmg: 16, gapMs: 0, params: { count: 20, spread: 2.6, gapWidth: 3, speed: 150 } }
        ] },
        combo: [
          { type: "rotatingSpokes", dmg: 15, gapMs: 800, params: { arms: 6, perArm: 6, spin: 0.16, speed: 150 } },
          { type: "bulletWallWithGap", aimAtTarget: true, dmg: 16, gapMs: 900, effect: "heavy", params: { count: 18, spread: 2.4, gapWidth: 3, speed: 150, accel: 40 } }
        ],
        ambient: { type: "radialBurst", dmg: 12, everyMs: 1900, params: { count: 12, speed: 140 } }
      },
      {
        hpFrac: 0.3,
        combo: [
          { type: "rotatingSpokes", dmg: 16, gapMs: 700, params: { arms: 7, perArm: 6, spin: 0.18, speed: 160 } },
          { type: "bulletWallWithGap", aimAtTarget: true, dmg: 16, gapMs: 700, effect: "bleed", params: { count: 20, spread: 2.4, gapWidth: 3, speed: 150, accel: 45 } }
        ],
        ambient: { type: "radialBurst", dmg: 13, everyMs: 1600, params: { count: 14, speed: 140 } }
      }
    ]
  },

  // cache — "the Three-Headed Query" (water). Debuffs: dazed, slow.
  hydra_cache: {
    key: "hydra_cache", name: "HYDRA.CACHE", maxHp: 7000, radius: 46, contactDmg: 22, speed: 24, behavior: "drift", staggerSeconds: STAGGER_SECONDS,
    phases: [
      {
        hpFrac: 1.0,
        combo: [
          { type: "waveSweep", aimAtTarget: true, dmg: 14, gapMs: 1200, params: { count: 22, arc: TAU, sweepTicks: 40, speed: 140 } },
          { type: "spiralArms", dmg: 14, gapMs: 1100, params: { count: 36, arms: 2, turn: 0.4, speed: 140 } }
        ],
        ambient: { type: "waveSweep", dmg: 12, everyMs: 2300, effect: "slow", params: { count: 14, arc: 3.1, sweepTicks: 30, speed: 140 } }
      },
      {
        hpFrac: 0.55,
        combo: [
          { type: "spiralArms", dmg: 14, gapMs: 900, effect: "dazed", params: { count: 48, arms: 3, turn: 0.34, speed: 150 } },
          { type: "waveSweep", aimAtTarget: true, dmg: 15, gapMs: 1000, params: { count: 28, arc: TAU, sweepTicks: 34, speed: 150 } }
        ],
        ambient: { type: "spiralArms", dmg: 12, everyMs: 1900, params: { count: 24, arms: 2, turn: 0.4, speed: 140 } }
      },
      {
        hpFrac: 0.25,
        combo: [
          { type: "spiralArms", dmg: 15, gapMs: 750, effect: "dazed", params: { count: 56, arms: 3, turn: 0.3, speed: 160 } },
          { type: "waveSweep", aimAtTarget: true, dmg: 15, gapMs: 800, effect: "slow", params: { count: 32, arc: TAU, sweepTicks: 28, speed: 150 } }
        ],
        ambient: { type: "spiralArms", dmg: 13, everyMs: 1700, params: { count: 30, arms: 2, turn: 0.32, speed: 140 } }
      }
    ]
  },

  // registry — "Keeper of Keys" (ice). Debuffs: slow, weakness. ENRAGE (Sealed Record) at 0.3.
  registrar: {
    key: "registrar", name: "THE REGISTRAR", maxHp: 8600, radius: 46, contactDmg: 26, speed: 30, behavior: "teleport", staggerSeconds: STAGGER_SECONDS,
    phases: [
      {
        hpFrac: 1.0,
        combo: [
          { type: "rotatingSpokes", dmg: 15, gapMs: 1000, params: { arms: 6, perArm: 7, spin: 0.0, speed: 150 } },
          { type: "bulletWallWithGap", aimAtTarget: true, dmg: 15, gapMs: 1000, effect: "slow", params: { count: 18, spread: 2.4, gapWidth: 3, speed: 140 } }
        ],
        ambient: { type: "delayedBloom", dmg: 12, everyMs: 2400, params: { count: 16, delayTicks: 40, speed: 150 } }
      },
      {
        hpFrac: 0.55,
        combo: [
          { type: "delayedBloom", dmg: 15, gapMs: 900, params: { count: 24, delayTicks: 36, speed: 150 } },
          { type: "rotatingSpokes", dmg: 15, gapMs: 850, effect: "weakness", params: { arms: 6, perArm: 7, spin: 0.12, speed: 150 } },
          { type: "bulletWallWithGap", aimAtTarget: true, dmg: 15, gapMs: 900, params: { count: 20, spread: 2.4, gapWidth: 3, speed: 150 } }
        ],
        ambient: { type: "rotatingSpokes", dmg: 12, everyMs: 2000, params: { arms: 4, perArm: 5, spin: 0.1, speed: 140 } }
      },
      {
        hpFrac: 0.3,
        enrage: { windowMs: 5000, dmgPct: 0.15, enrageMs: 5000, burst: [
          { type: "delayedBloom", dmg: 16, gapMs: 0, params: { count: 28, delayTicks: 24, speed: 150 } },
          { type: "rotatingSpokes", dmg: 16, gapMs: 0, params: { arms: 8, perArm: 6, spin: 0.14, speed: 150 } }
        ] },
        combo: [
          { type: "delayedBloom", dmg: 16, gapMs: 800, params: { count: 28, delayTicks: 30, speed: 150 } },
          { type: "bulletWallWithGap", aimAtTarget: true, dmg: 16, gapMs: 800, effect: "weakness", params: { count: 22, spread: 2.4, gapWidth: 2, speed: 150 } }
        ],
        ambient: { type: "delayedBloom", dmg: 13, everyMs: 1800, params: { count: 18, delayTicks: 30, speed: 150 } }
      }
    ]
  },

  // leak — "the Unfreed" (toxic). Debuffs: sick, bleed. COWERS (flees collection) at low HP.
  leak_lord: {
    key: "leak_lord", name: "THE LEAK LORD", maxHp: 10500, radius: 52, contactDmg: 28, speed: 24, behavior: "drift", accentEl: "toxic", staggerSeconds: STAGGER_SECONDS,
    phases: [
      {
        hpFrac: 1.0,
        combo: [
          { type: "spiralArms", dmg: 15, gapMs: 950, params: { count: 48, arms: 3, turn: 0.36, speed: 150 } },
          { type: "radialBurst", dmg: 15, gapMs: 900, params: { count: 22, speed: 150, jitter: 0.05 } }
        ],
        ambient: { type: "bulletWallWithGap", dmg: 12, everyMs: 2200, effect: "sick", params: { count: 16, spread: 2.4, gapWidth: 4, speed: 130 } }
      },
      {
        hpFrac: 0.55,
        combo: [
          { type: "radialBurst", dmg: 16, gapMs: 800, params: { count: 26, speed: 160 } },
          { type: "spiralArms", dmg: 16, gapMs: 800, effect: "bleed", params: { count: 56, arms: 3, turn: 0.32, speed: 150 } },
          { type: "bulletWallWithGap", aimAtTarget: true, dmg: 16, gapMs: 850, params: { count: 20, spread: 2.4, gapWidth: 3, speed: 150, accel: 35 } }
        ],
        ambient: { type: "spiralArms", dmg: 13, everyMs: 1800, effect: "sick", params: { count: 28, arms: 2, turn: 0.34, speed: 150 } }
      },
      {
        hpFrac: 0.22,
        special: "cower",
        combo: [{ type: "radialBurst", dmg: 10, gapMs: 1400, params: { count: 10, speed: 140 } }],
        ambient: { type: "radialBurst", dmg: 10, everyMs: 2000, effect: "bleed", params: { count: 10, speed: 140 } }
      }
    ]
  },

  // nullsector — "the Void That Reads You" (void). ENDGAME. Debuffs: blindness, dazed, sick. ENRAGE at 0.3.
  null_oracle: {
    key: "null_oracle", name: "NULL ORACLE", maxHp: 13000, radius: 50, contactDmg: 30, speed: 30, behavior: "teleport", accentEl: "void", staggerSeconds: STAGGER_SECONDS,
    phases: [
      {
        hpFrac: 1.0,
        combo: [
          { type: "delayedBloom", dmg: 16, gapMs: 1000, params: { count: 24, delayTicks: 36, speed: 160 } },
          { type: "spiralArms", dmg: 16, gapMs: 900, params: { count: 48, arms: 3, turn: 0.34, speed: 150 } }
        ],
        ambient: { type: "bulletWallWithGap", dmg: 13, everyMs: 2100, effect: "blindness", params: { count: 18, spread: 2.4, gapWidth: 3, speed: 150 } }
      },
      {
        hpFrac: 0.6,
        combo: [
          { type: "spiralArms", dmg: 16, gapMs: 800, effect: "dazed", params: { count: 56, arms: 4, turn: 0.3, speed: 160 } },
          { type: "delayedBloom", dmg: 16, gapMs: 800, params: { count: 30, delayTicks: 30, speed: 150 } },
          { type: "bulletWallWithGap", aimAtTarget: true, dmg: 16, gapMs: 800, params: { count: 22, spread: 2.4, gapWidth: 2, speed: 150 } }
        ],
        ambient: { type: "delayedBloom", dmg: 13, everyMs: 1800, effect: "blindness", params: { count: 16, delayTicks: 28, speed: 150 } }
      },
      {
        hpFrac: 0.3,
        enrage: { windowMs: 4500, dmgPct: 0.14, enrageMs: 7000, burst: [
          { type: "radialBurst", dmg: 17, gapMs: 0, params: { count: 32, speed: 170 } },
          { type: "spiralArms", dmg: 17, gapMs: 0, params: { count: 60, arms: 4, turn: 0.3, speed: 160 } },
          { type: "delayedBloom", dmg: 17, gapMs: 0, params: { count: 28, delayTicks: 18, speed: 150 } }
        ] },
        combo: [
          { type: "spiralArms", dmg: 17, gapMs: 700, effect: "dazed", params: { count: 64, arms: 4, turn: 0.28, speed: 160 } },
          { type: "delayedBloom", dmg: 17, gapMs: 700, effect: "sick", params: { count: 32, delayTicks: 24, speed: 150 } }
        ],
        ambient: { type: "bulletWallWithGap", dmg: 13, everyMs: 1600, effect: "blindness", params: { count: 20, spread: 2.4, gapWidth: 2, speed: 150 } }
      }
    ]
  },

  // shatters — "the Mad Byte itself" (multi-element finale). Debuffs rotate per phase. ENRAGE at 0.48.
  madbyte: {
    key: "madbyte", name: "THE MAD BYTE", maxHp: 22000, radius: 60, contactDmg: 34, speed: 30, behavior: "teleport", accentEl: "void", staggerSeconds: STAGGER_SECONDS,
    phases: [
      {
        hpFrac: 1.0,
        combo: [
          { type: "rotatingSpokes", dmg: 17, gapMs: 850, params: { arms: 7, perArm: 7, spin: 0.16, speed: 160 } },
          { type: "bulletWallWithGap", aimAtTarget: true, dmg: 17, gapMs: 850, effect: "bleed", params: { count: 22, spread: 2.4, gapWidth: 3, speed: 160, accel: 40 } }
        ],
        ambient: { type: "radialBurst", dmg: 14, everyMs: 2000, params: { count: 16, speed: 150 } }
      },
      {
        hpFrac: 0.72,
        combo: [
          { type: "delayedBloom", dmg: 17, gapMs: 800, params: { count: 30, delayTicks: 32, speed: 150 } },
          { type: "rotatingSpokes", dmg: 17, gapMs: 800, effect: "weakness", params: { arms: 6, perArm: 8, spin: 0.0, speed: 150 } },
          { type: "bulletWallWithGap", aimAtTarget: true, dmg: 17, gapMs: 800, effect: "slow", params: { count: 24, spread: 2.4, gapWidth: 2, speed: 150 } }
        ],
        ambient: { type: "delayedBloom", dmg: 14, everyMs: 1800, params: { count: 18, delayTicks: 30, speed: 150 } }
      },
      {
        hpFrac: 0.48,
        enrage: { windowMs: 4000, dmgPct: 0.12, enrageMs: 7000, burst: [
          { type: "radialBurst", dmg: 18, gapMs: 0, params: { count: 36, speed: 170 } },
          { type: "spiralArms", dmg: 18, gapMs: 0, params: { count: 64, arms: 4, turn: 0.28, speed: 160 } },
          { type: "delayedBloom", dmg: 18, gapMs: 0, params: { count: 32, delayTicks: 16, speed: 150 } }
        ] },
        combo: [
          { type: "spiralArms", dmg: 18, gapMs: 700, effect: "blindness", params: { count: 64, arms: 4, turn: 0.28, speed: 160 } },
          { type: "delayedBloom", dmg: 18, gapMs: 700, params: { count: 34, delayTicks: 22, speed: 150 } }
        ],
        ambient: { type: "bulletWallWithGap", dmg: 14, everyMs: 1600, params: { count: 22, spread: 2.4, gapWidth: 2, speed: 150 } }
      },
      {
        hpFrac: 0.24,
        combo: [
          { type: "radialBurst", dmg: 18, gapMs: 600, params: { count: 36, speed: 170, jitter: 0.05 } },
          { type: "spiralArms", dmg: 18, gapMs: 600, effect: "bleed", params: { count: 72, arms: 4, turn: 0.26, speed: 160 } },
          { type: "rotatingSpokes", dmg: 18, gapMs: 600, effect: "weakness", params: { arms: 8, perArm: 7, spin: 0.18, speed: 160 } }
        ],
        ambient: { type: "radialBurst", dmg: 15, everyMs: 1300, params: { count: 20, speed: 160 } }
      }
    ]
  },

  // ===================== root_kit — 3rd realm EVENT god =====================
  // "the Hermit Daemon" — stationary shrine-turret. Debuffs: paralyze, manaDrain. ENRAGE at low HP.
  root_kit: {
    key: "root_kit", name: "ROOT-KIT", maxHp: 4800, radius: 46, contactDmg: 24, speed: 0, behavior: "stationary", staggerSeconds: STAGGER_SECONDS,
    phases: [
      {
        hpFrac: 1.0,
        combo: [
          { type: "rotatingSpokes", dmg: 14, gapMs: 900, params: { arms: 5, perArm: 7, spin: 0.12, speed: 140 } },
          { type: "radialBurst", dmg: 14, gapMs: 1000, effect: "manaDrain", params: { count: 20, speed: 140 } }
        ],
        ambient: { type: "rotatingSpokes", dmg: 11, everyMs: 2200, params: { arms: 3, perArm: 5, spin: 0.1, speed: 130 } }
      },
      {
        hpFrac: 0.5,
        combo: [
          { type: "rotatingSpokes", dmg: 15, gapMs: 800, effect: "paralyze", params: { arms: 7, perArm: 7, spin: 0.16, speed: 150 } },
          { type: "radialBurst", dmg: 15, gapMs: 800, params: { count: 28, speed: 150 } }
        ],
        ambient: { type: "radialBurst", dmg: 12, everyMs: 1800, params: { count: 14, speed: 130 } }
      },
      {
        hpFrac: 0.22,
        enrage: { windowMs: 5000, dmgPct: 0.2, enrageMs: 5000, burst: [
          { type: "radialBurst", dmg: 15, gapMs: 0, params: { count: 30, speed: 150 } },
          { type: "rotatingSpokes", dmg: 15, gapMs: 0, params: { arms: 8, perArm: 6, spin: 0.16, speed: 150 } }
        ] },
        combo: [
          { type: "rotatingSpokes", dmg: 15, gapMs: 700, effect: "paralyze", params: { arms: 8, perArm: 7, spin: 0.18, speed: 150 } },
          { type: "radialBurst", dmg: 15, gapMs: 700, params: { count: 30, speed: 160 } }
        ],
        ambient: { type: "radialBurst", dmg: 12, everyMs: 1600, params: { count: 16, speed: 140 } }
      }
    ]
  }
};

/** Fresh runtime for a boss def (phase 0, combo armed, no stagger). */
export function makeBossRuntime(def: BossDef): BossRuntime {
  return {
    defKey: def.key,
    name: def.name,
    phaseIndex: 0,
    comboStep: 0,
    comboFireAt: 0,
    ambientFireAt: 0,
    moveAt: 0,
    staggered: false,
    staggerUntil: 0,
    notchesTotal: def.phases[0].combo.length,
    notchesDone: 0,
    dmgWindowStart: 0,
    dmgInWindow: 0,
    enrageUntil: 0,
    cowered: false
  };
}

/** Accumulate damage into the enrage sliding window (called from room.ts enemyHit). */
export function bossOnDamaged(b: BossRuntime, dmg: number, elapsed: number): void {
  const def = BOSS_DEFS[b.defKey as BossKey];
  const phase = def.phases[b.phaseIndex];
  if (!phase?.enrage) return;
  if (elapsed - b.dmgWindowStart > phase.enrage.windowMs) {
    b.dmgWindowStart = elapsed;
    b.dmgInWindow = dmg;
  } else {
    b.dmgInWindow += dmg;
  }
}

/** Damage gate is OPEN (full damage) while staggered OR in a COWER phase (the execution window). */
export function bossDamageOpen(m: Monster): boolean {
  const b = m.boss;
  if (!b) return false;
  if (b.staggered || b.cowered) return true;
  const phase = BOSS_DEFS[b.defKey as BossKey].phases[b.phaseIndex];
  return phase?.special === "cower";
}

/**
 * Advance one boss by dt. Pure aside from the injected emit (which the room uses
 * to broadcast). Movement + phase advance + combo/ambient scheduling + stagger.
 */
export function stepBoss(
  m: Monster,
  target: SimPlayer | null,
  dt: number,
  elapsed: number,
  world: { w: number; h: number },
  emit: BossEmit,
  rng: () => number
): void {
  const b = m.boss;
  if (!b) return;
  const def = BOSS_DEFS[b.defKey as BossKey];

  // --- movement ---
  if (def.behavior === "drift") {
    m.pos.x += Math.cos(elapsed / 1700 + b.phaseIndex) * def.speed * dt;
    m.pos.y += Math.sin(elapsed / 2300 + b.phaseIndex) * def.speed * dt * 0.6;
    m.pos.x = Math.max(120, Math.min(world.w - 120, m.pos.x));
    m.pos.y = Math.max(110, Math.min(world.h - 220, m.pos.y));
  } else if (def.behavior === "teleport") {
    // Telegraphed DASH (player feedback: the old random teleport was impossible
    // to chase — "it should run in a direction instead of teleporting"). The
    // boss now winds up (a ring tell + a brief hold), then visibly RUNS across
    // the arena in a locked heading you can see and follow. Reuses the Monster
    // charge fields (telegraph → dashing → idle); dash speed stays under the
    // run speed it idles between dashes at, so you always close the gap.
    const DASH_SPEED = 360; // px/s — faster than a stroll, slower than a sprint
    if (m.chargeState === "dashing") {
      m.pos.x += Math.cos(m.chargeAim) * DASH_SPEED * dt;
      m.pos.y += Math.sin(m.chargeAim) * DASH_SPEED * dt;
      m.pos.x = Math.max(120, Math.min(world.w - 120, m.pos.x));
      m.pos.y = Math.max(110, Math.min(world.h - 220, m.pos.y));
      if (elapsed >= m.chargeUntil) {
        m.chargeState = "idle";
        m.telegraphUntil = 0;
        b.moveAt = elapsed + 3600 + rng() * 2600;
      }
    } else if (m.chargeState === "telegraph") {
      // hold still during the wind-up; the telegraph ring shows the tell
      if (elapsed >= m.telegraphUntil) {
        m.chargeState = "dashing";
        m.chargeUntil = elapsed + 760; // ~270px of visible travel
      }
    } else {
      if (b.moveAt === 0) b.moveAt = elapsed + 4200;
      if (elapsed >= b.moveAt) {
        // begin a dash: puff a ring tell, then lock a heading that repositions
        // the boss (generally away from the target) with some spread for variety
        emit({ type: "radialBurst", origin: { x: m.pos.x, y: m.pos.y }, aim: 0, dmg: 12, params: { count: 14, speed: 130 } });
        const away = target ? Math.atan2(m.pos.y - target.pos.y, m.pos.x - target.pos.x) : rng() * TAU;
        m.chargeAim = away + (rng() - 0.5) * 1.6;
        m.chargeState = "telegraph";
        m.telegraphUntil = elapsed + 450;
      }
    }
  }

  // --- LEASH: a dungeon boss is confined to its carved arena (anchor + radius) ---
  // It ignores wall collision (so a teleport/dash never lands stuck in rock), so without
  // this it would drift/dash straight through the arena walls and flee across the whole
  // continuous map. Realm event bosses have no leash → they roam the open realm.
  if (m.leash) {
    const dx = m.pos.x - m.leash.x;
    const dy = m.pos.y - m.leash.y;
    const d = Math.hypot(dx, dy);
    if (d > m.leash.r) {
      m.pos.x = m.leash.x + (dx / d) * m.leash.r;
      m.pos.y = m.leash.y + (dy / d) * m.leash.r;
      // a dash that hit the leash ends (don't grind along the boundary)
      if (m.chargeState === "dashing") {
        m.chargeState = "idle";
        m.telegraphUntil = 0;
        b.moveAt = elapsed + 3600 + rng() * 2600;
      }
    }
  }

  // --- phase advance (HP thresholds) ---
  const frac = m.maxHp > 0 ? m.hp / m.maxHp : 0;
  while (b.phaseIndex < def.phases.length - 1 && frac <= def.phases[b.phaseIndex + 1].hpFrac) {
    b.phaseIndex += 1;
    b.comboStep = 0;
    b.notchesDone = 0;
    b.notchesTotal = def.phases[b.phaseIndex].combo.length;
    b.staggered = false;
    b.comboFireAt = elapsed + 300;
  }

  const phase = def.phases[b.phaseIndex];
  const aim = target ? Math.atan2(target.pos.y - m.pos.y, target.pos.x - m.pos.x) : 0;
  const origin = { x: m.pos.x, y: m.pos.y };
  const enraged = b.enrageUntil > elapsed;

  // --- COWER / FLEE (lore): stop attacking, flee toward the far arena edge (leash-clamped,
  // never through walls), and stay FULLY VULNERABLE (room.ts opens the damage gate). Latched. ---
  if (phase.special === "cower" || b.cowered) {
    b.cowered = true;
    if (b.ambientFireAt === 0) b.ambientFireAt = elapsed + phase.ambient.everyMs;
    if (elapsed >= b.ambientFireAt) {
      b.ambientFireAt = elapsed + phase.ambient.everyMs;
      emit({ type: phase.ambient.type, origin, aim, dmg: phase.ambient.dmg, params: { ...phase.ambient.params }, effect: phase.ambient.effect });
    }
    if (target) {
      m.pos.x += (m.pos.x - target.pos.x) * 0.04; // creep away from the nearest player
      m.pos.y += (m.pos.y - target.pos.y) * 0.04;
      if (m.leash) {
        const dx = m.pos.x - m.leash.x;
        const dy = m.pos.y - m.leash.y;
        const d = Math.hypot(dx, dy);
        if (d > m.leash.r) {
          m.pos.x = m.leash.x + (dx / d) * m.leash.r;
          m.pos.y = m.leash.y + (dy / d) * m.leash.r;
        }
      }
    }
    return;
  }

  // --- REACTIONARY ENRAGE: too much damage taken in the window → an immediate burst + a
  // sped-up combo/ambient for enrageMs. Cancels any open stagger. ---
  if (phase.enrage && !enraged && b.dmgInWindow >= phase.enrage.dmgPct * m.maxHp) {
    b.staggered = false;
    for (const step of phase.enrage.burst) {
      emit({ type: step.type, origin, aim: step.aimAtTarget ? aim : 0, dmg: step.dmg, params: { ...step.params }, effect: step.effect });
    }
    b.enrageUntil = elapsed + phase.enrage.enrageMs;
    b.dmgWindowStart = elapsed;
    b.dmgInWindow = 0;
    b.comboStep = 0;
    b.notchesDone = 0;
    b.comboFireAt = elapsed + 400;
  }

  // --- ambient drip (runs ALWAYS, including during stagger) — denser while enraged ---
  if (b.ambientFireAt === 0) b.ambientFireAt = elapsed + phase.ambient.everyMs;
  if (elapsed >= b.ambientFireAt) {
    b.ambientFireAt = elapsed + phase.ambient.everyMs * (enraged ? 0.7 : 1);
    emit({ type: phase.ambient.type, origin, aim, dmg: phase.ambient.dmg, params: { ...phase.ambient.params }, effect: phase.ambient.effect });
  }

  // --- stagger window: combo suppressed, boss is vulnerable (full damage) ---
  if (b.staggered) {
    if (elapsed >= b.staggerUntil) {
      b.staggered = false;
      b.comboStep = 0;
      b.notchesDone = 0;
      b.comboFireAt = elapsed + 500;
    }
    return;
  }

  // --- combo scheduling — faster cadence while enraged ---
  if (b.comboFireAt === 0) b.comboFireAt = elapsed + 400;
  if (elapsed >= b.comboFireAt) {
    const step = phase.combo[b.comboStep % phase.combo.length];
    // aimed steps need a target; if nobody's here, just wait.
    if (step.aimAtTarget && !target) {
      b.comboFireAt = elapsed + 400;
      return;
    }
    emit({ type: step.type, origin, aim: step.aimAtTarget ? aim : 0, dmg: step.dmg, params: { ...step.params }, effect: step.effect });
    b.comboStep += 1;
    b.notchesDone = Math.min(b.notchesTotal, b.comboStep);
    if (b.comboStep >= phase.combo.length) {
      // combo complete → open the stagger window (the payoff)
      b.staggered = true;
      b.staggerUntil = elapsed + def.staggerSeconds * 1000;
    } else {
      b.comboFireAt = elapsed + step.gapMs * (enraged ? 0.7 : 1);
    }
  }
}

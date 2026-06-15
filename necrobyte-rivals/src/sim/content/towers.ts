/**
 * Necrobyte Rivals — tower roster (12 towers across all 5 categories).
 *
 * Every tower has 3 paths: two "ultimate" paths of up to 5 tiers + ONE utility path
 * (`cappedPath`) holding just 2 tiers — the "0/2" path of the 5-2-0 crosspath rule (at most
 * 2 paths invested, only ONE past tier 2; see economy.ts). Tier costs ramp T1 ~80-250 /
 * T2 ~300-700 / T3 ~900-2500 / T4 ~4k-9k / T5 ~14k-26k, and TIER_POWER makes the high tiers
 * hit DRAMATICALLY harder (a T3 board ≈ 10× a T2 one). First-draft dials — tune freely.
 *
 * computeTowerStats() folds base + purchased tiers into final combat stats; it is
 * the single resolver used by the server (firing), the client (cards), and tests.
 */

import type { AppliedEffect, DamageType, TierEffect, TowerDef, TowerStats } from "../types";
import { TIER_POWER } from "../constants";

// stats() — base-stat builder with sane defaults so each tower lists only deltas.
function st(p: Partial<TowerStats> & Pick<TowerStats, "damage" | "dmgType" | "rate" | "range">): TowerStats {
  return {
    pierce: 1,
    splash: 0,
    detect: false,
    antiAir: false,
    bossBonus: 1,
    armorIgnore: 0,
    effects: [],
    auraRange: 0,
    auraDmgMul: 1,
    auraRateMul: 1,
    ...p
  };
}
const slow = (magnitude: number, durationMs: number): AppliedEffect => ({ kind: "slow", magnitude, durationMs });
const freeze = (durationMs: number): AppliedEffect => ({ kind: "freeze", magnitude: 0, durationMs });
const burn = (dps: number, durationMs: number): AppliedEffect => ({ kind: "burn", magnitude: dps, durationMs });
const poison = (dps: number, durationMs: number): AppliedEffect => ({ kind: "poison", magnitude: dps, durationMs });
const mark = (amp: number, durationMs: number): AppliedEffect => ({ kind: "mark", magnitude: amp, durationMs });

export const TOWERS: Record<string, TowerDef> = {
  // ===================== MARKSMEN (Crimson, Triangle) =====================
  average_joe: {
    key: "average_joe", name: "Average Joe", category: "marksmen", cost: 170, ecoYield: 2.5, token: "J",
    basicSend: "send_conscript", cappedPath: 2,
    blurb: "The everyman starter — cheap, flexible single-target fire. The crosspath answer to early camo.",
    base: st({ damage: 8, dmgType: "physical", rate: 1.1, range: 150 }),
    paths: [
      { name: "Marksmanship", tiers: [
        { name: "Steady Aim", cost: 90, desc: "+3 damage.", add: { damage: 3 } },
        { name: "Hollow Points", cost: 180, desc: "+5 damage, ignore 25% armor.", add: { damage: 5, armorIgnore: 0.25 } },
        { name: "Deadeye", cost: 950, desc: "+9 damage, ignore +25% armor.", add: { damage: 9, armorIgnore: 0.25 } },
        { name: "One-Shot Specialist", cost: 4200, desc: "+26 True damage, hits bosses harder.", add: { damage: 26, bossBonus: 0.3 }, set: { dmgType: "true" } },
        { name: "Apex Predator", cost: 14000, desc: "T5: +70 True damage; obliterates bosses.", add: { damage: 70, bossBonus: 0.6 } }
      ] },
      { name: "Rapid Drill", tiers: [
        { name: "Quickdraw", cost: 100, desc: "+0.5 fire rate.", add: { rate: 0.5 } },
        { name: "Speed Loader", cost: 220, desc: "+0.8 fire rate.", add: { rate: 0.8 } },
        { name: "Suppressing Fire", cost: 1100, desc: "+1.2 rate; shots Slow.", add: { rate: 1.2 }, effects: [slow(0.85, 600)] },
        { name: "Full Auto", cost: 4600, desc: "+3.0 fire rate.", add: { rate: 3.0 } },
        { name: "Minigun", cost: 15000, desc: "T5: +5.0 fire rate, +10 damage.", add: { rate: 5.0, damage: 10 } }
      ] },
      { name: "Field Kit", tiers: [
        { name: "Spotter Scope", cost: 120, desc: "Detects camo; +40 range.", add: { range: 40 }, set: { detect: true } },
        { name: "Flak Sight", cost: 300, desc: "Targets flying; +30 range.", add: { range: 30 }, set: { antiAir: true } }
      ] }
    ]
  },
  renegade: {
    key: "renegade", name: "Renegade", category: "marksmen", cost: 320, ecoYield: 1, token: "R",
    basicSend: "send_gunhand", cappedPath: 2,
    blurb: "Outlaw gunslinger — heavy single hits that execute bosses. Struggles against swarms.",
    base: st({ damage: 16, dmgType: "pierce", rate: 0.9, range: 165, armorIgnore: 0.25 }),
    paths: [
      { name: "Gunslinger", tiers: [
        { name: "Big Iron", cost: 150, desc: "+6 damage.", add: { damage: 6 } },
        { name: "Magnum Rounds", cost: 380, desc: "+10 damage, ignore +25% armor.", add: { damage: 10, armorIgnore: 0.25 } },
        { name: "Heartseeker", cost: 1500, desc: "+22 damage, +50% vs bosses.", add: { damage: 22, bossBonus: 0.5 } },
        { name: "Executioner", cost: 9000, desc: "+70 True damage, +100% vs bosses.", add: { damage: 70, bossBonus: 1.0 }, set: { dmgType: "true" } },
        { name: "Death Incarnate", cost: 24000, desc: "T5: +150 True damage, +150% vs bosses.", add: { damage: 150, bossBonus: 1.5 } }
      ] },
      { name: "Fan Fire", tiers: [
        { name: "Hair Trigger", cost: 130, desc: "+0.4 fire rate.", add: { rate: 0.4 } },
        { name: "Double Action", cost: 320, desc: "+0.7 fire rate.", add: { rate: 0.7 } },
        { name: "Six Shooter", cost: 1300, desc: "+1.0 rate, +1 pierce.", add: { rate: 1.0, pierce: 1 } },
        { name: "Hurricane", cost: 6500, desc: "+2.2 rate, +1 pierce.", add: { rate: 2.2, pierce: 1 } },
        { name: "Bullet Hell", cost: 18000, desc: "T5: +3.5 fire rate, +1 pierce, +12 damage.", add: { rate: 3.5, pierce: 1, damage: 12 } }
      ] },
      { name: "Outlaw's Eye", tiers: [
        { name: "Hawk Eye", cost: 140, desc: "Detects camo; +50 range.", add: { range: 50 }, set: { detect: true } },
        { name: "Bounty Hunter", cost: 360, desc: "Targets flying; +25% vs bosses.", add: { bossBonus: 0.25 }, set: { antiAir: true } }
      ] }
    ]
  },
  droid: {
    key: "droid", name: "Droid", category: "marksmen", cost: 540, ecoYield: 1, token: "D",
    basicSend: "send_scrap_drone", cappedPath: 0,
    blurb: "Auto-turret with innate camo detection AND anti-air — the category's first-pick defense anchor.",
    base: st({ damage: 10, dmgType: "pierce", rate: 2.2, range: 150, detect: true, antiAir: true }),
    paths: [
      { name: "Sensor Suite", tiers: [
        { name: "Threat Array", cost: 200, desc: "+40 range, +1 pierce.", add: { range: 40, pierce: 1 } },
        { name: "Wide-Band Sensors", cost: 480, desc: "+50 range, +1 pierce.", add: { range: 50, pierce: 1 } }
      ] },
      { name: "Munitions", tiers: [
        { name: "Overclock", cost: 180, desc: "+0.8 fire rate.", add: { rate: 0.8 } },
        { name: "Belt Feed", cost: 420, desc: "+1.2 fire rate.", add: { rate: 1.2 } },
        { name: "Servo Storm", cost: 1500, desc: "+2.0 fire rate.", add: { rate: 2.0 } },
        { name: "Gatling Core", cost: 7000, desc: "+4.0 rate, +6 dmg, ignore 50% armor.", add: { rate: 4.0, damage: 6, armorIgnore: 0.5 } },
        { name: "Annihilation Core", cost: 20000, desc: "T5: +5.0 fire rate, +14 damage, ignore all armor.", add: { rate: 5.0, damage: 14, armorIgnore: 1 } }
      ] },
      { name: "Targeting", tiers: [
        { name: "Lock-On", cost: 170, desc: "+4 damage.", add: { damage: 4 } },
        { name: "AP Rounds", cost: 400, desc: "+7 damage, ignore 50% armor.", add: { damage: 7, armorIgnore: 0.5 } },
        { name: "Railgun Rounds", cost: 1400, desc: "+14 damage, +1 pierce, ignore +50% armor.", add: { damage: 14, pierce: 1, armorIgnore: 0.5 } },
        { name: "Orbital Designator", cost: 9200, desc: "+60 True damage, +100% vs bosses.", add: { damage: 60, bossBonus: 1.0 }, set: { dmgType: "true" } },
        { name: "Singularity Cannon", cost: 26000, desc: "T5: +130 True damage, +150% vs bosses, +1 pierce.", add: { damage: 130, bossBonus: 1.5, pierce: 1 } }
      ] }
    ]
  },

  // ===================== SIEGE (Orange, Square) =====================
  cannoneer: {
    key: "cannoneer", name: "Cannoneer", category: "siege", cost: 400, ecoYield: 1.5, token: "C",
    basicSend: "send_powderkeg", cappedPath: 2,
    blurb: "Cannonball splash — erases packed lines. Slow rate; wants a target-rich choke.",
    base: st({ damage: 26, dmgType: "physical", rate: 0.7, range: 150, splash: 42 }),
    paths: [
      { name: "Heavy Ordnance", tiers: [
        { name: "Bigger Bore", cost: 150, desc: "+10 damage, +8 splash.", add: { damage: 10, splash: 8 } },
        { name: "Heavy Shells", cost: 420, desc: "+18 damage, +12 splash.", add: { damage: 18, splash: 12 } },
        { name: "Cluster Bomblets", cost: 1500, desc: "+30 damage, +20 splash, ignore 30% armor.", add: { damage: 30, splash: 20, armorIgnore: 0.3 } },
        { name: "Doomsday Cannon", cost: 6800, desc: "+70 damage, +30 splash, +50% vs bosses.", add: { damage: 70, splash: 30, bossBonus: 0.5 } },
        { name: "Tsar Bomba", cost: 19000, desc: "T5: +150 damage, +45 splash, +100% vs bosses.", add: { damage: 150, splash: 45, bossBonus: 1.0 } }
      ] },
      { name: "Rifling", tiers: [
        { name: "Tighter Bore", cost: 140, desc: "+0.25 fire rate.", add: { rate: 0.25 } },
        { name: "Rifled Barrel", cost: 450, desc: "Pierce damage; ignore 50% armor; +0.25 rate.", add: { armorIgnore: 0.5, rate: 0.25 }, set: { dmgType: "pierce" } },
        { name: "Sabot Rounds", cost: 1300, desc: "+0.4 rate, ignore +25% armor.", add: { rate: 0.4, armorIgnore: 0.25 } },
        { name: "Railgun Cannon", cost: 6000, desc: "True line: +20 dmg, +4 pierce.", add: { damage: 20, pierce: 4 }, set: { dmgType: "true" } },
        { name: "Annihilator Rail", cost: 17000, desc: "T5: +50 True damage, +4 pierce, +0.6 rate.", add: { damage: 50, pierce: 4, rate: 0.6 } }
      ] },
      { name: "Powder Magazine", tiers: [
        { name: "Drill Crew", cost: 90, desc: "+0.15 rate, +20 range.", add: { rate: 0.15, range: 20 } },
        { name: "Quartermaster's Stock", cost: 340, desc: "+30 range, +6 splash.", add: { range: 30, splash: 6 } }
      ] }
    ]
  },
  bombardier: {
    key: "bombardier", name: "Bombardier", category: "siege", cost: 620, ecoYield: 1, token: "O",
    basicSend: "send_shrapnel_shell", cappedPath: 2,
    blurb: "Place-anywhere mortar — lobs across nearly the whole lane. Big splash, slow cadence.",
    base: st({ damage: 39, dmgType: "physical", rate: 0.45, range: 520, splash: 55 }),
    paths: [
      { name: "Saturation", tiers: [
        { name: "Wider Spread", cost: 180, desc: "+12 damage, +15 splash.", add: { damage: 12, splash: 15 } },
        { name: "Heavy Payload", cost: 520, desc: "+20 damage, +22 splash.", add: { damage: 20, splash: 22 } },
        { name: "Carpet Bombing", cost: 1700, desc: "+40 damage, +30 splash.", add: { damage: 40, splash: 30 } },
        { name: "Firestorm", cost: 7200, desc: "+50 damage, +20 splash; ignites (Burn).", add: { damage: 50, splash: 20 }, effects: [burn(30, 3000)] },
        { name: "Apocalypse", cost: 20000, desc: "T5: +110 damage, +40 splash; raging Burn.", add: { damage: 110, splash: 40 }, effects: [burn(60, 3500)] }
      ] },
      { name: "Targeting Computer", tiers: [
        { name: "Auto-Loader", cost: 170, desc: "+0.2 fire rate.", add: { rate: 0.2 } },
        { name: "Ballistics", cost: 480, desc: "+0.35 rate, ignore 30% armor.", add: { rate: 0.35, armorIgnore: 0.3 } },
        { name: "Predictive Aim", cost: 1500, desc: "+0.5 rate, +50% vs bosses.", add: { rate: 0.5, bossBonus: 0.5 } },
        { name: "Orbital Bombardment", cost: 6500, desc: "+0.8 rate, +30 dmg, +100% vs bosses.", add: { rate: 0.8, damage: 30, bossBonus: 1.0 } },
        { name: "Death From Above", cost: 18000, desc: "T5: +1.2 rate, +60 damage, +200% vs bosses.", add: { rate: 1.2, damage: 60, bossBonus: 2.0 } }
      ] },
      { name: "Spotter", tiers: [
        { name: "Recon Balloon", cost: 130, desc: "Detects camo; +40 range.", add: { range: 40 }, set: { detect: true } },
        { name: "Flak Battery", cost: 360, desc: "Targets flying; +10 splash.", add: { splash: 10 }, set: { antiAir: true } }
      ] }
    ]
  },

  // ===================== ARCANE (Azure, Diamond) =====================
  mage: {
    key: "mage", name: "Mage", category: "arcane", cost: 450, ecoYield: 1.5, token: "A",
    basicSend: "send_mana_wisp", cappedPath: 2,
    blurb: "Core arcane bolt — innate anti-air, scales into single-target boss damage or splashing meteors.",
    base: st({ damage: 23, dmgType: "arcane", rate: 1.3, range: 170, antiAir: true }),
    paths: [
      { name: "Arcane Power", tiers: [
        { name: "Focus", cost: 160, desc: "+8 damage.", add: { damage: 8 } },
        { name: "Arcane Bolt", cost: 420, desc: "+14 damage, +25% vs bosses.", add: { damage: 14, bossBonus: 0.25 } },
        { name: "Arcane Surge", cost: 1500, desc: "+26 damage, +50% vs bosses.", add: { damage: 26, bossBonus: 0.5 } },
        { name: "Archmage", cost: 7000, desc: "+60 damage, +1 pierce, +100% vs bosses.", add: { damage: 60, pierce: 1, bossBonus: 1.0 } },
        { name: "Avatar of Magic", cost: 20000, desc: "T5: +130 damage, +1 pierce, +150% vs bosses.", add: { damage: 130, pierce: 1, bossBonus: 1.5 } }
      ] },
      { name: "Pyroclasm", tiers: [
        { name: "Blast Radius", cost: 180, desc: "+30 splash.", add: { splash: 30 } },
        { name: "Cinders", cost: 480, desc: "+40 splash; Burn on hit.", add: { splash: 40 }, effects: [burn(8, 1500)] },
        { name: "Eruption", cost: 1500, desc: "+55 splash, stronger Burn.", add: { splash: 55 }, effects: [burn(16, 2000)] },
        { name: "Meteor", cost: 6800, desc: "Fire: +70 splash, +30 dmg, fierce Burn.", add: { splash: 70, damage: 30 }, set: { dmgType: "fire" }, effects: [burn(30, 2500)] },
        { name: "Supernova", cost: 18000, desc: "T5: +90 splash, +60 damage; cataclysmic Burn.", add: { splash: 90, damage: 60 }, effects: [burn(50, 2500)] }
      ] },
      { name: "Mana Font", tiers: [
        { name: "Wand of Sight", cost: 150, desc: "Detects camo; +40 range.", add: { range: 40 }, set: { detect: true } },
        { name: "Channeling", cost: 360, desc: "+0.5 rate, +30 range.", add: { rate: 0.5, range: 30 } }
      ] }
    ]
  },
  cryomancer: {
    key: "cryomancer", name: "Cryomancer", category: "arcane", cost: 480, ecoYield: 1.5, token: "Y",
    basicSend: "send_frost_mote", cappedPath: 2,
    blurb: "Cold control — chills, freezes, and lets the rest of your defense catch up. Low raw damage alone.",
    base: st({ damage: 14, dmgType: "cold", rate: 1.1, range: 165, splash: 30, effects: [slow(0.7, 900)] }),
    paths: [
      { name: "Deep Freeze", tiers: [
        { name: "Frostbite", cost: 160, desc: "Stronger Slow.", effects: [slow(0.55, 1000)] },
        { name: "Cold Snap", cost: 420, desc: "Brief Freeze on hit.", effects: [freeze(500), slow(0.5, 1000)] },
        { name: "Permafrost", cost: 1500, desc: "Longer Freeze.", effects: [freeze(900)] },
        { name: "Absolute Zero", cost: 6500, desc: "+40 splash, +20 dmg, deep Freeze.", add: { splash: 40, damage: 20 }, effects: [freeze(1400)] },
        { name: "Glacial Apocalypse", cost: 18000, desc: "T5: +60 splash, +40 dmg, lingering deep Freeze.", add: { splash: 60, damage: 40 }, effects: [freeze(1800)] }
      ] },
      { name: "Glacial Shards", tiers: [
        { name: "Sharp Ice", cost: 150, desc: "+8 damage.", add: { damage: 8 } },
        { name: "Frost Lance", cost: 400, desc: "+14 damage, ignore 25% armor.", add: { damage: 14, armorIgnore: 0.25 } },
        { name: "Shatter", cost: 1400, desc: "+24 damage, +20 splash.", add: { damage: 24, splash: 20 } },
        { name: "Ice Lance", cost: 6200, desc: "Pierce: +50 damage, +50% vs bosses.", add: { damage: 50, bossBonus: 0.5 }, set: { dmgType: "pierce" } },
        { name: "Absolute Lance", cost: 17000, desc: "T5: +100 Pierce damage, +100% vs bosses, ignore 50% armor.", add: { damage: 100, bossBonus: 1.0, armorIgnore: 0.5 } }
      ] },
      { name: "Hoarfrost", tiers: [
        { name: "Frost Sight", cost: 140, desc: "Detects camo; +45 range.", add: { range: 45 }, set: { detect: true } },
        { name: "Chill Winds", cost: 360, desc: "Targets flying; +15 splash.", add: { splash: 15 }, set: { antiAir: true } }
      ] }
    ]
  },
  pyromancer: {
    key: "pyromancer", name: "Pyromancer", category: "arcane", cost: 460, ecoYield: 1.5, token: "F",
    basicSend: "send_cinder_shade", cappedPath: 2,
    blurb: "Fire and burning DoT — melts high-HP and regen creeps over time. Ramps, doesn't burst.",
    base: st({ damage: 12, dmgType: "fire", rate: 1.4, range: 160, splash: 34, effects: [burn(6, 1500)] }),
    paths: [
      { name: "Conflagration", tiers: [
        { name: "Hotter Coals", cost: 160, desc: "Stronger Burn.", effects: [burn(12, 1800)] },
        { name: "Slow Burn", cost: 430, desc: "Burn lasts longer & hotter.", effects: [burn(20, 2500)] },
        { name: "Wildfire", cost: 1500, desc: "Fierce Burn, +20 splash.", add: { splash: 20 }, effects: [burn(34, 2500)] },
        { name: "Inferno", cost: 6600, desc: "Raging Burn, +20 dmg, +25 splash.", add: { damage: 20, splash: 25 }, effects: [burn(60, 3000)] },
        { name: "Hellstorm", cost: 18000, desc: "T5: +30 dmg, +35 splash; apocalyptic Burn.", add: { damage: 30, splash: 35 }, effects: [burn(110, 3500)] }
      ] },
      { name: "Direct Flame", tiers: [
        { name: "Flame Bolt", cost: 150, desc: "+8 damage.", add: { damage: 8 } },
        { name: "Scorch", cost: 410, desc: "+14 damage, ignore 25% armor.", add: { damage: 14, armorIgnore: 0.25 } },
        { name: "Pyre", cost: 1400, desc: "+24 damage, +50% vs bosses.", add: { damage: 24, bossBonus: 0.5 } },
        { name: "Dragon's Breath", cost: 6300, desc: "+50 damage, +2 pierce, +100% vs bosses.", add: { damage: 50, pierce: 2, bossBonus: 1.0 } },
        { name: "Sunfire", cost: 17000, desc: "T5: +100 damage, +2 pierce, +150% vs bosses.", add: { damage: 100, pierce: 2, bossBonus: 1.5 } }
      ] },
      { name: "Emberward", tiers: [
        { name: "Ember Sight", cost: 140, desc: "Detects camo; +40 range.", add: { range: 40 }, set: { detect: true } },
        { name: "Updraft", cost: 360, desc: "Targets flying; +0.4 rate.", add: { rate: 0.4 }, set: { antiAir: true } }
      ] }
    ]
  },

  // ===================== SHADOW (Violet, Star) =====================
  shinobi: {
    key: "shinobi", name: "Shinobi", category: "shadow", cost: 380, ecoYield: 2, token: "S",
    basicSend: "send_smokeling", cappedPath: 2,
    blurb: "Fast piercing shuriken with innate camo detection. Marks targets so the whole defense hits harder.",
    base: st({ damage: 9, dmgType: "pierce", rate: 2.6, range: 155, pierce: 2, detect: true }),
    paths: [
      { name: "Open Palm", tiers: [
        { name: "Marking Strike", cost: 150, desc: "Marks targets (+20% taken).", effects: [mark(1.2, 1500)] },
        { name: "Hunter's Mark", cost: 400, desc: "+4 dmg; stronger Mark.", add: { damage: 4 }, effects: [mark(1.35, 1500)] },
        { name: "Death Mark", cost: 1400, desc: "+30 range; deeper Mark.", add: { range: 30 }, effects: [mark(1.6, 1800)] },
        { name: "Shadow Brand", cost: 6400, desc: "+10 dmg; Mark doubles all damage taken.", add: { damage: 10 }, effects: [mark(2.0, 2000)] },
        { name: "Death Sentence", cost: 17000, desc: "T5: +40 damage, +40 range; lasting Mark.", add: { damage: 40, range: 40 }, effects: [mark(2.0, 2600)] }
      ] },
      { name: "Cloud of Blades", tiers: [
        { name: "Twin Fang", cost: 160, desc: "+0.6 rate, +1 pierce.", add: { rate: 0.6, pierce: 1 } },
        { name: "Flurry", cost: 420, desc: "+1.0 fire rate.", add: { rate: 1.0 } },
        { name: "Blade Storm", cost: 1500, desc: "+1.6 rate, +1 pierce.", add: { rate: 1.6, pierce: 1 } },
        { name: "Thousand Cuts", cost: 6200, desc: "+3.0 rate, +6 damage.", add: { rate: 3.0, damage: 6 } },
        { name: "Infinite Edge", cost: 18000, desc: "T5: +4.0 fire rate, +2 pierce, +12 damage.", add: { rate: 4.0, pierce: 2, damage: 12 } }
      ] },
      { name: "Eye of the Veil", tiers: [
        { name: "Veil Sight", cost: 150, desc: "Targets flying; +50 range.", add: { range: 50 }, set: { antiAir: true } },
        { name: "Smoke Read", cost: 360, desc: "+40 range; shots Slow.", add: { range: 40 }, effects: [slow(0.85, 500)] }
      ] }
    ]
  },
  plague_doctor: {
    key: "plague_doctor", name: "Plague Doctor", category: "shadow", cost: 350, ecoYield: 2, token: "G",
    basicSend: "send_pox_carrier", cappedPath: 2,
    blurb: "Stacking poison and choking slows — the dedicated swarm-clearer and regen-counter.",
    base: st({ damage: 7, dmgType: "poison", rate: 1.2, range: 155, splash: 36, effects: [poison(6, 2500)] }),
    paths: [
      { name: "Virulence", tiers: [
        { name: "Toxin", cost: 150, desc: "Stronger Poison.", effects: [poison(10, 2500)] },
        { name: "Contagion", cost: 400, desc: "Poison hits harder, lasts longer.", effects: [poison(16, 3500)] },
        { name: "Pandemic", cost: 1400, desc: "+20 splash; virulent Poison.", add: { splash: 20 }, effects: [poison(26, 3500)] },
        { name: "Black Death", cost: 6200, desc: "+10 dmg, +25 splash; lethal Poison.", add: { damage: 10, splash: 25 }, effects: [poison(48, 4000)] },
        { name: "Extinction", cost: 17000, desc: "T5: +30 dmg, +35 splash; world-ending Poison.", add: { damage: 30, splash: 35 }, effects: [poison(90, 4500)] }
      ] },
      { name: "Miasma", tiers: [
        { name: "Noxious Cloud", cost: 150, desc: "+18 splash; shots Slow.", add: { splash: 18 }, effects: [slow(0.8, 800)] },
        { name: "Creeping Fog", cost: 410, desc: "Stronger Slow, +20 splash.", add: { splash: 20 }, effects: [slow(0.65, 900)] },
        { name: "Choking Fog", cost: 1400, desc: "Deep Slow, +30 splash.", add: { splash: 30 }, effects: [slow(0.5, 1000)] },
        { name: "Pestilence Cloud", cost: 6000, desc: "Crippling Slow, +45 splash; Poison.", add: { splash: 45 }, effects: [slow(0.4, 1200), poison(20, 3000)] },
        { name: "Endless Plague", cost: 16000, desc: "T5: +60 splash; near-stop Slow, virulent Poison.", add: { splash: 60 }, effects: [slow(0.3, 1500), poison(40, 3500)] }
      ] },
      { name: "Apothecary", tiers: [
        { name: "Plague Sight", cost: 140, desc: "Detects camo; +40 range.", add: { range: 40 }, set: { detect: true } },
        { name: "Quick Doses", cost: 350, desc: "+0.5 fire rate.", add: { rate: 0.5 } }
      ] }
    ]
  },

  // ===================== SUPPORT (Emerald, Circle) =====================
  crusader: {
    key: "crusader", name: "Crusader", category: "support", cost: 500, ecoYield: 4.5, token: "+",
    basicSend: "send_zealot", cappedPath: 2,
    blurb: "Holy warrior — bonus damage to undead (weaker vs sent troops) and a shield-banner that buffs allies.",
    base: st({ damage: 18, dmgType: "holy", rate: 1.0, range: 160 }),
    paths: [
      { name: "Smite", tiers: [
        { name: "Blessed Blade", cost: 160, desc: "+8 damage.", add: { damage: 8 } },
        { name: "Righteous Fury", cost: 420, desc: "+14 damage, +50% vs bosses.", add: { damage: 14, bossBonus: 0.5 } },
        { name: "Consecration", cost: 1500, desc: "+24 damage, +35 splash.", add: { damage: 24, splash: 35 } },
        { name: "Wrath of the Light", cost: 6800, desc: "+70 damage, +30 splash, +150% vs bosses.", add: { damage: 70, splash: 30, bossBonus: 1.5 } },
        { name: "Final Judgment", cost: 19000, desc: "T5: +150 damage, +40 splash, +250% vs bosses.", add: { damage: 150, splash: 40, bossBonus: 2.5 } }
      ] },
      { name: "Shield Banner", tiers: [
        { name: "Banner", cost: 180, desc: "Aura: nearby towers +10% damage.", add: { auraRange: 120, auraDmgMul: 0.1 } },
        { name: "Rally", cost: 460, desc: "Aura +15% damage, +20 range.", add: { auraDmgMul: 0.15, auraRange: 20 } },
        { name: "Bulwark", cost: 1400, desc: "Aura +20% fire rate, +20 range.", add: { auraRateMul: 0.2, auraRange: 20 } },
        { name: "Aegis", cost: 6000, desc: "Aura +30% damage, +20% rate, +40 range.", add: { auraDmgMul: 0.3, auraRateMul: 0.2, auraRange: 40 } },
        { name: "Sanctuary", cost: 16000, desc: "T5: aura +50% damage, +30% rate, +50 range.", add: { auraDmgMul: 0.5, auraRateMul: 0.3, auraRange: 50 } }
      ] },
      { name: "Zealotry", tiers: [
        { name: "Holy Sight", cost: 150, desc: "Detects camo; +40 range.", add: { range: 40 }, set: { detect: true } },
        { name: "Fervor", cost: 360, desc: "+0.5 fire rate.", add: { rate: 0.5 } }
      ] }
    ]
  },
  monk: {
    key: "monk", name: "Monk", category: "support", cost: 420, ecoYield: 5, token: "8",
    basicSend: "send_chiblade", cappedPath: 2,
    blurb: "Chi aura that buffs every neighbor's damage and rate — a force-multiplier, not a damage dealer.",
    base: st({ damage: 9, dmgType: "physical", rate: 1.4, range: 150, auraRange: 130, auraDmgMul: 1, auraRateMul: 1 }),
    paths: [
      { name: "Way of Chi", tiers: [
        { name: "Inner Peace", cost: 170, desc: "Aura +12% damage, +20 range.", add: { auraDmgMul: 0.12, auraRange: 20 } },
        { name: "Flowing Spirit", cost: 430, desc: "Aura +15% fire rate, +20 range.", add: { auraRateMul: 0.15, auraRange: 20 } },
        { name: "Master's Presence", cost: 1500, desc: "Aura +20% damage, +15% rate.", add: { auraDmgMul: 0.2, auraRateMul: 0.15 } },
        { name: "Transcendence", cost: 6200, desc: "Aura +35% damage, +25% rate, +40 range.", add: { auraDmgMul: 0.35, auraRateMul: 0.25, auraRange: 40 } },
        { name: "Enlightenment", cost: 16000, desc: "T5: aura +60% damage, +40% rate, +50 range.", add: { auraDmgMul: 0.6, auraRateMul: 0.4, auraRange: 50 } }
      ] },
      { name: "Martial Arts", tiers: [
        { name: "Swift Strikes", cost: 150, desc: "+6 damage, +0.4 rate.", add: { damage: 6, rate: 0.4 } },
        { name: "Pressure Points", cost: 400, desc: "+10 damage, +0.6 rate.", add: { damage: 10, rate: 0.6 } },
        { name: "Iron Fist", cost: 1300, desc: "+18 damage, +50% vs bosses.", add: { damage: 18, bossBonus: 0.5 } },
        { name: "Thunderclap", cost: 6000, desc: "+30 damage, +40 splash, +0.8 rate.", add: { damage: 30, splash: 40, rate: 0.8 } },
        { name: "One-Inch Punch", cost: 17000, desc: "T5: +70 damage, +50 splash, +1.0 rate.", add: { damage: 70, splash: 50, rate: 1.0 } }
      ] },
      { name: "Tranquility", tiers: [
        { name: "Watchful Eye", cost: 140, desc: "Detects camo; aura +30 range.", add: { auraRange: 30 }, set: { detect: true } },
        { name: "Wide Stance", cost: 350, desc: "+40 range, aura +30 range.", add: { range: 40, auraRange: 30 } }
      ] }
    ]
  },

  // ===================== ANIME LEGENDS (themed hero towers — slot into existing categories) =====================
  ronin: {
    key: "ronin", name: "Ronin", category: "shadow", cost: 560, ecoYield: 2, token: "Z",
    basicSend: "send_ronin_blade", cappedPath: 2,
    blurb: "Three-sword ronin — fast piercing slashes that Mark foes; ascends to ASURA. Anime Legends.",
    base: st({ damage: 11, dmgType: "pierce", rate: 2.2, range: 135, pierce: 2, detect: true }),
    paths: [
      { name: "Santoryu", tiers: [
        { name: "Two-Sword Style", cost: 160, desc: "+5 damage; Marks targets (+20% taken).", add: { damage: 5 }, effects: [mark(1.2, 1500)] },
        { name: "Oni Giri", cost: 420, desc: "+8 damage; stronger Mark.", add: { damage: 8 }, effects: [mark(1.35, 1500)] },
        { name: "Tatsumaki", cost: 1500, desc: "+22 damage, +30 splash (whirlwind).", add: { damage: 22, splash: 30 }, effects: [mark(1.6, 1800)] },
        { name: "Asura", cost: 7200, desc: "ASURA: +60 damage, +2 pierce; Mark doubles damage taken.", add: { damage: 60, pierce: 2 }, effects: [mark(2.0, 2000)] },
        { name: "Ashura: King of Hell", cost: 20000, desc: "T5: +130 damage, +2 pierce; eternal Mark.", add: { damage: 130, pierce: 2 }, effects: [mark(2.0, 2600)] }
      ] },
      { name: "Flying Slash", tiers: [
        { name: "Nitoryu", cost: 160, desc: "+0.6 fire rate, +1 pierce.", add: { rate: 0.6, pierce: 1 } },
        { name: "Lion's Song", cost: 430, desc: "+1.0 fire rate.", add: { rate: 1.0 } },
        { name: "Storm of Blades", cost: 1500, desc: "+1.6 rate, +1 pierce.", add: { rate: 1.6, pierce: 1 } },
        { name: "King of Hell", cost: 6400, desc: "+3.0 rate, +6 damage.", add: { rate: 3.0, damage: 6 } },
        { name: "Three Thousand Worlds", cost: 18000, desc: "T5: +4.0 fire rate, +2 pierce, +12 damage.", add: { rate: 4.0, pierce: 2, damage: 12 } }
      ] },
      { name: "Haki", tiers: [
        { name: "Observation Haki", cost: 150, desc: "Targets flying; +50 range.", add: { range: 50 }, set: { antiAir: true } },
        { name: "Armament Haki", cost: 380, desc: "+40 range; ignore 50% armor.", add: { range: 40, armorIgnore: 0.5 } }
      ] }
    ]
  },
  straw_captain: {
    key: "straw_captain", name: "Straw Captain", category: "siege", cost: 620, ecoYield: 2, token: "L",
    basicSend: "send_straw_crew", cappedPath: 2,
    blurb: "Rubber-bodied straw-hat brawler — splashing haymakers; the elite is GEAR 5. Anime Legends.",
    base: st({ damage: 28, dmgType: "physical", rate: 0.8, range: 160, splash: 40 }),
    paths: [
      { name: "Gum-Gum Combat", tiers: [
        { name: "Gum-Gum Pistol", cost: 160, desc: "+12 damage, +8 splash.", add: { damage: 12, splash: 8 } },
        { name: "Gum-Gum Bazooka", cost: 440, desc: "+20 damage, +14 splash.", add: { damage: 20, splash: 14 } },
        { name: "Gum-Gum Gatling", cost: 1600, desc: "+32 damage, +0.6 rate.", add: { damage: 32, rate: 0.6 } },
        { name: "Gear 5: Bajrang Gun", cost: 8200, desc: "GEAR 5: +90 damage, +35 splash, +100% vs bosses.", add: { damage: 90, splash: 35, bossBonus: 1.0 } },
        { name: "Gear 5: Liberation", cost: 24000, desc: "T5: +160 damage, +40 splash, +150% vs bosses.", add: { damage: 160, splash: 40, bossBonus: 1.5 } }
      ] },
      { name: "Gears", tiers: [
        { name: "Gear Second", cost: 150, desc: "+0.4 fire rate.", add: { rate: 0.4 } },
        { name: "Red Hawk", cost: 460, desc: "+0.4 rate; ignites (Burn).", add: { rate: 0.4 }, effects: [burn(12, 1500)] },
        { name: "Gear Third", cost: 1400, desc: "+24 damage, +20 splash (giant fist).", add: { damage: 24, splash: 20 } },
        { name: "Gear Fourth: Snakeman", cost: 6800, desc: "+1.2 rate, +1 pierce.", add: { rate: 1.2, pierce: 1 } },
        { name: "Gear Fifth: Sun God", cost: 19000, desc: "T5: +2.0 fire rate, +1 pierce, +30 damage.", add: { rate: 2.0, pierce: 1, damage: 30 } }
      ] },
      { name: "Haki", tiers: [
        { name: "Observation Haki", cost: 130, desc: "Detects camo; +30 range.", add: { range: 30 }, set: { detect: true } },
        { name: "Conqueror's Haki", cost: 380, desc: "+30 range, +50% vs bosses.", add: { range: 30, bossBonus: 0.5 } }
      ] }
    ]
  },
  flame_ace: {
    key: "flame_ace", name: "Flame Ace", category: "arcane", cost: 580, ecoYield: 1.5, token: "E",
    basicSend: "send_flame_spirit", cappedPath: 2,
    blurb: "Fire-fist commander — burning DoT that melts high-HP; ascends to FLAME EMPEROR. Anime Legends.",
    base: st({ damage: 14, dmgType: "fire", rate: 1.3, range: 165, splash: 36, effects: [burn(8, 1500)] }),
    paths: [
      { name: "Mera Mera", tiers: [
        { name: "Fire Fist", cost: 160, desc: "Stronger Burn.", effects: [burn(14, 1800)] },
        { name: "Fire Pillar", cost: 440, desc: "Burn hotter & longer.", effects: [burn(22, 2500)] },
        { name: "Cross Fire", cost: 1500, desc: "+22 splash; fierce Burn.", add: { splash: 22 }, effects: [burn(36, 2500)] },
        { name: "Flame Emperor", cost: 6800, desc: "FLAME EMPEROR: +25 damage, +28 splash; raging Burn.", add: { damage: 25, splash: 28 }, effects: [burn(64, 3000)] },
        { name: "Great Flame Commandment", cost: 19000, desc: "T5: +40 damage, +35 splash; world-ending Burn.", add: { damage: 40, splash: 35 }, effects: [burn(110, 3500)] }
      ] },
      { name: "Direct Flame", tiers: [
        { name: "Flame Bolt", cost: 150, desc: "+8 damage.", add: { damage: 8 } },
        { name: "Hiken", cost: 410, desc: "+14 damage, ignore 25% armor.", add: { damage: 14, armorIgnore: 0.25 } },
        { name: "Entei", cost: 1400, desc: "+26 damage, +50% vs bosses.", add: { damage: 26, bossBonus: 0.5 } },
        { name: "Great Commander", cost: 6300, desc: "+52 damage, +2 pierce, +100% vs bosses.", add: { damage: 52, pierce: 2, bossBonus: 1.0 } },
        { name: "Pillar of Flame", cost: 17000, desc: "T5: +100 damage, +2 pierce, +150% vs bosses.", add: { damage: 100, pierce: 2, bossBonus: 1.5 } }
      ] },
      { name: "Embers", tiers: [
        { name: "Ember Sight", cost: 140, desc: "Detects camo; +40 range.", add: { range: 40 }, set: { detect: true } },
        { name: "Updraft", cost: 360, desc: "Targets flying; +0.4 rate.", add: { rate: 0.4 }, set: { antiAir: true } }
      ] }
    ]
  },

  // ===================== SOULBOUND (life-gift theme — send troops that HEAL you on cross) =====================
  soulbinder: {
    key: "soulbinder", name: "Soulbinder", category: "support", cost: 520, ecoYield: 3.5, token: "U",
    basicSend: "send_soul_leech", cappedPath: 2,
    blurb: "Necromancer who binds souls — arcane drain + a bone-banner aura; sends ground life-leeches. Soulbound.",
    base: st({ damage: 16, dmgType: "arcane", rate: 1.1, range: 160 }),
    paths: [
      { name: "Soul Drain", tiers: [
        { name: "Siphon", cost: 160, desc: "+8 damage.", add: { damage: 8 } },
        { name: "Life Tap", cost: 420, desc: "+14 damage, +25% vs bosses.", add: { damage: 14, bossBonus: 0.25 } },
        { name: "Soul Rend", cost: 1500, desc: "+24 damage, +35 splash.", add: { damage: 24, splash: 35 } },
        { name: "Harvest of Souls", cost: 6800, desc: "+70 damage, +30 splash, +150% vs bosses.", add: { damage: 70, splash: 30, bossBonus: 1.5 } },
        { name: "Soul Apocalypse", cost: 19000, desc: "T5: +150 damage, +40 splash, +250% vs bosses.", add: { damage: 150, splash: 40, bossBonus: 2.5 } }
      ] },
      { name: "Bone Banner", tiers: [
        { name: "Banner of Bone", cost: 180, desc: "Aura: nearby towers +10% damage.", add: { auraRange: 120, auraDmgMul: 0.1 } },
        { name: "Dread Standard", cost: 460, desc: "Aura +15% damage, +20 range.", add: { auraDmgMul: 0.15, auraRange: 20 } },
        { name: "Grave Ward", cost: 1400, desc: "Aura +20% fire rate, +20 range.", add: { auraRateMul: 0.2, auraRange: 20 } },
        { name: "Lich's Aegis", cost: 6000, desc: "Aura +30% damage, +20% rate, +40 range.", add: { auraDmgMul: 0.3, auraRateMul: 0.2, auraRange: 40 } },
        { name: "Lich Sovereign", cost: 16000, desc: "T5: aura +50% damage, +30% rate, +50 range.", add: { auraDmgMul: 0.5, auraRateMul: 0.3, auraRange: 50 } }
      ] },
      { name: "Necromancy", tiers: [
        { name: "Death Sight", cost: 150, desc: "Detects camo; +40 range.", add: { range: 40 }, set: { detect: true } },
        { name: "Grave Chill", cost: 360, desc: "+0.5 fire rate.", add: { rate: 0.5 } }
      ] }
    ]
  },
  wraithcaller: {
    key: "wraithcaller", name: "Wraith Caller", category: "shadow", cost: 480, ecoYield: 2, token: "W",
    basicSend: "send_wraith", cappedPath: 2,
    blurb: "Calls wailing wraiths — fast spectral bolts that Mark prey, innate camo sight; sends a CAMO life-gift. Soulbound.",
    base: st({ damage: 9, dmgType: "arcane", rate: 2.4, range: 155, pierce: 2, detect: true }),
    paths: [
      { name: "Wail", tiers: [
        { name: "Haunt", cost: 160, desc: "+5 dmg; Marks targets (+20% taken).", add: { damage: 5 }, effects: [mark(1.2, 1500)] },
        { name: "Banshee Cry", cost: 420, desc: "+8 dmg; stronger Mark.", add: { damage: 8 }, effects: [mark(1.35, 1500)] },
        { name: "Death Knell", cost: 1500, desc: "+22 dmg, +30 range; deeper Mark.", add: { damage: 22, range: 30 }, effects: [mark(1.6, 1800)] },
        { name: "Soul Scream", cost: 6400, desc: "+50 dmg; Mark doubles damage taken.", add: { damage: 50 }, effects: [mark(2.0, 2000)] },
        { name: "Banshee Apocalypse", cost: 17000, desc: "T5: +90 dmg, +40 range; eternal Mark.", add: { damage: 90, range: 40 }, effects: [mark(2.0, 2600)] }
      ] },
      { name: "Spectral Flurry", tiers: [
        { name: "Twin Spirits", cost: 160, desc: "+0.6 rate, +1 pierce.", add: { rate: 0.6, pierce: 1 } },
        { name: "Phantom Volley", cost: 420, desc: "+1.0 fire rate.", add: { rate: 1.0 } },
        { name: "Wraith Storm", cost: 1500, desc: "+1.6 rate, +1 pierce.", add: { rate: 1.6, pierce: 1 } },
        { name: "Legion of the Dead", cost: 6200, desc: "+3.0 rate, +6 damage.", add: { rate: 3.0, damage: 6 } },
        { name: "Endless Legion", cost: 18000, desc: "T5: +4.0 fire rate, +1 pierce, +12 damage.", add: { rate: 4.0, pierce: 1, damage: 12 } }
      ] },
      { name: "Veilsight", tiers: [
        { name: "Spirit Eye", cost: 150, desc: "Targets flying; +50 range.", add: { range: 50 }, set: { antiAir: true } },
        { name: "Grave Whisper", cost: 360, desc: "+40 range; shots Slow.", add: { range: 40 }, effects: [slow(0.85, 500)] }
      ] }
    ]
  },
  revenant_caller: {
    key: "revenant_caller", name: "Revenant Caller", category: "arcane", cost: 540, ecoYield: 1.5, token: "V",
    basicSend: "send_revenant", cappedPath: 2,
    blurb: "Raises flying revenants — arcane bolts with innate anti-air; sends a FLYING life-gift. Soulbound.",
    base: st({ damage: 22, dmgType: "arcane", rate: 1.3, range: 170, antiAir: true }),
    paths: [
      { name: "Grave Power", tiers: [
        { name: "Focus", cost: 160, desc: "+8 damage.", add: { damage: 8 } },
        { name: "Death Bolt", cost: 420, desc: "+14 damage, +25% vs bosses.", add: { damage: 14, bossBonus: 0.25 } },
        { name: "Soul Surge", cost: 1500, desc: "+26 damage, +50% vs bosses.", add: { damage: 26, bossBonus: 0.5 } },
        { name: "Archlich", cost: 7000, desc: "+60 damage, +1 pierce, +100% vs bosses.", add: { damage: 60, pierce: 1, bossBonus: 1.0 } },
        { name: "Death God", cost: 20000, desc: "T5: +130 damage, +1 pierce, +150% vs bosses.", add: { damage: 130, pierce: 1, bossBonus: 1.5 } }
      ] },
      { name: "Necrosis", tiers: [
        { name: "Blast Radius", cost: 180, desc: "+30 splash.", add: { splash: 30 } },
        { name: "Rot", cost: 480, desc: "+40 splash; Poison on hit.", add: { splash: 40 }, effects: [poison(8, 1500)] },
        { name: "Decay", cost: 1500, desc: "+55 splash, stronger Poison.", add: { splash: 55 }, effects: [poison(16, 2000)] },
        { name: "Plague Nova", cost: 6800, desc: "+70 splash, +30 dmg, virulent Poison.", add: { splash: 70, damage: 30 }, effects: [poison(30, 2500)] },
        { name: "Apocalypse Plague", cost: 18000, desc: "T5: +90 splash, +60 dmg, world-ending Poison.", add: { splash: 90, damage: 60 }, effects: [poison(50, 2500)] }
      ] },
      { name: "Soul Well", tiers: [
        { name: "Eye of Death", cost: 150, desc: "Detects camo; +40 range.", add: { range: 40 }, set: { detect: true } },
        { name: "Channeling", cost: 360, desc: "+0.5 rate, +30 range.", add: { rate: 0.5, range: 30 } }
      ] }
    ]
  },

  // ===================== BANK (economy engine — 0 damage, dual XP + cash aura) =====================
  bank: {
    key: "bank", name: "Bank", category: "support", cost: 700, ecoYield: 6, token: "$",
    basicSend: "send_bank_note", cappedPath: 2,
    blurb: "0-damage economy engine — while built it boosts BOTH your XP gain AND your cash income, and sends the best eco troop. Build it, get rich. Capital path = max income · Knowledge path = max XP · Security path buffs your defense.",
    base: st({ damage: 0, dmgType: "physical", rate: 0.6, range: 1 }),
    // Aura paths (read by economy.ecoIncome + the client's XP award): owning a Bank gives BOTH a
    // base income + XP boost; deepening Capital (path 0) scales income, Knowledge (path 1) scales XP.
    ecoAura: { base: 0.12, perTier: 0.08, path: 0 },
    xpAura: { base: 0.25, perTier: 0.15, path: 1 },
    paths: [
      { name: "Capital", tiers: [
        { name: "Savings Account", cost: 220, desc: "+income aura: a bigger cut of cash each tick." },
        { name: "Compound Interest", cost: 520, desc: "+more income." },
        { name: "Portfolio", cost: 1600, desc: "+much more income." },
        { name: "Hedge Fund", cost: 7000, desc: "+huge income." },
        { name: "Central Bank", cost: 18000, desc: "T5: money printer — maximum income aura." }
      ] },
      { name: "Knowledge", tiers: [
        { name: "Library", cost: 240, desc: "+XP gain rate while built." },
        { name: "University", cost: 560, desc: "+more XP gain." },
        { name: "Think Tank", cost: 1600, desc: "+much more XP gain." },
        { name: "Research Wing", cost: 7000, desc: "+huge XP gain." },
        { name: "Singularity", cost: 18000, desc: "T5: maximum XP-rate aura — master towers fast." }
      ] },
      { name: "Security", tiers: [
        { name: "Guard Detail", cost: 260, desc: "Aura: nearby towers +12% damage; detects camo.", add: { auraRange: 120, auraDmgMul: 0.12 }, set: { detect: true } },
        { name: "Private Security", cost: 600, desc: "Aura +15% fire rate, +30 range.", add: { auraRateMul: 0.15, auraRange: 30 } }
      ] }
    ]
  }
};

export const TOWER_LIST: TowerDef[] = Object.values(TOWERS);

// ---------------------------------------------------------------------------
// Stat resolution — fold base + purchased tiers into final combat stats.
// ---------------------------------------------------------------------------

function mergeEffect(arr: AppliedEffect[], e: AppliedEffect): void {
  const i = arr.findIndex((x) => x.kind === e.kind);
  if (i < 0) arr.push({ ...e });
  else if (e.magnitude >= arr[i].magnitude || e.durationMs >= arr[i].durationMs) arr[i] = { ...e };
}

function applyTier(s: TowerStats, tier: TierEffect): void {
  if (tier.add) {
    const a = tier.add;
    if (a.damage) s.damage += a.damage;
    if (a.rate) s.rate += a.rate;
    if (a.range) s.range += a.range;
    if (a.pierce) s.pierce += a.pierce;
    if (a.splash) s.splash += a.splash;
    if (a.bossBonus) s.bossBonus += a.bossBonus;
    if (a.armorIgnore) s.armorIgnore = Math.min(1, s.armorIgnore + a.armorIgnore);
    if (a.auraRange) s.auraRange += a.auraRange;
    if (a.auraDmgMul) s.auraDmgMul += a.auraDmgMul;
    if (a.auraRateMul) s.auraRateMul += a.auraRateMul;
  }
  if (tier.mul) {
    const m = tier.mul;
    if (m.damage) s.damage *= m.damage;
    if (m.rate) s.rate *= m.rate;
    if (m.range) s.range *= m.range;
    if (m.splash) s.splash *= m.splash;
  }
  if (tier.set) {
    if (tier.set.detect !== undefined) s.detect = tier.set.detect;
    if (tier.set.antiAir !== undefined) s.antiAir = tier.set.antiAir;
    if (tier.set.dmgType !== undefined) s.dmgType = tier.set.dmgType;
  }
  if (tier.effects) for (const e of tier.effects) mergeEffect(s.effects, e);
}

/** Resolve a tower's final stats at a given [A,B,C] tier configuration. */
export function computeTowerStats(def: TowerDef, tiers: readonly [number, number, number]): TowerStats {
  const s: TowerStats = { ...def.base, effects: def.base.effects.map((e) => ({ ...e })) };
  for (let p = 0; p < 3; p += 1) {
    const path = def.paths[p];
    const n = Math.min(tiers[p], path.tiers.length);
    for (let t = 0; t < n; t += 1) applyTier(s, path.tiers[t]);
  }
  // TIER POWER: high tiers should feel DRAMATICALLY stronger (feedback: T3 ≈ 10× T2). Scale the
  // folded direct damage + DoT magnitudes by the highest invested tier. Tiers 0-2 → ×1 (early game
  // unchanged); the big jump is at T3+ (see constants.TIER_POWER).
  const maxTier = Math.max(tiers[0], tiers[1], tiers[2]);
  const tp = TIER_POWER[Math.min(maxTier, TIER_POWER.length - 1)] ?? 1;
  if (tp !== 1) {
    s.damage *= tp;
    for (const e of s.effects) if (e.kind === "burn" || e.kind === "poison") e.magnitude *= tp;
  }
  return s;
}

/** Max investable tier for a path (the capped utility path tops out at 2). */
export function maxTierOf(def: TowerDef, path: number): number {
  return def.paths[path].tiers.length;
}

/** Cheap resolve of just a tower's current damage TYPE (no full stat allocation) —
 *  the renderer calls this per-frame per-tower for the aim barrel / projectile tint.
 *  Mirrors how computeTowerStats applies tier `set.dmgType` overrides (last wins). */
export function towerDmgType(def: TowerDef, tiers: readonly [number, number, number]): DamageType {
  let dt = def.base.dmgType;
  for (let p = 0; p < 3; p += 1) {
    const n = Math.min(tiers[p], def.paths[p].tiers.length);
    for (let t = 0; t < n; t += 1) {
      const set = def.paths[p].tiers[t].set;
      if (set && set.dmgType) dt = set.dmgType;
    }
  }
  return dt;
}

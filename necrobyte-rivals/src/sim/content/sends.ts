/**
 * Necrobyte Rivals — Basic attack-troops (the send economy).
 *
 * Each rostered tower has ONE Basic send: a repeatable troop you deploy down the
 * OPPONENT's lane. Eco rework — `ecoBump` now spans a SPECTRUM and is the strategic
 * lever:
 *   • ECO sends (+eco): cheap chaff that GROW your persistent income — you spam
 *     these to out-economize the rival (conscript, chiblade, frost_mote, wisp).
 *   • BALANCED (small +eco): value bodies (splitters) — modest income, real soak.
 *   • POWER sends (NEGATIVE eco): the tanky / armored / camo / detection-jamming
 *     troops SPEND your eco rate (clamped at 0) AND cost cash — you sacrifice
 *     economy to apply hard pressure (zealot, smokeling, scrap_drone, powderkeg,
 *     gunhand). The troop's on-lane behavior lives in its CreepDef (creeps.ts).
 *
 * CHARGE WAIT is TIED TO COST (feedback): the queue's front send waits `sendChargeWait(cost)`
 * seconds before it begins deploying, so cheap eco-sends charge fast (eco grows quickly) and
 * pricey power-sends stay slow. `spacing` (deployment time between bodies) is still per-send.
 * First-draft dials — tune freely; the engine just reads these numbers.
 */

import type { SendDef } from "../types";
import {
  SEND_WAIT_ECO_MIN,
  SEND_WAIT_ECO_MAX,
  SEND_WAIT_ECO_PER_COST,
  SEND_WAIT_POWER_MIN,
  SEND_WAIT_POWER_MAX,
  SEND_WAIT_POWER_PER_COST
} from "../constants";

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Seconds the queue's front send WAITS (charging) before it begins deploying — by ROLE:
 *   • explicit `wait` override (RUSH sends) wins — fast despite a high cost;
 *   • ECO sends (ecoBump > 0) are NEAR-INSTANT so you can spam them to grow economy;
 *   • POWER / GIFT sends (ecoBump ≤ 0) are TIMED by cost so they can't be machine-gunned.
 *  Computed once at enqueue (engine.applySend); single source of truth for send pacing. */
export function sendChargeWait(send: SendDef): number {
  if (send.wait != null) return send.wait; // RUSH override
  if (send.ecoBump > 0) return clamp(SEND_WAIT_ECO_MIN + send.cost * SEND_WAIT_ECO_PER_COST, SEND_WAIT_ECO_MIN, SEND_WAIT_ECO_MAX);
  return clamp(send.cost * SEND_WAIT_POWER_PER_COST, SEND_WAIT_POWER_MIN, SEND_WAIT_POWER_MAX);
}

export const SENDS: Record<string, SendDef> = {
  send_conscript: { key: "send_conscript", name: "Conscript Rush", fromTower: "average_joe", cost: 12, ecoBump: 2.5, creep: "conscript", count: 4, spacing: 0.35, desc: "Cheap chaff that baits First-targeting towers and pumps your eco. The economy staple — charges fast." },
  send_gunhand: { key: "send_gunhand", name: "Gunhand Posse", fromTower: "renegade", cost: 22, ecoBump: -1.5, creep: "gunhand", count: 2, spacing: 0.5, desc: "POWER · −eco. Tough single bodies that soak far more than their cost — pressure over economy." },
  send_scrap_drone: { key: "send_scrap_drone", name: "Scrap Drone", fromTower: "droid", cost: 35, ecoBump: -2.0, creep: "scrap_drone", count: 2, spacing: 0.6, desc: "POWER · −eco. Flying drone that JAMS camo detection — punishes thin coverage." },
  send_powderkeg: { key: "send_powderkeg", name: "Powderkeg Crawler", fromTower: "cannoneer", cost: 28, ecoBump: -2.0, creep: "powderkeg", count: 2, spacing: 0.6, desc: "POWER · −eco. Slow, armored body that eats single-target fire." },
  send_shrapnel_shell: { key: "send_shrapnel_shell", name: "Shrapnel Shell", fromTower: "bombardier", cost: 24, ecoBump: 1.0, creep: "shrapnel_shell", count: 3, spacing: 0.4, desc: "Splits into Splinters on death — value bodies with a small eco drip." },
  send_mana_wisp: { key: "send_mana_wisp", name: "Mana Wisp", fromTower: "mage", cost: 30, ecoBump: 2.5, creep: "mana_wisp", count: 3, spacing: 0.45, desc: "Quick, slippery casters that race the lane while padding your eco." },
  send_frost_mote: { key: "send_frost_mote", name: "Frost Mote", fromTower: "cryomancer", cost: 26, ecoBump: 3.0, creep: "frost_mote", count: 3, spacing: 0.45, desc: "Steady cold motes — your strongest pure-eco send; charges quick." },
  send_cinder_shade: { key: "send_cinder_shade", name: "Cinder Shade", fromTower: "pyromancer", cost: 32, ecoBump: 0.5, creep: "cinder_shade", count: 2, spacing: 0.6, desc: "Regenerating runners — beat pure burst; near-neutral on eco." },
  send_smokeling: { key: "send_smokeling", name: "Smokeling", fromTower: "shinobi", cost: 38, ecoBump: -2.5, creep: "smokeling", count: 3, spacing: 0.5, desc: "POWER · −eco. Camo AND jams detection — brutal against an undefended camo lane." },
  send_pox_carrier: { key: "send_pox_carrier", name: "Pox Carrier", fromTower: "plague_doctor", cost: 30, ecoBump: 1.0, creep: "pox_carrier", count: 2, spacing: 0.5, desc: "Splits into Plaguelings on death — value bodies with a small eco drip." },
  send_zealot: { key: "send_zealot", name: "Zealot", fromTower: "crusader", cost: 40, ecoBump: -3.0, creep: "zealot", count: 2, spacing: 0.7, desc: "POWER · −eco. Heavily armored knights — your beefiest wall; the biggest eco sacrifice, slow to charge." },
  send_chiblade: { key: "send_chiblade", name: "Chi-Blade", fromTower: "monk", cost: 22, ecoBump: 2.5, creep: "chiblade", count: 3, spacing: 0.4, desc: "Fast, cheap, relentless — a steady eco-and-pressure drip; charges quick." },
  // Anime Legends raids (one per hero tower)
  send_ronin_blade: { key: "send_ronin_blade", name: "Ronin Blade", fromTower: "ronin", cost: 30, ecoBump: 1.0, creep: "ronin_blade", count: 3, spacing: 0.4, desc: "Fast slashers that race the lane — a slippery raid with a small eco drip." },
  send_straw_crew: { key: "send_straw_crew", name: "Straw Crew", fromTower: "straw_captain", cost: 34, ecoBump: -1.0, creep: "straw_crew", count: 2, spacing: 0.55, desc: "POWER · −eco. Tanky rubber bodies that soak fire — pressure over economy." },
  send_flame_spirit: { key: "send_flame_spirit", name: "Flame Spirit", fromTower: "flame_ace", cost: 32, ecoBump: 0.5, creep: "flame_spirit", count: 2, spacing: 0.5, desc: "Regenerating fire-spirits — beat pure burst; near-neutral on eco." },
  // Soulbound life-GIFT raids — they deal NO leak damage, but HEAL you (+lives) if they reach the end.
  send_soul_leech: { key: "send_soul_leech", name: "Soul Leech", fromTower: "soulbinder", cost: 45, ecoBump: -2.0, creep: "soul_leech", count: 2, spacing: 0.6, desc: "GIFT · −eco. Deals NO damage — but if it crosses, it HEALS you +5 lives. The enemy can ignore it… and let you heal." },
  send_wraith: { key: "send_wraith", name: "Wraith", fromTower: "wraithcaller", cost: 42, ecoBump: -2.0, creep: "wraith", count: 2, spacing: 0.55, desc: "GIFT · −eco. CAMO life-gift (+4 lives on cross) — needs a detector to stop, or it heals you." },
  send_revenant: { key: "send_revenant", name: "Revenant", fromTower: "revenant_caller", cost: 48, ecoBump: -2.5, creep: "revenant", count: 2, spacing: 0.6, desc: "GIFT · −eco. FLYING life-gift (+5 lives on cross) — needs anti-air to stop, or it heals you." },

  // ---- Bank (support) — the BEST eco sends. Base note is your premium economy engine ----
  send_bank_note: { key: "send_bank_note", name: "Bank Note", fromTower: "bank", cost: 28, ecoBump: 4.5, creep: "bank_note", count: 3, spacing: 0.3, tag: "eco", desc: "The strongest pure-eco send — near-instant. Spam to out-economize the rival." },
  // Bank VARIANT (unlock: Capital path ≥ tier 3) — mega-eco
  send_wire_transfer: { key: "send_wire_transfer", name: "Wire Transfer", fromTower: "bank", cost: 60, ecoBump: 9.0, creep: "wire_note", count: 3, spacing: 0.3, tag: "eco", unlock: { path: 0, minTier: 3 }, desc: "VARIANT (Capital T3). Huge +eco per send — the late-game economy snowball." },

  // ---- RUSH sends (path-unlocked VARIANTS): pricey, MASSIVE fast waves that flood in seconds and
  //      TANK your eco — the all-in rush play. Fast to spawn (short `wait`), cheap-HP swarm bodies. ----
  send_blitz: { key: "send_blitz", name: "Blitz Swarm", fromTower: "average_joe", cost: 85, ecoBump: -8, creep: "blitzling", count: 12, spacing: 0.1, wait: 0.3, tag: "rush", unlock: { path: 1, minTier: 3 }, desc: "RUSH (Rapid Drill T3). 12 lightning-fast bodies flood the lane in seconds — gut your eco for an all-in." },
  send_shadow_blitz: { key: "send_shadow_blitz", name: "Shadow Blitz", fromTower: "shinobi", cost: 95, ecoBump: -9, creep: "shadowling", count: 12, spacing: 0.1, wait: 0.35, tag: "rush", unlock: { path: 1, minTier: 3 }, desc: "RUSH (Cloud of Blades T3). A CAMO blitz wave that also jams detection — devastating to a thin lane." },

  // ---- POWER variant sends (path-unlocked): beefier than the tower's base send ----
  send_iron_column: { key: "send_iron_column", name: "Iron Column", fromTower: "cannoneer", cost: 70, ecoBump: -4, creep: "iron_wall", count: 3, spacing: 0.6, tag: "power", unlock: { path: 0, minTier: 3 }, desc: "VARIANT (Heavy Ordnance T3). A wall of heavily-armored bodies — eats single-target fire." },
  send_arcane_titan: { key: "send_arcane_titan", name: "Arcane Titan", fromTower: "mage", cost: 75, ecoBump: -4, creep: "arc_titan", count: 3, spacing: 0.5, tag: "power", unlock: { path: 0, minTier: 3 }, desc: "VARIANT (Arcane Power T3). Big arcane bodies that soak a lot for their cost." }
};

export const SEND_LIST: SendDef[] = Object.values(SENDS);

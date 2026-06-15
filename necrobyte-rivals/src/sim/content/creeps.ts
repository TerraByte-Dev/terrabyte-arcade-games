/**
 * Necrobyte Rivals — bestiary.
 *
 * Two families share the Creep runtime type:
 *   • UNDEAD (origin "wave") — the escalating baseline stream both players defend.
 *     The ladder teaches counters: armored wants pierce/true, camo wants detection,
 *     flying wants anti-air, regen wants burst, bosses want boss-damage.
 *   • TROOPS (origin "send") — a tower's Basic attack-troop, deployed down the
 *     OPPONENT's lane. Each is stat-distinct from its tower's defensive role.
 *
 * Bounties doubled (revamp) so kill income is a bigger, more satisfying share of
 * the faster economy. Bone palette for undead; troops tinted by category color.
 */

import type { CreepDef } from "../types";

const BONE = "#d9d2b8";
const ROT = "#8fb56a";

export const CREEPS: Record<string, CreepDef> = {
  // ---- Undead baseline ladder ------------------------------------------------
  crawler: { key: "crawler", name: "Crawler", hp: 9, speed: 44, armor: 0, regen: 0, props: ["swarm"], bounty: 4, leak: 1, token: "c", color: BONE, radius: 9 },
  ghoul: { key: "ghoul", name: "Ghoul", hp: 18, speed: 50, armor: 0, regen: 0, props: [], bounty: 4, leak: 1, token: "g", color: BONE, radius: 10 },
  houndskull: { key: "houndskull", name: "Houndskull", hp: 15, speed: 78, armor: 0, regen: 0, props: [], bounty: 6, leak: 1, token: "h", color: "#c9c0a0", radius: 9 },
  carrion_bat: { key: "carrion_bat", name: "Carrion-Bat", hp: 20, speed: 68, armor: 0, regen: 0, props: ["camo", "flying"], bounty: 6, leak: 1, token: "b", color: "#9a86b8", radius: 9 },
  bonebrute: { key: "bonebrute", name: "Bonebrute", hp: 62, speed: 40, armor: 0.5, regen: 0, props: ["armored"], bounty: 10, leak: 1, token: "B", color: "#e6dcc0", radius: 13 },
  rothulk: { key: "rothulk", name: "Rothulk", hp: 74, speed: 44, armor: 0, regen: 13, props: ["regen"], bounty: 10, leak: 1, token: "R", color: ROT, radius: 13 },
  wight: { key: "wight", name: "Wight", hp: 32, speed: 86, armor: 0, regen: 0, props: ["swarm"], bounty: 8, leak: 1, token: "w", color: "#a7b0c2", radius: 10 },
  plaguebeast: { key: "plaguebeast", name: "Plaguebeast", hp: 50, speed: 48, armor: 0, regen: 0, props: [], bounty: 12, leak: 1, splitInto: "plagueling", splitCount: 3, token: "P", color: ROT, radius: 13 },
  plagueling: { key: "plagueling", name: "Plagueling", hp: 10, speed: 70, armor: 0, regen: 0, props: ["swarm"], bounty: 2, leak: 1, token: "·", color: ROT, radius: 7 },
  marrowhulk: { key: "marrowhulk", name: "Marrowhulk", hp: 1500, speed: 34, armor: 0.25, regen: 0, props: ["boss", "armored", "fortified"], bounty: 110, leak: 8, token: "M", color: "#efe6c2", radius: 22 },
  bonewyrm: { key: "bonewyrm", name: "Bonewyrm", hp: 6200, speed: 28, armor: 0.2, regen: 0, props: ["behemoth", "boss", "fortified"], bounty: 400, leak: 25, splitInto: "wight", splitCount: 4, token: "✸", color: "#f3ead0", radius: 30 },

  // ---- Sent attack-troops (one per rostered tower) --------------------------
  // Marksmen
  conscript: { key: "conscript", name: "Conscript", hp: 15, speed: 128, armor: 0, regen: 0, props: ["swarm"], bounty: 4, leak: 1, token: "j", color: "#e0605f", radius: 9 },
  gunhand: { key: "gunhand", name: "Gunhand", hp: 44, speed: 72, armor: 0, regen: 0, props: [], bounty: 6, leak: 1, token: "r", color: "#e0605f", radius: 11 },
  scrap_drone: { key: "scrap_drone", name: "Scrap Drone", hp: 24, speed: 88, armor: 0, regen: 0, props: ["flying"], bounty: 6, leak: 1, sabotage: "jamDetection", token: "d", color: "#e0605f", radius: 9 },
  // Siege
  powderkeg: { key: "powderkeg", name: "Powderkeg Crawler", hp: 74, speed: 38, armor: 0.3, regen: 0, props: ["armored"], bounty: 8, leak: 1, token: "k", color: "#e8842c", radius: 13 },
  shrapnel_shell: { key: "shrapnel_shell", name: "Shrapnel Shell", hp: 30, speed: 80, armor: 0, regen: 0, props: [], bounty: 6, leak: 1, splitInto: "splinter", splitCount: 2, token: "s", color: "#e8842c", radius: 11 },
  splinter: { key: "splinter", name: "Splinter", hp: 9, speed: 132, armor: 0, regen: 0, props: ["swarm"], bounty: 2, leak: 1, token: "˙", color: "#e8842c", radius: 7 },
  // Arcane
  mana_wisp: { key: "mana_wisp", name: "Mana Wisp", hp: 27, speed: 118, armor: 0, regen: 0, props: [], bounty: 6, leak: 1, token: "m", color: "#3d8ad6", radius: 10 },
  frost_mote: { key: "frost_mote", name: "Frost Mote", hp: 34, speed: 82, armor: 0, regen: 0, props: [], bounty: 6, leak: 1, token: "f", color: "#5bc0e0", radius: 10 },
  cinder_shade: { key: "cinder_shade", name: "Cinder Shade", hp: 36, speed: 56, armor: 0, regen: 7, props: ["regen"], bounty: 6, leak: 1, token: "p", color: "#e0653a", radius: 11 },
  // Shadow
  smokeling: { key: "smokeling", name: "Smokeling", hp: 21, speed: 122, armor: 0, regen: 0, props: ["camo"], bounty: 6, leak: 1, sabotage: "jamDetection", token: "x", color: "#8a6fe0", radius: 9 },
  pox_carrier: { key: "pox_carrier", name: "Pox Carrier", hp: 46, speed: 70, armor: 0, regen: 0, props: [], bounty: 6, leak: 1, splitInto: "plagueling", splitCount: 2, token: "o", color: "#8a6fe0", radius: 12 },
  // Support
  zealot: { key: "zealot", name: "Zealot", hp: 84, speed: 40, armor: 0.4, regen: 0, props: ["armored", "fortified"], bounty: 8, leak: 1, token: "z", color: "#34b14a", radius: 13 },
  chiblade: { key: "chiblade", name: "Chi-Blade", hp: 38, speed: 116, armor: 0, regen: 0, props: [], bounty: 6, leak: 1, token: "y", color: "#34b14a", radius: 10 },

  // ---- Anime Legends sent-troops (tinted by their tower's category) ----
  ronin_blade: { key: "ronin_blade", name: "Ronin Blade", hp: 42, speed: 134, armor: 0, regen: 0, props: [], bounty: 6, leak: 1, token: "z", color: "#8a6fe0", radius: 11 },
  straw_crew: { key: "straw_crew", name: "Straw Crew", hp: 64, speed: 46, armor: 0.2, regen: 0, props: ["armored"], bounty: 8, leak: 1, token: "l", color: "#e8842c", radius: 12 },
  flame_spirit: { key: "flame_spirit", name: "Flame Spirit", hp: 42, speed: 56, armor: 0, regen: 8, props: ["regen"], bounty: 6, leak: 1, token: "e", color: "#e0653a", radius: 11 },

  // ---- Soulbound life-GIFT troops (heal the SENDER on leak; deal 0 leak damage — the enemy
  //      can let them pass for free, but you heal. soul_leech ground / wraith camo / revenant fly) ----
  soul_leech: { key: "soul_leech", name: "Soul Leech", hp: 55, speed: 62, armor: 0, regen: 0, props: [], bounty: 8, leak: 0, lifeGainOnLeak: 5, token: "u", color: "#5fe0a0", radius: 11 },
  wraith: { key: "wraith", name: "Wraith", hp: 38, speed: 92, armor: 0, regen: 0, props: ["camo"], bounty: 8, leak: 0, lifeGainOnLeak: 4, token: "v", color: "#8a6fe0", radius: 10 },
  revenant: { key: "revenant", name: "Revenant", hp: 44, speed: 80, armor: 0, regen: 0, props: ["flying"], bounty: 8, leak: 0, lifeGainOnLeak: 5, token: "n", color: "#5bc0e0", radius: 10 },

  // ---- Bank (support) eco troops — the BEST eco sends ----
  bank_note: { key: "bank_note", name: "Bank Note", hp: 26, speed: 96, armor: 0, regen: 0, props: [], bounty: 6, leak: 1, token: "$", color: "#3ddc97", radius: 10 },
  wire_note: { key: "wire_note", name: "Wire Transfer", hp: 30, speed: 90, armor: 0, regen: 0, props: [], bounty: 8, leak: 1, token: "₿", color: "#5fe0a0", radius: 11 },

  // ---- RUSH troops (path-unlocked): EXTREMELY fast (~5s map cross), low HP, sent in massive waves.
  //      Not hard to kill — they win by flooding faster than you can clear. (speed≈408 = 5s on serpentine.) ----
  blitzling: { key: "blitzling", name: "Blitzling", hp: 8, speed: 408, armor: 0, regen: 0, props: ["swarm"], bounty: 2, leak: 1, token: "»", color: "#e0605f", radius: 7 },
  shadowling: { key: "shadowling", name: "Shadowling", hp: 11, speed: 384, armor: 0, regen: 0, props: ["swarm", "camo"], bounty: 3, leak: 1, sabotage: "jamDetection", token: "›", color: "#8a6fe0", radius: 7 },

  // ---- POWER variant troops (path-unlocked): beefier than the base send ----
  iron_wall: { key: "iron_wall", name: "Iron Wall", hp: 130, speed: 34, armor: 0.45, regen: 0, props: ["armored", "fortified"], bounty: 10, leak: 1, token: "▓", color: "#e8842c", radius: 14 },
  arc_titan: { key: "arc_titan", name: "Arc Titan", hp: 95, speed: 58, armor: 0, regen: 0, props: [], bounty: 10, leak: 1, token: "◆", color: "#3d8ad6", radius: 13 }
};

export const CREEP_LIST: CreepDef[] = Object.values(CREEPS);

/**
 * Lives lost when a unit reaches the lane end — a CLEAN tier of its STARTING (base) HP,
 * NOT its current HP: 1 (chaff) · 2 · 5 · 20 (tanks/bosses). min 1, max 20. So a beefy
 * troop crossing actually stings, while chaff barely dents. The per-CreepDef `leak` field
 * is superseded by this (spawnCreep computes it from `def.hp`).
 */
export function leakByHp(baseHp: number): number {
  if (baseHp >= 80) return 20;
  if (baseHp >= 50) return 5;
  if (baseHp >= 35) return 2;
  return 1;
}

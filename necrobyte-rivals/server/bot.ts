/**
 * Necrobyte Rivals — warm-up bot.
 *
 * Fills an empty side so a lone player can practice (and keeps a match alive if an
 * opponent drops). Deliberately modest: builds a rotating spread of towers on free
 * nodes, drip-upgrades what it owns, and sends cheap troops to grow eco while
 * keeping a cash buffer. Deterministic (keys off m.tick), so no RNG. Tune the
 * timers/preferences to make it tougher.
 */

import * as C from "../src/sim/constants";
import { distToTrack, geometryOf, getSend, getTower, isPlaceable } from "../src/sim/content";
import { nextUpgradeCost } from "../src/sim/economy";
import { applyBuild, applySend, applyUpgrade } from "../src/sim/engine";
import type { MatchState, Side } from "../src/sim/types";

export interface BotMemory {
  buildTimer: number;
  upgradeTimer: number;
  sendTimer: number;
}

export function freshBot(): BotMemory {
  return { buildTimer: 2.0, upgradeTimer: 4.0, sendTimer: 7.0 };
}

// A spread that covers detection (droid/shinobi), splash (cannoneer), CC (cryomancer),
// DoT (plague_doctor) — now FRONT-LOADED with the high-ecoYield support towers (monk 5,
// crusader 4.5) so the bot's income keeps pace (feedback: "bot doesn't build enough eco").
const BUILD_PREF = [
  "average_joe", // 2.5 eco, cheap, crosspaths into detection
  "monk", // 5 eco aura — the economy anchor
  "cannoneer", // splash
  "shinobi", // 2 eco, innate detect
  "crusader", // 4.5 eco, holy anti-undead
  "mage", // anti-air
  "cryomancer", // crowd control
  "plague_doctor", // DoT / swarm clear
  "droid", // detect + anti-air
  "renegade", // boss damage
  "pyromancer", // DoT
  "bombardier" // long-range splash
];
const ECO_SEND_PREF = ["send_frost_mote", "send_chiblade", "send_conscript", "send_mana_wisp"]; // strongest +eco sends
const POWER_SEND_PREF = ["send_zealot", "send_smokeling", "send_powderkeg"]; // pressure troops when flush
const CASH_BUFFER = 230;
const ECO_TARGET = 80; // grow ecoRate to here before switching from eco-sends to pressure

/** First legal free-placement spot near the track (deterministic grid scan — no RNG). */
function pickSpot(m: MatchState, side: Side): { x: number; y: number } | null {
  const geo = geometryOf(m.mapKey);
  const step = 36;
  let fallback: { x: number; y: number } | null = null;
  for (let y = 60; y <= C.LANE_H - 60; y += step) {
    for (let x = 60; x <= C.LANE_W - 60; x += step) {
      if (!isPlaceable(geo, side.towers, x, y)) continue;
      if (distToTrack(geo, x, y) <= 95) return { x, y }; // prefer spots that can actually shoot the lane
      fallback ??= { x, y };
    }
  }
  return fallback;
}

export function stepBot(m: MatchState, sideIdx: number, mem: BotMemory, dt: number): void {
  if (m.mode !== "playing") return;
  const side = m.sides[sideIdx];
  if (!side) return;

  mem.buildTimer -= dt;
  mem.upgradeTimer -= dt;
  mem.sendTimer -= dt;

  const towerCount = side.towers.length;
  const wantsMoreTowers = towerCount < 9;

  // --- BUILD: ROTATE through the spread so the board is varied (was: spam the first
  // affordable, which left it stacking Average Joes). Start at the next slot in the
  // rotation, fall through the rest of the spread as an affordability fallback. ---
  if (mem.buildTimer <= 0 && wantsMoreTowers) {
    mem.buildTimer = 1.6;
    const spot = pickSpot(m, side);
    if (spot) {
      const start = towerCount % BUILD_PREF.length;
      for (let k = 0; k < BUILD_PREF.length; k += 1) {
        const key = BUILD_PREF[(start + k) % BUILD_PREF.length];
        const def = getTower(key);
        if (def && side.cash >= def.cost && applyBuild(m, sideIdx, key, spot.x, spot.y)) break;
      }
    }
  }

  // --- UPGRADE: start once it has a few towers (was: only after 8, so it rarely
  // upgraded at all). Pour spare cash into one rotating tower's first affordable+legal
  // path, keeping a small buffer — over time this pushes towers toward elite tiers. ---
  if (mem.upgradeTimer <= 0 && towerCount >= 3) {
    mem.upgradeTimer = 2.2;
    const t = side.towers[m.tick % towerCount];
    const def = getTower(t.def);
    if (def) {
      for (const path of [0, 1, 2]) {
        const cost = nextUpgradeCost(def, t.tiers, path);
        if (cost != null && side.cash >= cost + 60) {
          applyUpgrade(m, sideIdx, t.id, path);
          break;
        }
      }
    }
  }

  // --- SEND: PUMP eco first (feedback: the bot was getting out-scaled on income) —
  // grow ecoRate to a healthy band with cheap eco-sends on a small buffer, THEN switch
  // to pressure (power troops when flush). ecoBump applies at enqueue, so this compounds. ---
  if (mem.sendTimer <= 0) {
    mem.sendTimer = 3.6;
    // break only on a SUCCESSFUL send so the bot falls through to a troop it actually OWNS
    // (applySend now validates tower ownership) instead of stalling on an unowned pref.
    if (side.ecoRate < ECO_TARGET) {
      for (const sk of ECO_SEND_PREF) {
        const s = getSend(sk);
        if (s && side.cash >= s.cost + 100 && applySend(m, sideIdx, sk)) break;
      }
    } else {
      const rich = side.cash > CASH_BUFFER + 400;
      const list = rich ? [...POWER_SEND_PREF, ...ECO_SEND_PREF] : ECO_SEND_PREF;
      for (const sk of list) {
        const s = getSend(sk);
        if (s && side.cash >= s.cost + CASH_BUFFER && applySend(m, sideIdx, sk)) break;
      }
    }
  }
}

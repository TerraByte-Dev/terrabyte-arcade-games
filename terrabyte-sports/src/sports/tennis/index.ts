/**
 * Tennis as a Sport module — its authoritative-side registration. The sim emits
 * already-network-shaped events, so mapEvent is a pass-through. A point boundary
 * is the safe place to seat a pending spectator (M2).
 */

import { TennisSim } from "./sim";
import { TennisBot } from "./bot";
import { POINTS_DEFAULT, POINTS_OPTIONS } from "./constants";
import type { NetEventOut, Sim, SportBot, SportMeta, SportSim } from "../types";

export const tennisMeta: SportMeta = {
  id: "tennis",
  name: "Tennis",
  settingLabel: "First to",
  settingOptions: [...POINTS_OPTIONS],
  settingDefault: POINTS_DEFAULT,
  // Two sides, 1–2 players each (1v1 → 2v2). M1 runs 1v1 offline.
  seats: { min: 2, max: 4, teams: 2 }
};

export const tennis: SportSim = {
  meta: tennisMeta,
  createSim: (cfg): Sim => new TennisSim({ setting: cfg.setting, difficulty: cfg.difficulty, seed: cfg.seed, players: cfg.players }),
  createBot: (seat, difficulty, seed): SportBot => new TennisBot(seat, difficulty, seed),
  mapEvent: (ev) => ev as unknown as NetEventOut,
  joinBoundaryKinds: ["pointWon"]
};

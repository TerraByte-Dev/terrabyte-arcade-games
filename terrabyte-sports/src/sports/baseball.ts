/**
 * Baseball as a Sport module — the existing GameSim/Bot/event-map, relocated
 * behind the `SportSim` seam with ZERO behavior change. `createBot` adapts the
 * concrete `Bot` (which drives the concrete GameSim) to the generic `SportBot`,
 * so bot.ts and game.ts are left as-is. Seeds are threaded through unchanged, so
 * determinism is identical to the pre-seam room/LocalGame.
 */

import { GameSim } from "../sim/game";
import { Bot } from "../sim/bot";
import { mapSimEvent } from "../sim/netEvents";
import { INNINGS_DEFAULT, INNINGS_OPTIONS, MAX_PLAYERS } from "../sim/constants";
import type { Seat, SimEvent } from "../sim/types";
import type { Sim, SportBot, SportMeta, SportSim } from "./types";

export const baseballMeta: SportMeta = {
  id: "baseball",
  name: "Baseball",
  settingLabel: "Innings",
  settingOptions: [...INNINGS_OPTIONS],
  settingDefault: INNINGS_DEFAULT,
  // Two seats, two sides — exactly the pre-seam MAX_PLAYERS=2.
  seats: { min: MAX_PLAYERS, max: MAX_PLAYERS, teams: 2 }
};

export const baseball: SportSim = {
  meta: baseballMeta,
  createSim: (cfg): Sim => new GameSim({ innings: cfg.setting, difficulty: cfg.difficulty, seed: cfg.seed }),
  createBot: (seat, difficulty, seed): SportBot => {
    const bot = new Bot(seat as Seat, difficulty, seed);
    return {
      // The shell holds the Sim as the generic interface, but baseball's Bot drives
      // the concrete GameSim — safe because createSim only ever makes a GameSim.
      step: (sim, dtMs) => bot.step(sim as unknown as GameSim, dtMs),
      setDifficulty: (d) => bot.setDifficulty(d)
    };
  },
  mapEvent: (ev) => mapSimEvent(ev as SimEvent),
  // A half-inning change is the safe boundary to seat a pending spectator.
  joinBoundaryKinds: ["sideChange"]
};

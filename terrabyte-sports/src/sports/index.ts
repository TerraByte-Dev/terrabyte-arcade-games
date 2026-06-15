/**
 * The sport registry (authoritative side). The shell looks a sport up by id; in
 * M0 only Baseball is registered, so the channel only ever offers Baseball.
 * Tennis registers here in M1 — a one-line add, no shell edits.
 */

import type { SportId } from "../../shared/protocol";
import type { SportSim } from "./types";
import { baseball } from "./baseball";
import { tennis } from "./tennis";

export const SPORT_SIMS: Partial<Record<SportId, SportSim>> = {
  baseball,
  tennis
};

export const DEFAULT_SPORT: SportId = "baseball";

/** The registered sport, or Baseball as a safe fallback (an unregistered sport can
 *  never be selected through the M0 channel anyway). */
export function sportSim(id: SportId): SportSim {
  return SPORT_SIMS[id] ?? baseball;
}

export { baseball, baseballMeta } from "./baseball";
export type { Sim, SportBot, SportSim, SportMeta, SportConfig } from "./types";

/**
 * Gauntlet of the Mad Byte — glory (banked client-side; localStorage + gossip).
 *
 * RotMG fame: glory accrues per kill while alive and banks on death. Kept simple
 * for the free-roam realm — bigger style bonuses return with event bosses.
 */

import { GLORY_PER_MINION } from "./constants";

export function minionGlory(): number {
  return GLORY_PER_MINION;
}

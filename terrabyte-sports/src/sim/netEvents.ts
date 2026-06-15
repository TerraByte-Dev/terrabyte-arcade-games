/**
 * Map a pure SimEvent to a network/sound event (kind + data). Shared by the
 * server (broadcasts them) and the local-vs-AI source (queues them), so both
 * play exactly the same sounds/fx from one switch. Pure.
 */

import type { SimEvent } from "./types";
import type { GameEventData, GameEventKind } from "../../shared/protocol";

export function mapSimEvent(ev: SimEvent): { kind: GameEventKind; data?: GameEventData } | null {
  switch (ev.kind) {
    case "playBall":
      return { kind: "playBall" };
    case "pitchThrown":
      return { kind: "pitchThrown", data: { pitch: ev.pitch, seat: ev.seat } };
    case "swing":
      return { kind: "swing", data: { quality: ev.quality, swingType: ev.swingType, seat: ev.seat } };
    case "whiff":
      return { kind: "whiff", data: { seat: ev.seat } };
    case "calledStrike":
      return { kind: "calledStrike" };
    case "ball":
      return { kind: "ball" };
    case "foul":
      return { kind: "foul" };
    case "contact":
      return { kind: "contact", data: { quality: ev.quality, power: ev.power, distance: ev.distance } };
    case "battedLanded":
      return { kind: "battedLanded", data: { x: ev.x, y: ev.y } };
    case "flyOut":
      return { kind: "flyOut", data: { seat: ev.seat } };
    case "dive":
      return { kind: "dive", data: { seat: ev.seat } };
    case "secured":
      return { kind: "secured" };
    case "hit":
      return { kind: "hit", data: { hitKind: ev.hitKind, bases: ev.bases, runs: ev.runs } };
    case "homeRun":
      return { kind: "homeRun", data: { runs: ev.runs } };
    case "strikeout":
      return { kind: "strikeout", data: { seat: ev.seat } };
    case "walk":
      return { kind: "walk" };
    case "run":
      return { kind: "run", data: { seat: ev.scoringSeat } };
    case "sideChange":
      return { kind: "sideChange", data: { seat: ev.battingSeat, inning: ev.inning } };
    case "inningChange":
      return { kind: "inningChange", data: { inning: ev.inning } };
    case "gameOver":
      return { kind: "gameOver", data: { winner: ev.winner } };
    default:
      return null;
  }
}

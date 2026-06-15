/**
 * Necrobyte Rivals — central vibrant palette (Bloons-style, necro identity).
 *
 * One source of truth for colors the renderer uses. Brightened, saturated,
 * high-contrast. Category accents live in CATEGORY_META (sim/content), but their
 * GLOW partners + all chrome/feedback colors live here.
 */

import type { Category, DamageType, EffectKind } from "../sim/types";

// chrome / surfaces
export const BG_TOP = "#141233";
export const BG_MID = "#0a0a16";
export const BG_BOT = "#07070f";
export const BLOOM = "rgba(112,72,232,0.16)"; // top-center atmosphere
export const PANEL = "#12122a";
export const PANEL_HI = "#1a1838";
export const PANEL_LO = "#10101f";
export const SUBCARD = "#1b1a3a";
export const STROKE = "#2b2a52";
export const INK = "#f2f4ff";
export const DIM = "#9aa6cc";
export const MATCH = "#9d6bff"; // lobby / countdown / accents

// lane frames
export const LANE_FRAME_OWN = "#3ddc97";
export const LANE_FRAME_OWN_GLOW = "rgba(61,220,151,0.5)";
export const LANE_FRAME_RIVAL = "#ff4d6d";
export const LANE_FRAME_RIVAL_GLOW = "rgba(255,77,109,0.45)";

// resource readouts
export const CASH = "#ffd23b";
export const CASH_HI = "#fff3b0";
export const LIVES_OK = "#3ddc97";
export const LIVES_LOW = "#ff4d6d";
export const ECO = "#2b9dff";
export const ROUND = "#9d6bff";
export const WIN = "#ffd23b";
export const LOSE = "#ff4d6d";

// build nodes
export const NODE_FREE_FILL = "rgba(140,220,255,0.10)";
export const NODE_FREE_RING = "rgba(150,200,255,0.45)";
export const NODE_PLACE = "#4dffb0";
export const NODE_PLACE_FILL = "rgba(80,255,170,0.28)";
// Lane endpoints match the baked map markers: GREEN spawn at path[0], RED leak-exit at path[last].
export const ENTRANCE = "#37e07a";
export const EXIT = "#ff4d6d";

/** Glow partner for each category accent (base color comes from CATEGORY_META). */
export const ACCENT_GLOW: Record<Category, string> = {
  marksmen: "#ff7a88",
  siege: "#ffb05a",
  arcane: "#7cc8ff",
  shadow: "#c8a8ff",
  support: "#86ffc4"
};

/** Vibrant damage-type tracer cores. */
export const DMG_COLOR: Record<DamageType, string> = {
  physical: "#fff4d6",
  pierce: "#ffd400",
  arcane: "#48c6ff",
  holy: "#fff1a8",
  fire: "#ff5a1f",
  cold: "#8fe3ff",
  lightning: "#b98bff",
  poison: "#9be02a",
  true: "#ffffff"
};

/** Soft glow halo per damage type (outer tracer pass). */
export const DMG_GLOW: Record<DamageType, string> = {
  physical: "#d9c89a",
  pierce: "#ffe680",
  arcane: "#a6e4ff",
  holy: "#fffad0",
  fire: "#ffae5a",
  cold: "#d6f5ff",
  lightning: "#e0ccff",
  poison: "#d4ff7a",
  true: "#c8b8ff"
};

/** Translucent status wash tinted over a creep body. */
export const STATUS_WASH: Record<EffectKind, string> = {
  slow: "rgba(143,227,255,0.35)",
  freeze: "rgba(180,240,255,0.55)",
  burn: "rgba(255,90,31,0.40)",
  poison: "rgba(155,224,42,0.40)",
  curse: "rgba(157,107,255,0.45)",
  mark: "rgba(255,77,109,0.40)"
};

/** 3-stop HP-bar lerp (green → amber → red). */
export function hpColor(frac: number): string {
  if (frac > 0.5) return "#3ddc97";
  if (frac > 0.25) return "#ffd23b";
  return "#ff4d6d";
}

/**
 * Platform Byte Racing — the in-code sprite manifest.
 *
 * Mirrors the "wired today" rows of art/SPRITE-SPEC.md. Every entry is a PNG the
 * owner batch-generates (the Codex sprite forge) and drops into `art/sprites/`
 * (served at `file` by the vite plugin). Until a real PNG exists the loader
 * reports `has(key) === false` and main.ts draws the existing neon-vector
 * primitive — so the game is fully playable today and a dropped-in sprite
 * upgrades that element with no code change.
 *
 * ONLY keys main.ts actually blits live here. Animated, clock-driven elements
 * (the strobing Laser, the slamming Crusher head) and the multi-cell Finish /
 * Checkpoint stay procedural for now; they're catalogued in art/ITEM-LIST.md but
 * not wired. Keep this list in lockstep with what main.ts draws.
 */

import type { SpriteSpec } from "./sprites";

// Native tile is 32px (sim TILE). Authoring at 64px (2×) keeps edges crisp when
// the camera/zoom upscales; the loader blits them down to the tile rect.
export const SPRITES: SpriteSpec[] = [
  // The racer byte — author NEAR-WHITE so the chosen colour multiply-tints it
  // (solo draws it as-is; a networked race tints it to your swatch). Faces right;
  // the loader flips it for facing left. Transparent bg, no contact shadow.
  { key: "racer", file: "/sprites/racer.png", w: 44, h: 60 },

  // Tiles (top-left origin, drawn into the 32px tile rect)
  { key: "tile-solid", file: "/sprites/tile-solid.png", w: 64, h: 64 },
  { key: "tile-ice", file: "/sprites/tile-ice.png", w: 64, h: 64 },
  { key: "tile-pad", file: "/sprites/tile-pad.png", w: 64, h: 64 },

  // Static hazards — Spike is fixed, Saw is drawn with rotation (the loader spins
  // it); both are always-lethal so a single frame is enough.
  { key: "tile-spike", file: "/sprites/tile-spike.png", w: 64, h: 64 },
  { key: "tile-saw", file: "/sprites/tile-saw.png", w: 64, h: 64 }
];

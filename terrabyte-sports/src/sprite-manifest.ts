/**
 * Terrabyte Sports — the in-code sprite manifest.
 *
 * Mirrors the "Wired today" rows of art/SPRITE-SPEC.md. Every entry is a PNG the
 * user batch-generates (the gpt-image-2 art forge — see art/SPRITE-SPEC.md) and
 * drops into `art/sprites/` (served at `file` by the vite plugin). Until a real
 * PNG exists the loader reports `has(key) === false` and main.ts draws the
 * existing Phaser Graphics primitive — so the game is fully playable today and a
 * dropped-in sprite upgrades that element with no code change.
 *
 * IMPORTANT — `w`/`h` MUST equal the PNG's ACTUAL pixel dimensions. `Sprites.draw`
 * scales the texture by `sizePx / max(w, h)`, so a mismatch (e.g. a 256-px-tall
 * PNG declared as 56) renders the sprite at the wrong size. The art is authored
 * larger than its on-screen footprint for crisp downscaling; these values track
 * the real files (run `python art/_gen/process.py` to regenerate them).
 */

import type { SpriteSpec } from "./sprites";

export const SPRITES: SpriteSpec[] = [
  // Byte actors — neutral near-white clay so the engine tints per team color
  // (multiply); anchor "feet" so the figure stands on its (x,y). Authored at
  // ~256 px tall for crisp scaling; the batter/tennis sprites are bat/racket-LESS
  // (the swing-arc is a procedural overlay).
  { key: "byte-batter", file: "/sprites/byte-batter.png", w: 136, h: 256, anchor: "feet" },
  { key: "byte-pitcher", file: "/sprites/byte-pitcher.png", w: 158, h: 256, anchor: "feet" },
  { key: "byte-fielder", file: "/sprites/byte-fielder.png", w: 200, h: 256, anchor: "feet" },
  // The outfielder mid-DIVE — a horizontal, fully-extended lunge (glove out, +x).
  // Drawn in place of the upright fielder while diving; center-anchored (airborne).
  { key: "byte-fielder-dive", file: "/sprites/byte-fielder-dive.png", w: 256, h: 108, anchor: "center" },
  { key: "byte-runner", file: "/sprites/byte-runner.png", w: 184, h: 256, anchor: "feet" },
  // The ball — white with red seams; tinted gold on a home run. anchor "center".
  { key: "baseball", file: "/sprites/baseball.png", w: 127, h: 128, anchor: "center" },
  // Field textures — tileable; drawn as masked tiles over the projected shapes.
  // (w/h are documentation only — fill() tiles at the texture's native pixels.)
  { key: "turf", file: "/sprites/turf.png", w: 256, h: 256, anchor: "center" },
  { key: "dirt", file: "/sprites/dirt.png", w: 256, h: 256, anchor: "center" },
  // Field markers + backdrop — blitted at their projected positions.
  { key: "base", file: "/sprites/base.png", w: 128, h: 111, anchor: "center" },
  { key: "home-plate", file: "/sprites/home-plate.png", w: 256, h: 237, anchor: "center" },
  { key: "mound", file: "/sprites/mound.png", w: 360, h: 172, anchor: "center" },
  { key: "fence", file: "/sprites/fence.png", w: 256, h: 71, anchor: "center" },
  { key: "stadium-backdrop", file: "/sprites/stadium-backdrop.png", w: 960, h: 220, anchor: "center" },
  // The behind-the-plate DUEL backdrop — a full-frame painted ballpark hero scene
  // (empty: no players), drawn cover-to-frame at depth 1; the strike zone, pitcher,
  // batter, and ball render on top. Replaces the old turf-rect + dirt-blob fills.
  { key: "duel-bg", file: "/sprites/duel-bg.png", w: 1536, h: 960, anchor: "center" },
  // Pitcher-UI pitch-type icons (shown only in the pitcher's panel; primitive
  // fallback = a colored chip with the abbreviation). Left as the chip fallback.
  { key: "pitch-fastball", file: "/sprites/pitch/fastball.png", w: 28, h: 28, anchor: "center" },
  { key: "pitch-curve", file: "/sprites/pitch/curve.png", w: 28, h: 28, anchor: "center" },
  { key: "pitch-slider", file: "/sprites/pitch/slider.png", w: 28, h: 28, anchor: "center" },
  { key: "pitch-changeup", file: "/sprites/pitch/changeup.png", w: 28, h: 28, anchor: "center" },
  // Tennis (sport #2) — the player (tinted per side via the "tennis" pose key), the
  // optic-yellow felt ball (no tint), and the tileable court surface (masked to the
  // projected court quad; white lines draw over it procedurally).
  { key: "byte-tennis", file: "/sprites/byte-tennis.png", w: 157, h: 256, anchor: "feet" },
  { key: "tennis-ball", file: "/sprites/tennis-ball.png", w: 126, h: 128, anchor: "center" },
  { key: "tennis-court", file: "/sprites/tennis-court.png", w: 256, h: 256, anchor: "center" },
  // The tennis arena backdrop — a full-frame painted stadium (open court center +
  // surrounding stands), drawn cover-to-frame; the court tile, lines, players, ball,
  // and spectator "pfp" chips render on top. Replaces the flat green surround.
  { key: "tennis-bg", file: "/sprites/tennis-bg.png", w: 1536, h: 960, anchor: "center" },
  // The home-channel backdrop — a soft, defocused ballpark (full-colour, NOT tinted);
  // drawn scaled-to-cover + extra-blurred behind the menu. anchor "center".
  { key: "menu-bg", file: "/sprites/menu-bg.png", w: 1536, h: 960, anchor: "center" }
];

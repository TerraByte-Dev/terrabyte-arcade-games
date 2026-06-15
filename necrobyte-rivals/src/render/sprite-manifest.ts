/**
 * Necrobyte Rivals — sprite manifest. Mirrors art/SPRITE-SPEC.md in code.
 *
 * Keys: towers are `tower-<key>` / `tower-<key>-elite`; creeps + troops are keyed
 * by their CreepDef key directly (the file encodes creep- vs troop-). Each entry's
 * `file` is served from vite's publicDir at `/<file>`; `w`/`h` are native size
 * (the loader preserves aspect; drawSprite uses w/h only for aspect, fitting to
 * the on-screen size). Sizes bumped AGAIN for the zoomed camera (REVAMP v3) so
 * sprites stay crisp when the lane is zoomed in on a 4K display — keep in lockstep
 * with art/SPRITE-SPEC.md. Lane backdrops live under `sprites/maps/`.
 */

export interface SpriteDef {
  file: string;
  w: number;
  h: number;
  /** Fantasy-realism art → image smoothing ON (vs the old crisp pixel-art, OFF). */
  smooth?: boolean;
}

export const SPRITES: Record<string, SpriteDef> = {
  // ---- Towers (base, 176) ----
  "tower-average_joe": { file: "sprites/tower-average_joe.png", w: 176, h: 176 },
  "tower-renegade": { file: "sprites/tower-renegade.png", w: 176, h: 176 },
  "tower-droid": { file: "sprites/tower-droid.png", w: 176, h: 176 },
  "tower-cannoneer": { file: "sprites/tower-cannoneer.png", w: 176, h: 176 },
  "tower-bombardier": { file: "sprites/tower-bombardier.png", w: 176, h: 176 },
  "tower-mage": { file: "sprites/tower-mage.png", w: 176, h: 176 },
  "tower-cryomancer": { file: "sprites/tower-cryomancer.png", w: 176, h: 176 },
  "tower-pyromancer": { file: "sprites/tower-pyromancer.png", w: 176, h: 176 },
  "tower-shinobi": { file: "sprites/tower-shinobi.png", w: 176, h: 176 },
  "tower-plague_doctor": { file: "sprites/tower-plague_doctor.png", w: 176, h: 176 },
  "tower-crusader": { file: "sprites/tower-crusader.png", w: 176, h: 176 },
  "tower-monk": { file: "sprites/tower-monk.png", w: 176, h: 176 },

  // ---- Towers (elite, 208) ----
  "tower-average_joe-elite": { file: "sprites/tower-average_joe-elite.png", w: 208, h: 208 },
  "tower-renegade-elite": { file: "sprites/tower-renegade-elite.png", w: 208, h: 208 },
  "tower-droid-elite": { file: "sprites/tower-droid-elite.png", w: 208, h: 208 },
  "tower-cannoneer-elite": { file: "sprites/tower-cannoneer-elite.png", w: 208, h: 208 },
  "tower-bombardier-elite": { file: "sprites/tower-bombardier-elite.png", w: 208, h: 208 },
  "tower-mage-elite": { file: "sprites/tower-mage-elite.png", w: 208, h: 208 },
  "tower-cryomancer-elite": { file: "sprites/tower-cryomancer-elite.png", w: 208, h: 208 },
  "tower-pyromancer-elite": { file: "sprites/tower-pyromancer-elite.png", w: 208, h: 208 },
  "tower-shinobi-elite": { file: "sprites/tower-shinobi-elite.png", w: 208, h: 208 },
  "tower-plague_doctor-elite": { file: "sprites/tower-plague_doctor-elite.png", w: 208, h: 208 },
  "tower-crusader-elite": { file: "sprites/tower-crusader-elite.png", w: 208, h: 208 },
  "tower-monk-elite": { file: "sprites/tower-monk-elite.png", w: 208, h: 208 },

  // ---- Undead bestiary (keyed by CreepDef key) ----
  crawler: { file: "sprites/creep-crawler.png", w: 112, h: 112 },
  ghoul: { file: "sprites/creep-ghoul.png", w: 120, h: 120 },
  houndskull: { file: "sprites/creep-houndskull.png", w: 112, h: 112 },
  carrion_bat: { file: "sprites/creep-carrion_bat.png", w: 120, h: 96 },
  bonebrute: { file: "sprites/creep-bonebrute.png", w: 152, h: 152 },
  rothulk: { file: "sprites/creep-rothulk.png", w: 152, h: 152 },
  wight: { file: "sprites/creep-wight.png", w: 120, h: 120 },
  plaguebeast: { file: "sprites/creep-plaguebeast.png", w: 152, h: 152 },
  plagueling: { file: "sprites/creep-plagueling.png", w: 88, h: 88 },
  marrowhulk: { file: "sprites/creep-marrowhulk.png", w: 256, h: 256 },
  bonewyrm: { file: "sprites/creep-bonewyrm.png", w: 352, h: 352 },

  // ---- Sent attack-troops (keyed by CreepDef key) ----
  conscript: { file: "sprites/troop-conscript.png", w: 112, h: 112 },
  gunhand: { file: "sprites/troop-gunhand.png", w: 136, h: 136 },
  scrap_drone: { file: "sprites/troop-scrap_drone.png", w: 112, h: 112 },
  powderkeg: { file: "sprites/troop-powderkeg.png", w: 152, h: 152 },
  shrapnel_shell: { file: "sprites/troop-shrapnel_shell.png", w: 136, h: 136 },
  splinter: { file: "sprites/troop-splinter.png", w: 88, h: 88 },
  mana_wisp: { file: "sprites/troop-mana_wisp.png", w: 120, h: 120 },
  frost_mote: { file: "sprites/troop-frost_mote.png", w: 120, h: 120 },
  cinder_shade: { file: "sprites/troop-cinder_shade.png", w: 136, h: 136 },
  smokeling: { file: "sprites/troop-smokeling.png", w: 112, h: 112 },
  pox_carrier: { file: "sprites/troop-pox_carrier.png", w: 144, h: 144 },
  zealot: { file: "sprites/troop-zealot.png", w: 152, h: 152 },
  chiblade: { file: "sprites/troop-chiblade.png", w: 120, h: 120 },

  // ---- Anime Legends heroes (towers 176 / elite "final form" 208) + their troops (136) ----
  "tower-ronin": { file: "sprites/tower-ronin.png", w: 176, h: 176 },
  "tower-straw_captain": { file: "sprites/tower-straw_captain.png", w: 176, h: 176 },
  "tower-flame_ace": { file: "sprites/tower-flame_ace.png", w: 176, h: 176 },
  "tower-ronin-elite": { file: "sprites/tower-ronin-elite.png", w: 208, h: 208 },
  "tower-straw_captain-elite": { file: "sprites/tower-straw_captain-elite.png", w: 208, h: 208 },
  "tower-flame_ace-elite": { file: "sprites/tower-flame_ace-elite.png", w: 208, h: 208 },
  ronin_blade: { file: "sprites/troop-ronin_blade.png", w: 136, h: 136 },
  straw_crew: { file: "sprites/troop-straw_crew.png", w: 136, h: 136 },
  flame_spirit: { file: "sprites/troop-flame_spirit.png", w: 136, h: 136 },

  // ---- Soulbound life-gift set (towers 176 / elite 208) + their troops (136) ----
  "tower-soulbinder": { file: "sprites/tower-soulbinder.png", w: 176, h: 176 },
  "tower-wraithcaller": { file: "sprites/tower-wraithcaller.png", w: 176, h: 176 },
  "tower-revenant_caller": { file: "sprites/tower-revenant_caller.png", w: 176, h: 176 },
  "tower-soulbinder-elite": { file: "sprites/tower-soulbinder-elite.png", w: 208, h: 208 },
  "tower-wraithcaller-elite": { file: "sprites/tower-wraithcaller-elite.png", w: 208, h: 208 },
  "tower-revenant_caller-elite": { file: "sprites/tower-revenant_caller-elite.png", w: 208, h: 208 },
  soul_leech: { file: "sprites/troop-soul_leech.png", w: 136, h: 136 },
  wraith: { file: "sprites/troop-wraith.png", w: 136, h: 136 },
  revenant: { file: "sprites/troop-revenant.png", w: 136, h: 136 },

  // ---- Bank (economy engine, 0-damage support) + its eco troops ----
  "tower-bank": { file: "sprites/tower-bank.png", w: 176, h: 176 },
  "tower-bank-elite": { file: "sprites/tower-bank-elite.png", w: 208, h: 208 },
  bank_note: { file: "sprites/troop-bank_note.png", w: 120, h: 120 },
  wire_note: { file: "sprites/troop-wire_note.png", w: 120, h: 120 },

  // ---- RUSH troops (fast, low-HP swarm) + POWER variant troops (path-unlocked) ----
  blitzling: { file: "sprites/troop-blitzling.png", w: 96, h: 96 },
  shadowling: { file: "sprites/troop-shadowling.png", w: 96, h: 96 },
  iron_wall: { file: "sprites/troop-iron_wall.png", w: 152, h: 152 },
  arc_titan: { file: "sprites/troop-arc_titan.png", w: 144, h: 144 },

  // ---- UI ----
  // The CREDIT token (replaces the 💰/$ glyph) — a small arcane coin. Fantasy-realism.
  "ui-credit": { file: "sprites/ui-credit.png", w: 64, h: 64, smooth: true },

  // ---- Lane backdrops (1080x1440, one per themed map; optional drop-in) ----
  "lane-bg-serpentine": { file: "sprites/maps/serpentine.png", w: 1080, h: 1440 },
  "lane-bg-crossbones": { file: "sprites/maps/crossbones.png", w: 1080, h: 1440 },
  "lane-bg-emberfall": { file: "sprites/maps/emberfall.png", w: 1080, h: 1440 },
  "lane-bg-frostmaw": { file: "sprites/maps/frostmaw.png", w: 1080, h: 1440 },
  "lane-bg-toxmire": { file: "sprites/maps/toxmire.png", w: 1080, h: 1440 },
  "lane-bg-cathedral": { file: "sprites/maps/cathedral.png", w: 1080, h: 1440 },
  "lane-bg-chasm": { file: "sprites/maps/chasm.png", w: 1080, h: 1440 },
  "lane-bg-catacomb": { file: "sprites/maps/catacomb.png", w: 1080, h: 1440 },
  // Lobby/menu backdrop — a pre-blurred epic key art drawn scale-to-cover behind the menus.
  "menu-bg": { file: "sprites/menu-bg.png", w: 1920, h: 1080, smooth: true }
};

/** Sprite id for a tower at a given upgrade state (elite once any path ≥ tier 3).
 *  This is the TOP-DOWN gameplay sprite drawn on the lane (towers rotate to aim; creeps/troops
 *  are authored upright and draw with rot=0). */
export function towerSpriteId(towerKey: string, elite: boolean): string {
  return elite ? `tower-${towerKey}-elite` : `tower-${towerKey}`;
}

/** Sprite id for a tower's SHOP-CARD headshot (3/4 portrait on a category-colour bg).
 *  256×256 PNGs synthesized by the loader (no manifest row needed) — see SPRITE-SPEC. */
export function portraitSpriteId(towerKey: string, elite: boolean): string {
  return elite ? `portrait-${towerKey}-elite` : `portrait-${towerKey}`;
}

const PATH_TAG = ["a", "b", "c"];

/** Which upgrade path dominates a tower's LOOK: the highest-tier path; on a TIE, the most
 *  recently upgraded (`lp`). Returns -1 if nothing is invested yet. */
export function dominantPath(a: number, b: number, c: number, lp: number): number {
  const max = Math.max(a, b, c);
  if (max <= 0) return -1;
  const t = [a, b, c];
  if (lp >= 0 && lp < 3 && t[lp] === max) return lp; // tie-break → most recent upgrade
  return t.indexOf(max);
}

/** Lane sprite id reflecting a tower's dominant upgrade PATH (its build) — shown once that path
 *  reaches tier 2; below that, the base sprite. `tower-<key>-<a|b|c>` PNGs are loader-synthesised
 *  (208) — drop them in to override the base/elite. See SPRITE-SPEC "per-path tower sprites". */
export function towerVariantId(key: string, a: number, b: number, c: number, lp: number): string {
  const dom = dominantPath(a, b, c, lp);
  if (dom < 0 || Math.max(a, b, c) < 2) return `tower-${key}`;
  return `tower-${key}-${PATH_TAG[dom]}`;
}

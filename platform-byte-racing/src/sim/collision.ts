/**
 * Swept AABB ↔ tile-grid collision (deterministic, DOM-free).
 *
 * Axis-separated (resolve X, then Y) and substepped so that even at the
 * overspeed the STACK model allows, the body advances < 0.4 tile per substep and
 * therefore can never tunnel a wall or skip a hazard tile — the fairness +
 * determinism guarantee the Gauntlet tracks depend on. Only +,-,*,/,floor are
 * used (all IEEE-754-exact), so the server and client resolve identically.
 */

import type { Level, Player } from "./types";
import { isSolid } from "./level";
import { TILE, SUBSTEP_MAX_PX } from "./constants";

const EPS = 1e-4;

export interface Contacts {
  grounded: boolean;
  leftWall: boolean;
  rightWall: boolean;
  ceiling: boolean;
}

function moveX(p: Player, step: number, level: Level): void {
  p.x += step;
  if (step === 0) return;
  const rowMin = Math.floor(p.y / TILE);
  const rowMax = Math.floor((p.y + p.h - EPS) / TILE);
  if (step > 0) {
    const col = Math.floor((p.x + p.w - EPS) / TILE);
    for (let row = rowMin; row <= rowMax; row++) {
      if (isSolid(level, col, row)) {
        p.x = col * TILE - p.w;
        if (p.vx > 0) p.vx = 0;
        return;
      }
    }
  } else {
    const col = Math.floor(p.x / TILE);
    for (let row = rowMin; row <= rowMax; row++) {
      if (isSolid(level, col, row)) {
        p.x = (col + 1) * TILE;
        if (p.vx < 0) p.vx = 0;
        return;
      }
    }
  }
}

function moveY(p: Player, step: number, level: Level): void {
  p.y += step;
  if (step === 0) return;
  const colMin = Math.floor(p.x / TILE);
  const colMax = Math.floor((p.x + p.w - EPS) / TILE);
  if (step > 0) {
    const row = Math.floor((p.y + p.h - EPS) / TILE);
    for (let col = colMin; col <= colMax; col++) {
      if (isSolid(level, col, row)) {
        p.y = row * TILE - p.h;
        if (p.vy > 0) p.vy = 0;
        return;
      }
    }
  } else {
    const row = Math.floor(p.y / TILE);
    for (let col = colMin; col <= colMax; col++) {
      if (isSolid(level, col, row)) {
        p.y = (row + 1) * TILE;
        if (p.vy < 0) p.vy = 0;
        return;
      }
    }
  }
}

function probe(p: Player, level: Level): Contacts {
  const rowMin = Math.floor((p.y + 2) / TILE);
  const rowMax = Math.floor((p.y + p.h - 2) / TILE);
  const colMin = Math.floor((p.x + 2) / TILE);
  const colMax = Math.floor((p.x + p.w - 2) / TILE);

  let grounded = false;
  const footRow = Math.floor((p.y + p.h + 1) / TILE);
  for (let col = colMin; col <= colMax; col++) {
    if (isSolid(level, col, footRow)) {
      grounded = true;
      break;
    }
  }

  let ceiling = false;
  const headRow = Math.floor((p.y - 1) / TILE);
  for (let col = colMin; col <= colMax; col++) {
    if (isSolid(level, col, headRow)) {
      ceiling = true;
      break;
    }
  }

  let leftWall = false;
  const leftCol = Math.floor((p.x - 1) / TILE);
  for (let row = rowMin; row <= rowMax; row++) {
    if (isSolid(level, leftCol, row)) {
      leftWall = true;
      break;
    }
  }

  let rightWall = false;
  const rightCol = Math.floor((p.x + p.w + 1) / TILE);
  for (let row = rowMin; row <= rowMax; row++) {
    if (isSolid(level, rightCol, row)) {
      rightWall = true;
      break;
    }
  }

  return { grounded, leftWall, rightWall, ceiling };
}

/**
 * Integrate (vx,vy)·dt with swept substeps, mutating p.x/p.y and zeroing the
 * velocity component on any solid hit. Returns the post-move contact flags.
 */
export function moveAndCollide(p: Player, dx: number, dy: number, level: Level): Contacts {
  const dist = Math.max(Math.abs(dx), Math.abs(dy));
  const steps = Math.max(1, Math.ceil(dist / SUBSTEP_MAX_PX));
  const sx = dx / steps;
  const sy = dy / steps;
  for (let i = 0; i < steps; i++) {
    moveX(p, sx, level);
    moveY(p, sy, level);
  }
  return probe(p, level);
}

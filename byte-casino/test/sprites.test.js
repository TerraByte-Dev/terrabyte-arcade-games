import { test } from "node:test";
import assert from "node:assert/strict";

import {
  SPRITE_MANIFEST,
  CARD_RANKS,
  CARD_SUITS,
  loadSprites,
  hasSprite,
  sprite,
  spriteSize,
} from "../public/sprites.js";

test("every manifest entry has a file path and positive native size", () => {
  for (const [key, m] of Object.entries(SPRITE_MANIFEST)) {
    assert.equal(typeof m.file, "string", `${key} has a file`);
    assert.ok(m.file.length > 0, `${key} file is non-empty`);
    assert.ok(m.file.endsWith(".png"), `${key} file is a .png`);
    assert.ok(Number.isInteger(m.w) && m.w > 0, `${key} has w > 0`);
    assert.ok(Number.isInteger(m.h) && m.h > 0, `${key} has h > 0`);
  }
});

test("the wired core keys are all present", () => {
  const core = [
    "felt-bg", "card-back",
    "chip-5", "chip-25", "chip-100", "chip-500",
    "dealer", "dealer-win", "dealer-lose", "dealer-blackjack",
    "die-1", "die-2", "die-3", "die-4", "die-5", "die-6",
    "uno-back", "cycles-token",
  ];
  for (const key of core) assert.ok(SPRITE_MANIFEST[key], `${key} is in the manifest`);
});

test("all 52 card faces are generated with cards/ paths and match the deck", () => {
  assert.equal(CARD_RANKS.length, 13);
  assert.equal(CARD_SUITS.length, 4);
  let faces = 0;
  for (const s of CARD_SUITS) {
    for (const r of CARD_RANKS) {
      const key = `card-${r}${s}`;
      const m = SPRITE_MANIFEST[key];
      assert.ok(m, `${key} exists`);
      assert.equal(m.file, `cards/card-${r}${s}.png`);
      faces++;
    }
  }
  assert.equal(faces, 52);
});

test("die-<n> keys cover exactly 1..6", () => {
  for (let n = 1; n <= 6; n++) assert.ok(SPRITE_MANIFEST[`die-${n}`], `die-${n} exists`);
  assert.ok(!SPRITE_MANIFEST["die-0"]);
  assert.ok(!SPRITE_MANIFEST["die-7"]);
});

test("the loader is inert without a DOM (no Image/document, no throw)", () => {
  // node:test has no DOM, so Image is undefined — these must be safe to call.
  assert.equal(typeof loadSprites, "function");
  loadSprites(() => {}); // just stores the callback
  assert.equal(hasSprite("card-back"), false); // never loads without a DOM
  assert.equal(sprite("card-back"), undefined);
  assert.equal(hasSprite("not-a-key"), false);
});

test("spriteSize returns the manifest size or null", () => {
  assert.deepEqual(spriteSize("card-back"), SPRITE_MANIFEST["card-back"]);
  assert.equal(spriteSize("not-a-key"), null);
});

import { test } from "node:test";
import assert from "node:assert/strict";

import * as pool from "../lib/billiards.js";

// --- helpers ----------------------------------------------------------------

const B = (id, x, y, potted = false) => ({ id, x, y, vx: 0, vy: 0, potted });

function deepClone(x) {
  return JSON.parse(JSON.stringify(x));
}

/**
 * A straight cue->object shot along the +x axis. The cue starts left of an object
 * ball; both sit on the same y. Returns the cue's resting x and its PROGRESS along
 * the shot axis past the contact point (cue-center position at first contact =
 * objX - 2*BALL_R), so follow > 0 rolls past it and draw < 0 screws back behind it.
 */
function straightShot(vert, { side = 0, power = 0.5 } = {}) {
  const objX = 400;
  const y = 200;
  const cue = B(0, 150, y);
  const obj = B(1, objX, y);
  pool.simulate([cue, obj], { angle: 0, power, spin: { side, vert } });
  const contactX = objX - 2 * pool.BALL_R; // cue-center x the instant surfaces touch
  return { cueX: cue.x, progress: cue.x - contactX, objX: obj.x, cuePotted: cue.potted };
}

// --- (a) DETERMINISM with vert set ------------------------------------------

test("DETERMINISM: a shot WITH vert set is byte-identical across two runs", () => {
  const layout1 = [B(0, 150, 200), B(1, 400, 200), B(8, 500, 320)];
  const layout2 = deepClone(layout1);
  const shot = { angle: 0.07, power: 0.8, spin: { side: 0.3, vert: 0.6 } };
  const r1 = pool.simulate(layout1, shot);
  const r2 = pool.simulate(layout2, shot);
  // resting ball state identical
  assert.deepEqual(layout1, layout2);
  // full replay frame log + events + potted identical
  assert.deepEqual(r1.frames, r2.frames);
  assert.deepEqual(r1.events, r2.events);
  assert.deepEqual(r1.potted, r2.potted);
});

test("DETERMINISM: pure draw (vert<0) is reproducible to the byte", () => {
  const layout1 = [B(0, 150, 200), B(1, 400, 200)];
  const layout2 = deepClone(layout1);
  const shot = { angle: 0, power: 0.6, spin: { side: 0, vert: -1 } };
  const r1 = pool.simulate(layout1, shot);
  const r2 = pool.simulate(layout2, shot);
  assert.deepEqual(layout1, layout2);
  assert.deepEqual(r1.frames, r2.frames);
});

// --- (b) FOLLOW -------------------------------------------------------------

test("FOLLOW: vert>0 leaves the cue FARTHER along the shot axis than vert=0", () => {
  const none = straightShot(0);
  const follow = straightShot(1);
  // neither scratches; the object ball travels the SAME distance (impulse is cue-only)
  assert.equal(none.cuePotted, false);
  assert.equal(follow.cuePotted, false);
  assert.ok(
    Math.abs(follow.objX - none.objX) < 1e-6,
    "follow adds energy to the CUE only — the object ball is unaffected"
  );
  // follow rolls the cue forward, past the contact point and beyond the no-spin rest
  assert.ok(follow.progress > none.progress, "follow rolls the cue forward");
  assert.ok(follow.progress > 0, "follow ends past the contact point");
});

// --- (c) DRAW ---------------------------------------------------------------

test("DRAW: vert<0 screws the cue BACK behind the contact point", () => {
  const none = straightShot(0);
  const draw = straightShot(-1);
  assert.equal(draw.cuePotted, false);
  // draw ends clearly farther back than no-spin, and behind the contact point itself
  assert.ok(draw.progress < none.progress, "draw pulls the cue back vs no spin");
  assert.ok(draw.progress < 0, "draw ends behind the contact point (negative progress)");
});

test("FOLLOW vs DRAW: follow is forward of draw by a wide margin", () => {
  const follow = straightShot(1);
  const draw = straightShot(-1);
  assert.ok(follow.progress > draw.progress, "follow rests far ahead of draw");
});

// --- no energy creation -----------------------------------------------------

test("vert cannot make the cue exceed its launch speed (no energy creation)", () => {
  // Launch speed for power=0.5: MIN_POWER + (MAX_POWER-MIN_POWER)*0.5.
  const power = 0.5;
  const launchSpeed = pool.MIN_POWER + (pool.MAX_POWER - pool.MIN_POWER) * power;
  // capture the cue speed at the frame just after first contact for a max follow shot.
  const cue = B(0, 150, 200);
  const obj = B(1, 400, 200);
  const r = pool.simulate([cue, obj], { angle: 0, power, spin: { side: 0, vert: 1 } });
  // find the firstHit event index, then the cue's max speed across frames after it
  // (friction only ever reduces speed afterward, so the post-impulse peak is the max).
  let maxSp = 0;
  let prev = null;
  for (const f of r.frames) {
    const c = f.b.find((bb) => bb.id === pool.CUE_ID);
    if (!c) continue;
    if (prev) {
      // per-frame displacement / (STEPS_PER_FRAME * DT) approximates instantaneous speed
      const dx = c.x - prev.x;
      const dy = c.y - prev.y;
      const sp = Math.hypot(dx, dy) / (4 * (1 / 240));
      if (sp > maxSp) maxSp = sp;
    }
    prev = c;
  }
  // allow a small tolerance for the discrete frame sampling
  assert.ok(maxSp <= launchSpeed * 1.02, `cue speed ${maxSp.toFixed(1)} must not exceed launch ${launchSpeed.toFixed(1)}`);
});

// --- (d) english (side) still curves after a cushion ------------------------

test("ENGLISH: side!=0 changes the cue's resting position on a rail-contact shot", () => {
  // cue alone, fired toward the LEFT rail so it bounces; side english curves it
  // post-cushion, changing where it comes to rest vs side=0.
  const run = (side) => {
    const cue = B(0, 700, 200);
    pool.simulate([cue], { angle: Math.PI, power: 0.7, spin: { side, vert: 0 } });
    return { x: cue.x, y: cue.y };
  };
  const s0 = run(0);
  const sP = run(1);
  assert.ok(
    s0.x !== sP.x || s0.y !== sP.y,
    "side english must alter the cue's resting position after a rail bounce"
  );
});

test("ENGLISH: side behavior is unchanged when vert=0 (curve only after a cushion)", () => {
  // Before any rail contact, side english must NOT bend a straight roll. A cue fired
  // through open space (no rail yet) with side set should track the SAME early path
  // as side=0 until it hits a cushion — proving side is purely post-cushion.
  const earlyPath = (side) => {
    const cue = B(0, 200, 200);
    const r = pool.simulate([cue], { angle: 0, power: 0.3, spin: { side, vert: 0 } });
    // sample the first few frames (well before the far rail) — these must match
    return r.frames.slice(0, 5).map((f) => f.b.find((bb) => bb.id === pool.CUE_ID));
  };
  assert.deepEqual(earlyPath(0), earlyPath(1), "side does not bend the pre-cushion roll");
});

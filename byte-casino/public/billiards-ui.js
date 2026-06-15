/**
 * Byte Casino — Billiards (8-Ball Pool) UI.
 *
 * An ESM module the integrator imports + dispatches like renderUno / renderCraps.
 * It renders a felt pool table on a <canvas> (drawn 100% procedurally; an optional
 * drop-in sprite per ball/felt is blitted when hasSprite(key) is true, with the
 * procedural draw as fallback). The whole game is turn-based.
 *
 * INPUT MODEL (T8 overhaul):
 *   - Power is a PINBALL PULL-BACK gesture: press + DRAG BACK away from the target.
 *     A cue stick appears behind the cue ball and pulls back with the drag; the aim
 *     line projects in the OPPOSITE direction (shot goes from the drag point THROUGH
 *     the cue ball). RELEASE fires at the pulled power. Near-zero pull = no misfire.
 *   - Spin is a CUE-BALL HIT-POINT widget in the controls: a drawn cue ball with a
 *     draggable contact dot. Dot position -> { side, vert } each in -1..1
 *     (right = +side / left = -side; UP = follow / vert>0, DOWN = draw / vert<0).
 *   - Ball-in-hand drags the cue to a legal spot (pull-aiming only starts when NOT
 *     placing).
 *
 * Public API (the integrator wires these):
 *   renderBilliards(msg, send)   — called on every `state` message
 *   initBilliardsInput(send)     — called ONCE at boot (idempotent)
 *
 * Container: document.getElementById("billiards-wrap"). Body class: game-billiards.
 * NO emojis. Numbers are drawn as plain digits. Dependency-free except ./sprites.js.
 */

import { hasSprite, sprite } from "./sprites.js";

const WRAP_ID = "billiards-wrap";

// ---- module state ----------------------------------------------------------
let els = null; // cached DOM { wrap, canvas, ctx, banner, hud, ... }
let sendFn = null; // the room `send`
let lastView = null; // the most recent server view
let lastYou = null; // the most recent `you` block
let lastShotId = -1; // the shotId we last animated (so we replay each shot once)

// aim/power input (set while pulling back)
//  angle  = shot direction (FROM the drag point THROUGH the cue ball)
//  power  = clamp01(pullDistance / (TBL.w * PULL_FULL))
//  pulling= true while the pointer is dragging back from the cue ball
let aim = { angle: 0, power: 0, pulling: false };

// cue-ball hit point (english/draw). side: -1 left .. +1 right; vert: -1 draw .. +1 follow.
let spin = { side: 0, vert: 0 };

let placing = false; // ball-in-hand: dragging the cue to a spot
let placeXY = null; // the candidate cue spot during ball-in-hand (table coords)

// replay animation
let anim = null; // { frames, t, total } while animating a shot
let rafId = 0;
let animGuard = 0; // setTimeout safety: force the rest state even if RAF is throttled (hidden tab)

// per-ball cosmetic roll state, keyed by ball id (NOT wire data). Reset on new rack.
//  { angle, axx, axy } — accumulated roll angle + last roll axis (perp to travel)
let rollState = new Map();
let rackKey = ""; // signature of the current rack; a change resets rollState

// table geometry (from the view; defaults match the reducer's canonical playfield)
let TBL = { w: 800, h: 400, rail: 24, ballR: 10, pocketR: 19, pockets: [], cush: null };

// pull tuning: full power when pulled back ~42% of the table width
const PULL_FULL = 0.42;

// ---- colours (solids 1-7, stripes 9-15, 8 black, cue ivory) ----------------
const BALL_COLORS = {
  1: "#f6c500", // yellow
  2: "#1b4fd6", // blue
  3: "#e2402b", // red
  4: "#5b2a86", // purple
  5: "#e07b1f", // orange
  6: "#1f7a44", // green
  7: "#7a2230", // maroon
  8: "#141414", // black
  9: "#f6c500",
  10: "#1b4fd6",
  11: "#e2402b",
  12: "#5b2a86",
  13: "#e07b1f",
  14: "#1f7a44",
  15: "#7a2230",
};
const POCKET_COL = "#0a0a0a";

// ---------------------------------------------------------------------------
// DOM scaffold (built once into #billiards-wrap)
// ---------------------------------------------------------------------------
function ensureDom() {
  const wrap = document.getElementById(WRAP_ID);
  if (!wrap) return null;
  if (els && els.wrap === wrap) return els;

  wrap.innerHTML = "";
  wrap.classList.add("bil-wrap");

  const hud = div("bil-hud");
  const turnTag = div("bil-turn");
  const potTag = div("bil-pot");
  hud.append(turnTag, potTag);

  const groups = div("bil-groups");
  const youGroup = div("bil-group you");
  const oppGroup = div("bil-group opp");
  groups.append(youGroup, oppGroup);

  const stage = div("bil-stage");
  const canvas = document.createElement("canvas");
  canvas.className = "bil-canvas";
  canvas.width = 880;
  canvas.height = 480;
  stage.appendChild(canvas);

  const banner = div("bil-banner");
  banner.hidden = true;
  stage.appendChild(banner);

  // --- controls: hit-point widget + power readout + SHOOT + Resign ---
  const controls = div("bil-controls");

  const spinWrap = div("bil-spin-wrap");
  const spinLabel = div("bil-spin-label");
  spinLabel.textContent = "HIT POINT";
  const spinPad = document.createElement("canvas");
  spinPad.className = "bil-spinpad";
  spinPad.width = 96;
  spinPad.height = 96;
  const spinReset = document.createElement("button");
  spinReset.className = "bil-spin-reset";
  spinReset.textContent = "center";
  spinReset.type = "button";
  const spinCol = div("bil-spin-col");
  spinCol.append(spinLabel, spinReset);
  spinWrap.append(spinPad, spinCol);

  const powerWrap = div("bil-power-wrap");
  const powerLabel = div("bil-power-label");
  powerLabel.textContent = "POWER";
  const powerMeter = div("bil-power-meter");
  const powerFill = div("bil-power-fill");
  powerMeter.appendChild(powerFill);
  const powerVal = div("bil-power-val");
  powerVal.textContent = "0%";
  powerWrap.append(powerLabel, powerMeter, powerVal);

  const shootBtn = document.createElement("button");
  shootBtn.className = "bil-shoot";
  shootBtn.type = "button";
  shootBtn.textContent = "SHOOT";

  const resignBtn = document.createElement("button");
  resignBtn.className = "bil-resign";
  resignBtn.type = "button";
  resignBtn.textContent = "Resign";

  controls.append(spinWrap, powerWrap, shootBtn, resignBtn);

  const hint = div("bil-hint");

  wrap.append(hud, groups, stage, controls, hint);

  els = {
    wrap, hud, turnTag, potTag, groups, youGroup, oppGroup,
    stage, canvas, ctx: canvas.getContext("2d"), banner, controls,
    spinPad, spinPadCtx: spinPad.getContext("2d"), spinReset,
    powerMeter, powerFill, powerVal, shootBtn, resignBtn, hint,
  };

  wireControls();
  injectStyleOnce();
  drawSpinPad();
  reflectPower();
  return els;
}

function div(cls) {
  const d = document.createElement("div");
  d.className = cls;
  return d;
}

// ---------------------------------------------------------------------------
// input
// ---------------------------------------------------------------------------
let inputInited = false;
export function initBilliardsInput(send) {
  sendFn = send;
  if (inputInited) return;
  inputInited = true;
  // pointer listeners are attached to the canvas inside ensureDom/wireControls;
  // this hook exists so the integrator can call it once at boot before any render.
}

function wireControls() {
  const { canvas, spinPad, spinReset, shootBtn, resignBtn } = els;

  // SHOOT button is an accessibility fallback: fire at the current pulled power.
  shootBtn.addEventListener("click", () => doShoot());
  resignBtn.addEventListener("click", () => {
    if (sendFn) sendFn({ t: "resign" });
  });

  // canvas pointer: pull-back aim from the cue ball OR place the cue (ball-in-hand)
  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerUp);

  // hit-point widget: drag the contact dot
  spinPad.addEventListener("pointerdown", onSpinDown);
  spinPad.addEventListener("pointermove", onSpinMove);
  window.addEventListener("pointerup", onSpinUp);
  spinPad.addEventListener("pointercancel", onSpinUp);
  spinReset.addEventListener("click", () => {
    spin = { side: 0, vert: 0 };
    drawSpinPad();
    draw();
  });
}

function myTurn() {
  return lastView && lastYou && lastView.toMove === lastYou.seatIdx && lastView.phase === "playing";
}

// ---- table pointer (pull-back aim / ball-in-hand placement) ----------------
function onPointerDown(e) {
  if (anim || !myTurn()) return;
  const p = canvasToTable(e);
  if (!p) return;
  if (lastView.ballInHand) {
    placing = true;
    placeXY = clampCueSpot(p);
    draw();
    return;
  }
  // begin a pull-back gesture (power starts at 0 until the player drags back)
  const cue = cueBall();
  if (!cue || cue.potted) return;
  aim.pulling = true;
  updatePullFromPointer(p);
  draw();
}

function onPointerMove(e) {
  if (anim || !myTurn()) return;
  const p = canvasToTable(e);
  if (!p) return;
  if (placing) {
    placeXY = clampCueSpot(p);
    draw();
    return;
  }
  if (aim.pulling) {
    updatePullFromPointer(p);
    draw();
  }
}

function onPointerUp() {
  if (placing) {
    placing = false;
    if (placeXY && sendFn) sendFn({ t: "placeCue", x: round(placeXY.x), y: round(placeXY.y) });
    return;
  }
  if (aim.pulling) {
    aim.pulling = false;
    // RELEASE fires the shot at the pulled power. Near-zero pull = no misfire.
    if (aim.power > 0.02) {
      doShoot();
    } else {
      reflectPower();
      draw();
    }
  }
}

/** Pinball plunger: the pointer is the pull-back point BEHIND the cue ball. The
 *  shot direction is FROM the pointer THROUGH the cue ball (opposite the pull);
 *  power scales with the pull distance. */
function updatePullFromPointer(p) {
  const cue = cueBall();
  if (!cue) return;
  // vector from pointer -> cue ball is the shot direction
  const dx = cue.x - p.x;
  const dy = cue.y - p.y;
  aim.angle = Math.atan2(dy, dx);
  const dist = Math.hypot(dx, dy);
  aim.power = clamp01(dist / (TBL.w * PULL_FULL));
  reflectPower();
}

function reflectPower() {
  if (!els) return;
  const pct = Math.round(aim.power * 100);
  els.powerVal.textContent = `${pct}%`;
  els.powerFill.style.width = `${pct}%`;
}

function doShoot() {
  if (anim || !myTurn() || !sendFn) return;
  const cue = cueBall();
  if (!cue) return;
  if (lastView.ballInHand && cue.potted) {
    flashHint("Place the cue ball first (drag it onto the felt).");
    return;
  }
  const power = clamp01(aim.power);
  if (power <= 0.02) {
    flashHint("Pull back the cue to set power.");
    return;
  }
  const side = clamp(round(spin.side), -1, 1);
  const vert = clamp(round(spin.vert), -1, 1);
  const hasSpin = side !== 0 || vert !== 0;
  const payload = {
    t: "shoot",
    angle: round(aim.angle),
    power: round(power),
  };
  if (hasSpin) payload.spin = { side, vert };
  sendFn(payload);
  // reset the plunger for the next shot (the replay will animate this one)
  aim.power = 0;
  aim.pulling = false;
  reflectPower();
}

// ---- hit-point widget (cue-ball english/draw selector) ---------------------
const SPIN_PAD = 96; // px square
function spinPadGeom() {
  const cx = SPIN_PAD / 2;
  const cy = SPIN_PAD / 2;
  const R = SPIN_PAD / 2 - 8; // ball radius inside the pad
  return { cx, cy, R };
}

function onSpinDown(e) {
  if (!myTurn()) return;
  els.spinPad.setPointerCapture && els.spinPad.setPointerCapture(e.pointerId);
  spinDragging = true;
  updateSpinFromPad(e);
}
let spinDragging = false;
function onSpinMove(e) {
  if (!spinDragging) return;
  updateSpinFromPad(e);
}
function onSpinUp() {
  spinDragging = false;
}

function updateSpinFromPad(e) {
  const rect = els.spinPad.getBoundingClientRect();
  const px = (e.clientX - rect.left) * (els.spinPad.width / rect.width);
  const py = (e.clientY - rect.top) * (els.spinPad.height / rect.height);
  const { cx, cy, R } = spinPadGeom();
  let dx = px - cx;
  let dy = py - cy;
  const d = Math.hypot(dx, dy);
  if (d > R) { dx = (dx / d) * R; dy = (dy / d) * R; }
  // map to -1..1; UP (negative screen y) = follow (vert>0), DOWN = draw (vert<0)
  spin.side = clamp(dx / R, -1, 1);
  spin.vert = clamp(-dy / R, -1, 1);
  if (Math.abs(spin.side) < 0.04) spin.side = 0;
  if (Math.abs(spin.vert) < 0.04) spin.vert = 0;
  drawSpinPad();
  draw(); // also reflect the chosen contact point on the on-table cue ball
}

function drawSpinPad() {
  if (!els || !els.spinPadCtx) return;
  const ctx = els.spinPadCtx;
  const { cx, cy, R } = spinPadGeom();
  ctx.clearRect(0, 0, SPIN_PAD, SPIN_PAD);

  // ball body
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  const g = ctx.createRadialGradient(cx - R * 0.35, cy - R * 0.4, R * 0.1, cx, cy, R);
  g.addColorStop(0, "#ffffff");
  g.addColorStop(0.7, "#efe9da");
  g.addColorStop(1, "#c9c2ad");
  ctx.fillStyle = g;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = "rgba(0,0,0,0.35)";
  ctx.stroke();

  // crosshair guides
  ctx.strokeStyle = "rgba(0,0,0,0.12)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(cx - R, cy); ctx.lineTo(cx + R, cy);
  ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy + R);
  ctx.stroke();

  // contact dot
  const dx = cx + spin.side * R;
  const dy = cy - spin.vert * R;
  const centered = spin.side === 0 && spin.vert === 0;
  ctx.beginPath();
  ctx.arc(dx, dy, 7, 0, Math.PI * 2);
  ctx.fillStyle = centered ? "#2a6cc4" : "#d23b3b";
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = "rgba(255,255,255,0.9)";
  ctx.stroke();
}

// ---------------------------------------------------------------------------
// render (called on every state message)
// ---------------------------------------------------------------------------
export function renderBilliards(msg, send) {
  if (send) sendFn = send;
  const e = ensureDom();
  if (!e) return;
  const v = msg.view;
  lastView = v;
  lastYou = msg.you;

  if (v.table) {
    TBL = {
      w: v.table.w, h: v.table.h, rail: v.table.rail,
      ballR: v.table.ballR, pocketR: v.table.pocketR,
      pockets: v.table.pockets || [], cush: v.table.cush || null,
    };
  }

  // reset cosmetic roll state when a new rack is detected
  maybeResetRoll(v);

  // HUD: whose turn + pot
  const seats = (v.seats || []).filter(Boolean);
  const me = msg.you.seatIdx;
  const mover = seats.find((s) => s.idx === v.toMove);
  if (v.phase === "playing") {
    const yours = v.toMove === me;
    e.turnTag.textContent = yours ? "YOUR SHOT" : mover ? `${mover.name}'s shot` : "—";
    e.turnTag.classList.toggle("is-you", yours);
  } else if (v.phase === "gameover") {
    e.turnTag.textContent = "GAME OVER";
    e.turnTag.classList.remove("is-you");
  } else {
    e.turnTag.textContent = seats.length < 2 ? "Waiting for an opponent…" : "Get ready…";
    e.turnTag.classList.remove("is-you");
  }
  e.potTag.textContent = v.pot > 0 ? `POT ${v.pot.toLocaleString()}` : `Ante ${(v.ante || 0).toLocaleString()}`;

  // groups + remaining counts
  renderGroups(v, me, seats);

  // controls visibility
  const canAct = v.phase === "playing" && v.toMove === me;
  e.controls.classList.toggle("active", canAct);
  e.shootBtn.disabled = !canAct || !!anim;
  e.resignBtn.hidden = v.phase !== "playing";

  // hint line
  if (v.phase === "playing") {
    if (v.toMove === me) {
      if (v.ballInHand) e.hint.textContent = "BALL IN HAND — drag the cue to a clean spot, then pull back to aim and release.";
      else e.hint.textContent = "Pull back from the cue ball (like a plunger) and release to shoot. Set english on the HIT POINT ball.";
    } else {
      e.hint.textContent = "Opponent is shooting…";
    }
  } else {
    e.hint.textContent = v.message || "";
  }

  // banner (foul / win / loss)
  updateBanner(v, me);

  // size the canvas backing store BEFORE the animate/draw decision, so a state
  // message that both resizes the canvas and starts a new shot doesn't blank
  // frame 0 (fit() clears on resize; doing it first lets startAnim paint cleanly).
  fit();

  // animate a NEW shot, else draw the static rest state.
  //  - A new shotId ALWAYS animates exactly once (even if an older shot is still
  //    running — startAnim cancels the current RAF and replaces it).
  //  - Otherwise, only repaint statically when NOT animating (preserve the running
  //    animation; don't draw a static frame over it).
  if (v.lastShot && v.lastShot.shotId !== lastShotId && v.lastShot.frames && v.lastShot.frames.length > 1) {
    startAnim(v.lastShot);
  } else if (!anim) {
    draw();
  }
}

/** Reset the cosmetic ball-roll accumulator on a fresh rack (ball set changed). */
function maybeResetRoll(v) {
  const balls = v.balls || [];
  // a rack signature: ids present + whether the cue is on the head spot-ish.
  // Simplest robust signal: the multiset of ids that are NOT potted, sorted.
  const key = balls.filter((b) => !b.potted).map((b) => b.id).sort((a, b) => a - b).join(",");
  // Reset when going from few-balls back to a full(er) rack (new game), or first time.
  const onCount = balls.filter((b) => !b.potted).length;
  if (rackKey === "") { rackKey = key; rollState = new Map(); return; }
  const prevCount = (rackKey.match(/\d+/g) || []).length;
  if (onCount > prevCount) {
    // a new rack appeared (more balls on the table than before) — reset rolls
    rollState = new Map();
  }
  rackKey = key;
}

function renderGroups(v, me, seats) {
  const youSeat = seats.find((s) => s.idx === me);
  const oppSeat = seats.find((s) => s.idx !== me);
  els.youGroup.innerHTML = groupHtml("You", youSeat, v.open);
  els.oppGroup.innerHTML = groupHtml(oppSeat ? oppSeat.name : "Opponent", oppSeat, v.open);
}

function groupHtml(label, seat, open) {
  const grp = seat && seat.group;
  const rem = seat && seat.remaining != null ? seat.remaining : null;
  const tag = open || !grp ? "open" : grp;
  const gname = open || !grp ? "OPEN" : grp === "solid" ? "SOLIDS" : "STRIPES";
  const remStr = rem != null ? ` · ${rem} left` : "";
  return `<span class="bil-grp-name">${esc(label)}</span><span class="bil-grp-tag ${tag}">${gname}${remStr}</span>`;
}

function updateBanner(v, me) {
  const b = els.banner;
  if (v.phase === "gameover" && v.winner != null) {
    const youWon = v.winner === me;
    b.hidden = false;
    b.className = "bil-banner " + (youWon ? "win" : "lose");
    b.textContent = youWon ? "YOU WIN" : "YOU LOSE";
    return;
  }
  if (v.phase === "playing" && v.fouled && v.toMove === me) {
    b.hidden = false;
    b.className = "bil-banner foul";
    b.textContent = "FOUL — ball in hand";
    // auto-hide the foul flash
    clearTimeout(b._t);
    b._t = setTimeout(() => { if (lastView && !(lastView.phase === "gameover")) b.hidden = true; }, 1600);
    return;
  }
  if (v.phase !== "gameover") b.hidden = true;
}

// ---------------------------------------------------------------------------
// shot replay animation
// ---------------------------------------------------------------------------
const FRAME_MS = 1000 / 60;

function startAnim(shot) {
  // HARDEN: mark this shotId as consumed BEFORE the first paint so a racing
  // re-render with the same shotId cannot double-start.
  lastShotId = shot.shotId;
  // cancel any in-flight replay (older shot) so the new one cleanly replaces it.
  cancelAnimationFrame(rafId);
  rafId = 0;
  anim = { frames: shot.frames, t: 0, total: (shot.frames.length - 1) * FRAME_MS, potted: shot.potted || [] };
  // seed roll bookkeeping at frame 0 so the first displacement rolls correctly
  seedRollFromFrame(shot.frames[0]);
  if (els) els.shootBtn.disabled = true;
  let last = performance.now();
  const step = (now) => {
    const dt = now - last;
    last = now;
    if (!anim) return; // defensive: a teardown raced us
    anim.t += dt;
    if (anim.t >= anim.total) {
      finishAnim();
      return;
    }
    drawAnimFrame();
    rafId = requestAnimationFrame(step);
  };
  // SAFETY NET: requestAnimationFrame is paused/throttled on a hidden or backgrounded
  // tab, which would freeze the table at frame 0 with no settled state (this is the
  // "sometimes the shot animation doesn't play" bug — the watcher's tab wasn't focused).
  // setTimeout still fires when hidden, so force-finish to the rest state after the
  // replay's duration even if RAF never advanced. When visible, RAF finishes first and
  // clears this guard.
  clearTimeout(animGuard);
  animGuard = setTimeout(() => { if (anim) finishAnim(); }, anim.total + 400);
  // paint the first frame immediately, then schedule.
  drawAnimFrame();
  rafId = requestAnimationFrame(step);
}

/** Tear down the running animation and ALWAYS restore interactivity. */
function finishAnim() {
  cancelAnimationFrame(rafId);
  rafId = 0;
  clearTimeout(animGuard);
  animGuard = 0;
  anim = null;
  draw(); // final rest state from the view
  restoreShootEnabled();
}

function restoreShootEnabled() {
  if (!els) return;
  const canAct = !!(lastView && lastYou && lastView.phase === "playing" && lastView.toMove === lastYou.seatIdx);
  els.shootBtn.disabled = !canAct;
}

function drawAnimFrame() {
  // defensive: a teardown (finishAnim via RAF or the setTimeout guard) can null anim
  // between a scheduled call and here; never index a missing/empty frame list.
  if (!anim || !anim.frames || anim.frames.length === 0) return;
  const { frames, t } = anim;
  const n = frames.length;
  const f = t / FRAME_MS;
  const i = Math.max(0, Math.min(n - 1, Math.floor(f) || 0)); // clamp; guard NaN/negative
  const j = Math.min(n - 1, i + 1);
  const frac = f - i;
  // lerp ball positions between frame i and j
  const fa = frames[i], fb = frames[j];
  if (!fa || !fa.b || !fb || !fb.b) return;
  const a = fa.b;
  const bm = new Map(fb.b.map((x) => [x.id, x]));
  const balls = a.map((ba) => {
    const bb = bm.get(ba.id) || ba;
    return { id: ba.id, x: ba.x + (bb.x - ba.x) * frac, y: ba.y + (bb.y - ba.y) * frac, potted: false };
  });
  // accumulate cosmetic roll from last drawn positions
  advanceRoll(balls);
  paint(balls, { animating: true });
}

// ---------------------------------------------------------------------------
// cosmetic ball rolling (renderer-only; never touches wire data)
// ---------------------------------------------------------------------------
//  Each ball keeps { angle, axx, axy, px, py }. As it moves, we add a roll angle
//  proportional to distance/ballR about an axis perpendicular to travel, and store
//  that axis so a stationary ball keeps its last look (no spin when still).
function rollFor(id) {
  let r = rollState.get(id);
  if (!r) { r = { angle: 0, axx: 0, axy: -1, px: null, py: null }; rollState.set(id, r); }
  return r;
}

function seedRollFromFrame(frame) {
  if (!frame || !frame.b) return;
  for (const b of frame.b) {
    const r = rollFor(b.id);
    r.px = b.x; r.py = b.y;
  }
}

function advanceRoll(balls) {
  const ballR = TBL.ballR || 10;
  for (const b of balls) {
    const r = rollFor(b.id);
    if (r.px == null) { r.px = b.x; r.py = b.y; continue; }
    const dx = b.x - r.px;
    const dy = b.y - r.py;
    const d = Math.hypot(dx, dy);
    if (d > 0.001) {
      // roll axis is perpendicular to travel direction (in the table plane)
      const tdx = dx / d, tdy = dy / d;
      r.axx = -tdy; // perpendicular
      r.axy = tdx;
      r.angle += d / Math.max(1, ballR); // radians-ish; scaled for a readable spin
    }
    r.px = b.x; r.py = b.y;
  }
}

// ---------------------------------------------------------------------------
// canvas drawing
// ---------------------------------------------------------------------------
function draw() {
  if (!lastView) return;
  const balls = (lastView.balls || []).map((b) => ({ id: b.id, x: b.x, y: b.y, potted: b.potted, group: b.group }));
  // keep roll bookkeeping current on static rests too (so the next motion is smooth)
  advanceRoll(balls.filter((b) => !b.potted));
  paint(balls, { animating: false });
}

function paint(balls, { animating }) {
  const ctx = els.ctx;
  const cw = els.canvas.width;
  const ch = els.canvas.height;
  ctx.clearRect(0, 0, cw, ch);

  const { ox, oy, s } = tableTransform(cw, ch);
  const T = (x, y) => ({ x: ox + x * s, y: oy + y * s });

  drawTable(ctx, ox, oy, s, T);

  // --- balls (cue drawn last so its aim marker sits on top) ---
  for (const b of balls) {
    if (b.potted || b.id === 0) continue;
    const c = T(b.x, b.y);
    drawBall(ctx, c.x, c.y, TBL.ballR * s, b.id);
  }
  const cueBallObj = balls.find((b) => b.id === 0 && !b.potted);
  if (cueBallObj) {
    const c = T(cueBallObj.x, cueBallObj.y);
    drawBall(ctx, c.x, c.y, TBL.ballR * s, 0);
    // contact-point marker on the on-table cue ball (where the player will strike)
    if (!animating && myTurn() && (spin.side !== 0 || spin.vert !== 0)) {
      drawContactMarker(ctx, c.x, c.y, TBL.ballR * s);
    }
  }

  // --- aim guide + plunger cue (only on your turn, not animating) ---
  if (!animating && myTurn()) {
    if (lastView.ballInHand && placeXY) {
      // ball-in-hand ghost
      const c = T(placeXY.x, placeXY.y);
      ctx.save();
      ctx.globalAlpha = 0.7;
      drawBall(ctx, c.x, c.y, TBL.ballR * s, 0);
      ctx.restore();
    }
    const cue = cueBall();
    if (cue && !cue.potted && !placing) {
      drawAim(ctx, T, cue);
    }
  }
}

// --- table / felt / rails / pockets -----------------------------------------
function drawTable(ctx, ox, oy, s, T) {
  const W = TBL.w * s;
  const H = TBL.h * s;

  // --- rail / frame (wood with a bevel) ---
  const railW = 18;
  const fr = ctx.createLinearGradient(ox - railW, oy - railW, ox - railW, oy + H + railW);
  fr.addColorStop(0, "#6b4423");
  fr.addColorStop(0.5, "#4f2f17");
  fr.addColorStop(1, "#3a2210");
  ctx.fillStyle = fr;
  roundRect(ctx, ox - railW, oy - railW, W + railW * 2, H + railW * 2, 16);
  ctx.fill();
  // rail top highlight bevel
  ctx.strokeStyle = "rgba(255,220,170,0.18)";
  ctx.lineWidth = 2;
  roundRect(ctx, ox - railW + 2, oy - railW + 2, W + railW * 2 - 4, H + railW * 2 - 4, 14);
  ctx.stroke();

  const feltSprite = hasSprite("billiards-felt") ? sprite("billiards-felt") : null;
  if (feltSprite) {
    ctx.save();
    roundRect(ctx, ox, oy, W, H, 6);
    ctx.clip();
    ctx.drawImage(feltSprite, ox, oy, W, H);
    ctx.restore();
  } else {
    drawProceduralFelt(ctx, ox, oy, W, H, s, T);
  }

  // --- cushion bevel (raised rubber edges framing the bed) ---
  drawCushions(ctx, ox, oy, W, H);

  // --- pockets (crisp, with inner-shadow depth) ---
  drawPockets(ctx, T, s);
}

function drawProceduralFelt(ctx, ox, oy, W, H, s, T) {
  ctx.save();
  roundRect(ctx, ox, oy, W, H, 6);
  ctx.clip();

  // deep multi-stop green: a diagonal-ish vignette toward the corners
  const base = ctx.createLinearGradient(ox, oy, ox, oy + H);
  base.addColorStop(0, "#118a4c");
  base.addColorStop(0.45, "#0c7440");
  base.addColorStop(1, "#085f33");
  ctx.fillStyle = base;
  ctx.fillRect(ox, oy, W, H);

  // soft radial brightening in the centre (table light)
  const lit = ctx.createRadialGradient(ox + W / 2, oy + H / 2, Math.min(W, H) * 0.1, ox + W / 2, oy + H / 2, Math.max(W, H) * 0.7);
  lit.addColorStop(0, "rgba(255,255,255,0.10)");
  lit.addColorStop(0.6, "rgba(255,255,255,0.0)");
  lit.addColorStop(1, "rgba(0,0,0,0.22)");
  ctx.fillStyle = lit;
  ctx.fillRect(ox, oy, W, H);

  // cloth nap / grain: fine alternating directional lines (cheap, tasteful)
  const nap = Math.max(3, Math.round(4 * s));
  ctx.globalAlpha = 0.05;
  ctx.strokeStyle = "#063d22";
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let y = oy; y < oy + H; y += nap) {
    ctx.moveTo(ox, y + 0.5);
    ctx.lineTo(ox + W, y + 0.5);
  }
  ctx.stroke();
  ctx.globalAlpha = 0.035;
  ctx.strokeStyle = "#1aa55e";
  ctx.beginPath();
  for (let x = ox; x < ox + W; x += nap) {
    ctx.moveTo(x + 0.5, oy);
    ctx.lineTo(x + 0.5, oy + H);
  }
  ctx.stroke();
  ctx.globalAlpha = 1;

  // head-string + centre/foot spots
  const headX = TBL.w * 0.26;
  ctx.strokeStyle = "rgba(255,255,255,0.10)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  const h0 = T(headX, TBL.cush ? TBL.cush.top : 0);
  const h1 = T(headX, TBL.cush ? TBL.cush.bottom : TBL.h);
  ctx.moveTo(h0.x, h0.y);
  ctx.lineTo(h1.x, h1.y);
  ctx.stroke();
  // foot spot (rack apex), at ~74% width centre line
  const footX = TBL.w * 0.74;
  const fs = T(footX, TBL.h / 2);
  ctx.fillStyle = "rgba(255,255,255,0.16)";
  ctx.beginPath();
  ctx.arc(fs.x, fs.y, Math.max(1.5, 2 * s), 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function drawCushions(ctx, ox, oy, W, H) {
  // a thin inner bevel band that reads as raised rubber rails around the bed
  ctx.save();
  // dark inner shadow line where the bed meets the cushion
  ctx.lineWidth = 6;
  const cg = ctx.createLinearGradient(ox, oy, ox, oy + 6);
  ctx.strokeStyle = "rgba(0,0,0,0.30)";
  roundRect(ctx, ox + 3, oy + 3, W - 6, H - 6, 5);
  ctx.stroke();
  // light catch on the cushion crown
  ctx.lineWidth = 2;
  ctx.strokeStyle = "rgba(255,255,255,0.10)";
  roundRect(ctx, ox + 1, oy + 1, W - 2, H - 2, 6);
  ctx.stroke();
  ctx.restore();
}

function drawPockets(ctx, T, s) {
  for (const pk of TBL.pockets) {
    const c = T(pk.x, pk.y);
    const r = TBL.pocketR * s;
    // outer leather ring
    ctx.beginPath();
    ctx.arc(c.x, c.y, r * 1.08, 0, Math.PI * 2);
    ctx.fillStyle = "#241910";
    ctx.fill();
    // pocket hole with inner-shadow depth
    const pg = ctx.createRadialGradient(c.x, c.y, r * 0.2, c.x, c.y, r);
    pg.addColorStop(0, "#000000");
    pg.addColorStop(0.7, "#070707");
    pg.addColorStop(1, "#1c140c");
    ctx.beginPath();
    ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
    ctx.fillStyle = pg;
    ctx.fill();
    // subtle rim highlight at the mouth
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = "rgba(255,255,255,0.06)";
    ctx.beginPath();
    ctx.arc(c.x, c.y, r * 0.98, Math.PI * 1.1, Math.PI * 1.9);
    ctx.stroke();
  }
  void POCKET_COL; // (kept for reference; pockets now use a gradient)
}

// --- aim guide + plunger cue ------------------------------------------------
function drawAim(ctx, T, cue) {
  const c = T(cue.x, cue.y);
  const sc = tableScale();
  const len = (TBL.w * 0.55) * sc; // guide line length scaled
  const ang = aim.angle;

  // projected aim line (shot direction) — only show meaningfully once pulling
  ctx.save();
  ctx.strokeStyle = "rgba(255,255,255,0.85)";
  ctx.lineWidth = 2;
  ctx.setLineDash([8, 6]);
  ctx.beginPath();
  ctx.moveTo(c.x, c.y);
  ctx.lineTo(c.x + Math.cos(ang) * len, c.y + Math.sin(ang) * len);
  ctx.stroke();
  ctx.setLineDash([]);

  // the cue stick BEHIND the ball, pulled back proportional to power (plunger feel)
  const ballPx = TBL.ballR * sc;
  const gap = 6 + aim.power * (TBL.w * PULL_FULL * sc); // pull distance in px
  const bx = c.x - Math.cos(ang) * (ballPx + gap);
  const by = c.y - Math.sin(ang) * (ballPx + gap);
  const stickLen = 150;
  const tx = bx - Math.cos(ang) * stickLen;
  const ty = by - Math.sin(ang) * stickLen;
  const cg = ctx.createLinearGradient(bx, by, tx, ty);
  cg.addColorStop(0, "#f0cf99");
  cg.addColorStop(0.15, "#d9aa64");
  cg.addColorStop(1, "#6f4218");
  ctx.strokeStyle = cg;
  ctx.lineWidth = 6;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(bx, by);
  ctx.lineTo(tx, ty);
  ctx.stroke();
  // ferrule + tip
  ctx.strokeStyle = "#efe9da";
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(bx, by);
  ctx.lineTo(bx - Math.cos(ang) * 8, by - Math.sin(ang) * 8);
  ctx.stroke();
  ctx.fillStyle = "#2a6cc4";
  ctx.beginPath();
  ctx.arc(bx, by, 3.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** A small chalk marker showing where on the cue ball the player will strike. */
function drawContactMarker(ctx, x, y, r) {
  // offset within the ball face, mirrored to the strike point.
  //  side -> horizontal, vert>0 (follow) -> upper face -> screen-up (negative y).
  const mx = x + spin.side * r * 0.6;
  const my = y - spin.vert * r * 0.6;
  ctx.save();
  ctx.beginPath();
  ctx.arc(mx, my, Math.max(2, r * 0.22), 0, Math.PI * 2);
  ctx.fillStyle = "rgba(40,108,196,0.92)";
  ctx.fill();
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = "rgba(255,255,255,0.9)";
  ctx.stroke();
  ctx.restore();
}

function drawBall(ctx, x, y, r, id) {
  const roll = rollFor(id);
  const ang = roll.angle || 0;
  const axx = roll.axx, axy = roll.axy;

  // shadow (stays put — it does not roll)
  ctx.save();
  ctx.beginPath();
  ctx.arc(x + r * 0.18, y + r * 0.22, r, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(0,0,0,0.28)";
  ctx.fill();
  ctx.restore();

  // optional drop-in sprite per ball: key "ball-<id>" (and "ball-cue").
  // rotate the sprite with the body so it visibly spins as it rolls.
  const key = id === 0 ? "ball-cue" : `ball-${id}`;
  if (hasSprite(key)) {
    const img = sprite(key);
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.clip();
    ctx.translate(x, y);
    // visualise roll as a 2D spin of the face about the perpendicular axis
    ctx.rotate(ang * axisSpinSign(axx, axy));
    ctx.drawImage(img, -r, -r, r * 2, r * 2);
    ctx.restore();
    // glossy highlight on top (fixed; the light source does not roll)
    drawGloss(ctx, x, y, r);
    return;
  }

  const grp = id === 0 ? "cue" : id === 8 ? "eight" : id < 8 ? "solid" : "stripe";
  const fill = id === 0 ? "#f5f0e6" : BALL_COLORS[id] || "#ccc";

  // body
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  if (grp === "stripe") {
    // white ball with a coloured equatorial band; the band rolls with the ball
    ctx.fillStyle = "#f5f0e6";
    ctx.fill();
    ctx.save();
    ctx.clip();
    ctx.translate(x, y);
    ctx.rotate(ang * axisSpinSign(axx, axy));
    ctx.fillStyle = fill;
    ctx.fillRect(-r, -r * 0.5, r * 2, r); // central band, now rotating
    ctx.restore();
  } else {
    ctx.fillStyle = fill;
    ctx.fill();
  }

  // number disc + plain digit — rotate the disc with the body so it spins.
  if (id !== 0 && r > 6) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.clip();
    ctx.translate(x, y);
    ctx.rotate(ang * axisSpinSign(axx, axy));
    const dr = r * 0.52;
    ctx.beginPath();
    ctx.arc(0, 0, dr, 0, Math.PI * 2);
    ctx.fillStyle = "#fbfbf7";
    ctx.fill();
    ctx.fillStyle = "#111";
    ctx.font = `${Math.round(dr * 1.25)}px ui-sans-serif, system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(id), 0, r * 0.04);
    ctx.restore();
  }

  // glossy highlight (fixed light) — drawn last so numbers stay readable
  drawGloss(ctx, x, y, r);

  // rim
  ctx.lineWidth = Math.max(1, r * 0.06);
  ctx.strokeStyle = "rgba(0,0,0,0.25)";
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.stroke();
}

function drawGloss(ctx, x, y, r) {
  const hl = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
  hl.addColorStop(0, "rgba(255,255,255,0.55)");
  hl.addColorStop(0.5, "rgba(255,255,255,0.05)");
  hl.addColorStop(1, "rgba(0,0,0,0.18)");
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = hl;
  ctx.fill();
}

/** A stable sign so the 2D face-spin direction tracks the travel direction. */
function axisSpinSign(axx, axy) {
  // axis = (axx, axy) perpendicular to travel. Use its sign to flip spin direction
  // so the ball appears to roll forward rather than backward.
  return (axx + axy) >= 0 ? 1 : -1;
}

// ---------------------------------------------------------------------------
// coord transforms
// ---------------------------------------------------------------------------
let _xf = { ox: 0, oy: 0, s: 1 };
function tableTransform(cw, ch) {
  const margin = 30;
  const sx = (cw - margin * 2) / TBL.w;
  const sy = (ch - margin * 2) / TBL.h;
  const s = Math.min(sx, sy);
  const ox = (cw - TBL.w * s) / 2;
  const oy = (ch - TBL.h * s) / 2;
  _xf = { ox, oy, s };
  return _xf;
}
function tableScale() {
  return _xf.s;
}

/** Convert a canvas pointer event to TABLE coordinates (or null if off-table). */
function canvasToTable(e) {
  const rect = els.canvas.getBoundingClientRect();
  const px = (e.clientX - rect.left) * (els.canvas.width / rect.width);
  const py = (e.clientY - rect.top) * (els.canvas.height / rect.height);
  const { ox, oy, s } = _xf;
  return { x: (px - ox) / s, y: (py - oy) / s };
}

/** Clamp a desired cue spot to a legal placement (inside the cushion, no overlap). */
function clampCueSpot(p) {
  const cush = TBL.cush || { left: TBL.rail, top: TBL.rail, right: TBL.w - TBL.rail, bottom: TBL.h - TBL.rail };
  const r = TBL.ballR;
  let x = clamp(p.x, cush.left + r, cush.right - r);
  let y = clamp(p.y, cush.top + r, cush.bottom - r);
  // nudge off any overlapping ball (deterministic small push away)
  const balls = (lastView && lastView.balls) || [];
  for (let iter = 0; iter < 8; iter++) {
    let moved = false;
    for (const b of balls) {
      if (b.potted || b.id === 0) continue;
      const dx = x - b.x;
      const dy = y - b.y;
      const d = Math.hypot(dx, dy);
      const min = r * 2 + 0.5;
      if (d < min) {
        const nx = d > 0 ? dx / d : 1;
        const ny = d > 0 ? dy / d : 0;
        x = b.x + nx * min;
        y = b.y + ny * min;
        x = clamp(x, cush.left + r, cush.right - r);
        y = clamp(y, cush.top + r, cush.bottom - r);
        moved = true;
      }
    }
    if (!moved) break;
  }
  return { x, y };
}

// ---------------------------------------------------------------------------
// small helpers
// ---------------------------------------------------------------------------
function cueBall() {
  if (!lastView) return null;
  return (lastView.balls || []).find((b) => b.id === 0) || null;
}
function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n));
}
function clamp01(n) {
  return Math.max(0, Math.min(1, n || 0));
}
function round(n) {
  return Math.round(n * 1000) / 1000;
}
function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function flashHint(t) {
  if (!els) return;
  els.hint.textContent = t;
  els.hint.classList.add("flash");
  clearTimeout(els.hint._t);
  els.hint._t = setTimeout(() => els.hint.classList.remove("flash"), 1200);
}
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Keep the canvas backing store matched to its CSS box (crisp on resize). */
function fit() {
  if (!els) return;
  const stage = els.stage;
  const w = stage.clientWidth || 880;
  const h = Math.max(360, Math.round(w * (TBL.h / TBL.w)) + 40);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = Math.round(w * dpr);
  const H = Math.round(h * dpr);
  if (els.canvas.width !== W || els.canvas.height !== H) {
    els.canvas.width = W;
    els.canvas.height = H;
    els.canvas.style.height = h + "px";
    if (!anim) draw();
  }
}
window.addEventListener("resize", () => { if (els) fit(); });
// when a backgrounded tab returns to the foreground, repaint the latest resting state
// (RAF was paused while hidden; the animGuard already settled anim, so just redraw).
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && els && !anim && lastView) draw();
});

// ---------------------------------------------------------------------------
// styles (scoped under .game-billiards, injected once)
// ---------------------------------------------------------------------------
function injectStyleOnce() {
  if (document.getElementById("bil-style")) return;
  const st = document.createElement("style");
  st.id = "bil-style";
  st.textContent = `
.bil-wrap{display:flex;flex-direction:column;gap:10px;align-items:stretch;width:100%;max-width:980px;margin:0 auto;color:#ede7d8;font-family:ui-sans-serif,system-ui,sans-serif}
.bil-hud{display:flex;justify-content:space-between;align-items:center;font-weight:800;letter-spacing:.04em}
.bil-turn{font-size:20px;padding:4px 12px;border-radius:10px;background:rgba(0,0,0,.25)}
.bil-turn.is-you{background:linear-gradient(180deg,#caa14a,#9c7a25);color:#1a1208;box-shadow:0 0 0 1px rgba(255,255,255,.2)}
.bil-pot{font-size:18px;color:#f1d27a}
.bil-groups{display:flex;gap:10px;justify-content:space-between}
.bil-group{flex:1;display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 12px;border-radius:10px;background:rgba(0,0,0,.22);font-size:14px}
.bil-grp-name{font-weight:700;opacity:.9}
.bil-grp-tag{font-weight:800;letter-spacing:.05em;padding:2px 8px;border-radius:8px;font-size:12px}
.bil-grp-tag.solid{background:#e2402b;color:#fff}
.bil-grp-tag.stripe{background:#f6c500;color:#1a1208}
.bil-grp-tag.open{background:#555;color:#eee}
.bil-stage{position:relative;width:100%}
.bil-canvas{display:block;width:100%;border-radius:12px;touch-action:none;cursor:crosshair;background:#073;box-shadow:0 10px 30px rgba(0,0,0,.45)}
.bil-banner{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);font-size:42px;font-weight:900;letter-spacing:.06em;padding:14px 34px;border-radius:14px;pointer-events:none;text-shadow:0 3px 8px rgba(0,0,0,.6)}
.bil-banner.win{background:linear-gradient(180deg,#2fae5e,#137a3a);color:#fff}
.bil-banner.lose{background:linear-gradient(180deg,#b23a3a,#7a1f1f);color:#fff}
.bil-banner.foul{font-size:26px;background:linear-gradient(180deg,#c9962f,#8a6312);color:#1a1208}
.bil-controls{display:flex;align-items:center;gap:18px;flex-wrap:wrap;opacity:.5;pointer-events:none;transition:opacity .15s}
.bil-controls.active{opacity:1;pointer-events:auto}
.bil-spin-wrap{display:flex;align-items:center;gap:8px}
.bil-spinpad{width:84px;height:84px;border-radius:50%;cursor:pointer;touch-action:none;background:radial-gradient(circle at 35% 30%,#1d1d1d,#0c0c0c);box-shadow:inset 0 0 0 2px rgba(255,255,255,.06),0 3px 10px rgba(0,0,0,.4)}
.bil-spin-col{display:flex;flex-direction:column;gap:4px;align-items:flex-start}
.bil-spin-label{font-size:11px;font-weight:800;letter-spacing:.08em;opacity:.85}
.bil-spin-reset{padding:3px 9px;font-size:11px;font-weight:700;border:0;border-radius:7px;cursor:pointer;color:#1a1208;background:rgba(241,210,122,.85)}
.bil-power-wrap{display:flex;align-items:center;gap:8px}
.bil-power-label{font-size:12px;font-weight:800;letter-spacing:.08em;opacity:.85}
.bil-power-meter{position:relative;width:160px;height:14px;border-radius:8px;overflow:hidden;background:rgba(0,0,0,.4);box-shadow:inset 0 0 0 1px rgba(255,255,255,.08)}
.bil-power-fill{position:absolute;left:0;top:0;bottom:0;width:0;border-radius:8px;background:linear-gradient(90deg,#5fd07e,#f0c75a,#e2402b);transition:width .04s linear}
.bil-power-val{font-size:13px;font-weight:800;min-width:40px;color:#f1d27a}
.bil-shoot{margin-left:auto;padding:10px 26px;font-size:16px;font-weight:900;letter-spacing:.05em;border:0;border-radius:10px;cursor:pointer;color:#1a1208;background:linear-gradient(180deg,#f0c75a,#c79a2e)}
.bil-shoot:disabled{filter:grayscale(.7) brightness(.8);cursor:default}
.bil-resign{padding:8px 16px;font-size:13px;font-weight:700;border:0;border-radius:9px;cursor:pointer;color:#eee;background:rgba(0,0,0,.3)}
.bil-hint{min-height:18px;font-size:13px;opacity:.8;text-align:center}
.bil-hint.flash{color:#f1d27a;opacity:1;font-weight:700}
`;
  document.head.appendChild(st);
}

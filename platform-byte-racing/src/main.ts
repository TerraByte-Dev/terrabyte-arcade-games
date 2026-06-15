/**
 * Platform Byte Racing — STEP 3 time-attack sandbox (dev client).
 *
 * Runs the pure, deterministic sim (src/sim) locally at a fixed 60 Hz and
 * renders it digital-glitch-neon so the moveset can be *felt*: run / jump /
 * charged super-jump / FLOW / slide / wall-jump / dash, Acceleration-as-friction,
 * finish + checkpoint-respawn.
 *
 * STEP 3 adds the loop: finish the track, beat the medal target times, and race
 * your own personal-best GHOST — a recorded input stream replayed byte-for-byte
 * (the sim is deterministic, so a ghost is exact and tiny). PBs persist in
 * localStorage. Live stat sliders make the build tweakable; changing one starts
 * a fresh run so each recording has a single, deterministic build.
 *
 * Solo-only for now — networked racing is STEP 6. Pattern A pause: freeze on
 * `arcade:home-open`, resume on `arcade:home-close`.
 */

import "./styles.css";
import {
  makeFeelGarden,
  makeGauntletDemo,
  parseAscii,
  TRACKS,
  getTrack,
  createSim,
  stepSim,
  defaultStats,
  deriveMovement,
  hazardClock,
  crusherHeadDepth,
  Tile,
  TILE,
  DT,
  BODY_W,
  BODY_H,
  FLOW_ACTIVATE_MIN,
  type InputState,
  type SimState,
  type Stats,
  type SimEventType,
  type Level
} from "./sim";
import { medalFor, MEDAL_META, loadPB, savePB, packInput, unpackInput, type GhostRecord } from "./ghost";
import { LevelEditor } from "./editor";
import { NetClient, type PeerState } from "./net";
import { Home, type SoloTrack, type MineRec, type FriendRec } from "./home";
import { mapKey } from "./mapkey";
import {
  resolveIdentity,
  resolveName,
  fetchAccount,
  saveAccount,
  recordBest,
  recordPlay,
  deriveRank,
  awardXp,
  computeRunXp,
  levelProgress,
  emptyAccount,
  hasVerifiedIdentity,
  browserId,
  type PbrAccount
} from "./account";
import { Sprites } from "./sprites";
import { SPRITES } from "./sprite-manifest";
import { PLAYER_COLORS, LOOK_COLORS, FLAG_GROUND, FLAG_SLIDE, FLAG_CHARGE, FLAG_DASH, FLAG_FLOW } from "../shared/protocol";

// Drop-in sprite cache. With no PNGs in art/sprites/ every has(key) is false and
// the procedural neon draws below run unchanged; dropping a PNG in upgrades just
// that element (see src/sprites.ts + art/SPRITE-SPEC.md). Tile keys for the loop.
const sprites = new Sprites(SPRITES);
const TILE_SPRITE: Record<number, string> = {
  [Tile.Solid]: "tile-solid",
  [Tile.Ice]: "tile-ice",
  [Tile.Pad]: "tile-pad",
  [Tile.Spike]: "tile-spike"
};

const C = {
  bg: "#05060d",
  cyan: "#1fe0ff",
  magenta: "#ff2bd6",
  ink: "#cfe9ff",
  green: "#40ffa6",
  gold: "#ffd23b"
};

// ---------------------------------------------------------------- canvas
const canvas = document.getElementById("game") as HTMLCanvasElement;
const ctx = canvas.getContext("2d")!;
let cssW = 0;
let cssH = 0;
let dpr = 1;
function resize(): void {
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  cssW = window.innerWidth;
  cssH = window.innerHeight;
  canvas.width = Math.floor(cssW * dpr);
  canvas.height = Math.floor(cssH * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener("resize", resize);
resize();

// ---------------------------------------------------------------- sim + ghost state
let level: Level = makeFeelGarden();
const stats: Stats = defaultStats();
let sim: SimState = createSim(level, stats);

let recording: number[] = []; // packed input per live tick
let pb: GhostRecord | null = null;
let ghostSim: SimState | null = null;
let ghostInputs: number[] = [];
let finishHandled = false;
let ghostPrevX = 0;
let ghostPrevY = 0;

// ---- multiplayer race state ----
let netRace = false; // is the current race a networked one?
let countdown = 0; // pre-race 3-2-1 seconds remaining (freezes the sim)
let goFlash = 0; // brief "GO!" flash after the countdown
let sentFinished = false; // we've told the server our finish tick
let resetCount = 0; // player-initiated resets this match (latch for platform-reset-100)

// ---- end-of-run state (#10/#11) ----
let postRun = false; // you finished → frozen + spectating (WASD free-cam), review overlay up
let pendingReplay: string | null = null; // a roomId to auto re-join+ready (Play Again)
const SPECTATE_PAN = 760; // free-cam pan speed (px/s) while spectating
interface RunSummary {
  mapName: string;
  mapKey: string;
  time: number;
  medal: ReturnType<typeof medalFor>;
  isPB: boolean;
  prevTime: number | null;
  place: number;
  racers: number;
  xpGain: number;
  xpBefore: number;
}
let lastRun: RunSummary | null = null;

function resetRun(): void {
  sim = createSim(level, { ...stats });
  recording = [];
  finishHandled = false;
  postRun = false;
  if (!netRace) {
    // solo: race your personal-best ghost. No ghost in a live multiplayer race.
    pb = loadPB(level.name);
    if (pb) {
      ghostSim = createSim(level, { ...pb.stats });
      ghostInputs = pb.inputs;
      ghostPrevX = ghostSim.player.x;
      ghostPrevY = ghostSim.player.y;
    } else {
      ghostSim = null;
      ghostInputs = [];
    }
  } else {
    pb = null;
    ghostSim = null;
    ghostInputs = [];
  }
  trail.length = 0;
  vfx.flash = 0;
  vfx.shake = 0;
  hideFinish();
  refreshTimes();
}

// ---------------------------------------------------------------- input
const held = new Set<string>();
let mMenuOpen = false; // the in-game M menu (DOM + openMMenu/closeMMenu defined below)
const GAME_CODES = new Set([
  "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Space",
  "KeyA", "KeyD", "KeyW", "KeyS", "ShiftLeft", "ShiftRight", "KeyJ", "KeyL", "Period"
]);
window.addEventListener("keydown", (e) => {
  // M = the universal in-game menu (hub + race; never in the editor or while
  // typing a name). Esc stays the Wii overlay — never bind Esc here.
  if (e.code === "KeyM" && !e.repeat && mode !== "editor" && !(document.activeElement instanceof HTMLInputElement)) {
    if (window.__arcadeHomeOverlay?.isOpen) return; // overlay owns the moment
    if (mMenuOpen) closeMMenu(true);
    else openMMenu();
    e.preventDefault();
    return;
  }
  if (mode !== "race") return; // gameplay keys only during a race
  if (mMenuOpen) return; // menu open → swallow gameplay keys
  if (e.code === "KeyR" && !e.repeat && !netRace) {
    resetRun();
    if (++resetCount >= 100) window.__arcadeHome?.unlockAchievement?.("platform-reset-100");
    return;
  }
  if (GAME_CODES.has(e.code)) {
    held.add(e.code);
    e.preventDefault();
  }
});
window.addEventListener("keyup", (e) => held.delete(e.code));
window.addEventListener("blur", () => held.clear());

function sampleInput(): InputState {
  return {
    left: held.has("ArrowLeft") || held.has("KeyA"),
    right: held.has("ArrowRight") || held.has("KeyD"),
    up: held.has("ArrowUp") || held.has("KeyW") || held.has("Space"),
    down: held.has("ArrowDown") || held.has("KeyS"),
    flow: held.has("ShiftLeft") || held.has("ShiftRight"),
    dash: held.has("KeyJ") || held.has("KeyL") || held.has("Period")
  };
}

// ---------------------------------------------------------------- pause (Pattern A)
let paused = false;
window.addEventListener("arcade:home-open", () => {
  paused = true;
  // the Wii overlay takes over — don't stack our own menu underneath it
  if (mMenuOpen) {
    mMenuOpen = false;
    mMenu.classList.remove("show");
  }
});
window.addEventListener("arcade:home-close", () => {
  paused = false;
  last = performance.now();
  acc = 0;
});

// ---------------------------------------------------------------- VFX
const vfx = { shake: 0, glitch: 0, flash: 0, flashColor: C.magenta };
const trail: { x: number; y: number; a: number }[] = [];

function handleEvents(events: SimEventType[]): void {
  for (const e of events) {
    if (e === "dash") {
      vfx.shake = Math.max(vfx.shake, 7);
      vfx.glitch = 0.5;
    } else if (e === "superjump") {
      vfx.shake = Math.max(vfx.shake, 10);
      vfx.glitch = 0.6;
    } else if (e === "walljump") {
      vfx.shake = Math.max(vfx.shake, 5);
    } else if (e === "doublejump") {
      vfx.shake = Math.max(vfx.shake, 5);
      vfx.glitch = 0.4;
    } else if (e === "pad") {
      vfx.shake = Math.max(vfx.shake, 8);
      vfx.glitch = 0.5;
    } else if (e === "land") {
      vfx.shake = Math.max(vfx.shake, 3);
    } else if (e === "respawn") {
      vfx.flash = 0.7;
      vfx.flashColor = C.magenta;
      vfx.glitch = 0.7;
    } else if (e === "death") {
      // killed by a lethal trap — a harsher, redder hit than a plain fall
      vfx.flash = 0.95;
      vfx.flashColor = "#ff3355";
      vfx.glitch = 1;
      vfx.shake = Math.max(vfx.shake, 14);
    } else if (e === "finish") {
      vfx.flash = 0.85;
      vfx.flashColor = C.green;
    } else if (e === "checkpoint") {
      vfx.flash = 0.3;
      vfx.flashColor = C.green;
    }
  }
}

// ---------------------------------------------------------------- camera
// A deadzone "focus box" (feedback): the camera only scrolls when the player
// pushes PAST the box edges, so small / vertical moves inside a slice don't jolt
// it; it then eases toward the target (lags behind = smooth). No velocity
// look-ahead — that direct lurch toward where you're heading was the chaos.
const CAM_DEADZONE_X = 0.15; // half-width of the no-scroll box (fraction of screen)
const CAM_DEADZONE_Y = 0.2; // half-height (a tall band → a vertical slice doesn't pan)
const CAM_SMOOTH = 0.14; // ease toward the target each frame (lower = more lag/smoothing)
// Off-map breathing room (#12): let the camera overscroll past the map edges so a
// map's start/finish (and edge content) never sit jammed in a screen corner under
// the HUD — there's always clear off-map space around the playfield.
const CAM_PAD = 130;
let camX = 0;
let camY = 0;
let levelW = level.cols * TILE;
let levelH = level.rows * TILE;
function clampCam(): void {
  camX = levelW <= cssW ? (levelW - cssW) / 2 : Math.max(-CAM_PAD, Math.min(camX, levelW - cssW + CAM_PAD));
  camY = levelH <= cssH ? (levelH - cssH) / 2 : Math.max(-CAM_PAD, Math.min(camY, levelH - cssH + CAM_PAD));
}

// ---------------------------------------------------------------- HUD
function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, html?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html != null) e.innerHTML = html;
  return e;
}
const hud = document.getElementById("hud")!;

// ---- stat allocation (PR2 pool) ----
const POINTS_TOTAL = 215; // total allocatable points
// Per-stat caps. Jump is capped below 100 because the moveset already has many
// jump variations (double jump, charged super-jump, wall-jump, dash) — a full
// Jump stat on top would be overpowered.
const STAT_MAX: Record<keyof Stats, number> = { speed: 100, accel: 100, jump: 80 };
const STAT_LABELS: [keyof Stats, string][] = [
  ["speed", "SPD"],
  ["accel", "ACC"],
  ["jump", "JMP"]
];

const statRefreshers: (() => void)[] = [];
function refreshAllStats(): void {
  for (const r of statRefreshers) r();
}
function onStatsChanged(): void {
  refreshAllStats();
  if (mode === "race" && !netRace) resetRun(); // solo: a fresh, single-build run
}

/** A self-contained stat-allocation control bound to the shared `stats` object,
 * enforcing the 215-point pool + per-stat caps. Used by the build panel AND the
 * lobby (both stay in sync via statRefreshers). */
function makeStatSliders(): { wrap: HTMLElement; refresh: () => void } {
  const wrap = el("div", "stat-block");
  const ctl: { key: keyof Stats; range: HTMLInputElement; out: HTMLOutputElement }[] = [];
  const remEl = el("div", "pts-remaining");
  const used = () => stats.speed + stats.accel + stats.jump;
  function refresh(): void {
    for (const c of ctl) {
      c.range.value = String(stats[c.key]);
      c.range.style.setProperty("--fill", (stats[c.key] / STAT_MAX[c.key]) * 100 + "%");
      c.out.textContent = String(stats[c.key]);
    }
    const rem = POINTS_TOTAL - used();
    remEl.innerHTML = `Points Remaining: <b>${rem}</b>`;
    remEl.classList.toggle("none", rem <= 0);
  }
  for (const [key, label] of STAT_LABELS) {
    const row = el("div", "stat");
    const lab = el("label", undefined, label);
    const range = el("input");
    range.type = "range";
    range.min = "0";
    range.max = String(STAT_MAX[key]);
    range.value = String(stats[key]);
    const out = el("output", undefined, String(stats[key]));
    range.addEventListener("input", () => {
      let v = Number(range.value);
      const others = used() - stats[key];
      const maxAllowed = Math.min(STAT_MAX[key], POINTS_TOTAL - others); // clamp to the pool
      if (v > maxAllowed) v = maxAllowed;
      stats[key] = v;
      onStatsChanged();
    });
    ctl.push({ key, range, out });
    row.append(lab, range, out);
    wrap.append(row);
  }
  wrap.append(remEl);
  statRefreshers.push(refresh);
  refresh();
  return { wrap, refresh };
}

// build panel
const build = el("div", "panel");
build.id = "build";
build.innerHTML = `<h2>Build</h2>`;
build.append(makeStatSliders().wrap);
const foot = el("div", "build-foot");
const resetBtn = el("button", "btn", "Reset run ⟲");
resetBtn.addEventListener("click", () => { resetRun(); if (++resetCount >= 100) window.__arcadeHome?.unlockAchievement?.("platform-reset-100"); });
foot.append(resetBtn);
build.append(foot);
const trackRow = el("div", "build-foot");
const trackLab = el("span", undefined, "TRACK");
trackLab.style.opacity = "0.6";
const trackSel = document.createElement("select");
trackSel.className = "track-sel";
for (const t of TRACKS) {
  const o = document.createElement("option");
  o.value = t.id;
  o.textContent = t.name;
  trackSel.append(o);
}
const gauntletOpt = document.createElement("option");
gauntletOpt.value = "__gauntlet";
gauntletOpt.textContent = "⚠ Gauntlet Demo";
trackSel.append(gauntletOpt);
trackSel.addEventListener("change", () =>
  startRace(trackSel.value === "__gauntlet" ? makeGauntletDemo() : getTrack(trackSel.value))
);
trackRow.append(trackLab, trackSel);
build.append(trackRow);

// One way back to the hub (M opens the in-race menu; this is the on-screen twin).
const menuRow = el("div", "build-foot");
const menuBtn = el("button", "btn primary", "≡ Hub");
menuBtn.style.width = "100%";
menuBtn.addEventListener("click", () => openHome());
menuRow.append(menuBtn);
build.append(menuRow);
hud.append(build);

// telemetry panel
const tel = el("div", "panel");
tel.id = "telemetry";
tel.innerHTML = `<h2>Telemetry</h2>
  <div><span class="bigspeed" id="spd">0</span> <span class="unit">px/s</span></div>
  <div class="unit" id="tps">0.0 tiles/s</div>
  <div class="meter" id="flowmeter"><div class="lab"><span>FLOW</span><span id="flowpct">0%</span></div><div class="bar flow"><i id="flowbar"></i><b class="gate" style="left:${FLOW_ACTIVATE_MIN * 100}%"></b></div></div>
  <div class="meter"><div class="lab"><span>CHARGE</span><span id="chgpct">0%</span></div><div class="bar charge"><i id="chgbar"></i></div></div>
  <div class="tags" id="tags"></div>`;
hud.append(tel);
const spdEl = tel.querySelector("#spd") as HTMLElement;
const tpsEl = tel.querySelector("#tps") as HTMLElement;
const flowBar = tel.querySelector("#flowbar") as HTMLElement;
const flowPct = tel.querySelector("#flowpct") as HTMLElement;
const flowMeter = tel.querySelector("#flowmeter") as HTMLElement;
const chgBar = tel.querySelector("#chgbar") as HTMLElement;
const chgPct = tel.querySelector("#chgpct") as HTMLElement;
const tagsEl = tel.querySelector("#tags") as HTMLElement;

// times / medals panel
const times = el("div", "panel");
times.id = "times";
hud.append(times);
function refreshTimes(): void {
  const m = level.medals;
  const pbStr = pb ? `${(pb.finishTick / 60).toFixed(2)}s` : "—";
  const medalRow = (k: "author" | "gold" | "silver", t: number) => {
    const mm = MEDAL_META[k];
    return `<div class="medal-row"><span class="name"><i class="dot" style="background:${mm.color};color:${mm.color}"></i>${mm.label}</span><span>${t.toFixed(2)}</span></div>`;
  };
  times.innerHTML =
    `<h2>Target Times</h2>` +
    medalRow("author", m.author) +
    medalRow("gold", m.gold) +
    medalRow("silver", m.silver) +
    `<div class="medal-row pb"><span class="name">YOUR PB</span><span>${pbStr}</span></div>`;
}

// timer + ghost delta
const timer = el("div", "panel");
timer.id = "timer";
timer.innerHTML = `<div class="t" id="time">0.00</div>`;
hud.append(timer);
const timeEl = timer.querySelector("#time") as HTMLElement;
const ghostDelta = el("div");
ghostDelta.id = "ghostdelta";
hud.append(ghostDelta);

// end-of-run review overlay (#10/#11) — built in showRunReview() near onFinish
const review = el("div", "panel");
review.id = "runreview";
hud.append(review);
function hideFinish(): void {
  review.classList.remove("show");
}

// legend
const legend = el("div", "panel");
legend.id = "legend";
legend.innerHTML = `
  <span><kbd>← →</kbd>run</span>
  <span><kbd>↑</kbd>jump ×2</span>
  <span><kbd>↓</kbd>charge · slide</span>
  <span><kbd>Shift</kbd>FLOW</span>
  <span><kbd>J</kbd>dash</span>
  <span><kbd>R</kbd>reset</span>
  <span><kbd>M</kbd>menu</span>`;
hud.append(legend);
let legendFade = 10;

// ---- the universal in-game menu (M / Options). Esc is STRICTLY the Wii overlay;
// M is ours and works everywhere (hub + race). Content is context-aware. ----
const mMenu = el("div", "panel");
mMenu.id = "mmenu";
const mmTitle = el("div", "mm-title", "MENU");
const mmBody = el("div", "mm-body");
const mmHint = el("div", "mm-hint", "M closes · Esc = Wii menu");
mMenu.append(mmTitle, mmBody, mmHint);
hud.append(mMenu);
function mmButton(label: string, cls: string, fn: () => void, disabled = false): HTMLButtonElement {
  const b = el("button", `btn ${cls} mm-btn`, label);
  b.disabled = disabled;
  b.addEventListener("click", fn);
  return b;
}
function buildMMenu(): void {
  mmBody.innerHTML = "";
  if (mode === "race" && postRun) {
    mmTitle.textContent = "MENU";
    mmBody.append(
      mmButton("▶ Play Again", "primary", () => { closeMMenu(false); playAgain(); }),
      mmButton("👁 Spectate", "", () => { closeMMenu(false); spectate(); }),
      mmButton("≡ Return to Hub", "", () => { closeMMenu(false); returnToHub(); })
    );
  } else if (mode === "race") {
    mmTitle.textContent = "❚❚ PAUSED";
    mmBody.append(
      mmButton("▶ Resume", "primary", () => closeMMenu(true)),
      mmButton("⟲ Restart run", "", () => { closeMMenu(true); resetRun(); }, netRace),
      mmButton("≡ Back to Hub", "", () => { closeMMenu(false); openHome(); })
    );
  } else {
    mmTitle.textContent = "MENU";
    const help = el("div", "mm-help",
      `<div><kbd>← →</kbd> run</div><div><kbd>↑</kbd> jump ×2</div>` +
      `<div><kbd>↓</kbd> charge · slide</div><div><kbd>Shift</kbd> FLOW</div>` +
      `<div><kbd>J</kbd> dash</div><div><kbd>R</kbd> restart run</div>` +
      `<div><kbd>M</kbd> this menu</div><div><kbd>Esc</kbd> Wii menu</div>`);
    mmBody.append(help, mmButton("✕ Close", "primary", () => closeMMenu(true)));
  }
}
function openMMenu(): void {
  if (mMenuOpen || mode === "editor") return;
  mMenuOpen = true;
  if (mode === "race") paused = true;
  buildMMenu();
  mMenu.classList.add("show");
}
function closeMMenu(resume: boolean): void {
  if (!mMenuOpen) return;
  mMenuOpen = false;
  mMenu.classList.remove("show");
  if (resume && mode === "race") {
    paused = false;
    last = performance.now();
    acc = 0;
  }
}
/** Mirror the M-menu actions into the Esc/Wii overlay (four-ponq "does both"). */
function registerRaceMenu(): void {
  window.__arcadeHome?.registerGameMenu?.({
    items: [
      { id: "pbr-restart", label: "Restart run", closeOnSelect: true, disabled: () => netRace, onSelect: () => { if (!netRace) resetRun(); } },
      { id: "pbr-hub", label: "Back to Hub", closeOnSelect: true, onSelect: () => openHome() }
    ]
  });
}

refreshTimes();

// boot into the hub menu (feedback #4 — don't auto-launch a level)
// (deferred to the end so `menu` + openMenu are defined; see the openMenu() call there)

// ---------------------------------------------------------------- mp HUD: racers + results
const mpRacers = el("div", "panel");
mpRacers.id = "mp-racers";
mpRacers.innerHTML = `<h2>Racers</h2><div id="mp-racer-list"></div>`;
hud.append(mpRacers);
const mpRacerList = mpRacers.querySelector("#mp-racer-list") as HTMLElement;

const mpResults = el("div", "panel");
mpResults.id = "mp-results";
hud.append(mpResults);
// The shared race ended (server standings). The end-of-run REVIEW (shown on YOUR
// finish) is the surface now — just refresh it so placement/standings finalize.
function showResults(_standings: { slot: number; name: string; color: string; finishTick: number }[]): void {
  if (postRun) showRunReview();
}
function hideMpResults(): void {
  mpResults.classList.remove("show");
}
let lastPushedRoster = "";
function pushArcadeRoster(players: { slot: number; name: string }[]): void {
  const roster = players.map((p) => ({
    slot: p.slot,
    name: p.name,
    you: p.slot === net.slot,
    connected: true
  }));
  const json = JSON.stringify(roster);
  if (json === lastPushedRoster) return; // debounce — onNetChange runs on every roster tick
  lastPushedRoster = json;
  window.__arcadeHome?.setPlayers?.(roster);
}
function clearArcadeRoster(): void {
  if (lastPushedRoster === "") return;
  lastPushedRoster = "";
  window.__arcadeHome?.clearPlayers?.();
}
function updateMpRacers(): void {
  if (!netRace) {
    mpRacers.classList.remove("show");
    return;
  }
  mpRacers.classList.add("show");
  const players = net.myRoom()?.players ?? [];
  pushArcadeRoster(players);
  const ranked = [...players].filter((p) => p.finished).sort((a, b) => a.finishTick - b.finishTick);
  let html = "";
  for (const p of players) {
    const me = p.slot === net.slot ? " me" : "";
    let st: string;
    if (p.finished) {
      const rank = ranked.findIndex((r) => r.slot === p.slot) + 1;
      st = `<span class="rank">P${rank}</span> ${(p.finishTick / 60).toFixed(2)}s`;
    } else {
      st = `<span class="running">racing…</span>`;
    }
    html += `<div class="mp-racer${me}"><span class="who"><i class="dot" style="background:${p.color};color:${p.color}"></i>${escapeHtmlMain(p.name)}</span><span class="pstate">${st}</span></div>`;
  }
  mpRacerList.innerHTML = html;
}

// ---------------------------------------------------------------- mode + editor + net
// The game BOOTS into the unified hub (feedback #4/#7) — no auto-launch.
let mode: "home" | "race" | "editor" = "home";
let raceLevel: Level = level; // the SOLO race to return to when leaving editor

function lsGet(key: string, fallback: string): string {
  try {
    return localStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
}
function lsSet(key: string, v: string): void {
  try {
    localStorage.setItem(key, v);
  } catch {
    /* ignore */
  }
}
let myName = lsGet("pbr:name", "");
let myColor = lsGet("pbr:color", LOOK_COLORS[0]);

const net = new NetClient({
  name: myName,
  color: myColor,
  onChange: () => onNetChange(),
  onStart: (info) => startNetRace(info),
  onResults: (st) => showResults(st),
  allMyBests: () => allMyBests(),
  hubData: () => ({ pid: browserId(), maps: myHubMaps(), plays: account.plays ?? {} })
});

/** The player's saved editor maps, for the shared hub catalog (built-ins are
 *  server-seeded; only my own maps are gossiped). */
function myHubMaps(): { name: string; ascii: string[] }[] {
  const out: { name: string; ascii: string[] }[] = [];
  try {
    const saved = JSON.parse(localStorage.getItem("pbr:maps") || "{}");
    for (const k of Object.keys(saved)) {
      const m = saved[k];
      if (m && Array.isArray(m.ascii)) out.push({ name: m.name || k, ascii: m.ascii });
    }
  } catch {
    /* ignore */
  }
  return out;
}
// tiny debug surface (peer state lives on the canvas, not the DOM) — handy for
// diagnosing a desync from the console, and for the 2-client smoke test.
(window as unknown as { __pbrNet: NetClient }).__pbrNet = net;

const editor = new LevelEditor(canvas, ctx, hud, {
  onPlaytest: (lvl) => startRace(lvl),
  onExit: () => openHome()
});

// the front menu / hub — the game's first screen (feedback #4)
function asciiHasHazard(ascii: string[]): boolean {
  return ascii.some((line) => /[x*!T]/.test(line));
}
function listSolo(): SoloTrack[] {
  const out: SoloTrack[] = TRACKS.map((t) => ({ name: t.name, gauntlet: false, author: "Terrabyte", make: t.make }));
  out.push({ name: "⚠ Gauntlet Demo", gauntlet: true, author: "Terrabyte", make: () => makeGauntletDemo() });
  try {
    const saved = JSON.parse(localStorage.getItem("pbr:maps") || "{}");
    for (const k of Object.keys(saved)) {
      const m = saved[k];
      if (m && Array.isArray(m.ascii)) {
        const nm = m.name || k;
        const author = typeof m.author === "string" && m.author ? m.author : myName || "you";
        out.push({ name: nm, gauntlet: asciiHasHazard(m.ascii), author, make: () => parseAscii(nm, m.ascii) });
      }
    }
  } catch {
    /* ignore */
  }
  return out;
}
const homeStats = makeStatSliders(); // the single shared 215-pt build control on the hub
const home = new Home(
  hud,
  net,
  {
    onEditor: () => openEditor(),
    onOptions: () => openMMenu(), // our own in-game menu (M) — Esc is strictly the Wii overlay
    onLook: (n, c) => {
      myName = n;
      myColor = c;
      lsSet("pbr:name", n);
      lsSet("pbr:color", c);
      net.setLook(n, c);
    },
    listSolo,
    getMine,
    getFriends,
    getProgress,
    statsEl: homeStats.wrap
  },
  { name: myName, color: myColor }
);

// ---- map-card data sources. E = durable per-user store + rank; F = live friends
// board (read from net). Function decls (hoisted) so Home/NetClient can hold them. ----
let account: PbrAccount = emptyAccount();
function getMine(key: string): MineRec | null {
  const b = account.bests[key];
  return b ? { time: b.time, medal: b.medal, stats: b.stats } : null;
}
function getFriends(key: string): FriendRec[] {
  const rows = net.board[key] ?? [];
  return rows.map((r) => ({
    name: r.name,
    color: r.color,
    time: r.time,
    stats: r.stats,
    you: r.name === myName && r.color === myColor
  }));
}
function getProgress(): { level: number; into: number; need: number; max: boolean } {
  return levelProgress(account.xp ?? 0);
}
/** Every durable best, as gossip items for the live friends board. */
function allMyBests(): { mapKey: string; time: number; stats: Stats }[] {
  return Object.entries(account.bests).map(([k, b]) => ({ mapKey: k, time: b.time, stats: b.stats }));
}

function openHome(): void {
  editor.close();
  closeMMenu(false);
  postRun = false;
  netRace = false;
  mode = "home";
  hideFinish();
  hideMpResults();
  updateMpRacers();
  clearArcadeRoster();
  document.body.classList.remove("netracing");
  window.__arcadeHome?.clearGameMenu?.(); // drop the in-race Esc-overlay items on the hub
  net.connect(); // keep the socket open on the hub (live grid + friends board)
  net.sendHubData({ pid: browserId(), maps: myHubMaps() }); // surface any newly-saved editor map
  home.show();
}

function onNetChange(): void {
  if (mode === "home") home.refresh();
  updateMpRacers();
  if (postRun) showRunReview(); // refresh placement/standings as peers finish
  // A non-finisher whose race ended (no DNF, #13) → back to the hub. A finisher
  // stays in their review/spectate (postRun) and navigates via the buttons.
  if (mode === "race" && netRace && net.phase === "lobby" && !postRun) {
    openHome();
  }
  // Play Again: once the target lineup is back in lobby, auto re-join + ready.
  if (pendingReplay && mode === "home" && !net.youRoom) {
    const room = net.rooms.find((r) => r.id === pendingReplay);
    if (room && room.phase === "lobby") {
      const id = pendingReplay;
      pendingReplay = null;
      net.joinMap(id);
      net.sendReady(true);
    }
  }
}

function openEditor(): void {
  home.hide();
  mode = "editor";
  editor.open();
}

function startNetRace(info: { roomId?: string; mapName: string; ascii: string[]; countdownMs: number }): void {
  const lvl = parseAscii(info.mapName, info.ascii);
  startRace(lvl, { net: true, countdownMs: info.countdownMs });
}

function startRace(lvl: Level, opts: { net?: boolean; countdownMs?: number } = {}): void {
  editor.close();
  paused = false; // never inherit a stale pause (e.g. M-menu "Back to Hub" left it set)
  netRace = !!opts.net;
  mode = "race";
  resetCount = 0;
  level = lvl;
  if (!netRace) raceLevel = lvl;
  levelW = level.cols * TILE;
  levelH = level.rows * TILE;
  resetRun();
  sentFinished = false;
  countdown = netRace ? (opts.countdownMs ?? 0) / 1000 : 0;
  goFlash = 0;
  home.hide();
  closeMMenu(false);
  registerRaceMenu(); // M-menu + Esc-overlay items (Resume / Restart / Hub) for this race
  document.body.classList.toggle("netracing", netRace);
  updateMpRacers();
  prevX = sim.player.x;
  prevY = sim.player.y;
  camX = sim.player.x + sim.player.w / 2 - cssW / 2;
  camY = sim.player.y + sim.player.h / 2 - cssH * 0.5;
  clampCam();
  legendFade = 10;
  legend.style.opacity = "1";
  last = performance.now();
  acc = 0;
}

function escapeHtmlMain(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] || c);
}

// ---------------------------------------------------------------- helpers
function rr(x: number, y: number, w: number, h: number, r: number): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

// ---------------------------------------------------------------- render
function drawWorld(): void {
  const c0 = Math.max(0, Math.floor(camX / TILE));
  const c1 = Math.min(level.cols - 1, Math.floor((camX + cssW) / TILE));
  const r0 = Math.max(0, Math.floor(camY / TILE));
  const r1 = Math.min(level.rows - 1, Math.floor((camY + cssH) / TILE));
  const hz = hazardClock(sim.tick); // live laser/crusher state (matches the sim's lethality)

  for (let row = r0; row <= r1; row++) {
    for (let col = c0; col <= c1; col++) {
      const t = level.tiles[row * level.cols + col];
      if (t === Tile.Empty || t === Tile.Crusher) continue; // crushers drawn in a pass below
      const x = col * TILE - camX;
      const y = row * TILE - camY;
      // drop-in sprite for the static square tiles (else fall through to procedural)
      const skey = TILE_SPRITE[t];
      if (skey && sprites.draw(ctx, skey, x, y, TILE, TILE)) continue;
      if (t === Tile.Solid) {
        ctx.fillStyle = "#0c1430";
        ctx.fillRect(x, y, TILE, TILE);
        ctx.strokeStyle = "rgba(31,224,255,0.22)";
        ctx.lineWidth = 1;
        ctx.strokeRect(x + 0.5, y + 0.5, TILE - 1, TILE - 1);
        ctx.fillStyle = "rgba(31,224,255,0.5)";
        ctx.fillRect(x, y, TILE, 2);
      } else if (t === Tile.Ice) {
        ctx.fillStyle = "rgba(120,220,255,0.16)";
        ctx.fillRect(x, y, TILE, TILE);
        ctx.fillStyle = "rgba(180,240,255,0.6)";
        ctx.fillRect(x, y, TILE, 2);
      } else if (t === Tile.Pad) {
        ctx.fillStyle = "rgba(255,43,214,0.18)";
        ctx.fillRect(x, y, TILE, TILE);
        ctx.fillStyle = C.magenta;
        ctx.beginPath();
        ctx.moveTo(x + TILE * 0.5, y + TILE * 0.2);
        ctx.lineTo(x + TILE * 0.82, y + TILE * 0.62);
        ctx.lineTo(x + TILE * 0.62, y + TILE * 0.62);
        ctx.lineTo(x + TILE * 0.62, y + TILE * 0.82);
        ctx.lineTo(x + TILE * 0.38, y + TILE * 0.82);
        ctx.lineTo(x + TILE * 0.38, y + TILE * 0.62);
        ctx.lineTo(x + TILE * 0.18, y + TILE * 0.62);
        ctx.closePath();
        ctx.fill();
      } else if (t === Tile.Checkpoint) {
        // ONE cohesive flag across the (usually 2-tall) stack: a continuous pole
        // segment in every cell (tiles seamlessly), a footing plinth on the
        // bottom cell so it visibly stands on the ground, and a single pennant on
        // the top cell. (Drawn per-cell so off-screen culling still works.)
        const active = sim.player.lastCpX === col * TILE + (TILE - sim.player.w) / 2;
        const cc = active ? C.green : C.cyan;
        const isTop = tileAtCell(col, row - 1) !== Tile.Checkpoint;
        const isBottom = tileAtCell(col, row + 1) !== Tile.Checkpoint;
        const poleX = x + 8;
        const poleW = 4;
        ctx.save();
        ctx.shadowColor = cc;
        ctx.shadowBlur = active ? 12 : 6;
        ctx.fillStyle = cc;
        ctx.fillRect(poleX, y, poleW, TILE); // continuous pole (no seam between cells)
        if (isBottom) {
          // a glowing footing so the flag reads as planted, not a floating stick
          ctx.fillRect(x + 4, y + TILE - 4, TILE - 8, 4);
          ctx.fillRect(x + 2, y + TILE - 2, TILE - 4, 2);
        }
        if (isTop) {
          ctx.globalAlpha = 0.92;
          ctx.beginPath();
          ctx.moveTo(poleX + poleW, y + 3);
          ctx.lineTo(x + TILE - 3, y + TILE * 0.26);
          ctx.lineTo(poleX + poleW, y + TILE * 0.49);
          ctx.closePath();
          ctx.fill();
          ctx.globalAlpha = 1;
        }
        ctx.restore();
      } else if (t === Tile.Finish) {
        // a single FINISH BLOCK (checkered) — stack them for a wall (feedback)
        ctx.save();
        ctx.shadowColor = C.green;
        ctx.shadowBlur = 12;
        const n = 4;
        const cell = TILE / n;
        for (let r2 = 0; r2 < n; r2++)
          for (let c2 = 0; c2 < n; c2++) {
            ctx.fillStyle = (r2 + c2) % 2 === 0 ? C.green : "#0a2419";
            ctx.fillRect(x + c2 * cell, y + r2 * cell, cell, cell);
          }
        ctx.restore();
        ctx.strokeStyle = "rgba(64,255,166,0.5)";
        ctx.lineWidth = 1;
        ctx.strokeRect(x + 0.5, y + 0.5, TILE - 1, TILE - 1);
      } else if (t === Tile.Spike) {
        drawSpikes(x, y);
      } else if (t === Tile.Saw) {
        drawSaw(x, y);
      } else if (t === Tile.Laser) {
        drawLaser(col, row, x, y, hz.laser);
      }
    }
  }

  // ---- crushers / Thwomps (a pass so the descending head can span cells) ----
  for (const cr of level.crushers) {
    if (cr.col < c0 - 1 || cr.col > c1 + 1) continue;
    drawCrusher(cr, hz.crusher);
  }
}

const HZ = { spike: "#ff5d7a", saw: "#ff9a3d", laser: "#ff3b3b", steel: "#b9c6e6", steelDark: "#7e8db0" };

function tileAtCell(col: number, row: number): number {
  if (col < 0 || row < 0 || col >= level.cols || row >= level.rows) return Tile.Empty;
  return level.tiles[row * level.cols + col];
}

function drawSpikes(x: number, y: number): void {
  ctx.save();
  ctx.shadowColor = HZ.spike;
  ctx.shadowBlur = 8;
  ctx.fillStyle = HZ.spike;
  const teeth = 3;
  const w = TILE / teeth;
  for (let i = 0; i < teeth; i++) {
    ctx.beginPath();
    ctx.moveTo(x + i * w, y + TILE);
    ctx.lineTo(x + i * w + w / 2, y + TILE * 0.12);
    ctx.lineTo(x + (i + 1) * w, y + TILE);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function drawSaw(x: number, y: number): void {
  const cx = x + TILE / 2;
  const cy = y + TILE / 2;
  const spin = (sim.tick % 24) / 24 * Math.PI; // cosmetic, deterministic spin
  if (sprites.draw(ctx, "tile-saw", x, y, TILE, TILE, { rot: spin })) return; // drop-in
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(spin);
  ctx.shadowColor = HZ.saw;
  ctx.shadowBlur = 10;
  ctx.fillStyle = HZ.saw;
  const teeth = 8;
  ctx.beginPath();
  for (let i = 0; i < teeth * 2; i++) {
    const a = (Math.PI * i) / teeth;
    const rad = i % 2 === 0 ? TILE * 0.48 : TILE * 0.31;
    const px = Math.cos(a) * rad;
    const py = Math.sin(a) * rad;
    i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = "#160d04";
  ctx.beginPath();
  ctx.arc(cx, cy, TILE * 0.1, 0, Math.PI * 2);
  ctx.fill();
}

function drawLaser(col: number, row: number, x: number, y: number, state: number): void {
  // A continuous beam of any length (drag the editor tool to size it). The beam
  // runs along whichever axis its laser neighbours connect on; emitter caps draw
  // only at the run ENDS so a stack reads as ONE beam, not dashed cells.
  const up = tileAtCell(col, row - 1) === Tile.Laser;
  const down = tileAtCell(col, row + 1) === Tile.Laser;
  const left = tileAtCell(col - 1, row) === Tile.Laser;
  const right = tileAtCell(col + 1, row) === Tile.Laser;
  const horizontal = left || right;
  const vertical = up || down || !horizontal; // isolated cell → a vertical node

  // beam core: bright bar when ON, thin pulsing amber when WARN, faint when OFF
  ctx.save();
  let bw: number;
  if (state === 2) {
    ctx.shadowColor = HZ.laser;
    ctx.shadowBlur = 16;
    ctx.fillStyle = HZ.laser;
    bw = TILE * 0.2;
  } else if (state === 1) {
    const pulse = 0.35 + 0.35 * Math.abs((sim.tick % 12) / 12 - 0.5) * 2;
    ctx.globalAlpha = pulse;
    ctx.fillStyle = "#ffb020";
    bw = TILE * 0.1;
  } else {
    ctx.fillStyle = "rgba(255,59,59,0.16)";
    bw = TILE * 0.06;
  }
  const half = bw / 2;
  if (vertical) ctx.fillRect(x + TILE / 2 - half, y, bw, TILE);
  if (horizontal) ctx.fillRect(x, y + TILE / 2 - half, TILE, bw);
  if (state === 2) {
    ctx.fillStyle = "rgba(255,220,220,0.9)";
    if (vertical) ctx.fillRect(x + TILE / 2 - bw * 0.2, y, bw * 0.4, TILE);
    if (horizontal) ctx.fillRect(x, y + TILE / 2 - bw * 0.2, TILE, bw * 0.4);
  }
  ctx.restore();

  // emitter caps only where the run ends (no laser neighbour that direction)
  ctx.fillStyle = "rgba(255,59,59,0.6)";
  const cap = TILE * 0.16;
  if (vertical && !up) ctx.fillRect(x + TILE * 0.18, y - 1, TILE * 0.64, cap);
  if (vertical && !down) ctx.fillRect(x + TILE * 0.18, y + TILE - cap + 1, TILE * 0.64, cap);
  if (horizontal && !left) ctx.fillRect(x - 1, y + TILE * 0.18, cap, TILE * 0.64);
  if (horizontal && !right) ctx.fillRect(x + TILE - cap + 1, y + TILE * 0.18, cap, TILE * 0.64);
}

function drawCrusher(cr: { col: number; topRow: number; depth: number }, state: number): void {
  const x = cr.col * TILE - camX;
  const yTop = cr.topRow * TILE - camY;
  const headDepth = crusherHeadDepth(sim.tick, cr.depth);
  const lethal = state === 2;
  // the shaft the hammer travels (faint rail)
  ctx.fillStyle = "rgba(185,198,230,0.08)";
  ctx.fillRect(x + TILE * 0.18, yTop, TILE * 0.64, (cr.depth + 1) * TILE);
  // warning tint over the threatened cells just before it slams
  if (state === 1) {
    ctx.fillStyle = "rgba(255,176,32,0.14)";
    ctx.fillRect(x, yTop + TILE, TILE, cr.depth * TILE);
  }
  // the descending head
  const headY = yTop + headDepth * TILE;
  ctx.save();
  if (lethal) {
    ctx.shadowColor = "#ff5577";
    ctx.shadowBlur = 14;
  }
  ctx.fillStyle = HZ.steelDark;
  ctx.fillRect(x + TILE * 0.06, headY + TILE * 0.04, TILE * 0.88, TILE * 0.78);
  ctx.fillStyle = lethal ? "#ffd0da" : HZ.steel;
  ctx.fillRect(x + TILE * 0.06, headY + TILE * 0.04, TILE * 0.88, TILE * 0.16);
  // studs on the slam face
  ctx.fillStyle = lethal ? "#ff7088" : "#8b9bc0";
  for (let i = 0; i < 3; i++) ctx.fillRect(x + TILE * (0.2 + i * 0.26), headY + TILE * 0.68, TILE * 0.12, TILE * 0.12);
  ctx.restore();
}

function drawGhost(gx: number, gy: number): void {
  if (!ghostSim) return;
  const p = ghostSim.player;
  const x = gx - camX;
  const y = gy - camY;
  ctx.globalAlpha = 0.3;
  ctx.fillStyle = "#4fb6ff";
  rr(x, y, p.w, p.h, 6);
  ctx.fill();
  ctx.globalAlpha = 0.55;
  ctx.strokeStyle = "#86dbff";
  ctx.lineWidth = 1.5;
  rr(x, y, p.w, p.h, 6);
  ctx.stroke();
  ctx.globalAlpha = 1;
}

/** A live peer (interpolated) — solid coloured body + name tag. */
function drawPeer(st: PeerState, color: string, name: string): void {
  const x = st.x - camX;
  const y = st.y - camY;
  if (x < -80 || x > cssW + 80 || y < -80 || y > cssH + 80) return;
  const w = BODY_W;
  const h = BODY_H;
  ctx.save();
  ctx.globalAlpha = 0.92;
  ctx.shadowColor = color;
  ctx.shadowBlur = 12;
  if (!sprites.draw(ctx, "racer", x, y, w, h, { flipX: st.facing < 0, tint: color, alpha: 0.92 })) {
    ctx.fillStyle = color;
    rr(x, y, w, h, 6);
    ctx.fill();
  }
  ctx.restore();
  ctx.globalAlpha = 1;
  if (!sprites.has("racer")) {
    ctx.fillStyle = "rgba(5,8,18,0.85)";
    const fx = st.facing > 0 ? w * 0.55 : w * 0.2;
    ctx.fillRect(x + fx, y + h * 0.28, w * 0.26, 4);
  }
  ctx.fillStyle = color;
  ctx.font = "700 11px ui-monospace, monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "bottom";
  ctx.fillText(name + (st.finished ? " ✓" : ""), x + w / 2, y - 5);
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
}

/** Dark neon backdrop shown behind the lobby DOM. */
function renderAmbient(): void {
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, cssW, cssH);
  ctx.fillStyle = "rgba(31,224,255,0.05)";
  const pStep = 64;
  for (let gx = 0; gx < cssW; gx += pStep) for (let gy = 0; gy < cssH; gy += pStep) ctx.fillRect(gx, gy, 2, 2);
}

/** Big centred glyph for the 3-2-1 / GO! countdown. */
function drawBigCenter(text: string, color: string): void {
  ctx.save();
  ctx.fillStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = 24;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `800 ${Math.max(64, cssW * 0.14)}px ui-monospace, monospace`;
  ctx.fillText(text, cssW / 2, cssH * 0.42);
  ctx.restore();
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
}

function drawPlayer(rxRaw: number, ryRaw: number): void {
  const p = sim.player;
  const x = rxRaw - camX;
  const y = ryRaw - camY;
  const w = p.w;
  const h = p.h;
  const d = deriveMovement(stats);
  const over = Math.abs(p.vx) > d.runTop + 4;
  const teching = p.dashTimer > 0 || over || p.flowActive;

  for (let i = 0; i < trail.length; i++) {
    const tr = trail[i];
    ctx.globalAlpha = tr.a * 0.5;
    ctx.fillStyle = over ? C.magenta : C.cyan;
    rr(tr.x - camX, tr.y - camY, w, h, 6);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  if (p.charging) {
    ctx.strokeStyle = C.gold;
    ctx.lineWidth = 2 + p.charge * 3;
    ctx.globalAlpha = 0.4 + 0.5 * p.charge;
    ctx.beginPath();
    ctx.arc(x + w / 2, y + h / 2, 18 + p.charge * 16, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  const body = (col: string, ox: number, oy: number, a = 1) => {
    ctx.globalAlpha = a;
    ctx.fillStyle = col;
    rr(x + ox, y + oy, w, h, 6);
    ctx.fill();
    ctx.globalAlpha = 1;
  };

  const hasRacer = sprites.has("racer");

  if (teching && !hasRacer) {
    const j = p.dashTimer > 0 ? 5 : 2.5;
    body(C.magenta, -j, 0, 0.7);
    body(C.cyan, j, 0, 0.7);
  }
  ctx.save();
  ctx.shadowColor = over ? C.magenta : C.cyan;
  ctx.shadowBlur = teching ? 22 : 12;
  if (hasRacer) {
    sprites.draw(ctx, "racer", x, y, w, h, { flipX: p.facing < 0, tint: netRace ? myColor : undefined });
  } else {
    body(netRace ? myColor : "#eafbff", 0, 0);
  }
  ctx.restore();

  if (p.charging) body(C.gold, 0, 0, 0.25 + 0.5 * p.charge);

  if (!hasRacer) {
    // facing-eye indicator (a racer sprite already has its own face)
    ctx.fillStyle = "#0a1430";
    const fx = p.facing > 0 ? w * 0.55 : w * 0.2;
    ctx.fillRect(x + fx, y + h * 0.28, w * 0.26, 4);
    ctx.fillRect(x + fx, y + h * 0.5, w * 0.16, 3);
  }
}

let last = performance.now();
let acc = 0;
let prevX = sim.player.x;
let prevY = sim.player.y;

function onFinish(): void {
  const ticks = sim.player.finishTick;
  const time = ticks / 60;
  const medal = medalFor(time, level.medals);
  const prev = pb;
  const prevTime = prev ? prev.finishTick / 60 : null;
  const isPB = !prev || ticks < prev.finishTick;
  if (isPB) {
    savePB({ v: 1, track: level.name, stats: { ...sim.stats }, finishTick: ticks, inputs: recording.slice(0, ticks) });
    pb = loadPB(level.name);
    window.__arcadeHome?.unlockAchievement?.("platform-personal-record");
  }
  // durable per-user best (survives cache-clears + new devices, via arcade-api).
  // recordBest only stores a genuinely faster time, so this is safe to call on
  // every finish — solo OR net (your time on a map is your time).
  const key = mapKey(level.name);
  let dirty = false;
  if (recordBest(account, key, { time, finishTick: ticks, stats: { ...sim.stats }, medal, at: Date.now() })) {
    account.name = myName;
    account.color = myColor;
    account.build = { ...stats };
    net.sendBests([{ mapKey: key, time, stats: { ...sim.stats } }]); // live friends board
    dirty = true;
  }
  // placement among THIS race's racers (peers who finished before me); no DNF (#13)
  const peers = net.peersRoster ?? [];
  const racers = 1 + peers.length;
  const place = 1 + peers.filter((p) => p.finished && p.finishTick >= 0 && p.finishTick < ticks).length;
  const won = netRace && racers >= 2 && place === 1;
  // count a "play" + award XP for hub races (NOT editor playtests)
  const xpBefore = account.xp ?? 0;
  let xpGain = 0;
  if (netRace) {
    const plays = recordPlay(account, key);
    net.sendHubData({ pid: browserId(), plays: { [key]: plays } });
    xpGain = computeRunXp({ medal, isPB, won });
    awardXp(account, xpGain);
    dirty = true;
  }
  if (dirty) saveAccount(account);
  lastRun = { mapName: level.name, mapKey: key, time, medal, isPB, prevTime, place, racers, xpGain, xpBefore };
  enterPostRun(); // freeze at the finish + spectate + run-review (#10/#11)
  refreshTimes();
}

// ---- end-of-run: freeze where you crossed, spectate (WASD), review overlay ----
function enterPostRun(): void {
  postRun = true;
  held.clear(); // drop any movement keys so the free-cam doesn't inherit them
  showRunReview();
}
function exitPostRun(): void {
  postRun = false;
  hideFinish();
}
function spectate(): void {
  // hide the card so WASD free-cam has a clear view; M reopens the menu
  review.classList.remove("show");
}
function returnToHub(): void {
  pendingReplay = null;
  if (netRace) net.leaveMap();
  openHome();
}
function playAgain(): void {
  // re-race the same map: leave + go home, then auto re-join+ready that lineup once
  // it's back in lobby (instant for a solo lineup; queues behind a live race).
  const roomId = lastRun ? net.youRoom : "";
  pendingReplay = roomId || null;
  if (netRace) net.leaveMap();
  openHome();
}
function showRunReview(): void {
  if (!lastRun) return;
  const r = lastRun;
  const mm = MEDAL_META[r.medal];
  let delta = "";
  if (r.isPB && r.prevTime != null) delta = `<span class="rv-pb">NEW PB · −${(r.prevTime - r.time).toFixed(2)}s</span>`;
  else if (r.isPB) delta = `<span class="rv-pb">NEW PB!</span>`;
  else if (r.prevTime != null) delta = `<span class="rv-slow">+${(r.time - r.prevTime).toFixed(2)}s off your PB</span>`;
  const placeStr = r.racers >= 2 ? `<div class="rv-place">${ordinal(r.place)} of ${r.racers}</div>` : "";
  // friends standing: where this time ranks among friends' bests on this map
  const board = net.board[r.mapKey] ?? [];
  let friendRank = 1;
  for (const b of board) if (b.time < r.time && !(b.name === myName && b.color === myColor)) friendRank++;
  const friendStr = board.length ? `<div class="rv-sub">#${friendRank} of ${Math.max(friendRank, board.length)} friend times</div>` : "";
  // XP + level bar
  const lpBefore = levelProgress(r.xpBefore);
  const lp = levelProgress(account.xp ?? 0);
  const leveled = lp.level > lpBefore.level;
  const pct = lp.max ? 100 : Math.round((lp.into / lp.need) * 100);
  const xpRow = r.xpGain
    ? `<div class="rv-xp"><span>+${r.xpGain} XP${leveled ? ` · <b>LEVEL ${lp.level}!</b>` : ""}</span><span class="rv-lvl">LVL ${lp.level}</span></div>` +
      `<div class="rv-xpbar"><i style="width:${pct}%"></i></div>`
    : "";
  review.innerHTML =
    `<div class="rv-medal" style="color:${mm.color}">${mm.icon} ${mm.label}${r.medal !== "none" ? " MEDAL" : ""}</div>` +
    `<div class="rv-time">${r.time.toFixed(2)}s ${delta}</div>` +
    placeStr +
    friendStr +
    xpRow;
  const btns = el("div", "rv-btns");
  const again = el("button", "btn primary", "▶ Play Again");
  again.addEventListener("click", () => playAgain());
  const spec = el("button", "btn", "👁 Spectate");
  spec.addEventListener("click", () => spectate());
  const hub = el("button", "btn", "≡ Return to Hub");
  hub.addEventListener("click", () => returnToHub());
  btns.append(again, spec, hub);
  review.append(btns);
  review.append(el("div", "rv-hint", "WASD pan camera · M menu · Esc Wii menu"));
  review.classList.add("show");
}
function ordinal(n: number): string {
  return n === 1 ? "1st" : n === 2 ? "2nd" : n === 3 ? "3rd" : `${n}th`;
}

function frame(now: number): void {
  let dt = (now - last) / 1000;
  last = now;
  if (dt > 0.1) dt = 0.1;

  if (mode === "editor") {
    editor.render(dt, cssW, cssH);
    requestAnimationFrame(frame);
    return;
  }

  if (mode === "home") {
    renderAmbient();
    requestAnimationFrame(frame);
    return;
  }

  // pre-race 3-2-1 freezes the sim so a networked race starts together
  if (countdown > 0 && !paused) {
    countdown = Math.max(0, countdown - dt);
    if (countdown === 0) {
      goFlash = 0.7;
      acc = 0;
    }
  }
  if (goFlash > 0) goFlash = Math.max(0, goFlash - dt);

  let stepped = false;
  if (!paused && countdown === 0 && !postRun) {
    acc += dt;
    let guard = 0;
    while (acc >= DT && guard < 6) {
      const idx = sim.tick;
      prevX = sim.player.x;
      prevY = sim.player.y;
      const inp = sampleInput();
      stepSim(sim, inp);
      recording.push(packInput(inp));
      if (ghostSim && idx < ghostInputs.length) {
        ghostPrevX = ghostSim.player.x;
        ghostPrevY = ghostSim.player.y;
        stepSim(ghostSim, unpackInput(ghostInputs[idx]));
      }
      handleEvents(sim.events);
      if (Math.abs(sim.player.vx) > 200 || Math.abs(sim.player.vy) > 200) {
        trail.push({ x: sim.player.x, y: sim.player.y, a: 0.5 });
      }
      if (sim.player.finished && !finishHandled) {
        finishHandled = true;
        onFinish();
      }
      acc -= DT;
      stepped = true;
      guard++;
    }
  }
  if (!stepped) {
    prevX = sim.player.x;
    prevY = sim.player.y;
  }

  // broadcast our position to peers (NetClient throttles to ~SNAP_HZ)
  if (netRace && countdown === 0) {
    const p = sim.player;
    let flags = 0;
    if (p.grounded) flags |= FLAG_GROUND;
    if (p.sliding) flags |= FLAG_SLIDE;
    if (p.charging) flags |= FLAG_CHARGE;
    if (p.dashTimer > 0) flags |= FLAG_DASH;
    if (p.flowActive) flags |= FLAG_FLOW;
    net.sendPos(p.x, p.y, p.vx, p.vy, p.facing, flags);
    if (p.finished && !sentFinished) {
      sentFinished = true;
      net.sendFinished(p.finishTick);
    }
  }

  for (let i = trail.length - 1; i >= 0; i--) {
    trail[i].a -= dt * 2.2;
    if (trail[i].a <= 0) trail.splice(i, 1);
  }

  const alpha = Math.max(0, Math.min(1, acc / DT));
  const lerp = (a: number, b: number) => (Math.abs(b - a) > TILE * 4 ? b : a + (b - a) * alpha);
  const rx = lerp(prevX, sim.player.x);
  const ry = lerp(prevY, sim.player.y);

  if (postRun) {
    // spectate free-cam: WASD / arrows pan the view to watch other racers (#10)
    const pan = SPECTATE_PAN * dt;
    if (held.has("KeyA") || held.has("ArrowLeft")) camX -= pan;
    if (held.has("KeyD") || held.has("ArrowRight")) camX += pan;
    if (held.has("KeyW") || held.has("ArrowUp")) camY -= pan;
    if (held.has("KeyS") || held.has("ArrowDown")) camY += pan;
    clampCam();
  } else {
    // deadzone follow: only chase the player once they leave the focus box, then ease in
    const pcx = rx + sim.player.w / 2;
    const pcy = ry + sim.player.h / 2;
    const dzHalfW = cssW * CAM_DEADZONE_X;
    const dzHalfH = cssH * CAM_DEADZONE_Y;
    const focusX = cssW / 2;
    const focusY = cssH * 0.5;
    const sxp = pcx - camX; // the player's position on screen, relative to the camera
    const syp = pcy - camY;
    let tx = camX;
    let ty = camY;
    if (sxp < focusX - dzHalfW) tx = camX + (sxp - (focusX - dzHalfW));
    else if (sxp > focusX + dzHalfW) tx = camX + (sxp - (focusX + dzHalfW));
    if (syp < focusY - dzHalfH) ty = camY + (syp - (focusY - dzHalfH));
    else if (syp > focusY + dzHalfH) ty = camY + (syp - (focusY + dzHalfH));
    camX += (tx - camX) * CAM_SMOOTH;
    camY += (ty - camY) * CAM_SMOOTH;
    clampCam();
  }

  vfx.shake *= 0.86;
  vfx.glitch = Math.max(0, vfx.glitch - dt * 2.5);
  vfx.flash = Math.max(0, vfx.flash - dt * 1.8);

  // ---- draw ----
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, cssW, cssH);

  ctx.fillStyle = "rgba(31,224,255,0.05)";
  const pStep = 64;
  const ox = -((camX * 0.3) % pStep);
  const oy = -((camY * 0.3) % pStep);
  for (let gx = ox; gx < cssW; gx += pStep) {
    for (let gy = oy; gy < cssH; gy += pStep) ctx.fillRect(gx, gy, 2, 2);
  }

  ctx.save();
  if (vfx.shake > 0.2) ctx.translate((Math.random() - 0.5) * vfx.shake, (Math.random() - 0.5) * vfx.shake);
  drawWorld();
  if (ghostSim) drawGhost(lerp(ghostPrevX, ghostSim.player.x), lerp(ghostPrevY, ghostSim.player.y));
  if (netRace) {
    for (const pr of net.peersRoster) {
      const st = net.readPeer(pr.slot);
      if (st) drawPeer(st, pr.color, pr.name);
    }
  }
  drawPlayer(rx, ry);
  ctx.restore();

  if (vfx.glitch > 0.02) {
    const n = Math.ceil(vfx.glitch * 4);
    for (let i = 0; i < n; i++) {
      const gy = Math.random() * cssH;
      const gh = 6 + Math.random() * 16;
      const off = (Math.random() - 0.5) * 24 * vfx.glitch;
      ctx.globalAlpha = 0.18;
      ctx.fillStyle = i % 2 ? C.magenta : C.cyan;
      ctx.fillRect(off, gy, cssW, gh);
      ctx.globalAlpha = 1;
    }
  }

  if (vfx.flash > 0.01) {
    ctx.globalAlpha = vfx.flash * 0.5;
    ctx.fillStyle = vfx.flashColor;
    ctx.fillRect(0, 0, cssW, cssH);
    ctx.globalAlpha = 1;
  }

  ctx.fillStyle = "rgba(0,0,0,0.12)";
  for (let y = 0; y < cssH; y += 3) ctx.fillRect(0, y, cssW, 1);

  if (paused) {
    ctx.fillStyle = "rgba(5,6,13,0.6)";
    ctx.fillRect(0, 0, cssW, cssH);
    ctx.fillStyle = C.cyan;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `700 ${Math.max(18, cssW * 0.028)}px ui-monospace, monospace`;
    ctx.fillText("❚❚ PAUSED", cssW / 2, cssH / 2);
  }

  if (countdown > 0) {
    drawBigCenter(String(Math.ceil(countdown)), C.cyan);
  } else if (goFlash > 0) {
    drawBigCenter("GO!", C.green);
  }

  updateHud();
  if (legendFade > 0) {
    legendFade -= dt;
    if (legendFade <= 0) legend.style.opacity = "0";
  }

  requestAnimationFrame(frame);
}

openHome(); // first screen = the unified hub (feedback #4/#7)

// ---- durable account: load on boot (non-blocking — the game already booted) ----
// Fold any existing localStorage PBs into the blob, adopt the hub name on a fresh
// device, then repaint the hub with the player's real bests + rank.
function migrateLocalPBs(): void {
  let keys: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith("pbr:pb:")) keys.push(k);
    }
  } catch {
    /* storage blocked */
  }
  const medalsByName = new Map<string, { author: number; gold: number; silver: number }>();
  for (const t of listSolo()) {
    try {
      medalsByName.set(t.name, t.make().medals);
    } catch {
      /* unbuildable map — skip */
    }
  }
  for (const k of keys) {
    const name = k.slice("pbr:pb:".length);
    const rec = loadPB(name);
    if (!rec) continue;
    const m = medalsByName.get(name);
    const time = rec.finishTick / 60;
    recordBest(account, mapKey(name), {
      time,
      finishTick: rec.finishTick,
      stats: rec.stats,
      medal: m ? medalFor(time, m) : "none",
      at: Date.now()
    });
  }
}

void (async () => {
  await resolveIdentity();
  const hubName = await resolveName();
  const load = await fetchAccount();
  if (load.status === "loaded") account = load.account;
  // Fold localStorage PBs into the blob + persist — but for a VERIFIED player only
  // when we hold AUTHORITATIVE backend state (an actual live read, or a confirmed
  // "empty"). A cache-mirror load (live:false, a backend hiccup) must NOT trigger a
  // write, or we'd POST this device's stale cache over a newer backend blob. With no
  // verified backend (local/standalone) the cache IS the store, so always fold.
  const authoritative = load.status === "empty" || (load.status === "loaded" && load.live);
  if (!hasVerifiedIdentity() || authoritative) {
    migrateLocalPBs();
    saveAccount(account);
  }
  // Seed look/build from the blob on a FRESH device (no local name stored yet).
  if (!lsGet("pbr:name", "")) {
    if (account.name) myName = account.name;
    else if (hubName) myName = hubName; // else adopt the Wii/hub display name
    if (account.color) myColor = account.color;
    if (account.build) {
      stats.speed = account.build.speed;
      stats.accel = account.build.accel;
      stats.jump = account.build.jump;
      refreshAllStats();
    }
    if (myName) lsSet("pbr:name", myName);
    lsSet("pbr:color", myColor);
    net.setLook(myName, myColor);
    home.setLook(myName, myColor);
  }
  // gossip now in case the socket opened before the async load finished
  net.sendBests(allMyBests());
  net.sendHubData({ pid: browserId(), maps: myHubMaps(), plays: account.plays ?? {} });
  if (mode === "home") home.refresh();
})();

// ---------------------------------------------------------------- HUD update
function updateHud(): void {
  const p = sim.player;
  const d = deriveMovement(stats);
  const sp = Math.abs(p.vx);
  const over = sp > d.runTop + 4;
  spdEl.textContent = String(Math.round(sp));
  spdEl.classList.toggle("over", over);
  tpsEl.textContent = `${(sp / TILE).toFixed(1)} tiles/s`;
  const flowPctNum = Math.round(p.flow * 100);
  flowBar.style.width = `${flowPctNum}%`;
  let flowState: string;
  if (p.flowActive) {
    flowState = "active";
    flowPct.textContent = `${flowPctNum}%`;
  } else if (p.flowCooldown > 0) {
    flowState = "cooldown";
    flowPct.textContent = `CD ${(p.flowCooldown / 60).toFixed(1)}s`;
  } else if (p.flow >= FLOW_ACTIVATE_MIN) {
    flowState = "ready";
    flowPct.textContent = "READY";
  } else {
    flowState = "locked";
    flowPct.textContent = `${flowPctNum}% · LOCK`;
  }
  flowMeter.className = `meter ${flowState}`;
  chgBar.style.width = `${Math.round(p.charge * 100)}%`;
  chgPct.textContent = `${Math.round(p.charge * 100)}%`;

  const tags: [string, boolean][] = [
    [p.grounded ? "GROUND" : "AIR", true],
    ["ICE", p.onIce && p.grounded],
    ["SLIDE", p.sliding],
    ["CHARGE", p.charging],
    ["FLOW", p.flowActive],
    ["DASH", p.dashTimer > 0],
    ["WALL", p.onWall !== 0],
    ["OVERSPEED", over]
  ];
  let html = "";
  for (const [name, on] of tags) {
    if (!on) continue;
    const warm = name === "OVERSPEED" || name === "FLOW" || name === "DASH";
    html += `<span class="tag${warm ? " warm" : ""}">${name}</span>`;
  }
  tagsEl.innerHTML = html;

  if (p.finished) {
    timer.classList.add("done");
    timeEl.textContent = `🏁 ${(p.finishTick / 60).toFixed(2)}s`;
  } else {
    timer.classList.remove("done");
    timeEl.textContent = `${(sim.tick / 60).toFixed(2)}`;
  }

  // live ghost delta (position-based: where are you vs your PB ghost right now)
  if (ghostSim && !p.finished) {
    const dxTiles = (p.x - ghostSim.player.x) / TILE;
    const ahead = dxTiles >= 0;
    ghostDelta.className = `show ${ahead ? "ahead" : "behind"}`;
    ghostDelta.textContent = `${ahead ? "▲ AHEAD" : "▼ BEHIND"} ${Math.abs(dxTiles).toFixed(1)}t`;
  } else {
    ghostDelta.className = "";
  }
}

requestAnimationFrame(frame);

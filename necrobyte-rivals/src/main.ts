/**
 * Necrobyte Rivals — client entry (revamp).
 *
 * Mouse-first: pick a tower in the far-left SHOP → click a glowing node on YOUR
 * lane · click a placed tower → upgrade / target / sell · click a troop in the
 * far-right SEND dock → raid the rival · READY to start. M opens the in-game
 * MENU (Pattern A: Esc → Wii hub; tips live behind ⓘ). XP from matches unlocks + masters towers
 * in the ARMORY (localStorage progression). The match still pauses on the arcade
 * HOME overlay too.
 */

import "./styles.css";
import { NetClient, type Frame } from "./net/client";
import { GameRenderer, type UIState, type Action } from "./render/game";
import { CATEGORY_ORDER, MAPS, geometryOf, isPlaceable, towersByCategory } from "./sim/content";
import { SEND_COOLDOWN_MS, SEND_QUEUE_MAX } from "./sim/constants";
import { towerAuraMult } from "./sim/economy";
import type { TargetMode } from "./sim/types";
import {
  loadProfile,
  saveProfile,
  addXp,
  tryUnlock,
  tryMastery,
  isUnlocked,
  masteryTier,
  STARTERS,
  UNLOCK_COST,
  todayKey,
  XP,
  resolveIdentity,
  resolveName,
  fetchDurable,
  profileFromDurable,
  hasVerifiedIdentity,
  disableDurablePersist,
  type Profile
} from "./net/account";

const canvas = document.getElementById("game") as HTMLCanvasElement;
const ctx = canvas.getContext("2d", { alpha: false })!;

const renderer = new GameRenderer();
const ui: UIState = { placing: null, selected: null };
let profile: Profile = loadProfile(loadName());
let pointer = { x: 0, y: 0 };
let matchPaused = false; // server-side pause (HOME or menu)
let ecoLatched = false; // per-match latch: fire necro-eco-1000 once, reset on a new match
let escOpen = false;
let howto = false;
let armory = false;
let toast: { text: string; color: string; until: number } | null = null;
let lastFrame: Frame | null = null;
let lastSendAt = 0; // perf-clock ms of the last send dispatch — client anti-spam cooldown (server also floors it)

const MODES: TargetMode[] = ["first", "last", "strong", "close"];

const net = new NetClient({
  name: profile.name,
  // back in the lobby browser → drop any per-room transient UI (a stale PAUSED overlay must not leak
  // into the next room; an armed tower must not carry over).
  onChange: () => {
    if (net.screen === "lobby") {
      matchPaused = false;
      ecoLatched = false;
      ui.placing = null;
      ui.selected = null;
      clearRoster(); // back in the browser → Wii P1-P4 strip shows "Open" placeholders
    } else {
      pushRoster(); // welcome/room/leave/mode → refresh the overlay's bottom roster strip
    }
  },
  onEvent: (kind, data) => {
    const d = (data ?? {}) as Record<string, unknown>;
    renderer.onEvent(kind, d, net.slot);
    if (kind === "kill") {
      if (Number(d.side) === net.slot) {
        // award XP LIVE per troop destroyed (feedback) at a low rate — not banked to the end.
        // saveProfile's durable POST is debounced, so per-kill saves are cheap. A Bank tower's
        // Knowledge aura multiplies the XP gained (xpAura, read from your snapshot).
        addXp(profile, Math.round((d.boss ? XP.miniBossKill : XP.trashKill) * bankXpMult()));
        profile.stats.kills += 1;
        saveProfile(profile);
      }
    } else if (kind === "round") {
      addXp(profile, Math.round(XP.roundSurvived * bankXpMult()));
      profile.stats.bestRound = Math.max(profile.stats.bestRound, Number(d.round) || 0);
      saveProfile(profile);
      if ((Number(d.round) || 0) >= 100) window.__arcadeHome?.unlockAchievement?.("necro-round-100");
    } else if (kind === "win") {
      ui.placing = null;
      ui.selected = null;
      creditMatch(Number(d.winner) === net.slot);
      if (Number(d.winner) === net.slot) {
        const opp = net.players.find((p) => p.slot !== net.slot);
        if (opp && !opp.isBot && opp.connected) window.__arcadeHome?.unlockAchievement?.("necro-win-pvp");
      }
    } else if (kind === "pause") {
      matchPaused = !!d.on;
    }
  }
});

// Bootstrap: adopt the arcade identity + hub name + durable cross-device save
// (same-origin /api/*), THEN connect. All best-effort — in local dev /api/* 404s
// and we fall back to the localStorage cache, so the game always boots. necrobyte
// progression is casual/solo, so the client blob is trusted (no server re-derive).
void (async () => {
  try {
    const [, hubName, load] = await Promise.all([resolveIdentity(), resolveName(), fetchDurable()]);
    if (load.status === "loaded") {
      // Durable save is the cross-device source of truth — adopt it over local.
      profile = profileFromDurable(load.raw, hubName || profile.name);
    } else if (load.status === "empty") {
      // No durable save yet: seed it from this browser's profile, migrating any
      // pre-durable localStorage progress up to the account.
      if (hubName) profile.name = hubName;
      saveProfile(profile);
    } else if (hasVerifiedIdentity()) {
      // Verified backend but the save was unreadable — do NOT POST a possibly-stale
      // local profile over a real cross-device save. Play this session unsaved.
      if (hubName) profile.name = hubName;
      disableDurablePersist();
      setToast("⚠ saves paused — couldn't reach the store", "#ffb454", 5000);
    } else if (hubName) {
      profile.name = hubName; // local dev / standalone: the localStorage cache is the store
    }
  } catch {
    /* total bootstrap failure — keep the local provisional profile and play on */
  }
  net.setName(profile.name);
  net.connect();
})();

/** Bank "Knowledge" aura → live XP-gain multiplier, read from YOUR towers in the FRESHEST snapshot
 *  (not the ~100ms-interpolated render frame), so XP credited on a kill/round uses current Bank tiers. */
function bankXpMult(): number {
  const side = net.latestSide(net.slot);
  if (!side) return 1;
  return towerAuraMult(side.towers.map((t) => ({ def: t.d, tiers: [t.a, t.b, t.c] })), "xp");
}

// Push the room roster to the arcade overlay's bottom Wii P1-P4 LED strip. Guarded
// (the overlay 404s in local dev) and debounced against the last-pushed JSON so a
// no-op onChange (which can fire often) doesn't spam the overlay.
let lastRosterJSON = "";
function pushRoster(): void {
  const players = net.players.map((p) => ({
    slot: p.slot,
    name: p.name,
    you: p.slot === net.slot, // net.slot may be -1 (spectator) → no "you" seat, handled naturally
    isBot: p.isBot,
    connected: p.connected
  }));
  const json = JSON.stringify(players);
  if (json === lastRosterJSON) return;
  lastRosterJSON = json;
  window.__arcadeHome?.setPlayers?.(players);
}
function clearRoster(): void {
  if (lastRosterJSON === "") return;
  lastRosterJSON = "";
  window.__arcadeHome?.clearPlayers?.();
}

function creditMatch(won: boolean): void {
  let gain = won ? XP.matchWin : XP.matchLoss;
  if (won && profile.lastWinDay !== todayKey()) {
    gain += XP.firstWinOfDay;
    profile.lastWinDay = todayKey();
  }
  // kills + rounds were already credited LIVE during the match; this is the outcome bonus.
  addXp(profile, Math.round(gain));
  profile.stats.matches += 1;
  if (won) profile.stats.wins += 1;
  saveProfile(profile);
  setToast(`+${Math.round(gain)} XP${won ? "  ✦ VICTORY" : "  (kills credited live)"}`, "#9d6bff", 3200);
}

function setToast(text: string, color: string, ms: number): void {
  toast = { text, color, until: performance.now() + ms };
}

// --- pointer / click ---
function devicePoint(e: MouseEvent | PointerEvent): { x: number; y: number } {
  const rect = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  return { x: (e.clientX - rect.left) * dpr, y: (e.clientY - rect.top) * dpr };
}
canvas.addEventListener("pointermove", (e) => {
  pointer = devicePoint(e);
  if (renderer.panning) renderer.dragPan(pointer.x, pointer.y); // right-drag pan
});
canvas.addEventListener(
  "wheel",
  (e) => {
    const p = devicePoint(e);
    // wheel zooms the lane under the cursor; over the SHOP/SEND docks it scrolls their lists
    if (renderer.zoomAt(p.x, p.y, e.deltaY) || renderer.scrollShop(p.x, p.y, e.deltaY) || renderer.scrollSend(p.x, p.y, e.deltaY)) e.preventDefault();
  },
  { passive: false }
);
canvas.addEventListener("contextmenu", (e) => e.preventDefault()); // right-drag pans; bare right-click cancels (mouseup)
canvas.addEventListener("mouseup", (e) => {
  if (e.button === 2 && !renderer.endPan()) ui.placing = null; // a right-click without a drag cancels placing
});
canvas.addEventListener("mousedown", (e) => {
  const p = devicePoint(e);
  pointer = p;
  if (e.button === 2) {
    renderer.startPan(p.x, p.y); // right-drag = pan a lane
    return;
  }
  if (e.button !== 0) return;
  const action = renderer.pick(p.x, p.y);
  if (action) {
    dispatch(action);
    return;
  }
  if (net.screen !== "room" || net.slot < 0) return; // lobby browser / spectator: no lane build/select
  // no UI region hit
  if (ui.placing) {
    const lane = renderer.laneAt(p.x, p.y); // YOUR lane coords, or null if outside it
    if (!lane) {
      ui.placing = null; // clicked off your lane → cancel
    } else if (canPlaceHere(lane.x, lane.y)) {
      net.build(ui.placing, lane.x, lane.y); // free placement
      renderer.addNodeSpark(net.slot, lane.x, lane.y);
      ui.placing = null;
    } else {
      setToast("can't build there", "#ff7a88", 1000); // on the track / overlapping / off-lane — keep placing
    }
    return;
  }
  if (renderer.inYourLane(p.x, p.y)) ui.selected = null;
});

/** Is (x,y) in lane space a legal free-placement spot for me right now? */
function canPlaceHere(x: number, y: number): boolean {
  const towers = lastFrame?.sides.find((s) => s.i === net.slot)?.towers ?? [];
  return isPlaceable(geometryOf(net.mapKey), towers, x, y);
}

const PLAYER_ACTIONS = new Set(["palette", "shopLocked", "tower", "up", "sell", "target", "send"]);
function dispatch(action: Action): void {
  // spectators (slot -1) watch only — drop in-match actions even if a region leaks through
  if (net.slot < 0 && PLAYER_ACTIONS.has(action.kind)) return;
  switch (action.kind) {
    case "palette":
      ui.placing = ui.placing === action.tower ? null : action.tower;
      ui.selected = null;
      break;
    case "shopLocked":
      setToast("Locked — unlock it in the ARMORY with XP", "#ff7a88", 2000);
      break;
    case "tower":
      ui.selected = action.id;
      ui.placing = null;
      break;
    case "up":
      if (ui.selected != null) net.upgrade(ui.selected, action.path);
      break;
    case "sell":
      if (ui.selected != null) {
        net.sell(ui.selected);
        ui.selected = null;
      }
      break;
    case "target":
      if (ui.selected != null && lastFrame) {
        const side = lastFrame.sides.find((s) => s.i === net.slot);
        const t = side?.towers.find((x) => x.id === ui.selected);
        net.setTarget(ui.selected, MODES[((t?.tg ?? 0) + 1) % 4]);
      }
      break;
    case "send": {
      // anti-spam (feedback): ignore machine-gun clicks faster than the cooldown — you can't
      // fire 3+/sec non-stop. The server floors this authoritatively (sim-time); this just keeps
      // the UI honest and avoids dead round-trips. Rate-limits the queue-full toast too.
      // NOTE: this guard is wall-clock while the server's is SIM-time (which freezes during a
      // pause), so a send fired immediately after un-pausing can rarely pass here yet be dropped
      // server-side — a harmless one-off dead click, not a desync.
      const now = performance.now();
      if (now - lastSendAt < SEND_COOLDOWN_MS) break;
      lastSendAt = now;
      const mySide = lastFrame?.sides.find((s) => s.i === net.slot);
      if (mySide && mySide.queue >= SEND_QUEUE_MAX) setToast("send queue full — let it drain", "#ff7a88", 1200);
      else net.sendTroop(action.send);
      break;
    }
    case "ready":
      net.ready(true);
      break;
    case "rematch":
      net.rematch();
      break;
    case "lobbyCreate":
      net.createRoom(action.map);
      break;
    case "lobbyJoin":
      net.joinRoom(action.roomId);
      break;
    case "lobbyQuick":
      net.quickplay();
      break;
    case "lobbyLeave":
      escOpen = false;
      armory = false;
      net.leaveRoom();
      break;
    case "esc":
      escOpen = true;
      break;
    case "resume":
      escOpen = false;
      howto = false;
      break;
    case "howto":
      howto = !howto;
      break;
    case "armory":
      armory = true;
      escOpen = false;
      break;
    case "armoryClose":
      armory = false;
      break;
    case "armoryUnlock":
      if (tryUnlock(profile, action.tower)) {
        saveProfile(profile);
        setToast(`Unlocked ${action.tower}!`, "#3ddc97", 1800);
        const allKeys = [...STARTERS, ...Object.keys(UNLOCK_COST)];
        if (allKeys.every((k) => isUnlocked(profile, k))) window.__arcadeHome?.unlockAchievement?.("necro-unlock-all-towers");
      }
      break;
    case "armoryMastery":
      if (tryMastery(profile, action.tower)) {
        saveProfile(profile);
        setToast(`Mastery up: ${action.tower}`, "#ffd23b", 1800);
        const allKeys = [...STARTERS, ...Object.keys(UNLOCK_COST)];
        if (allKeys.every((k) => masteryTier(profile, k) >= 2)) window.__arcadeHome?.unlockAchievement?.("necro-upgrade-all-towers");
      }
      break;
    case "hub":
      window.__arcadeHomeOverlay?.open?.();
      break;
    case "cancel":
      ui.placing = null;
      ui.selected = null;
      break;
  }
}


// --- keyboard ---
window.addEventListener("keydown", (e) => {
  // M opens the game MENU. Esc is intentionally NOT handled here — it's reserved
  // for the arcade Wii HOME overlay (Pattern A), which pauses the match for us.
  if (net.screen === "lobby") {
    if (armory && e.code === "KeyM") {
      armory = false; // close the armory back to the browser (M only — Esc belongs to the overlay)
      e.preventDefault();
    }
    return; // the lobby browser is click-driven (no M menu / ready / placement keys)
  }
  if (e.code === "KeyM") {
    if (armory) armory = false;
    else {
      escOpen = !escOpen;
      howto = false;
    }
    e.preventDefault();
  } else if (e.code === "Enter" && net.roomMode === "lobby") net.ready(true);
  else if (e.code === "KeyR" && net.roomMode === "over") net.rematch();
  else if (e.code === "KeyX" || e.code === "Backspace") {
    ui.placing = null;
    ui.selected = null;
  } else if (/^Digit[1-9]$/.test(e.code)) {
    const sel = paletteKeyAt(Number(e.code.slice(5)) - 1);
    if (sel && isUnlocked(profile, sel)) {
      ui.placing = sel;
      ui.selected = null;
    }
  }
});

function paletteKeyAt(i: number): string | null {
  const byCat = towersByCategory();
  return CATEGORY_ORDER.flatMap((c) => byCat[c])[i]?.key ?? null;
}

// The Wii HOME overlay (arcade hub) is the ONLY thing that pauses the shared match.
// The in-game M menu + Armory are LOCAL, per-person overlays — they NEVER pause the
// opponent, so you can pop the Armory and spend XP mid-match without freezing anyone
// (your towers keep auto-firing underneath). Tab-away still pauses your own session.
window.addEventListener("arcade:home-open", () => net.pause(true));
window.addEventListener("arcade:home-close", () => net.pause(false));
document.addEventListener("visibilitychange", () => net.pause(document.hidden));

// --- canvas sizing + loop ---
function resize(): { w: number; h: number } {
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(1, Math.round(rect.width * dpr));
  const h = Math.max(1, Math.round(rect.height * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  return { w, h };
}

let lastT = performance.now();
function frame(now: number): void {
  const dt = Math.min((now - lastT) / 1000, 0.05);
  lastT = now;
  const { w, h } = resize();
  const f = net.getFrame();
  lastFrame = f;
  if (!ecoLatched && f) {
    const mine = f.sides.find((s) => s.i === net.slot);
    if (mine && mine.eco >= 1000) { ecoLatched = true; window.__arcadeHome?.unlockAchievement?.("necro-eco-1000"); }
  }
  // keep the renderer's name in sync if the profile name changed
  renderer.render(ctx, w, h, f, { ui, profile, pointer, slot: net.slot, mapKey: net.mapKey, escOpen, howto, armory, paused: matchPaused, dt, now, screen: net.screen, lobby: net.lobby });
  drawToast(w, h);
  requestAnimationFrame(frame);
}

function drawToast(w: number, h: number): void {
  if (!toast || performance.now() >= toast.until) return;
  const u = Math.max(1, Math.min(2.4, Math.max(w / 1366, h / 768) * 0.92));
  const remain = toast.until - performance.now();
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, remain / 400));
  ctx.textAlign = "center";
  ctx.fillStyle = toast.color;
  ctx.font = `bold ${Math.round(20 * u)}px ui-monospace, monospace`;
  ctx.fillText(toast.text, w / 2, h * 0.1);
  ctx.restore();
}

requestAnimationFrame(frame);

// --- helpers ---
function loadName(): string {
  try {
    const s = localStorage.getItem("nbr:name");
    if (s) return s;
  } catch {
    /* ignore */
  }
  const n = `Byte${Math.floor(1000 + Math.random() * 9000)}`;
  try {
    localStorage.setItem("nbr:name", n);
  } catch {
    /* ignore */
  }
  return n;
}

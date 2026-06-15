/**
 * Gauntlet of the Mad Byte — client entry (RotMG controls + camera loop).
 *
 * Controls: WASD move (screen-relative) · mouse aim · Mouse1 TOGGLE autofire ·
 * Space / RMB Spell (mana) · Q/E rotate camera · O zoom out / P zoom in ·
 * R return to Nexus · walk into the realm portal to enter the Realm. Click
 * inventory slots (right panel) to take loot / equip. Pattern A: Esc is never
 * bound (HOME overlay owns it); HOME-open / tab-hidden ghosts you.
 */

import "./styles.css";
import { NetClient, type ItemLoc, type Frame, type TradeSnap } from "./net/client";
import { WorldRenderer } from "./render/game";
import { Camera } from "./render/camera";
import { StressScene } from "./render/stress";
import { PatternsDemo } from "./render/patterns-demo";
import { NEXUS_REALM_PORTAL, NEXUS_VAULT, PLAYER_HITBOX_RADIUS, QUICK_STACK_MAX, CAMERA } from "./sim/constants";
import { CLASS_DEFS } from "./sim/classes";
import { loadAccount, loadBoard, mergeBoard, recordLife, saveBoard } from "./net/leaderboard";
import { accountKey, fetchAccount, hasVerifiedIdentity, resolveIdentity, resolveName, saveAccount as persistAccount } from "./net/account";
import { emptyAccount, VAULT_SLOTS_MAX, type Account as DurableAccount, type ClassId } from "../shared/account";
import { makeItem } from "./sim/items";
import type { ItemSnap } from "../shared/protocol";

type Scene = "game" | "stress" | "patterns";

const canvas = document.getElementById("game") as HTMLCanvasElement;
const ctx = canvas.getContext("2d", { alpha: false })!;
const statusLine = document.getElementById("status-line")!;
const hint = document.getElementById("hint")!;

let scene: Scene = "game";
const params = new URLSearchParams(location.search);
if (params.has("stress")) scene = "stress";
else if (params.has("patterns")) scene = "patterns";

const camera = new Camera();
const renderer = new WorldRenderer();
const stress = new StressScene();
const patternsDemo = new PatternsDemo();

// Persisted view preferences (per browser): personal UI size + zoom level.
// UI scale is LOCKED (no user zoom — "2 clicks below max" was the sweet spot).
const UI_MUL = 1.6;
let mmZoom = Math.max(1, Math.min(8, loadNum("gmb:mmzoom", 3))); // minimap zoom (default = zoomed in)
let backpackPage = 0; // which backpack page the panel shows (0 = regular bag, 1 = extension)
camera.zoom = Math.max(CAMERA.zoomMin, Math.min(CAMERA.zoomMax, loadNum("gmb:zoom", CAMERA.zoomDefault)));

const keys = { up: false, down: false, left: false, right: false };
let qHeld = false;
let eHeld = false;
let paused = false;
let firing = false;
/** Inventory drag-and-drop: the slot we pressed on, and whether we've moved enough to drag. */
let dragStart: { from: ItemLoc; key: string; x: number; y: number } | null = null;
let dragging = false;
/** Open player context menu (teleport / whisper / trade), anchored at the click (device px). */
let contextMenu: { slot: number; name: string; x: number; y: number } | null = null;
/** Active trade-window state (server-authoritative), or null. */
let tradeState: TradeSnap | null = null;
let pointer = { x: 400, y: 300 };
let pointerInside = true;
let currentAim = -Math.PI / 2;
let lastFireMs = 0;
let lastSpellMs = 0;
let hurtUntil = 0;
let boardSent = false;
let accountSent = false;
/** Durable account (email + blob) resolved before connect, gossiped after welcome. */
let accountReady: { email: string; account: DurableAccount } | null = null;
/** Vault contents for display — rebuilt from the durable account blob (key → Item). */
let vaultDisplay: (ItemSnap | null)[] = [];
let sentEnter = false;
let lastBossStaggered = false;
let reached20 = false;
let account = loadAccount();
/** Display name: the Wii/hub profile name once resolved, else a random fallback. */
let displayName = loadName();
let banner: { text: string; sub: string; color: string; until: number } | null = null;
let lastFrame: Frame | null = null;
/** Most recent inbound whisper (for the headless social verifier). */
let lastWhisper: { from: string; text: string } | null = null;
/** The merged death leaderboard, recomputed only when the board changes (not per frame). */
let cachedDeathBoard = mergeBoard(loadBoard(), []);

function setBanner(text: string, sub: string, color: string, ms: number): void {
  banner = { text, sub, color, until: performance.now() + ms };
}

const net = new NetClient({
  name: displayName,
  onChange: updateHud,
  onBoard: (entries) => {
    cachedDeathBoard = mergeBoard(loadBoard(), entries);
    saveBoard(cachedDeathBoard);
  },
  onAccount: (acct) => {
    // The server validated + canonicalized the blob (characters + VAULT + currency);
    // persist it to arcade-api (debounced) + the localStorage cache, and rebuild the
    // vault display from its key-only contents.
    persistAccount(acct);
    vaultDisplay = rebuildVaultDisplay(acct);
    // achievement: both account character slots occupied = two characters alive at once
    if (acct.characters[0] && acct.characters[1]) {
      window.__arcadeHome?.unlockAchievement?.("gauntlet-second-life");
    }
  },
  onTrade: (trade) => {
    tradeState = trade; // null when the trade ends
  },
  onEvent: (kind, data) => {
    const d = (data ?? {}) as Record<string, unknown>;
    if (kind === "death") {
      // Reuse the server's life uuid + class so this local entry dedupes against the
      // gossiped one (one HoF row, class-tinted) instead of double-banking.
      const entry = { uuid: String(d.uuid ?? cryptoId()), name: displayName, glory: Number(d.glory ?? 0), level: Number(d.level ?? 1), at: Date.now(), classId: d.classId as ClassId | undefined };
      account = recordLife(entry);
      cachedDeathBoard = mergeBoard(loadBoard(), [entry]);
      saveBoard(cachedDeathBoard);
      net.sendBoard(cachedDeathBoard);
      setBanner("YOU DIED", `killed by ${d.by ?? "the realm"} · banked ${d.glory ?? 0} glory`, "#ff6b6b", 4000);
      window.__arcadeHome?.unlockAchievement?.("gauntlet-for-glory");
    } else if (kind === "potion") {
      const st = String(d.stat ?? "").toUpperCase();
      setBanner(`✦ +${d.amount ?? 0} ${st}`, "stat raised", "#7dff9e", 1500);
    } else if (kind === "potionCapped") {
      setBanner("STAT MAXED", `${String(d.stat ?? "").toUpperCase()} is already at its cap`, "#9fb0d0", 1500);
    } else if (kind === "heal") {
      const parts: string[] = [];
      if (Number(d.hp ?? 0) > 0) parts.push(`+${d.hp} HP`);
      if (Number(d.mp ?? 0) > 0) parts.push(`+${d.mp} MP`);
      setBanner(parts.join("   ") || "RESTORED", "potion drunk", "#7dff9e", 1100);
    } else if (kind === "healFull") {
      setBanner("ALREADY FULL", "saved the potion", "#9fb0d0", 1100);
    } else if (kind === "sick") {
      setBanner("☣ SICK", "can't heal while sick", "#7dff5a", 1300);
    } else if (kind === "vaultGrew") {
      setBanner("✦ VAULT EXPANDED", `+1 slot · spent ${d.spent ?? 0} glory`, "#3fd0ff", 1800);
    } else if (kind === "tooPoor") {
      setBanner("NOT ENOUGH GLORY", `need ${d.cost ?? 0} · you have ${d.have ?? 0}`, "#ff9f43", 1800);
    } else if (kind === "vaultMax") {
      setBanner("VAULT MAXED", "no more slots available", "#9fb0d0", 1500);
    } else if (kind === "mysteryRerolled") {
      setBanner("✦ MYSTERY ROLL", `forged a ${d.rarity ?? "new"} item`, "#b066ff", 2200);
    } else if (kind === "mysteryMixed") {
      setBanner("MIXED RARITIES", "all 5 must be the same rarity", "#ff9f43", 1600);
    } else if (kind === "mysteryMaxed") {
      setBanner("ALREADY LEGENDARY", "can't reroll the top tier", "#9fb0d0", 1600);
    } else if (kind === "mysteryBad") {
      setBanner("NEED 5 GEAR", "pick 5 same-rarity gear items", "#ff9f43", 1600);
    } else if (kind === "sold") {
      setBanner("✦ SOLD", `${d.count ?? 0} item(s) → +${d.glory ?? 0} glory`, "#7dff9e", 1800);
    } else if (kind === "sellBad") {
      setBanner("CAN'T SELL THAT", "the merchant only buys gear", "#ff9f43", 1500);
    } else if (kind === "whiteBag") setBanner("✦ WHITE BAG ✦", "jackpot drop", "#ffffff", 3000);
    else if (kind === "enteredZone") {
      const zk = d.kind ?? d.zone;
      if (zk === "dungeon") {
        const name = String(d.name ?? "A DUNGEON");
        setBanner(`⌖ ${name}`, "fight through the halls to the boss arena · EXIT or R to leave", "#ff6b9d", 2400);
      } else if (d.zone === "hub") setBanner("⌑ DUNGEON HUB", "walk a portal to dive — costs glory", "#ffd23b", 1900);
      else setBanner(d.zone === "realm" ? "THE REALM" : "THE NEXUS", "", "#b066ff", 1600);
    } else if (kind === "roomCleared") {
      setBanner("✦ ROOM CLEAR", "the door north opens — go deeper", "#7dff9e", 1600);
    } else if (kind === "doorLocked") {
      setBanner("⛬ SEALED", "clear the room to open the door", "#ff9f43", 1100);
    } else if (kind === "realmEvent") {
      if (d.kind === "surge") setBanner("⚠ BIT-ROT SURGE", "a swarm boils up nearby", "#ff8b5f", 2600);
      else if (d.kind === "storm") setBanner("⚠ DATA STORM", "turrets materialize across the realm", "#c9a0ff", 2600);
      else if (d.kind === "rift") setBanner("⌖ A BREACH OPENS", "a dungeon portal tears open — walk in", "#ff6b9d", 3200);
      else if (d.kind === "boss") setBanner("⚠ A GOD STIRS", `it prowls ${d.band ?? "the realm"} — follow the arrow`, "#ff5bd0", 2800);
    } else if (kind === "bossSpawn") {
      setBanner(`⚠ ${String(d.name ?? "A GOD")}`, "the core destabilizes", "#ff5277", 2800);
    } else if (kind === "bossDown") {
      setBanner("✦ GOD FELLED ✦", `${String(d.name ?? "")} purged`, "#7dff9e", 3000);
    } else if (kind === "dungeonExpired") {
      setBanner("THE BREACH SEALS", "returning to the realm", "#9fb0d0", 1800);
    } else if (kind === "whisper") {
      lastWhisper = { from: String(d.from ?? ""), text: String(d.text ?? "") };
      setBanner(`✉ ${d.from ?? "?"}`, String(d.text ?? ""), "#7dff9e", 4500);
    } else if (kind === "whisperSent") {
      setBanner(`✉ → ${d.to ?? "?"}`, String(d.text ?? ""), "#9fb0d0", 2500);
    } else if (kind === "teleported") {
      setBanner("↟ TELEPORTED", `to ${d.name ?? "a hero"}`, "#b066ff", 1400);
    } else if (kind === "teleportFail") {
      setBanner("CAN'T TELEPORT", "they're not in this zone", "#ff9f43", 1500);
    } else if (kind === "teleportCooldown") {
      setBanner("TELEPORT ON COOLDOWN", `wait ${Math.ceil((Number(d.ms) || 0) / 1000)}s`, "#9fb0d0", 1200);
    } else if (kind === "tradeRequested") {
      setBanner("⇄ TRADE REQUEST", `${d.from ?? "someone"} wants to trade — click them to accept`, "#cbb3ff", 4500);
    } else if (kind === "tradeRequestSent") {
      setBanner("⇄ trade requested", `waiting for ${d.to ?? "them"}…`, "#9fb0d0", 2500);
    } else if (kind === "tradeComplete") {
      setBanner("⇄ TRADE COMPLETE", "items swapped", "#7dff9e", 2200);
    } else if (kind === "tradeCancelled") {
      setBanner("trade cancelled", "", "#9fb0d0", 1500);
    } else if (kind === "tradeFailed") {
      setBanner("TRADE FAILED", d.reason === "space" ? "not enough room — free a slot first" : "try again", "#ff9f43", 2400);
    } else if (kind === "tradeUnavailable") {
      setBanner("CAN'T TRADE", "they're busy or not in the Nexus", "#ff9f43", 1800);
    }
  },
  onSelfHurt: () => {
    hurtUntil = performance.now() + 110;
    camera.kick(5);
  }
});

// Bootstrap: resolve the player's arcade identity + Wii name + durable account
// blob from arcade-api (same-origin /api/*), THEN connect. All best-effort — in
// local dev /api/* 404s and we fall back to the random name + cache, so the game
// always boots. (P1 loads the blob; later phases consume it into gameplay.)
void (async () => {
  let email = "";
  let acct: DurableAccount | null = null;
  // Whether a legacy-vault migration can safely persist (a live backend read, or
  // local-dev where the cache IS the store). NOT a cache-mirror read during a
  // production outage — clearing the legacy copy then could lose gear.
  let canMigrate = false;
  try {
    email = await resolveIdentity();
    const wii = await resolveName();
    if (wii) {
      displayName = wii;
      net.setName(wii);
    }
    const load = await fetchAccount();
    if (load.status === "loaded") {
      acct = load.account; // a real durable save (or its cache mirror)
      canMigrate = load.live || !hasVerifiedIdentity();
    } else if (load.status === "empty") {
      acct = emptyAccount(); // backend AFFIRMED no save → safe to start a brand-new player
      canMigrate = true;
    } else if (!hasVerifiedIdentity()) {
      acct = emptyAccount(); // standalone/local-dev: the localStorage cache is the only store
      canMigrate = true;
    }
    // else (status "failed" WITH a verified arcade identity): we could not reach
    // the durable backend, so leave acct null. Gossiping an empty account here
    // would round-trip into a destructive persist that overwrites the real save
    // with a fresh wizard. Better to play an unsaved session than to wipe gear.
  } catch {
    // Total bootstrap failure — only safe to start fresh if there's no durable backend.
    if (!hasVerifiedIdentity()) {
      acct = emptyAccount();
      canMigrate = true;
    }
  }
  if (acct) {
    if (canMigrate) importLegacyVault(acct); // one-time: legacy localStorage vault → durable blob
    accountReady = { email: email || accountKey(), account: acct };
    vaultDisplay = rebuildVaultDisplay(acct);
  } else {
    // Durable save unreachable: do NOT gossip/persist (protects the save). The
    // game still boots on the server's transient character; nothing is saved.
    setBanner("⚠ SAVE UNAVAILABLE", "couldn't load your character — refresh to retry · progress won't save this session", "#ffb454", 7000);
  }
  net.connect();
})();

function updateHud(): void {
  if (net.state === "open" && !boardSent) {
    boardSent = true;
    net.sendBoard(loadBoard());
  }
  if (net.state === "open" && !accountSent && accountReady) {
    accountSent = true;
    net.sendAccount(accountReady.email, accountReady.account);
  }
  const lbl: Record<string, string> = { connecting: "connecting…", open: "online", closed: "disconnected", error: "connection error" };
  statusLine.textContent = lbl[net.state] ?? net.state;
}

// --- keyboard ---
// --- M menu (Nexus-only in-game menu; Esc stays the global Arcade HOME overlay) ---
type MenuTabId = "chars" | "controls" | "stats" | "settings" | "logbook";
let menuOpen = false;
let menuTab: MenuTabId = "chars";
let lastZoneKind = "nexus";
let shakeOn = localStorage.getItem("gmb:shake") !== "0";

function toggleMenu(): void {
  // Only opens from the Nexus; can always close. Opening stops any walk.
  if (!menuOpen && lastZoneKind !== "nexus") return;
  menuOpen = !menuOpen;
  if (menuOpen) {
    keys.up = keys.down = keys.left = keys.right = false;
    syncInput();
  }
}

/** Route a click to the open M menu (tabs / play / create / settings / close). */
function handleMenuClick(px: number, py: number): void {
  const hit = renderer.menuButtons.find((b) => px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h);
  if (!hit) return;
  const id = hit.id;
  if (id === "close") menuOpen = false;
  else if (id.startsWith("tab:")) menuTab = id.slice(4) as MenuTabId;
  else if (id.startsWith("play:")) {
    net.selectCharacter(Number(id.slice(5)));
    menuOpen = false;
  } else if (id.startsWith("create:")) {
    const [, idxStr, cid] = id.split(":");
    net.createCharacter(Number(idxStr), cid as ClassId);
    menuOpen = false;
  } else if (id === "toggle:shake") {
    shakeOn = !shakeOn;
    localStorage.setItem("gmb:shake", shakeOn ? "1" : "0");
  } else if (id === "mm:in") {
    mmZoom = Math.min(8, mmZoom + 1);
    saveNum("gmb:mmzoom", mmZoom);
  } else if (id === "mm:out") {
    mmZoom = Math.max(1, mmZoom - 1);
    saveNum("gmb:mmzoom", mmZoom);
  }
}

window.addEventListener("keydown", (e) => {
  if (e.repeat) return;
  if (e.code === "KeyM") {
    toggleMenu();
    e.preventDefault();
    return;
  }
  if (menuOpen) return; // the menu is modal — swallow gameplay keys while it's open
  switch (e.code) {
    case "KeyW": case "ArrowUp": keys.up = true; syncInput(); e.preventDefault(); break;
    case "KeyS": case "ArrowDown": keys.down = true; syncInput(); e.preventDefault(); break;
    case "KeyA": case "ArrowLeft": keys.left = true; syncInput(); e.preventDefault(); break;
    case "KeyD": case "ArrowRight": keys.right = true; syncInput(); e.preventDefault(); break;
    case "KeyQ": qHeld = true; break;
    case "KeyE": eHeld = true; break;
    case "KeyO": camera.zoomBy(1 / CAMERA.zoomStep); saveNum("gmb:zoom", camera.zoom); break;
    case "KeyP": camera.zoomBy(CAMERA.zoomStep); saveNum("gmb:zoom", camera.zoom); break;
    case "KeyR": if (!paused) net.returnNexus(); break;
    case "KeyF": net.useQuick(0); break; // quick-slot 1 (heal/mana)
    case "KeyV": net.useQuick(1); break; // quick-slot 2
    case "Space": castSpell(); e.preventDefault(); break;
    case "Digit1": scene = "game"; break;
    case "Digit2": scene = "stress"; break;
    case "Digit3": scene = "patterns"; break;
  }
});
window.addEventListener("keyup", (e) => {
  switch (e.code) {
    case "KeyW": case "ArrowUp": keys.up = false; syncInput(); break;
    case "KeyS": case "ArrowDown": keys.down = false; syncInput(); break;
    case "KeyA": case "ArrowLeft": keys.left = false; syncInput(); break;
    case "KeyD": case "ArrowRight": keys.right = false; syncInput(); break;
    case "KeyQ": qHeld = false; break;
    case "KeyE": eHeld = false; break;
  }
});

// --- mouse ---
function devicePos(e: MouseEvent): { px: number; py: number } {
  const rect = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  return { px: (e.clientX - rect.left) * dpr, py: (e.clientY - rect.top) * dpr };
}
canvas.addEventListener("pointermove", (e) => {
  const { px, py } = devicePos(e);
  pointer = { x: px, y: py };
  pointerInside = true;
  // promote a press into a drag once the cursor moves past a small threshold
  if (dragStart) {
    const dpr = window.devicePixelRatio || 1;
    if (!dragging && Math.hypot(px - dragStart.x, py - dragStart.y) > 6 * dpr) dragging = true;
    if (dragging) renderer.dragGhost = { key: dragStart.key, x: px, y: py };
  }
});
canvas.addEventListener("pointerleave", () => (pointerInside = false));
canvas.addEventListener("pointerenter", () => (pointerInside = true));
/** Hit-test a list of player markers (minimap / world) at a screen point. */
function hitPlayer(rects: { slot: number; name: string; x: number; y: number; w: number; h: number }[], px: number, py: number) {
  for (const r of rects) if (px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h) return r;
  return null;
}

/** Add/remove a backpack index from the current trade offer (server canonicalizes). */
function toggleOffer(index: number): void {
  if (!tradeState) return;
  const cur = new Set(tradeState.yourOffer);
  if (cur.has(index)) cur.delete(index);
  else cur.add(index);
  net.tradeOffer([...cur]);
}

canvas.addEventListener("mousedown", (e) => {
  const { px, py } = devicePos(e);
  // The M menu is modal — it captures every click while open.
  if (menuOpen) {
    handleMenuClick(px, py);
    return;
  }
  // An open context menu captures the click first (a button acts; elsewhere closes it).
  if (contextMenu) {
    const hit = renderer.contextButtons.find((b) => px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h);
    const menuName = contextMenu.name;
    contextMenu = null;
    if (hit) {
      if (hit.action === "teleport") net.teleport(hit.slot);
      else if (hit.action === "trade") net.tradeRequest(hit.slot);
      else if (hit.action === "whisper") {
        const text = window.prompt(`Whisper to ${menuName}:`, "");
        if (text && text.trim()) net.whisper(hit.slot, text.trim());
      }
    }
    return;
  }
  // A trade window captures clicks while open (confirm/cancel, offer toggling).
  if (tradeState) {
    const tb = renderer.tradeButtons.find((b) => px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h);
    if (tb) {
      if (tb.action === "confirm") net.tradeConfirm();
      else net.tradeCancel();
      return;
    }
    const tor = renderer.tradeOfferRects.find((r) => px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h);
    if (tor) {
      toggleOffer(tor.index); // click an offered item to pull it back
      return;
    }
    const vW = canvas.width - camera.panelW;
    if (px > vW) {
      const r = renderer.slotAt(px, py);
      if (r && r.loc.kind === "backpack" && r.item) {
        toggleOffer(r.loc.index); // click a backpack item to add/remove it from the offer
        return;
      }
    }
    return; // while trading, swallow other clicks (no fire / drag)
  }
  const viewW = canvas.width - camera.panelW;
  if (px > viewW) {
    if (e.button === 0) {
      // A minimap player marker opens the player context menu (teleport / whisper).
      const mp = hitPlayer(renderer.minimapPlayerRects, px, py);
      if (mp) {
        contextMenu = { slot: mp.slot, name: mp.name, x: px, y: py };
        return;
      }
      // Else: a slot holding an item begins a (potential) drag; anything else is a click.
      const r = renderer.slotAt(px, py);
      if (r && r.item) {
        dragStart = { from: r.loc, key: r.item.key, x: px, y: py };
        dragging = false;
      } else {
        inventoryClick(px, py); // buttons (buy / char-select) + empty slots
      }
    }
    return;
  }
  // World: in the Nexus (no combat) clicking another player opens the menu.
  if (e.button === 0 && net.zone === "nexus") {
    const wp = hitPlayer(renderer.worldPlayerRects, px, py);
    if (wp) {
      contextMenu = { slot: wp.slot, name: wp.name, x: px, y: py };
      return;
    }
  }
  if (e.button === 0) firing = !firing;
  else if (e.button === 2) castSpell();
});
// Resolve a drag on release (anywhere) — drop onto the slot under the cursor, else
// a no-move press falls back to the click action (equip / deposit / drink).
window.addEventListener("mouseup", (e) => {
  if (!dragStart) return;
  const start = dragStart;
  const moved = dragging;
  dragStart = null;
  dragging = false;
  renderer.dragGhost = null;
  if (moved) {
    const { px, py } = devicePos(e);
    const target = renderer.slotAt(px, py);
    if (target) net.moveItem(start.from, target.loc); // server validates → snap-back if illegal
    else if ((start.from.kind === "backpack" || start.from.kind === "equip") && px < canvas.width - renderer.panelWidth) {
      net.dropItem(start.from); // dragged OUT into the world → drop to a public ground bag
    }
  } else {
    inventoryClick(start.x, start.y); // a click, not a drag
  }
});
canvas.addEventListener("contextmenu", (e) => e.preventDefault());

function inventoryClick(px: number, py: number): void {
  // UI buttons (minimap zoom; backpack page tabs; stats is hover-only).
  for (const b of renderer.uiButtons) {
    if (px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h) {
      if (b.id === "mm-in") { mmZoom = Math.min(8, mmZoom + 1); saveNum("gmb:mmzoom", mmZoom); }
      else if (b.id === "mm-out") { mmZoom = Math.max(1, mmZoom - 1); saveNum("gmb:mmzoom", mmZoom); }
      else if (b.id.startsWith("bp:")) backpackPage = Number(b.id.slice(3)) || 0; // backpack page toggle
      return;
    }
  }
  // Char-select NPC buttons (pick / create one of the 2 character slots).
  for (const r of renderer.charSelectRects) {
    if (px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h) {
      if (r.action === "select") net.selectCharacter(r.index);
      else if (r.action === "create" && r.classId) net.createCharacter(r.index, r.classId);
      return;
    }
  }
  // Click the vault "buy slot" affordance → spend glory currency for +1 slot.
  const b = renderer.buyVaultRect;
  if (b && px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h) {
    net.buyVaultSlot();
    return;
  }
  // Mystery-box reroll buttons (5 same-rarity gear → 1 next tier; server re-validates).
  for (const m of renderer.mysteryRerollRects) {
    if (px >= m.x && px <= m.x + m.w && py >= m.y && py <= m.y + m.h) {
      net.mysteryReroll(m.indices);
      return;
    }
  }
  // Merchant sell buttons (sell unwanted gear of a rarity for glory; server prices it).
  for (const s of renderer.merchantSellRects) {
    if (px >= s.x && px <= s.x + s.w && py >= s.y && py <= s.y + s.h) {
      net.sellItems(s.indices);
      return;
    }
  }
  const r = renderer.slotAt(px, py);
  if (!r || !lastFrame) return;
  // Clicking a quick-slot uses one charge (same as the F/V keybind).
  if (r.loc.kind === "quick") {
    net.useQuick(r.loc.index);
    return;
  }
  if (!r.item) return;
  const from: ItemLoc = r.loc;
  // A heal/mana consumable CLICKS into an F/V quick-slot (stack the same key up to the
  // max, else the first empty slot) — the easy, discoverable way to load + stack 5; no
  // finicky drag needed. If every quick-slot is full/occupied, fall through and drink it.
  if (r.item.quick && from.kind === "backpack") {
    const key = r.item.key;
    const quick = lastFrame.self.quick ?? [];
    let qi = quick.findIndex((q) => q && q.key === key && q.count < QUICK_STACK_MAX);
    if (qi < 0) qi = quick.findIndex((q) => !q);
    if (qi >= 0) {
      net.moveItem(from, { kind: "quick", index: qi });
      return;
    }
  }
  // A stat potion is drunk in place (raises a permanent stat), not equipped.
  if (r.item.slot === "potion") {
    net.usePotion(from);
    return;
  }
  const self = lastFrame.self;
  const freeBackpack = self.inv.backpack.findIndex((s) => s === null);
  const atVault =
    lastFrame.zoneKind === "nexus" &&
    Math.hypot(lastFrame.selfX - NEXUS_VAULT.x, lastFrame.selfY - NEXUS_VAULT.y) <= NEXUS_VAULT.r + PLAYER_HITBOX_RADIUS + 16;

  let to: ItemLoc | null = null;
  if (from.kind === "vault") {
    // withdraw → first free backpack, else equip its slot
    to = freeBackpack >= 0 ? { kind: "backpack", index: freeBackpack } : { kind: "equip", slot: r.item.slot };
  } else if (atVault && (from.kind === "backpack" || from.kind === "equip")) {
    // at the vault, clicking your gear DEPOSITS it into the first free slot
    const freeVault = renderer.vault.findIndex((s) => s == null);
    if (freeVault >= 0) to = { kind: "vault", index: freeVault };
  } else if (from.kind === "bag") {
    to = freeBackpack >= 0 ? { kind: "backpack", index: freeBackpack } : { kind: "equip", slot: r.item.slot };
  } else if (from.kind === "backpack") {
    to = { kind: "equip", slot: r.item.slot };
  } else if (from.kind === "equip") {
    if (freeBackpack >= 0) to = { kind: "backpack", index: freeBackpack };
  }
  if (to) net.moveItem(from, to);
}

function castSpell(): void {
  if (paused || scene !== "game" || net.zone === "nexus") return;
  const self = net.selfSnap();
  const cd = self ? CLASS_DEFS[self.classId].ability.cooldownMs : 420;
  if (performance.now() - lastSpellMs < cd) return;
  lastSpellMs = performance.now();
  net.fireSpell(currentAim);
}

function syncInput(): void {
  const active = !paused && scene === "game";
  net.sendInput(active && keys.up, active && keys.down, active && keys.left, active && keys.right, false);
}

// --- HOME / visibility ghost ---
function pauseLocal(): void {
  if (paused) return;
  paused = true;
  firing = false;
  keys.up = keys.down = keys.left = keys.right = false;
  qHeld = eHeld = false;
  syncInput();
  net.sendGhost(true);
}
function resumeLocal(): void {
  if (!paused) return;
  paused = false;
  syncInput();
  net.sendGhost(false);
}
window.addEventListener("arcade:home-open", pauseLocal);
window.addEventListener("arcade:home-close", resumeLocal);
document.addEventListener("visibilitychange", () => (document.hidden ? pauseLocal() : resumeLocal()));
window.__arcadeHome?.registerGameMenu?.({
  items: [{ id: "nexus", label: "Return to Nexus", closeOnSelect: true, onSelect: () => net.returnNexus() }]
});

// --- canvas sizing ---
function resize(): { w: number; h: number } {
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(1, Math.round(rect.width * dpr));
  const h = Math.max(1, Math.round(rect.height * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  // Universal UI scale: fit by the SMALLER viewport dimension against a design
  // size (so it reads on 4K, ultrawide AND tall), times the locked UI_MUL. No
  // user zoom — the width is fixed at the chosen sweet spot.
  //
  // ...PLUS a height cap so the right-side inventory panel actually FITS: at high
  // UI_MUL on a 1080p (dpr-1) display the raw scale (~2.3) makes the stacked panel
  // (minimap → HP/MP/XP → quick → equip → 2 backpack rows → loot-bag row) taller
  // than the canvas, clipping the bottom sections (loot pickups / vault) off-screen.
  // `panelFit` is the scale at which that stack exactly fills `h`; capping by it
  // shrinks the panel (width + content together) just enough to show everything.
  // mmFixed mirrors drawPanel's fixed minimap size; PANEL_STACK_U ≈ the sum of the
  // stack's per-scale vertical advances (incl. headroom for debuff chips).
  const mmFixed = Math.max(110, Math.min(190, Math.round(h * 0.12)));
  const PANEL_STACK_U = 470;
  const panelFit = (h - mmFixed - 14) / PANEL_STACK_U;
  const uiScale = Math.max(0.8, Math.min(3.2, Math.min(w / 1180, h / 760) * UI_MUL, panelFit));
  camera.setUiScale(uiScale);
  return { w, h };
}

// --- loop ---
let last = performance.now();
function frame(now: number): void {
  const frameMs = now - last;
  const dt = Math.min(frameMs / 1000, 0.05);
  last = now;
  const { w, h } = resize();

  if (scene === "stress") {
    stress.sampleFrame(frameMs);
    stress.update(dt, w, h);
    stress.render(ctx, w, h);
  } else if (scene === "patterns") {
    patternsDemo.update(dt, w, h, pointer);
    patternsDemo.render(ctx, w, h);
  } else {
    renderGame(dt, w, h);
  }
  requestAnimationFrame(frame);
}

function renderGame(dt: number, w: number, h: number): void {
  // camera rotation + shake decay
  camera.rotate((eHeld ? 1 : 0) - (qHeld ? 1 : 0), dt);
  camera.updateShake(dt);
  net.setCameraAngle(camera.angle);

  net.update(dt, !paused);
  const f = net.getFrame();
  lastFrame = f;
  if (!f) {
    ctx.fillStyle = "#04050b";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#9fb0d0";
    ctx.font = `${Math.round(14 * camera.uiScale)}px monospace`;
    ctx.textAlign = "center";
    ctx.fillText("entering the Nexus…", w / 2, h / 2);
    return;
  }

  // achievement: reached level 20 (latched per life; level resets to 1 on perma-death)
  if (f.self.level >= 20) {
    if (!reached20) {
      reached20 = true;
      window.__arcadeHome?.unlockAchievement?.("gauntlet-level-20");
    }
  } else if (f.self.level <= 1) {
    reached20 = false; // fresh level-1 life → re-arm the latch
  }

  // boss stagger onset → punch the camera + call it out
  if (f.boss) {
    if (f.boss.staggered && !lastBossStaggered) {
      camera.kick(16);
      setBanner("▸ STAGGERED ◂", `burn ${f.boss.name} down`, "#ffd23b", 1300);
    }
    lastBossStaggered = f.boss.staggered;
  } else {
    lastBossStaggered = false;
  }

  // aim from cursor (world) + autofire
  if (!paused) {
    const cw = camera.screenToWorld(pointer.x, pointer.y, f.selfX, f.selfY, w, h);
    currentAim = Math.atan2(cw.y - f.selfY, cw.x - f.selfX);
    net.sendAim(currentAim);
    if (firing && f.self.alive && (f.zoneKind === "realm" || f.zoneKind === "dungeon")) {
      const fr = f.self.fireRate || 5;
      if (performance.now() - lastFireMs >= 1000 / fr) {
        lastFireMs = performance.now();
        net.fireBasic(currentAim);
      }
    }
    // walk into the realm portal → enter (server also auto-enters; this just
    // smooths the perceived latency)
    if (f.zoneKind === "nexus") {
      const inPortal = Math.hypot(f.selfX - NEXUS_REALM_PORTAL.x, f.selfY - NEXUS_REALM_PORTAL.y) <= NEXUS_REALM_PORTAL.r + PLAYER_HITBOX_RADIUS;
      if (inPortal && !sentEnter) {
        sentEnter = true;
        net.enterRealm();
      } else if (!inPortal) sentEnter = false;
    }
  }

  // M menu (Nexus-only): close it the moment you leave the Nexus.
  lastZoneKind = f.zoneKind;
  if (menuOpen && f.zoneKind !== "nexus") menuOpen = false;
  camera.shakeEnabled = shakeOn;
  renderer.menuOpen = menuOpen;
  renderer.menuTab = menuTab;
  renderer.menuSettings = { shake: shakeOn };

  renderer.vault = vaultDisplay;
  renderer.account = account;
  renderer.durable = net.account;
  renderer.activeChar = f.self.charIndex;
  renderer.minimapZoom = mmZoom;
  renderer.backpackPage = backpackPage;
  renderer.hoverPoint = pointerInside ? pointer : null;
  // Neon aim crosshair: only over the WORLD viewport, in a combat zone, with no
  // modal up. We hide the OS cursor there (cursor:none) so just the reticle shows;
  // over the panel / Nexus / a menu the normal cursor returns so clicks read fine.
  const overWorld = pointerInside && pointer.x < w - camera.panelW;
  const combatZone = f.zoneKind === "realm" || f.zoneKind === "dungeon";
  const showReticle = overWorld && combatZone && f.self.alive && !paused && !menuOpen && !contextMenu && !tradeState;
  renderer.crosshair = showReticle ? pointer : null;
  canvas.style.cursor = showReticle ? "none" : "default";
  renderer.hof = net.hof;
  renderer.deathBoard = cachedDeathBoard;
  renderer.contextMenu = contextMenu;
  renderer.trade = tradeState;
  renderer.canTrade = f.zoneKind === "nexus";
  renderer.render(ctx, w, h, f, camera);

  const viewW = w - camera.panelW;
  if (performance.now() < hurtUntil) {
    ctx.fillStyle = "rgba(255,30,60,0.14)";
    ctx.fillRect(0, 0, viewW, h);
  }
  // low-HP vignette — pulses red from the edges when you're badly hurt
  const hpFrac = f.self.maxHp ? f.self.hp / f.self.maxHp : 1;
  if (f.self.alive && hpFrac < 0.34) {
    const intensity = (0.34 - hpFrac) / 0.34;
    const pulse = 0.6 + 0.4 * Math.sin(performance.now() / 220);
    const grd = ctx.createRadialGradient(viewW / 2, h / 2, Math.min(viewW, h) * 0.32, viewW / 2, h / 2, Math.max(viewW, h) * 0.62);
    grd.addColorStop(0, "rgba(255,0,30,0)");
    grd.addColorStop(1, `rgba(255,0,30,${(0.16 + 0.24 * intensity * pulse).toFixed(3)})`);
    ctx.fillStyle = grd;
    ctx.fillRect(0, 0, viewW, h);
  }
  drawBanner(ctx, w, h);
  drawControlsHint(f);
}

function drawBanner(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  if (!banner || performance.now() >= banner.until) return;
  const u = camera.uiScale;
  ctx.save();
  ctx.textAlign = "center";
  // fade out over the last 400ms
  const remain = banner.until - performance.now();
  ctx.globalAlpha = Math.max(0, Math.min(1, remain / 400));
  ctx.fillStyle = banner.color;
  ctx.font = `bold ${Math.round(30 * u)}px monospace`;
  ctx.fillText(banner.text, (w - camera.panelW) / 2, h * 0.28);
  if (banner.sub) {
    ctx.fillStyle = "#cbd5ec";
    ctx.font = `${Math.round(14 * u)}px monospace`;
    ctx.fillText(banner.sub, (w - camera.panelW) / 2, h * 0.28 + 26 * u);
  }
  ctx.restore();
}

function drawControlsHint(f: Frame): void {
  // Keep the bottom pill centered over the PLAYFIELD (exclude the right panel).
  const dpr = window.devicePixelRatio || 1;
  document.documentElement.style.setProperty("--panel-w", `${camera.panelW / dpr}px`);
  if (scene !== "game") {
    hint.textContent = scene === "stress" ? "renderer stress test (1 = game)" : "pattern VM demo (1 = game)";
    return;
  }
  if (f.zoneKind === "nexus") {
    hint.textContent = "WASD move · click a potion → F/V slot · drag gear (drag out = drop) · click a player to trade · M for the menu";
  } else if (f.zoneKind === "dungeon") {
    hint.textContent = `click a potion → F/V slot · F/V to heal · LMB toggle-fire ${firing ? "ON" : "off"} · Space ability · R → Nexus`;
  } else {
    hint.textContent = `click a potion → F/V slot · F/V to heal · LMB toggle-fire ${firing ? "ON" : "off"} · Space ability · R → Nexus${f.rift ? " · a BREACH is open!" : ""}`;
  }
}

requestAnimationFrame(frame);

// --- helpers ---
/** Rebuild the vault display (ItemSnap[]) from the durable account's key-only vault. */
function rebuildVaultDisplay(acct: DurableAccount | null): (ItemSnap | null)[] {
  if (!acct || !Array.isArray(acct.vault)) return [];
  return acct.vault.map((si, i) => {
    if (!si) return null;
    const it = makeItem(si.key, i);
    return it ? { id: it.id, key: it.key, name: it.name, slot: it.slot, rarity: it.rarity } : null;
  });
}

/**
 * One-time migration: import a legacy localStorage vault (`gmb:vault`) into the
 * durable account blob — only when the durable vault is still empty — then clear
 * the legacy copy. A `gmb:vault-migrated` flag makes this run AT MOST ONCE per
 * browser, so a second browser can't re-import its stale legacy copy into a vault
 * that was legitimately emptied elsewhere (resurrecting withdrawn gear). The
 * caller only invokes this when the import can durably persist (live backend or
 * local dev), so the legacy copy is never cleared off a cache-read during an outage.
 */
function importLegacyVault(acct: DurableAccount): void {
  try {
    if (localStorage.getItem("gmb:vault-migrated")) return; // already migrated this browser
  } catch {
    return; // no storage → nothing to migrate
  }
  const markDone = () => {
    try {
      localStorage.removeItem("gmb:vault");
      localStorage.setItem("gmb:vault-migrated", "1");
    } catch {
      /* ignore */
    }
  };
  if (Array.isArray(acct.vault) && acct.vault.some((v) => v)) {
    markDone(); // durable vault already populated — don't re-import a stale legacy copy
    return;
  }
  let legacy: { key: string }[] = [];
  try {
    const s = localStorage.getItem("gmb:vault");
    const arr = s ? JSON.parse(s) : [];
    if (Array.isArray(arr)) legacy = arr.filter((it) => it && typeof it.key === "string").map((it) => ({ key: it.key }));
  } catch {
    /* ignore */
  }
  if (legacy.length) {
    acct.vault = legacy.slice(0, VAULT_SLOTS_MAX);
    acct.vaultSlots = Math.max(acct.vaultSlots ?? 1, acct.vault.length);
  }
  markDone();
}

function loadName(): string {
  try {
    const s = localStorage.getItem("gmb:name");
    if (s) return s;
  } catch {
    /* ignore */
  }
  const n = `Byte${Math.floor(1000 + Math.random() * 9000)}`;
  try {
    localStorage.setItem("gmb:name", n);
  } catch {
    /* ignore */
  }
  return n;
}
function cryptoId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `id-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  }
}
function loadNum(key: string, fallback: number): number {
  try {
    const s = localStorage.getItem(key);
    if (s != null) {
      const n = parseFloat(s);
      if (Number.isFinite(n)) return n;
    }
  } catch {
    /* ignore */
  }
  return fallback;
}
function saveNum(key: string, value: number): void {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    /* ignore */
  }
}

updateHud();

(window as unknown as { __gmbStats?: () => unknown }).__gmbStats = () => ({
  scene,
  zone: net.zone,
  fpsAvg: scene === "stress" ? stress.fpsAvg : 0,
  uiScale: camera.uiScale,
  self: net.selfSnap()
});
// Debug: inventory slot rects (device px) so tests can hover an item slot.
(window as unknown as { __gmbSlots?: () => unknown }).__gmbSlots = () =>
  renderer.slots.map((s) => ({ x: s.x, y: s.y, w: s.w, h: s.h, item: s.item ? s.item.key : null, loc: s.loc }));
// Debug: panel UI buttons (minimap zoom, backpack page tabs) for headless clicks.
(window as unknown as { __gmbButtons?: () => unknown }).__gmbButtons = () => renderer.uiButtons.map((b) => ({ ...b }));
// Debug: open the M-menu on a given tab (Nexus-only; for headless render checks).
(window as unknown as { __gmbSetMenu?: (open: boolean, tab?: MenuTabId) => void }).__gmbSetMenu = (open, tab) => {
  menuOpen = open;
  if (tab) menuTab = tab;
};
// Debug: simulate a drag-drop (move an item between two exact slot locs).
(window as unknown as { __gmbDrag?: (from: ItemLoc, to: ItemLoc) => void }).__gmbDrag = (from, to) => net.moveItem(from, to);
(window as unknown as { __gmbDrop?: (from: ItemLoc) => void }).__gmbDrop = (from) => net.dropItem(from);
// Debug: social round-trip hooks (teleport / whisper / HoF / other players).
(window as unknown as { __gmbTeleport?: (slot: number) => void }).__gmbTeleport = (slot) => net.teleport(slot);
(window as unknown as { __gmbWhisper?: (slot: number, text: string) => void }).__gmbWhisper = (slot, text) => net.whisper(slot, text);
(window as unknown as { __gmbHof?: () => unknown }).__gmbHof = () => net.hof;
(window as unknown as { __gmbLastWhisper?: () => unknown }).__gmbLastWhisper = () => lastWhisper;
(window as unknown as { __gmbPlayers?: () => unknown }).__gmbPlayers = () =>
  (net.getFrame()?.players ?? []).map((p) => ({ slot: p.slot, name: p.name, isSelf: p.isSelf }));
// Debug: hit-rects for the click-driven context menu (device px).
(window as unknown as { __gmbMiniRects?: () => unknown }).__gmbMiniRects = () => renderer.minimapPlayerRects.map((r) => ({ ...r }));
(window as unknown as { __gmbCtxButtons?: () => unknown }).__gmbCtxButtons = () => renderer.contextButtons.map((b) => ({ ...b }));
// Debug: trade round-trip hooks (request / offer / confirm / cancel / state).
(window as unknown as { __gmbTradeRequest?: (slot: number) => void }).__gmbTradeRequest = (slot) => net.tradeRequest(slot);
(window as unknown as { __gmbTradeOffer?: (indices: number[]) => void }).__gmbTradeOffer = (indices) => net.tradeOffer(indices);
(window as unknown as { __gmbTradeConfirm?: () => void }).__gmbTradeConfirm = () => net.tradeConfirm();
(window as unknown as { __gmbTradeCancel?: () => void }).__gmbTradeCancel = () => net.tradeCancel();
(window as unknown as { __gmbTrade?: () => unknown }).__gmbTrade = () => tradeState;

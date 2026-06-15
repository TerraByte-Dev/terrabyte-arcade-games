/* Byte Casino — client.
 * Two screens: a LOBBY / table browser (DOM cards) and a SEATED TABLE (DOM
 * chrome + a canvas felt). The server is authoritative; we only render its
 * per-viewer `lobby` / `state` messages and send intents. */

import { recommend, moveLabel, handTotal } from "/strategy.js";
import { REGULAR_WHEEL, SUPER_WHEEL, readyInMs, SUDOKU_MS, SUDOKU_LEVELS, DEFAULT_LEVEL } from "/spins.js";
import { loadSprites, hasSprite, sprite } from "/sprites.js";
import { renderChess, initChessInput } from "/chess-ui.js";
import { renderBilliards, initBilliardsInput } from "/billiards-ui.js";

// ---------------------------------------------------------------------------
// arcade-api persistence (same-origin; 404s harmlessly in local dev)
// ---------------------------------------------------------------------------
const CHIP_VERSION = 4; // v4 adds loan interest fields (loanAt/borrowedSince/locked); v1–v3 still load

async function adoptName(fallback) {
  try {
    const res = await fetch("/api/profile", { cache: "no-store" });
    if (!res.ok) return fallback;
    const { displayName } = await res.json();
    return (typeof displayName === "string" && displayName.trim()) || fallback;
  } catch {
    return fallback;
  }
}

/** Load the persisted bankroll + spin cooldowns + loan → { chips, spins, loan }. */
async function loadPlayer() {
  let chips = null;
  let spins = { regular: 0, super: 0, sudoku: 0 };
  let loan = { loan: 0, borrowed: 0 };
  try {
    const res = await fetch("/api/character", { cache: "no-store" });
    const { account } = await res.json();
    if (account && typeof account.chips === "number") {
      chips = Math.max(0, account.chips | 0);
      // timestamps must NOT use `| 0` (32-bit truncation breaks Date.now()-scale ms)
      spins = {
        regular: Math.floor(Number(account.regularAt) || 0),
        super: Math.floor(Number(account.superAt) || 0),
        sudoku: Math.floor(Number(account.sudokuAt) || 0),
      };
      loan = {
        loan: Math.max(0, account.loan | 0),
        borrowed: Math.max(0, Math.floor(Number(account.borrowed) || 0)),
        loanAt: Math.floor(Number(account.loanAt) || 0), // ms — never `| 0` (32-bit truncation)
        borrowedSince: Math.floor(Number(account.borrowedSince) || 0),
        locked: !!account.locked,
      };
    }
  } catch {
    /* offline / local dev */
  }
  if (chips == null) {
    const local = Number(localStorage.getItem("byte-casino.chips"));
    if (Number.isFinite(local) && local > 0) chips = local;
  }
  if (!spins.regular && !spins.super && !spins.sudoku) {
    const r = Number(localStorage.getItem("byte-casino.spin.regular"));
    const s = Number(localStorage.getItem("byte-casino.spin.super"));
    const k = Number(localStorage.getItem("byte-casino.spin.sudoku"));
    spins = { regular: Number.isFinite(r) ? r : 0, super: Number.isFinite(s) ? s : 0, sudoku: Number.isFinite(k) ? k : 0 };
  }
  if (!loan.loan && !loan.borrowed) {
    const l = Number(localStorage.getItem("byte-casino.loan"));
    const b = Number(localStorage.getItem("byte-casino.borrowed"));
    const la = Number(localStorage.getItem("byte-casino.loanAt"));
    const bs = Number(localStorage.getItem("byte-casino.borrowedSince"));
    loan = {
      loan: Number.isFinite(l) ? l : 0,
      borrowed: Number.isFinite(b) ? b : 0,
      loanAt: Number.isFinite(la) ? la : 0,
      borrowedSince: Number.isFinite(bs) ? bs : 0,
      locked: localStorage.getItem("byte-casino.lenderLocked") === "1",
    };
  }
  return { chips, spins, loan };
}

// Persist the bankroll + spin cooldowns + loan (debounced) from the module state.
let saveTimer;
function persist() {
  if (lastChips == null) return;
  localStorage.setItem("byte-casino.chips", String(lastChips));
  localStorage.setItem("byte-casino.spin.regular", String(spinState.regularAt || 0));
  localStorage.setItem("byte-casino.spin.super", String(spinState.superAt || 0));
  localStorage.setItem("byte-casino.spin.sudoku", String(spinState.sudokuAt || 0));
  localStorage.setItem("byte-casino.loan", String(loanState.loan || 0));
  localStorage.setItem("byte-casino.borrowed", String(loanState.borrowed || 0));
  localStorage.setItem("byte-casino.loanAt", String(loanState.loanAt || 0));
  localStorage.setItem("byte-casino.borrowedSince", String(loanState.borrowedSince || 0));
  localStorage.setItem("byte-casino.lenderLocked", loanState.locked ? "1" : "0");
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fetch("/api/character", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        account: {
          v: CHIP_VERSION, chips: lastChips,
          regularAt: spinState.regularAt || 0, superAt: spinState.superAt || 0, sudokuAt: spinState.sudokuAt || 0,
          loan: loanState.loan || 0, borrowed: loanState.borrowed || 0,
          loanAt: loanState.loanAt || 0, borrowedSince: loanState.borrowedSince || 0, locked: !!loanState.locked,
        },
      }),
      keepalive: true,
    }).catch(() => {});
  }, 800);
}

// ---------------------------------------------------------------------------
// tiny Web Audio kit (zero asset bytes)
// ---------------------------------------------------------------------------
let actx;
const beep = (freq, dur = 0.08, type = "sine", gain = 0.05) => {
  if (!soundOn || homePaused) return; // sound toggle (M menu) + cosmetic HOME mute
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    const o = actx.createOscillator();
    const g = actx.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.value = gain;
    o.connect(g).connect(actx.destination);
    o.start();
    g.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + dur);
    o.stop(actx.currentTime + dur);
  } catch {
    /* autoplay blocked until first gesture */
  }
};
const sfx = {
  chip: () => beep(660, 0.05, "triangle", 0.04),
  deal: () => beep(420, 0.06, "sine", 0.04),
  card: () => beep(500, 0.045, "triangle", 0.03), // a card landing on the felt
  flip: () => { beep(300, 0.05, "sawtooth", 0.03); setTimeout(() => beep(440, 0.06, "triangle", 0.03), 55); },
  win: () => { beep(523, 0.1, "sine", 0.05); setTimeout(() => beep(784, 0.16, "sine", 0.05), 90); },
  lose: () => beep(196, 0.22, "sine", 0.05),
  push: () => beep(392, 0.12, "sine", 0.04),
  turn: () => beep(880, 0.05, "triangle", 0.03),
};

// ---------------------------------------------------------------------------
// DOM refs
// ---------------------------------------------------------------------------
const $ = (id) => document.getElementById(id);
const canvas = $("felt");
const ctx = canvas.getContext("2d");
const els = {
  chips: $("chips"), bankroll: $("bankroll"), rules: $("rules-text"), shoeDecks: $("shoe-decks"),
  status: $("status-line"), ring: $("timer-ring"), ringFg: $("ring-fg"), timerNum: $("timer-num"),
  results: $("results"), tooltip: $("tooltip"), hint: $("hint"),
  betRow: $("bet-row"), actionRow: $("action-row"), insRow: $("insurance-row"),
  betAmount: $("bet-amount"), dealBtn: $("deal-btn"), clearBtn: $("clear-btn"),
  betInput: $("bet-input"), setBet: $("set-bet"), allinBtn: $("allin-btn"),
  oddsDialog: $("odds-dialog"),
  // lobby
  lobbyChips: $("lobby-chips"), tableList: $("table-list"), newTableBtn: $("new-table-btn"),
  lobbyStatus: $("lobby-status"), leaveBtn: $("leave-table-btn"),
  // game menu (M) + rewards
  gameMenu: $("game-menu"), mHintState: $("m-hint-state"), mSoundState: $("m-sound-state"),
  rewardsDialog: $("rewards-dialog"),
};

// ---------------------------------------------------------------------------
// state
// ---------------------------------------------------------------------------
let ws;
let state = null; // last {t:'state'} table message
let lastLobby = null; // last {t:'lobby'} message (for sprite-load repaints)
let mode = "lobby"; // 'lobby' | 'table'
let myName = "Player";
let lastChips = null;
let deadlineAt = null; // local ms timestamp for the countdown
let deadlineSpan = 0;
let lastRosterJson = null; // debounce window.__arcadeHome.setPlayers against identical frames
let homePaused = false;
let hintOn = localStorage.getItem("byte-casino.hint") === "1";
let soundOn = localStorage.getItem("byte-casino.sound") !== "0";
let spinState = { regularAt: 0, superAt: 0, sudokuAt: 0 }; // last-reward timestamps (server-authoritative)
let loanState = { loan: 0, borrowed: 0, loanAt: 0, borrowedSince: 0, locked: false, dueInMs: null, nextTickInMs: null, tickMs: 300000, ratePct: 1, dueMs: 86400000, recvAt: 0 }; // the Greedy Byte (server-authoritative)
let lenderBoard = null; // last Hall of Debt snapshot

const SUIT = { S: "♠", H: "♥", D: "♦", C: "♣" };
const isRed = (s) => s === "H" || s === "D";
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ---------------------------------------------------------------------------
// websocket
// ---------------------------------------------------------------------------
function wsURL() {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  return `${proto}://${location.host}/ws`;
}

/** Resolve `promise` (swallowing rejections), but never wait longer than `ms`. */
function withTimeout(promise, ms, fallback) {
  return Promise.race([
    Promise.resolve(promise).catch(() => fallback),
    new Promise((resolve) => setTimeout(() => resolve(fallback), ms)),
  ]);
}

async function connect() {
  // Open the socket in PARALLEL with the /api fetches (and cap those fetches), so
  // a slow/blocked persistence endpoint can never stall the WebSocket handshake.
  const fallbackName = localStorage.getItem("byte-casino.name") || randomName();
  const nameP = withTimeout(adoptName(fallbackName), 2500, fallbackName);
  const playerP = withTimeout(loadPlayer(), 2500, { chips: null, spins: { regular: 0, super: 0 }, loan: { loan: 0, borrowed: 0, loanAt: 0, borrowedSince: 0, locked: false } });

  els.lobbyStatus.textContent = "Connecting to the table server…";
  let socket;
  try {
    socket = new WebSocket(wsURL());
  } catch (err) {
    els.lobbyStatus.textContent = "Couldn't open a connection: " + ((err && err.message) || err);
    console.error("[byte-casino] WebSocket() threw", err);
    setTimeout(connect, 1500);
    return;
  }
  ws = socket;
  let got = false;
  const watchdog = setTimeout(() => {
    if (got || ws !== socket) return;
    const rs = socket.readyState;
    els.lobbyStatus.textContent =
      rs === 1
        ? "Connected, but no reply from the server. Try a hard refresh (Ctrl/Cmd-Shift-R)."
        : "Can't reach the table server (WebSocket stuck). Try a hard refresh; if it persists the /ws route may be blocked.";
    console.error("[byte-casino] watchdog: no lobby/state in 8s. ws.readyState =", rs, "url =", wsURL());
  }, 8000);

  socket.addEventListener("open", async () => {
    console.log("[byte-casino] socket open →", wsURL());
    myName = await nameP;
    localStorage.setItem("byte-casino.name", myName);
    const player = await playerP;
    loanState = player.loan || loanState;
    const hello = {
      t: "hello", name: myName, spins: player.spins,
      loan: loanState.loan, borrowed: loanState.borrowed,
      loanAt: loanState.loanAt, borrowedSince: loanState.borrowedSince, locked: loanState.locked,
    };
    if (player.chips != null) hello.chips = player.chips; // adopt our cached balance (first session)
    try {
      socket.send(JSON.stringify(hello));
    } catch (e) {
      console.error("[byte-casino] hello send failed", e);
    }
  });

  socket.addEventListener("message", (e) => {
    let msg;
    try {
      msg = JSON.parse(e.data);
    } catch {
      return;
    }
    try {
      if (msg.t === "lobby") {
        got = true;
        clearTimeout(watchdog);
        onLobby(msg);
      } else if (msg.t === "state") {
        got = true;
        clearTimeout(watchdog);
        onState(msg);
      } else if (msg.t === "spins") {
        onSpins(msg);
      } else if (msg.t === "sudoku") {
        onSudoku(msg);
      } else if (msg.t === "lender") {
        onLender(msg);
      } else if (msg.t === "error") {
        onError(msg.code);
      }
    } catch (err) {
      console.error("[byte-casino] render error on", msg && msg.t, err);
      els.lobbyStatus.textContent = "Display error: " + ((err && err.message) || err);
    }
  });

  socket.addEventListener("error", (ev) => {
    console.error("[byte-casino] socket error", ev);
  });

  socket.addEventListener("close", (ev) => {
    clearTimeout(watchdog);
    if (ws !== socket) return; // superseded by a newer connect()
    const why = ev && ev.code ? ` (code ${ev.code}${ev.reason ? ": " + ev.reason : ""})` : "";
    els.lobbyStatus.textContent = "Connection dropped — reconnecting…" + why;
    els.status.textContent = "Reconnecting…";
    console.warn("[byte-casino] socket closed" + why, ev);
    setTimeout(connect, 1200 + Math.random() * 800); // jitter avoids a thundering herd
  });
}

const send = (obj) => ws && ws.readyState === ws.OPEN && ws.send(JSON.stringify(obj));

function onError(code) {
  if (code === "sudoku_wrong") {
    $("sudoku-msg").textContent = "Not solved yet — check your rows, columns & boxes.";
    return;
  }
  if (code === "no_puzzle") return;
  const map = {
    account_in_use: "You're already in the casino in another tab.",
    insufficient: "Not enough Bytecoins for that.",
    below_min: "Below this table's minimum bet.",
    above_max: "Above this table's maximum bet.",
    in_hand: "Finish your hand before switching tables.",
    casino_full: "The casino is full — try an existing table.",
    seat_taken: "That seat was just taken.",
    occupied: "Players are at that table — it'll close on its own once everyone leaves.",
    cannot_close: "That table can't be closed.",
    wait_for_betting: "You can only take a seat between hands.",
    spin_cooldown: "That spin isn't ready yet.",
    // craps
    no_point_line: "Pass / Don't Pass only on the come-out.",
    no_come_yet: "Come / Don't Come only once a point is on.",
    fire_late: "The Fire Bet must be down before the shooter's first point.",
    fire_max: `The Fire Bet is capped at ${50} Bytecoins.`,
    not_shooter: "Only the shooter rolls — wait for the dice.",
    contract: "That's a contract bet — it can't be taken down.",
    // lender
    lender_locked: "The Greedy Byte cut you off — solve a 6×6 sudoku to get back in.",
    chip_cap: "You're already at the maximum bankroll.",
    no_loan: "That tab's already clear.",
    no_borrower: "That borrower just left the casino.",
    bad_amount: "Enter a valid amount.",
  };
  const text = map[code];
  if (!text) return;
  if (mode === "lobby") els.lobbyStatus.textContent = text;
  else if (state && (state.view.game || "") === "craps") els_craps.note.textContent = text;
  else flashHint(text);
}

// ---------------------------------------------------------------------------
// shared bankroll bookkeeping (both screens persist the same CYCLES)
// ---------------------------------------------------------------------------
function noteChips(chips, displayEl) {
  if (chips !== lastChips) {
    if (lastChips != null && displayEl) {
      displayEl.classList.remove("flash-up", "flash-down");
      void displayEl.offsetWidth;
      displayEl.classList.add(chips > lastChips ? "flash-up" : "flash-down");
    }
    if (chips <= 0 && lastChips != null && lastChips > 0) window.__arcadeHome?.unlockAchievement?.("casino-broke");
    lastChips = chips;
    persist();
  }
}

// ---------------------------------------------------------------------------
// LOBBY / table browser
// ---------------------------------------------------------------------------
function onLobby(msg) {
  mode = "lobby";
  state = null;
  lastLobby = msg;
  // Left a table → clear the overlay P1-P4 strip back to "Open" placeholders.
  if (lastRosterJson !== null) {
    lastRosterJson = null;
    window.__arcadeHome?.clearPlayers?.();
  }
  document.body.classList.add("in-lobby");
  document.body.classList.remove("game-uno", "game-craps");
  noteChips(msg.you.chips, null);
  els.lobbyChips.textContent = msg.you.chips.toLocaleString();
  renderTableList(msg.tables || []);
  els.newTableBtn.disabled = !msg.canCreate;
  const n = (msg.tables || []).length;
  els.lobbyStatus.textContent = n === 0 ? "No open tables yet — start one above." : `${n} table${n === 1 ? "" : "s"} open · pick a seat`;
}

const PHASE_LABEL = {
  betting: "Taking bets", insurance: "Insurance", player: "In play", dealer: "Dealer", settle: "Settling",
  lobby: "Waiting", playing: "In play", roundover: "Round over",
};
const GAME_LABEL = { blackjack: "🂡 Blackjack", uno: "🃏 Uno", craps: "🎲 Craps", chess: "Chess", billiards: "Billiards" };
const GAME_ICON = { blackjack: "🂡", uno: "🃏", craps: "🎲", chess: "", billiards: "" }; // tile-<game>.png sprites override these
const GAME_NAME = { blackjack: "Blackjack", uno: "Uno", craps: "Craps", chess: "Chess", billiards: "Billiards" };

function renderTableList(tables) {
  els.tableList.innerHTML = "";
  const head = $("open-tables-head");
  if (!tables.length) {
    if (head) head.hidden = true; // hero tiles fill the space; the status line carries the empty note
    return;
  }
  if (head) head.hidden = false;
  const byGame = {};
  for (const t of tables) (byGame[t.game] = byGame[t.game] || []).push(t);
  for (const g of ["blackjack", "uno", "craps", "chess", "billiards"]) {
    const list = byGame[g];
    if (!list || !list.length) continue;
    const h = document.createElement("h2");
    h.className = "game-section";
    h.innerHTML = `<span class="gicon" data-game="${g}">${GAME_ICON[g] || ""}</span> ${esc(GAME_NAME[g] || g)}`;
    els.tableList.appendChild(h);
    const grid = document.createElement("div");
    grid.className = "table-grid";
    for (const t of list) grid.appendChild(tableCard(t));
    els.tableList.appendChild(grid);
  }
  applyDomSprites(); // paint tile-<game> art onto the freshly built section icons
}

function tableCard(t) {
  const card = document.createElement("div");
  card.className = "table-card" + (t.joinable ? "" : " full");
  const open = Math.max(0, t.capacity - t.seated);
  const stakes =
    t.game === "uno" || t.game === "chess" || t.game === "billiards"
      ? `Ante <b>${(t.ante || 0).toLocaleString()}</b> · winner takes the pot`
      : t.game === "craps"
      ? `Min bet <b>${t.minBet}</b> · true-odds dice`
      : `Stakes <b>${t.minBet}</b>–<b>${t.maxBet >= 10_000_000 ? "∞" : t.maxBet}</b>`;
  card.innerHTML = `
    <div class="tc-head"><b>${esc(t.name)}</b>${t.ephemeral ? '<span class="tag">custom</span>' : ""}</div>
    <div class="tc-stakes">${stakes}</div>
    <div class="tc-occ">
      <span class="seats">${t.seated}/${t.capacity} seated</span>
      <span class="ph ${t.phase}">${PHASE_LABEL[t.phase] || t.phase}</span>
    </div>
    <div class="tc-people">${t.humans} in the room${open > 0 ? ` · ${open} open seat${open === 1 ? "" : "s"}` : ""}</div>`;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "btn " + (t.joinable ? "primary" : "ghost");
  btn.textContent = t.joinable ? "Sit down" : "Spectate";
  btn.addEventListener("click", () => {
    sfx.chip();
    send({ t: "joinTable", id: t.id });
  });
  card.appendChild(btn);
  // right-click an EMPTY table to close it now (don't wait for the 30-min idle sweep).
  // The server only closes tables with nobody present; occupied tables stay put.
  if (t.humans === 0) card.title = "Right-click to close this empty table";
  card.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    send({ t: "closeTable", id: t.id });
    sfx.chip();
  });
  return card;
}

// create-table dialog
const createDialog = $("create-dialog");
let ctGame = "blackjack";
let ctDealer = 1 + Math.floor(Math.random() * 5); // chosen craps dealer girl (1-5)
const CT_STAKE = { blackjack: { label: "Min bet", def: 25 }, uno: { label: "Ante", def: 100 }, craps: { label: "Min bet", def: 5 }, chess: { label: "Ante (winner takes the pot)", def: 100 }, billiards: { label: "Ante (winner takes the pot)", def: 100 } };
function buildDealerStrip() {
  const strip = $("ct-dealer-strip");
  if (!strip || strip.children.length) return;
  for (let n = 1; n <= 5; n++) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ct-dealer" + (n === ctDealer ? " sel" : "");
    b.dataset.dealer = String(n);
    b.style.backgroundImage = `url(/sprites/dealer-${n}-idle.png)`;
    b.title = `Dealer ${n}`;
    b.addEventListener("click", () => {
      ctDealer = n;
      strip.querySelectorAll(".ct-dealer").forEach((x) => x.classList.toggle("sel", x === b));
    });
    strip.appendChild(b);
  }
}
function setCtGame(g) {
  ctGame = g;
  document.querySelectorAll(".ct-game").forEach((b) => b.classList.toggle("sel", b.dataset.game === g));
  $("ct-stake-label").textContent = CT_STAKE[g].label;
  $("ct-stake").value = String(CT_STAKE[g].def);
  const wantsDealer = g === "craps" || g === "blackjack";
  $("ct-dealers").hidden = !wantsDealer;
  if (wantsDealer) buildDealerStrip();
}
/** Open the create-table dialog, optionally preset to a game (lobby quick-tiles). */
function openCreateDialog(game) {
  ctDealer = crapsDealerGirl; // pre-select the player's current "dealer" (1-5)
  const strip = $("ct-dealer-strip");
  if (strip) strip.querySelectorAll(".ct-dealer").forEach((x) => x.classList.toggle("sel", Number(x.dataset.dealer) === ctDealer));
  setCtGame(game || "blackjack");
  $("ct-name").value = "";
  createDialog.hidden = false;
}
els.newTableBtn.addEventListener("click", () => openCreateDialog("blackjack"));
// lobby hero quick-create tiles — open the dialog preset to the picked game
document.querySelectorAll(".hero-tile[data-quick]").forEach((b) =>
  b.addEventListener("click", () => { sfx.chip(); openCreateDialog(b.dataset.quick); }),
);
document.querySelectorAll(".ct-game").forEach((b) => b.addEventListener("click", () => setCtGame(b.dataset.game)));
$("ct-cancel").addEventListener("click", () => (createDialog.hidden = true));
createDialog.addEventListener("click", (e) => e.target === createDialog && (createDialog.hidden = true));
$("ct-create").addEventListener("click", () => {
  const stake = Math.max(1, Math.floor(Number($("ct-stake").value) || CT_STAKE[ctGame].def));
  // blackjack & craps both let you pick "your dealer" — persist it locally so the
  // chosen girl shows in the dealer window (the server ignores `dealer` for blackjack).
  if (ctGame === "craps" || ctGame === "blackjack") setLocalDealerGirl(ctDealer);
  send({ t: "createTable", game: ctGame, stake, name: $("ct-name").value.trim() || undefined, dealer: ctGame === "craps" || ctGame === "blackjack" ? ctDealer : undefined });
  createDialog.hidden = true;
  sfx.chip();
});

els.leaveBtn.addEventListener("click", () => send({ t: "leaveTable" }));

// ---------------------------------------------------------------------------
// TABLE state handling
// ---------------------------------------------------------------------------
function onState(msg) {
  const prev = state;
  const switching = mode !== "table";
  mode = "table";
  state = msg;

  // Wii P1-P4 strip: push the table roster to the universal HOME overlay (debounced).
  const players = (msg.view.seats || []).filter(Boolean).map((s) => ({ name: s.name, you: s.idx === msg.you.seatIdx }));
  const rosterJson = JSON.stringify(players);
  if (rosterJson !== lastRosterJson) {
    lastRosterJson = rosterJson;
    window.__arcadeHome?.setPlayers?.(players);
  }

  document.body.classList.remove("in-lobby");
  const game = msg.view.game || "blackjack";
  document.body.classList.toggle("game-uno", game === "uno");
  document.body.classList.toggle("game-craps", game === "craps");
  document.body.classList.toggle("game-chess", game === "chess");
  document.body.classList.toggle("game-billiards", game === "billiards");

  noteChips(msg.you.chips, els.bankroll);
  els.chips.textContent = msg.you.chips.toLocaleString();

  // deadline → local countdown (reset the span when a fresh, longer window opens)
  if (msg.table.deadlineMs == null) {
    deadlineAt = null;
  } else {
    const prevRemain = deadlineAt ? Math.max(0, deadlineAt - Date.now()) : 0;
    deadlineAt = Date.now() + msg.table.deadlineMs;
    if (msg.table.deadlineMs > prevRemain + 250) deadlineSpan = msg.table.deadlineMs; // new window
    else deadlineSpan = Math.max(deadlineSpan || 1, msg.table.deadlineMs, 1);
  }

  if (game === "uno") {
    // a cue when it becomes your turn
    if (prev && prev.view.current !== msg.view.current && msg.view.current === msg.you.seatIdx) sfx.turn();
    syncRules();
    renderUno(msg);
    return;
  }
  if (game === "craps") {
    if (prev && prev.view.lastRoll?.seed !== msg.view.lastRoll?.seed && msg.view.lastRoll) sfx.deal();
    syncRules();
    renderCraps(msg);
    requestAnimationFrame(fitCraps); // re-fit once the felt region has flushed its height
    return;
  }
  if (game === "chess") {
    if (prev && prev.view.toMove !== msg.view.toMove && msg.view.toMove === msg.view.yourColor) sfx.turn();
    syncRules();
    renderChess(msg, send);
    return;
  }
  if (game === "billiards") {
    if (prev && prev.view.toMove !== msg.view.toMove && msg.view.toMove === msg.view.yourSeat) sfx.turn();
    syncRules();
    renderBilliards(msg, send);
    return;
  }

  if (switching) fitCanvas();
  // a soft cue when it becomes YOUR move
  if (prev && prev.view.toAct?.seat !== msg.view.toAct?.seat && msg.view.toAct?.seat === msg.you.seatIdx) {
    sfx.turn();
  }
  // Reveal the new cards progressively; the continuous raf loop (drawFrame) draws
  // every frame and holds the results banner until the reveal finishes.
  scheduleAnimations(msg.view);
  syncControls();
  syncRules();
}

function onSettleSound(msg) {
  const me = msg.you.seatIdx;
  const r = msg.view.results?.seats.find((s) => s.seat === me);
  if (!r) return;
  if (r.net > 0) sfx.win();
  else if (r.net < 0) sfx.lose();
  else sfx.push();
}

function syncRules() {
  const g = state.view.game || "blackjack";
  if (g === "uno") {
    els.rules.textContent = `${state.table.name || "Uno"} · ante ${state.view.ante.toLocaleString()} · winner takes the pot`;
    return;
  }
  if (g === "craps") {
    els.rules.textContent = `${state.table.name || "Craps"} · min ${state.view.minBet} · verified true-odds payouts`;
    return;
  }
  if (g === "chess" || g === "billiards") {
    const ante = state.view.ante != null ? state.view.ante : (state.view.pot || 0);
    els.rules.textContent = `${state.table.name || GAME_NAME[g]} · ante ${Number(ante).toLocaleString()} · winner takes the pot`;
    return;
  }
  const ru = state.view.rules;
  els.rules.textContent = `${state.table.name || "Blackjack"} · ${ru.dealerHitsSoft17 ? "H17" : "S17"} · BJ ${ru.blackjackPays[0]}:${ru.blackjackPays[1]} · ${ru.minBet}–${ru.maxBet}`;
  els.shoeDecks.textContent = state.view.shoe.decksRemaining.toFixed(1);
}

function syncControls() {
  const v = state.view;
  const me = state.you.seatIdx;
  const phase = v.phase;
  const seated = me >= 0;
  const mySeat = seated ? v.seats[me] : null;

  els.betRow.hidden = phase !== "betting";
  els.actionRow.hidden = !(phase === "player" && v.toAct && v.toAct.seat === me);
  els.insRow.hidden = phase !== "insurance" || !mySeat || mySeat.bet <= 0 || mySeat.insuranceDecided;

  if (phase === "betting") {
    els.betAmount.textContent = mySeat ? mySeat.bet : 0;
    els.dealBtn.disabled = !mySeat || mySeat.bet <= 0;
    els.clearBtn.disabled = !mySeat || mySeat.bet <= 0;
    document.querySelectorAll(".chip").forEach((c) => {
      c.disabled = Number(c.dataset.chip) > state.you.chips;
    });
  }

  const advised = hintOn ? currentAdvice() : null;
  if (!els.actionRow.hidden) {
    const legal = new Set(v.legal || []);
    document.querySelectorAll("#action-row .act").forEach((b) => {
      b.disabled = !legal.has(b.dataset.move);
      b.classList.toggle("advised", advised != null && b.dataset.move === advised);
    });
  }

  els.status.textContent = statusText(v, me);
  els.hint.innerHTML = hintText(v, me, advised);
  els.ring.hidden = deadlineAt == null;
}

/** The basic-strategy move for the current acting hand, or null. */
function currentAdvice() {
  const v = state.view;
  const me = state.you.seatIdx;
  if (v.phase !== "player" || !v.toAct || v.toAct.seat !== me) return null;
  const seat = v.seats[me];
  const hand = seat?.hands[seat.handIdx];
  const up = v.dealer.cards[0];
  if (!hand || !up || up.down) return null;
  return recommend(hand.cards, up.r, v.legal || []);
}

function statusText(v, me) {
  switch (v.phase) {
    case "betting": return me < 0 ? "Spectating — a seat opens between hands" : "Place your bet";
    case "insurance": return "Dealer shows an Ace — insurance?";
    case "player": {
      if (!v.toAct) return "Dealing…";
      if (v.toAct.seat === me) return "Your move";
      const who = v.seats[v.toAct.seat];
      return `${who ? who.name : "Player"} is deciding…`;
    }
    case "dealer": return "Dealer plays";
    case "settle": return "Round over";
    default: return "";
  }
}

function hintText(v, me, advised) {
  if (state.you.pendingLeave) return "<b>Leaving after this hand…</b>";
  if (v.phase === "player" && v.toAct?.seat === me) {
    if (advised) return `Basic strategy: <b class="advice">${moveLabel(advised)}</b> &nbsp;·&nbsp; <b>H</b>it <b>S</b>tand <b>D</b>ouble <b>P</b> <b>R</b>`;
    return "<b>H</b>it · <b>S</b>tand · <b>D</b>ouble · <b>P</b> split · <b>R</b> surrender";
  }
  if (v.phase === "betting") return "Chips <b>5/25/100/500</b> · <b>⏎</b> deal · <b>C</b> clear";
  if (v.phase === "insurance") return "<b>Y</b>es / <b>N</b>o — tip: skip insurance unless you're counting";
  return "<b>Esc</b> arcade home · <b>‹ Lobby</b> to switch tables";
}

// ---------------------------------------------------------------------------
// settings toggles (surfaced in the M menu)
// ---------------------------------------------------------------------------
function setHint(on) {
  hintOn = on;
  localStorage.setItem("byte-casino.hint", on ? "1" : "0");
  els.mHintState.textContent = on ? "On" : "Off";
  els.mHintState.classList.toggle("on", on);
  if (state) syncControls();
}
function setSound(on) {
  soundOn = on;
  localStorage.setItem("byte-casino.sound", on ? "1" : "0");
  els.mSoundState.textContent = on ? "On" : "Off";
  els.mSoundState.classList.toggle("on", on);
}
setHint(hintOn);
setSound(soundOn);

// ---------------------------------------------------------------------------
// results banner
// ---------------------------------------------------------------------------
function renderResults() {
  const v = state.view;
  if (v.phase !== "settle" || !v.results) {
    els.results.hidden = true;
    return;
  }
  const me = state.you.seatIdx;
  const r = v.results.seats.find((s) => s.seat === me);
  els.results.hidden = false;
  if (!r) {
    els.results.innerHTML = `<h3>Dealer ${v.results.dealer.value.total}${v.results.dealer.natural ? " — Blackjack" : ""}</h3>`;
    return;
  }
  const cls = r.net > 0 ? "up" : r.net < 0 ? "down" : "even";
  const sign = r.net > 0 ? "+" : "";
  const outcomes = r.hands.map((h) => outcomeLabel(h.outcome)).join(" · ");
  els.results.innerHTML = `
    <h3>${headline(r)}</h3>
    <div class="net ${cls}">${sign}${r.net.toLocaleString()} <span style="font-size:14px">BYTECOINS</span></div>
    <div class="detail">${outcomes}${r.insuranceWon ? " · insurance paid" : ""}</div>`;
}

function headline(r) {
  if (r.net > 0) return r.hands.some((h) => h.outcome === "blackjack") ? "Blackjack!" : "You win";
  if (r.net < 0) return "Dealer takes it";
  return "Push";
}
const outcomeLabel = (o) =>
  ({ blackjack: "Blackjack 3:2", win: "Win", push: "Push", lose: "Loss", surrender: "Surrendered" }[o] || o);

// ---------------------------------------------------------------------------
// canvas felt
// ---------------------------------------------------------------------------
const CW = 1280, CH = 800;
const CARD_W = 70, CARD_H = 98, OVERLAP = 26;

// ---- dramatic build-up (client-side reveal) -------------------------------
// The server sends the final truth in one message. We diff it against what's
// already on the felt and reveal the delta progressively: cards slide in from
// the shoe, the hole card flips, the dealer's draws appear one at a time with a
// counting-up total, and the win/loss banner is held until the reveal finishes.
// Pure cosmetics — the authoritative server clock is untouched.
const SLIDE_MS = 260, FLIP_MS = 300, DEAL_GAP = 140, DEALER_GAP = 250, REVEAL_GAP = 320;
const SHOE_ORIGIN = { x: CW * 0.85, y: 14 };
const cardAnim = new Map(); // card id -> { bornAt, faceAt|null }
let animCursor = 0;
let bannerReadyAt = 0;
let settleHandled = false;
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const sfxAt = (name, delay) => setTimeout(() => sfx[name] && sfx[name](), Math.max(0, delay));

/** Diff the incoming view against the felt and schedule deal-ins + flips. */
function scheduleAnimations(view) {
  const now = performance.now();
  if (view.phase === "betting") {
    cardAnim.clear();
    animCursor = now;
    bannerReadyAt = 0;
    settleHandled = false;
    return;
  }
  let cursor = Math.max(now, animCursor);
  const consider = (id, isDown, gap) => {
    const a = cardAnim.get(id);
    if (!a) {
      const rec = { bornAt: cursor, faceAt: isDown ? null : cursor + SLIDE_MS * 0.45 };
      cardAnim.set(id, rec);
      sfxAt("card", rec.bornAt - now);
      cursor = rec.bornAt + gap;
    } else if (!isDown && a.faceAt == null) {
      a.faceAt = cursor; // a previously face-down card just revealed → flip it here
      sfxAt("flip", a.faceAt - now);
      cursor = a.faceAt + REVEAL_GAP;
    }
  };
  view.seats.forEach((s, si) => {
    if (!s) return;
    s.hands.forEach((h, hi) => h.cards.forEach((c, ci) => consider(`S${si}H${hi}C${ci}`, !!c.down, DEAL_GAP)));
  });
  view.dealer.cards.forEach((c, ci) => consider(`D${ci}`, !!c.down, DEALER_GAP));
  animCursor = cursor;
  bannerReadyAt = view.phase === "settle" ? cursor + 220 : 0;
}

/** Draw a card sliding from the shoe to (tx,ty), flipping back→face. */
function drawAnimCard(tx, ty, card, id, now, highlight) {
  const a = cardAnim.get(id);
  if (!a || now < a.bornAt) return false;
  const slideP = easeOut(Math.min(1, (now - a.bornAt) / SLIDE_MS));
  const x = SHOE_ORIGIN.x + (tx - SHOE_ORIGIN.x) * slideP;
  const y = SHOE_ORIGIN.y + (ty - SHOE_ORIGIN.y) * slideP;
  let faceUp = false;
  let scaleX = 1;
  if (a.faceAt != null && now >= a.faceAt) {
    const flipP = Math.min(1, (now - a.faceAt) / FLIP_MS);
    faceUp = flipP >= 0.5;
    scaleX = flipP >= 1 ? 1 : Math.abs(Math.cos(flipP * Math.PI)); // squish through the flip
  }
  ctx.save();
  if (slideP < 1) ctx.globalAlpha = Math.max(0.25, slideP);
  const cx = x + CARD_W / 2;
  ctx.translate(cx, 0);
  ctx.scale(scaleX, 1);
  ctx.translate(-cx, 0);
  drawCard(x, y, faceUp ? card : { down: true }, false, highlight && faceUp);
  ctx.restore();
  return faceUp && scaleX > 0.96; // face fully showing → counts toward the visible total
}

/** Cards whose flip has fully completed (drives the suspenseful count-up). */
function shownCards(cards, prefix, now) {
  const out = [];
  cards.forEach((c, i) => {
    const a = cardAnim.get(`${prefix}${i}`);
    if (a && a.faceAt != null && now >= a.faceAt + FLIP_MS && !c.down) out.push(c);
  });
  return out;
}

/** The single continuous render loop: draws the animated felt + gated banner. */
function drawFrame() {
  const now = performance.now();
  if (state && mode === "table" && (state.view.game || "blackjack") === "blackjack") {
    ctx.clearRect(0, 0, CW, CH);
    drawFeltBackdrop();
    if (hasSprite("felt-bg")) ctx.drawImage(sprite("felt-bg"), 0, 0, CW, CH);
    drawTableArc();
    updateBjDealer(now); // the floating DOM dealer window (replaces the old canvas sprite)
    drawDealerAnim(now);
    drawSeatsAnim(now);
    if (state.view.phase === "settle" && now >= bannerReadyAt) {
      renderResults();
      if (!settleHandled) {
        settleHandled = true;
        onSettleSound(state);
        const me = state.you.seatIdx;
        const r = state.view.results?.seats.find((s) => s.seat === me);
        if (r && r.hands?.some((h) => h.outcome === "blackjack")) window.__arcadeHome?.unlockAchievement?.("casino-blackjack");
      }
    } else {
      els.results.hidden = true;
    }
  }
  tickRingFrame();
  updateCrapsTimer();
  requestAnimationFrame(drawFrame);
}

/** A subtle craps-felt-style backdrop wash behind the blackjack felt — a warm
 *  green vignette + faint gold rays, drawn only when no felt-bg sprite covers
 *  the canvas (so it never fights the forged art). Pure decoration; no layout. */
function drawFeltBackdrop() {
  if (hasSprite("felt-bg")) return;
  ctx.save();
  const g = ctx.createRadialGradient(CW / 2, CH * 0.28, CH * 0.05, CW / 2, CH * 0.5, CW * 0.72);
  g.addColorStop(0, "#1f5a44");
  g.addColorStop(0.45, "#16412f");
  g.addColorStop(0.82, "#0d271d");
  g.addColorStop(1, "#081710");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, CW, CH);
  // faint gold glow halo at the dealer arc
  const halo = ctx.createRadialGradient(CW / 2, CH * 0.18, 0, CW / 2, CH * 0.18, CW * 0.4);
  halo.addColorStop(0, "rgba(231,198,107,0.10)");
  halo.addColorStop(1, "rgba(231,198,107,0)");
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, CW, CH);
  ctx.restore();
}

function drawTableArc() {
  ctx.save();
  ctx.strokeStyle = "rgba(231,198,107,0.18)";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.ellipse(CW / 2, CH * 0.34, CW * 0.46, CH * 0.34, 0, Math.PI * 0.08, Math.PI * 0.92);
  ctx.stroke();
  ctx.fillStyle = "rgba(231,198,107,0.5)";
  ctx.font = "600 15px 'M PLUS Rounded 1c', system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("BYTE CASINO  ·  DEALER STANDS ON SOFT 17  ·  BLACKJACK PAYS 3 TO 2", CW / 2, CH * 0.30);
  ctx.restore();
}

// ===== Blackjack DOM dealer window (#bj-dealer) — the craps-style avatar dealer,
// floating over the felt. Reuses the shared `crapsDealerGirl` (localStorage
// "byte-casino.dealerGirl") so each player has ONE consistent dealer across games.
// Reacts to the LOCAL player's blackjack state with an emotion + a spoken line. =====
let bjDealerMood = "idle";
let bjDealerLine = "";

/** The dealer's reaction (emotion + line) for the current blackjack view. The
 *  win/loss read follows the LOCAL player's settled result, held until the
 *  reveal/banner is ready so it lands with the outcome. */
function bjDealerReaction(now) {
  const v = state.view;
  if (v.phase === "settle" && v.results && now >= bannerReadyAt) {
    const me = state.you.seatIdx;
    const r = v.results.seats.find((s) => s.seat === me);
    if (r) {
      if (r.hands.some((h) => h.outcome === "blackjack")) return { mood: "wow", line: "Blackjack — pays 3 to 2!" };
      // net check BEFORE bust: on a split where one hand busts but the other wins
      // the net can still be positive — celebrate the win, don't cry "Busted".
      if (r.net > 0) return { mood: "cheer", line: "Winner, winner! Nicely played." };
      if (r.hands.some((h) => h.outcome === "bust")) return { mood: "aww", line: "Busted. Better luck next deal." };
      if (r.net < 0) return { mood: "aww", line: "Dealer takes it. Stay in the game." };
      return { mood: "idle", line: "Push — your chips ride again." };
    }
  }
  if (v.phase === "insurance") return { mood: "point", line: "Dealer shows an Ace — insurance?" };
  if (v.phase === "dealer") return { mood: "point", line: "Dealer plays it out…" };
  if (v.phase === "player") return { mood: "idle", line: "Your move — hit or stand?" };
  return { mood: "idle", line: "Place your bets, please." };
}

/** Paint the #bj-dealer avatar = dealer-<girl>-<emotion>, falling back to idle.
 *  Mirrors setDealerAvatar but scoped to the blackjack window. */
function setBjDealerAvatar(emotion) {
  const av = document.querySelector("#bj-dealer .cd-avatar");
  if (!av) return;
  const want = `dealer-${crapsDealerGirl}-${emotion}`;
  const key = hasSprite(want) ? want : hasSprite(`dealer-${crapsDealerGirl}-idle`) ? `dealer-${crapsDealerGirl}-idle` : null;
  if (!key || av.dataset.shown === key) return;
  av.dataset.shown = key;
  av.style.backgroundImage = `url(/sprites/${key}.png)`;
  av.classList.add("has-sprite");
}

/** Update the blackjack dealer window (avatar + bubble) from the current state. */
function updateBjDealer(now) {
  const { mood, line } = bjDealerReaction(now);
  setBjDealerAvatar(mood);
  bjDealerMood = mood;
  if (line !== bjDealerLine) {
    bjDealerLine = line;
    const el = $("bj-dealer-line");
    if (el) {
      el.textContent = line;
      el.classList.remove("pop");
      void el.offsetWidth;
      el.classList.add("pop");
    }
  }
}

function drawDealerAnim(now) {
  const d = state.view.dealer;
  const n = d.cards.length;
  const baseX = CW / 2 - ((n - 1) * OVERLAP) / 2 - CARD_W / 2;
  d.cards.forEach((c, i) => drawAnimCard(baseX + i * OVERLAP, 70, c, `D${i}`, now, false));
  const reveal = d.reveal || state.view.phase === "settle";
  const shown = shownCards(d.cards, "D", now);
  if (!shown.length) return;
  const v = handTotal(shown);
  let label;
  let busted = false;
  if (!reveal) {
    label = `${v.total}+`; // during play only the upcard is face-up
  } else {
    const allShown = shown.length === d.cards.length;
    busted = v.total > 21 && allShown;
    label = v.total > 21 ? "BUST" : `${v.soft ? "Soft " : ""}${v.total}`;
  }
  drawBadge(CW / 2, 70 + CARD_H + 22, label, busted ? "#e5715f" : "#0a1611");
}

function drawSeatsAnim(now) {
  const seats = state.view.seats.filter(Boolean);
  if (!seats.length) return;
  const me = state.you.seatIdx;
  const slotW = Math.min(300, (CW - 80) / seats.length);
  const totalW = slotW * seats.length;
  let x0 = (CW - totalW) / 2;
  const baseY = 470;

  seats.forEach((seat, k) => {
    const cx = x0 + slotW * k + slotW / 2;
    const isMe = seat.idx === me;
    const acting = state.view.toAct && state.view.toAct.seat === seat.idx;

    const hands = seat.hands.length ? seat.hands : [{ cards: [], value: { total: 0 }, bet: seat.bet }];
    const handGap = 14;
    const handW = (h) => Math.max(CARD_W, (h.cards.length - 1) * OVERLAP + CARD_W);
    const groupW = hands.reduce((a, h) => a + handW(h), 0) + handGap * (hands.length - 1);
    let hx = cx - groupW / 2;

    hands.forEach((h, hi) => {
      const w = handW(h);
      const activeHand = acting && seat.handIdx === hi;
      h.cards.forEach((c, i) => drawAnimCard(hx + i * OVERLAP, baseY, c, `S${seat.idx}H${hi}C${i}`, now, activeHand));
      const shown = shownCards(h.cards, `S${seat.idx}H${hi}C`, now);
      if (shown.length) {
        const v = handTotal(shown);
        const allShown = shown.length === h.cards.length;
        const label = v.total > 21 ? "BUST" : allShown && h.blackjack ? "BJ" : `${v.soft ? "Soft " : ""}${v.total}`;
        const color = v.total > 21 ? "#e5715f" : allShown && h.blackjack ? "#e7c66b" : "#0a1611";
        drawBadge(hx + w / 2, baseY - 16, label, color);
      }
      hx += w + handGap;
    });

    if (seat.bet > 0) drawChipStack(cx, baseY + CARD_H + 30, seat.bet);
    drawNamePlate(cx, baseY + CARD_H + 64, seat, isMe, acting);
  });
}

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawCard(x, y, card, _dummy, highlight) {
  ctx.save();
  if (highlight) {
    ctx.shadowColor = "rgba(231,198,107,0.9)";
    ctx.shadowBlur = 22;
  }
  if (!card || card.down) {
    if (hasSprite("card-back")) {
      ctx.drawImage(sprite("card-back"), x, y, CARD_W, CARD_H);
      ctx.restore();
      return;
    }
    roundRect(x, y, CARD_W, CARD_H, 9);
    const g = ctx.createLinearGradient(x, y, x + CARD_W, y + CARD_H);
    g.addColorStop(0, "#16324a");
    g.addColorStop(1, "#0c2236");
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = "rgba(231,198,107,0.55)";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.fillStyle = "rgba(231,198,107,0.18)";
    for (let gy = y + 14; gy < y + CARD_H - 10; gy += 12) {
      for (let gx = x + 12; gx < x + CARD_W - 8; gx += 12) ctx.fillRect(gx, gy, 5, 5);
    }
    ctx.restore();
    return;
  }
  const faceKey = `card-${card.r}${card.s}`;
  if (hasSprite(faceKey)) {
    ctx.drawImage(sprite(faceKey), x, y, CARD_W, CARD_H);
    ctx.restore();
    return;
  }
  roundRect(x, y, CARD_W, CARD_H, 9);
  ctx.fillStyle = "#f7f4ec";
  ctx.fill();
  ctx.strokeStyle = "rgba(0,0,0,0.25)";
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.shadowBlur = 0;
  const color = isRed(card.s) ? "#c0392b" : "#1c2530";
  ctx.fillStyle = color;
  ctx.textAlign = "left";
  ctx.font = "800 18px 'M PLUS Rounded 1c', system-ui, sans-serif";
  ctx.fillText(card.r, x + 7, y + 22);
  ctx.font = "700 16px system-ui, sans-serif";
  ctx.fillText(SUIT[card.s], x + 7, y + 40);
  ctx.textAlign = "center";
  ctx.font = "700 34px system-ui, sans-serif";
  ctx.fillText(SUIT[card.s], x + CARD_W / 2, y + CARD_H / 2 + 16);
  ctx.restore();
}

function drawBadge(cx, cy, text, fg) {
  ctx.save();
  ctx.font = "800 15px 'M PLUS Rounded 1c', system-ui, sans-serif";
  const w = ctx.measureText(text).width + 18;
  roundRect(cx - w / 2, cy - 13, w, 24, 12);
  ctx.fillStyle = "rgba(247,244,236,0.92)";
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, cx, cy);
  ctx.restore();
}

function drawChipStack(cx, cy, amount) {
  ctx.save();
  const colors = { 500: "#8156c9", 100: "#2b2f36", 25: "#3aa564", 5: "#d24b4b" };
  let remaining = amount;
  let stackY = cy;
  const order = [500, 100, 25, 5];
  let drawn = 0;
  for (const denom of order) {
    let count = Math.floor(remaining / denom);
    remaining -= count * denom;
    count = Math.min(count, 4);
    const chipKey = `chip-${denom}`;
    const chipImg = hasSprite(chipKey) ? sprite(chipKey) : null;
    for (let i = 0; i < count && drawn < 8; i++) {
      if (chipImg) {
        ctx.drawImage(chipImg, cx - 20, stackY - 20, 40, 40);
      } else {
        ctx.beginPath();
        ctx.ellipse(cx, stackY, 17, 7, 0, 0, Math.PI * 2);
        ctx.fillStyle = colors[denom];
        ctx.fill();
        ctx.strokeStyle = "rgba(255,255,255,0.5)";
        ctx.setLineDash([3, 3]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      stackY -= 6;
      drawn++;
    }
  }
  ctx.fillStyle = "#f4efe2";
  ctx.font = "800 14px 'M PLUS Rounded 1c', system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(amount.toLocaleString(), cx, cy + 22);
  ctx.restore();
}

function drawNamePlate(cx, cy, seat, isMe, acting) {
  ctx.save();
  const label = `${seat.name}${isMe ? " (you)" : ""}`;
  ctx.font = "700 14px 'M PLUS Rounded 1c', system-ui, sans-serif";
  const w = Math.max(120, ctx.measureText(label).width + 24);
  roundRect(cx - w / 2, cy - 14, w, 28, 14);
  ctx.fillStyle = acting ? "rgba(231,198,107,0.22)" : "rgba(0,0,0,0.3)";
  ctx.fill();
  ctx.strokeStyle = acting ? "rgba(231,198,107,0.85)" : isMe ? "rgba(231,198,107,0.4)" : "rgba(255,255,255,0.12)";
  ctx.lineWidth = acting ? 2 : 1;
  ctx.stroke();
  ctx.fillStyle = "#f4efe2";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label, cx, cy);
  ctx.restore();
}

// ---------------------------------------------------------------------------
// timer ring (DOM, local countdown)
// ---------------------------------------------------------------------------
const RING_LEN = 2 * Math.PI * 17;
els.ringFg.style.strokeDasharray = String(RING_LEN);
// Called every frame from drawFrame() (the single raf loop).
function tickRingFrame() {
  if (mode === "table" && state && deadlineAt != null && !els.ring.hidden) {
    const remain = Math.max(0, deadlineAt - Date.now());
    const frac = deadlineSpan ? remain / deadlineSpan : 0;
    els.ringFg.style.strokeDashoffset = String(RING_LEN * (1 - frac));
    els.timerNum.textContent = Math.ceil(remain / 1000);
    els.ring.classList.toggle("low", remain < 5000);
  }
}
requestAnimationFrame(drawFrame); // start the continuous render + reveal loop

// ---------------------------------------------------------------------------
// input
// ---------------------------------------------------------------------------
document.querySelectorAll(".chip").forEach((c) =>
  c.addEventListener("click", () => {
    const cur = currentBet();
    send({ t: "bet", amount: cur + Number(c.dataset.chip) });
    sfx.chip();
  })
);
els.clearBtn.addEventListener("click", () => send({ t: "clearBet" }));
els.dealBtn.addEventListener("click", () => send({ t: "deal" }));
$("ins-yes").addEventListener("click", () => send({ t: "insurance", take: true }));
$("ins-no").addEventListener("click", () => send({ t: "insurance", take: false }));
document.querySelectorAll("#action-row .act").forEach((b) =>
  b.addEventListener("click", () => !b.disabled && send({ t: "action", move: b.dataset.move }))
);

function currentBet() {
  const me = state?.you.seatIdx;
  return me >= 0 && state.view.seats[me] ? state.view.seats[me].bet : 0;
}

const KEY = {
  h: () => act("hit"), s: () => act("stand"), d: () => act("double"),
  p: () => act("split"), r: () => act("surrender"),
  c: () => state?.view.phase === "betting" && send({ t: "clearBet" }),
  y: () => state?.view.phase === "insurance" && send({ t: "insurance", take: true }),
  n: () => state?.view.phase === "insurance" && send({ t: "insurance", take: false }),
  "1": () => quickBet(5), "2": () => quickBet(25), "3": () => quickBet(100), "4": () => quickBet(500),
};
function act(move) {
  if (mode === "table" && state?.view.phase === "player" && (state.view.legal || []).includes(move)) {
    send({ t: "action", move });
  }
}
function quickBet(n) {
  if (mode === "table" && state?.view.phase === "betting" && n <= state.you.chips) {
    send({ t: "bet", amount: currentBet() + n });
    sfx.chip();
  }
}
window.addEventListener("keydown", (e) => {
  if (e.target.tagName === "INPUT" || e.metaKey || e.ctrlKey) return;
  if (mode !== "table") return;
  if (e.key === "Enter" && state?.view.phase === "betting" && !els.dealBtn.disabled) {
    send({ t: "deal" });
    return;
  }
  const fn = KEY[e.key.toLowerCase()];
  if (fn) {
    e.preventDefault();
    fn();
  }
});

function flashHint(text) {
  els.hint.innerHTML = `<b style="color:var(--bad)">${esc(text)}</b>`;
  setTimeout(() => state && (els.hint.innerHTML = hintText(state.view, state.you.seatIdx, hintOn ? currentAdvice() : null)), 1800);
}

// odds dialog (opened from the M menu) + rules tooltip
$("odds-close").addEventListener("click", () => (els.oddsDialog.hidden = true));
els.oddsDialog.addEventListener("click", (e) => e.target === els.oddsDialog && (els.oddsDialog.hidden = true));
$("rules-strip").addEventListener("mouseenter", (e) => showTip(e, "Terrabyte Standard: 6-deck, dealer stands soft 17, blackjack pays 3:2, double-after-split, late surrender. House edge ≈ 0.33% with basic strategy."));
$("rules-strip").addEventListener("mouseleave", () => (els.tooltip.hidden = true));
function showTip(e, text) {
  els.tooltip.textContent = text;
  els.tooltip.hidden = false;
  const r = e.target.getBoundingClientRect();
  els.tooltip.style.left = r.left + "px";
  els.tooltip.style.top = r.bottom + 8 + "px";
}

function randomName() {
  const a = ["Ace", "Lucky", "Byte", "Chip", "Dealer", "Shark", "Royal", "Neon"];
  const b = ["Runner", "Spade", "Bit", "Flush", "Stack", "Card", "Joker", "Seven"];
  return `${a[(Math.random() * a.length) | 0]}${b[(Math.random() * b.length) | 0]}`;
}

// ---------------------------------------------------------------------------
// Wii HOME overlay (local cosmetic pause; the authoritative server clock keeps
// running for fairness at a shared table — see HANDOFF).
// ---------------------------------------------------------------------------
window.addEventListener("arcade:home-open", () => {
  homePaused = true; // local cosmetic pause + mute; the authoritative server clock keeps running
  document.body.classList.add("home-paused");
  toggleMenu(false); // don't leave our menu open behind the Wii overlay
});
window.addEventListener("arcade:home-close", () => {
  homePaused = false;
  document.body.classList.remove("home-paused");
});
// NOTE: per the arcade convention, Esc opens the shared Wii/arcade overlay ONLY —
// this game's settings live in the M menu below, NOT in registerGameMenu.

// ---------------------------------------------------------------------------
// M menu (this game's own settings) — opened with M or the ☰ Menu button
// ---------------------------------------------------------------------------
function toggleMenu(force) {
  const open = force == null ? els.gameMenu.hidden : force;
  els.gameMenu.hidden = !open;
}
document.querySelectorAll(".menu-open").forEach((b) => b.addEventListener("click", () => toggleMenu(true)));
$("menu-close").addEventListener("click", () => toggleMenu(false));
els.gameMenu.addEventListener("click", (e) => e.target === els.gameMenu && toggleMenu(false));
$("m-hint").addEventListener("click", () => setHint(!hintOn));
$("m-sound").addEventListener("click", () => setSound(!soundOn));
$("m-odds").addEventListener("click", () => { els.oddsDialog.hidden = false; toggleMenu(false); });
$("m-rewards").addEventListener("click", () => { openRewards(); toggleMenu(false); });
$("m-lobby").addEventListener("click", () => { send({ t: "leaveTable" }); toggleMenu(false); });

// ---------------------------------------------------------------------------
// Rewards / spins (the cross-game CYCLES top-up)
// ---------------------------------------------------------------------------
let spinning = false;
function openRewards() {
  els.rewardsDialog.hidden = false;
  renderSpinControls();
  send({ t: "lender" }); // refresh the Greedy Byte's Hall of Debt (the 4th tier)
  renderLender();
}
document.querySelectorAll(".rewards-open").forEach((b) => b.addEventListener("click", openRewards));
$("rewards-close").addEventListener("click", () => (els.rewardsDialog.hidden = true));
els.rewardsDialog.addEventListener("click", (e) => e.target === els.rewardsDialog && (els.rewardsDialog.hidden = true));
document.querySelectorAll(".spin-go").forEach((b) =>
  b.addEventListener("click", () => {
    if (spinning) return;
    const kind = b.dataset.kind;
    if (spinReadyInMs(kind) > 0) return;
    send({ t: "spin", kind });
  })
);

const WHEELS = { regular: REGULAR_WHEEL, super: SUPER_WHEEL };
const fmt = (n) => (n >= 1000 ? `${n / 1000}k` : String(n));

/** Build a wheel's segments once (conic-gradient slices + radial labels). */
function buildWheel(kind) {
  const el = $(`wheel-${kind}`);
  if (el.dataset.built) return;
  const wheel = WHEELS[kind];
  const n = wheel.length;
  const slice = 360 / n;
  const cols = kind === "super" ? ["#b066ff", "#7a3fd0"] : ["#2f9e63", "#1f6b4a"];
  const stops = wheel.map((_, i) => `${i % 2 ? cols[1] : cols[0]} ${i * slice}deg ${(i + 1) * slice}deg`);
  el.style.background = `conic-gradient(${stops.join(",")})`;
  el.innerHTML = wheel
    .map((seg, i) => {
      const ang = i * slice + slice / 2;
      return `<span class="wseg" style="transform:rotate(${ang}deg) translateY(-64px) rotate(${-ang}deg)">${fmt(seg.amount)}</span>`;
    })
    .join("");
  el.dataset.built = "1";
}

function spinReadyInMs(kind) {
  return readyInMs(kind, kind === "super" ? spinState.superAt : spinState.regularAt, Date.now());
}

/** Update both spin cards: countdown labels + enabled/disabled spin buttons. */
function renderSpinControls() {
  buildWheel("regular");
  buildWheel("super");
  for (const kind of ["regular", "super"]) {
    const btn = $(`spin-${kind}`);
    const left = spinReadyInMs(kind);
    if (spinning) continue;
    if (left <= 0) {
      btn.disabled = false;
      btn.textContent = "Spin";
    } else {
      btn.disabled = true;
      btn.textContent = fmtCountdown(left);
    }
  }
  // sudoku card: build the difficulty picker, then show Play (ready) or a countdown
  buildSudokuLevels();
  if (!sudokuActive) {
    const sLeft = sudokuReadyInMs();
    const play = $("sudoku-play");
    play.disabled = sLeft > 0;
    play.textContent = sLeft > 0 ? fmtCountdown(sLeft) : "Play";
  }
  // surface a "ready" dot on the Rewards buttons + nudge when broke
  const anyReady = spinReadyInMs("regular") <= 0 || spinReadyInMs("super") <= 0 || sudokuReadyInMs() <= 0;
  document.querySelectorAll(".rw-dot").forEach((d) => (d.hidden = !anyReady));
  document.querySelectorAll(".rewards-open").forEach((b) => b.classList.toggle("ready", anyReady));
  const broke = (lastChips || 0) < 50 && anyReady;
  document.querySelectorAll(".rewards-open").forEach((b) => b.classList.toggle("nudge", broke));
}

// ---------------------------------------------------------------------------
// sudoku reward — request a puzzle, render a 9×9 grid, submit for 25,000
// ---------------------------------------------------------------------------
let sudokuActive = false;
let sudokuPuzzle = null;
let sudokuGeom = SUDOKU_LEVELS[DEFAULT_LEVEL];
let sudokuLevel = DEFAULT_LEVEL;

/** Build the difficulty picker from the shared level table (kept in sync). */
function buildSudokuLevels() {
  const wrap = $("sudoku-levels");
  if (!wrap || wrap.dataset.built) return;
  wrap.innerHTML = Object.values(SUDOKU_LEVELS)
    .map(
      (l) =>
        `<button class="sudoku-lvl${l.key === sudokuLevel ? " sel" : ""}" data-level="${l.key}" type="button">` +
        `<b>${l.grid}</b><span>${l.label}</span><em>${l.prize.toLocaleString()}</em></button>`
    )
    .join("");
  wrap.querySelectorAll(".sudoku-lvl").forEach((b) =>
    b.addEventListener("click", () => {
      sudokuLevel = b.dataset.level;
      wrap.querySelectorAll(".sudoku-lvl").forEach((x) => x.classList.toggle("sel", x === b));
    })
  );
  wrap.dataset.built = "1";
}

$("sudoku-play").addEventListener("click", () => {
  if (sudokuActive || sudokuReadyInMs() > 0) return;
  send({ t: "sudokuStart", level: sudokuLevel });
});
$("sudoku-cancel").addEventListener("click", closeSudoku);
$("sudoku-claim").addEventListener("click", () => {
  const grid = collectSudoku();
  if (grid.includes(0)) {
    $("sudoku-msg").textContent = "Fill every cell first.";
    return;
  }
  $("sudoku-msg").textContent = "Checking…";
  send({ t: "sudokuSolve", grid });
});

/** A `sudoku` message: render the puzzle grid (any size) for solving. */
function onSudoku(msg) {
  const geom = SUDOKU_LEVELS[msg.level] || SUDOKU_LEVELS[DEFAULT_LEVEL];
  const n = geom.n;
  if (!Array.isArray(msg.puzzle) || msg.puzzle.length !== n * n) return;
  els.rewardsDialog.hidden = false;
  sudokuPuzzle = msg.puzzle.map((x) => Math.floor(Number(x)) || 0);
  sudokuGeom = geom;
  sudokuActive = true;
  if (!msg.unlock) window.__arcadeHome?.unlockAchievement?.("casino-desperate");
  if (msg.unlock) window.__arcadeHome?.unlockAchievement?.("casino-extremely-desperate");
  $("reveal-sudoku").classList.remove("show");
  $("reveal-sudoku").textContent = "";
  $("sudoku-msg").textContent = "";
  renderSudokuGrid(sudokuPuzzle, geom);
  $("sudoku-claim").textContent = `Claim ${(msg.prize || geom.prize).toLocaleString()}`;
  $("sudoku-launch").hidden = true;
  $("sudoku-grid").hidden = false;
  $("sudoku-actions").hidden = false;
}

function renderSudokuGrid(puzzle, geom) {
  const { n, bh, bw } = geom;
  const grid = $("sudoku-grid");
  grid.innerHTML = "";
  // bigger cells for the smaller grids (a 4×4 reads huge, a 9×9 stays compact)
  const size = n <= 4 ? 54 : n <= 6 ? 42 : 30;
  grid.style.setProperty("--scell", `${size}px`);
  grid.style.gridTemplateColumns = `repeat(${n}, var(--scell))`;
  grid.style.gridAutoRows = "var(--scell)";
  for (let i = 0; i < n * n; i++) {
    const r = Math.floor(i / n), c = i % n;
    let cell;
    if (puzzle[i]) {
      cell = document.createElement("div");
      cell.className = "scell given";
      cell.textContent = String(puzzle[i]);
    } else {
      cell = document.createElement("input");
      cell.className = "scell";
      cell.maxLength = 1;
      cell.inputMode = "numeric";
      cell.dataset.i = String(i);
      cell.addEventListener("input", () => {
        cell.value = cell.value.replace(/[^1-9]/g, "").slice(0, 1);
        if (Number(cell.value) > n) cell.value = ""; // only digits 1..n are legal
      });
    }
    if ((c + 1) % bw === 0 && c !== n - 1) cell.classList.add("br"); // box edge (right)
    if ((r + 1) % bh === 0 && r !== n - 1) cell.classList.add("bb"); // box edge (bottom)
    grid.appendChild(cell);
  }
}

function collectSudoku() {
  const grid = sudokuPuzzle.slice();
  $("sudoku-grid").querySelectorAll("input.scell").forEach((inp) => {
    grid[Number(inp.dataset.i)] = Number(inp.value) || 0;
  });
  return grid;
}

function closeSudoku() {
  sudokuActive = false;
  sudokuPuzzle = null;
  $("sudoku-grid").hidden = true;
  $("sudoku-grid").innerHTML = "";
  $("sudoku-actions").hidden = true;
  $("sudoku-launch").hidden = false;
  renderSpinControls();
}

function onSudokuSolved(amount) {
  sudokuActive = false;
  sudokuPuzzle = null;
  $("sudoku-grid").hidden = true;
  $("sudoku-grid").innerHTML = "";
  $("sudoku-actions").hidden = true;
  $("sudoku-launch").hidden = false;
  const reveal = $("reveal-sudoku");
  reveal.innerHTML = `+${amount.toLocaleString()} <span>BYTECOINS</span> · nice solve!`;
  reveal.classList.add("show");
  sfx.win();
  renderSpinControls();
}

function fmtCountdown(ms) {
  const s = Math.ceil(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${String(sec).padStart(2, "0")}s`;
  return `${sec}s`;
}

/** A `spins` message: update availability + chips; animate a fresh result. */
function onSpins(msg) {
  // NB: timestamps are ~1.78e12 — never use `| 0` (it truncates to 32-bit).
  spinState = {
    regularAt: Math.floor(Number(msg.regularAt) || 0),
    superAt: Math.floor(Number(msg.superAt) || 0),
    sudokuAt: Math.floor(Number(msg.sudokuAt) || 0),
  };
  if (typeof msg.chips === "number") {
    const display = mode === "lobby" ? null : els.bankroll;
    noteChips(msg.chips, display); // persists chips + the updated reward times
    (mode === "lobby" ? els.lobbyChips : els.chips).textContent = msg.chips.toLocaleString();
  } else {
    persist();
  }
  if (msg.result && msg.result.kind === "sudoku") onSudokuSolved(msg.result.amount);
  else if (msg.result) animateSpin(msg.result.kind, msg.result.amount);
  else renderSpinControls();
}

function sudokuReadyInMs() {
  return Math.max(0, SUDOKU_MS - (Date.now() - spinState.sudokuAt));
}

/** Spin the wheel to the winning segment, then reveal the prize. */
function animateSpin(kind, amount) {
  els.rewardsDialog.hidden = false;
  buildWheel(kind);
  const wheel = $(`wheel-${kind}`);
  const reveal = $(`reveal-${kind}`);
  const segs = WHEELS[kind];
  const idx = segs.findIndex((s) => s.amount === amount);
  const slice = 360 / segs.length;
  spinning = true;
  $(`spin-${kind}`).disabled = true;
  $(`spin-${kind}`).textContent = "…";
  reveal.textContent = "";
  reveal.classList.remove("show");
  // land the winning slice centre under the top pointer, after 5 full turns
  const target = 360 * 5 - (idx * slice + slice / 2);
  wheel.style.transition = "none";
  wheel.style.transform = "rotate(0deg)";
  void wheel.offsetWidth; // reflow so the next transition runs
  wheel.style.transition = "transform 3.6s cubic-bezier(0.17, 0.67, 0.16, 1)";
  wheel.style.transform = `rotate(${target}deg)`;
  let t = 0;
  const tick = setInterval(() => sfx.card(), 140); // ratchet clicks
  setTimeout(() => {
    clearInterval(tick);
    reveal.innerHTML = `+${amount.toLocaleString()} <span>BYTECOINS</span>`;
    reveal.classList.add("show");
    sfx.win();
    spinning = false;
    renderSpinControls();
  }, 3700);
}

// tick the spin countdowns / readiness ~1×/s
setInterval(() => {
  if (!els.rewardsDialog.hidden && !spinning) renderSpinControls();
  else if (els.rewardsDialog.hidden) {
    const anyReady = spinReadyInMs("regular") <= 0 || spinReadyInMs("super") <= 0;
    document.querySelectorAll(".rw-dot").forEach((d) => (d.hidden = !anyReady));
    document.querySelectorAll(".rewards-open").forEach((b) => {
      b.classList.toggle("ready", anyReady);
      b.classList.toggle("nudge", (lastChips || 0) < 50 && anyReady);
    });
  }
}, 1000);

// ---------------------------------------------------------------------------
// The Greedy Lender — free loans + the public Hall of Debt
// ---------------------------------------------------------------------------
// The lender is the 4th tier INSIDE the FREE MONEY (rewards) modal — no separate
// dialog. openRewards() pulls a fresh Hall of Debt and renders it.
$("lender-borrow").addEventListener("click", () => {
  // while cut off, the same CTA starts the 6×6 unlock puzzle instead of borrowing
  if (loanState.locked) { send({ t: "sudokuStart", level: "easy", unlock: true }); sfx.chip(); return; }
  send({ t: "borrow" });
  sfx.chip();
});
$("lender-repay-btn").addEventListener("click", () => {
  const amt = Math.max(0, Math.floor(Number($("lender-repay-amt").value) || 0));
  if (amt > 0) { send({ t: "repay", amount: amt }); $("lender-repay-amt").value = ""; sfx.chip(); }
});
$("lender-repay-all").addEventListener("click", () => {
  if (loanState.loan > 0) { send({ t: "repay", amount: loanState.loan }); sfx.chip(); }
});

function onLender(msg) {
  if (msg.you) {
    loanState = {
      loan: msg.you.loan || 0,
      borrowed: msg.you.borrowed || 0,
      loanAt: msg.you.loanAt || 0,
      borrowedSince: msg.you.borrowedSince || 0,
      locked: !!msg.you.locked,
      dueInMs: msg.you.dueInMs,
      // live-counter snapshot — count down locally from receipt (no clock skew)
      nextTickInMs: msg.you.nextTickInMs,
      tickMs: msg.tickMs || 5 * 60 * 1000,
      ratePct: msg.ratePct || 1,
      dueMs: msg.dueMs || DAY_MS_C,
      recvAt: Date.now(),
    };
    if (typeof msg.you.chips === "number") {
      const display = mode === "lobby" ? null : els.bankroll;
      noteChips(msg.you.chips, display); // persists chips + the loan
      (mode === "lobby" ? els.lobbyChips : els.chips).textContent = msg.you.chips.toLocaleString();
    } else {
      persist();
    }
  }
  if (msg.board) lenderBoard = msg;
  if (msg.result && msg.result.kind === "repaid") {
    flashAnywhere(`${esc(msg.result.by)} paid ${Number(msg.result.amount).toLocaleString()} off your tab!`);
    sfx.win();
  } else if (msg.result && msg.result.kind === "unlocked") {
    if (sudokuActive) closeSudoku(); // the 6×6 unlock puzzle clears once it's solved
    $("reveal-sudoku").innerHTML = "Back in the Greedy Byte's good graces — <span>for now</span>";
    $("reveal-sudoku").classList.add("show");
    flashAnywhere("The Greedy Byte lets you back in… +1% every 5 minutes now. Pay up.");
    sfx.win();
  } else if (msg.result && msg.result.kind === "borrow") {
    sfx.chip();
    window.__arcadeHome?.unlockAchievement?.("casino-really-desperate");
  }
  updateLoanBadge();
  if (!els.rewardsDialog.hidden) renderLender();
}

function updateLoanBadge() {
  // the debt badge + "owes" warning ride on the FREE MONEY button now
  document.querySelectorAll(".loan-badge").forEach((el) => {
    el.hidden = !(loanState.loan > 0);
    if (loanState.loan > 0) el.textContent = fmt(loanState.loan);
  });
  document.querySelectorAll(".rewards-open").forEach((b) => {
    b.classList.toggle("owes", loanState.loan > 0);
    b.classList.toggle("overdue", !!loanState.locked); // red pulse when cut off
  });
}

function flashAnywhere(text) {
  if (mode === "lobby") els.lobbyStatus.textContent = text;
  else if (state && (state.view.game || "") === "craps") els_craps.note.textContent = text;
  else flashHint(text);
}

const DAY_MS_C = 24 * 60 * 60 * 1000;

/** Precise ticking clock: h:mm:ss once over an hour, else m:ss. */
function fmtClock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(ss).padStart(2, "0")}`
    : `${m}:${String(ss).padStart(2, "0")}`;
}

/** Predict the owed + the two countdowns locally from the last server snapshot
 *  (no clock skew: everything counts down from `recvAt`). The server re-syncs us
 *  exactly on the next lender message, so any drift is corrected on the next action. */
function lenderLive() {
  const L = loanState;
  const elapsed = Math.max(0, Date.now() - (L.recvAt || Date.now()));
  const base = L.loan || 0;
  let owed = base;
  let nextIn = null;
  if (base > 0 && L.nextTickInMs != null) {
    const tickMs = L.tickMs || 300000;
    let ticks = 0;
    if (elapsed >= L.nextTickInMs) {
      ticks = 1 + Math.floor((elapsed - L.nextTickInMs) / tickMs);
      nextIn = tickMs - ((elapsed - L.nextTickInMs) % tickMs);
    } else {
      nextIn = L.nextTickInMs - elapsed;
    }
    owed = Math.round(base * Math.pow(1 + (L.ratePct || 1) / 100, ticks));
  }
  const dueLeft = L.dueInMs != null ? Math.max(0, L.dueInMs - elapsed) : null;
  return { owed, nextIn, dueLeft };
}

/** Repaint the live owed + the deadline / next-tick clocks (driven by a 1s interval). */
function updateLenderCounters() {
  const due = $("lender-due");
  const tick = $("lender-nexttick");
  const loanEl = $("lender-loan");
  if (loanState.locked) {
    if (loanEl) loanEl.textContent = (loanState.loan || 0).toLocaleString();
    if (due) { due.textContent = "DEFAULTED"; due.classList.add("danger"); }
    if (tick) tick.textContent = "interest still running";
    return;
  }
  if ((loanState.loan || 0) <= 0) {
    if (loanEl) loanEl.textContent = "0";
    if (due) { due.textContent = "—"; due.classList.remove("danger"); }
    if (tick) tick.textContent = "no tab";
    return;
  }
  const { owed, nextIn, dueLeft } = lenderLive();
  if (loanEl) loanEl.textContent = owed.toLocaleString();
  if (due) {
    due.textContent = dueLeft != null ? fmtClock(dueLeft) : "—";
    due.classList.toggle("danger", dueLeft != null && dueLeft < 60 * 60 * 1000); // red under 1h
  }
  if (tick) tick.textContent = nextIn != null ? `+${loanState.ratePct || 1}% in ${fmtClock(nextIn)}` : "";
}

// drive the live counters once a second while the FREE MONEY modal is open + a tab is running
setInterval(() => {
  if (els.rewardsDialog && !els.rewardsDialog.hidden && (loanState.loan > 0 || loanState.locked)) updateLenderCounters();
}, 1000);

function renderLender() {
  const m = lenderBoard;
  const owed = loanState.loan || 0;
  $("lender-loan").textContent = owed.toLocaleString();
  $("lender-borrowed").textContent = (loanState.borrowed || 0).toLocaleString();
  const chunk = (m && m.chunk) || 10_000;
  const tier = $("lender-tier");
  if (tier) tier.classList.toggle("locked", !!loanState.locked);

  // while cut off, the borrow CTA becomes the 6×6-unlock CTA (still clickable)
  const borrowBtn = $("lender-borrow");
  borrowBtn.disabled = false;
  borrowBtn.classList.toggle("locked", !!loanState.locked);
  borrowBtn.textContent = loanState.locked ? "Solve a 6×6 to unlock" : `Borrow ${chunk.toLocaleString()}`;

  // status line: the loan-shark terms (1% / 5 min, the 1-day deadline, the lockout)
  const status = $("lender-status");
  if (status) {
    if (owed <= 0) {
      status.innerHTML = "No tab. Borrow all you dare — but it's <b>+1% every 5 minutes</b>.";
    } else if (loanState.locked) {
      status.innerHTML = "<b class='lender-overdue'>DEFAULTED — you're cut off.</b> Solve a <b>6×6 sudoku</b> to face the Greedy Byte again. The interest keeps running.";
    } else {
      status.innerHTML = "Growing <b>+1% every 5 minutes</b> · pay it <b>all</b> off within <b>1 day</b> or you're cut off until you solve a 6×6.";
    }
  }
  updateLenderCounters();

  $("lender-repay-all").disabled = !(owed > 0);
  $("lender-repay-btn").disabled = !(owed > 0);
  $("lender-total").textContent = m && typeof m.totalOwed === "number" ? `· ${m.totalOwed.toLocaleString()} owed across the casino` : "";
  const board = $("lender-board");
  if (!m || !m.board || !m.board.length) {
    board.innerHTML = '<div class="lender-empty">Nobody owes a thing… yet. Be the first to run a tab.</div>';
    return;
  }
  board.innerHTML = "";
  m.board.forEach((row, i) => {
    const el = document.createElement("div");
    el.className = "lender-row" + (row.you ? " me" : "") + (row.locked ? " row-locked" : "");
    el.innerHTML =
      `<span class="lr-rank r${i + 1}">${i + 1}</span>` +
      `<span class="lr-name">${esc(row.name)}${row.you ? " (you)" : ""}${row.locked ? '<span class="lr-flag">CUT OFF</span>' : ""}</span>` +
      `<span class="lr-owe">${(row.loan || 0).toLocaleString()}<small>borrowed ${(row.borrowed || 0).toLocaleString()}</small></span>`;
    if (!row.you && row.loan > 0) {
      const btn = document.createElement("button");
      btn.className = "btn ghost lr-pay";
      btn.type = "button";
      btn.textContent = "Pay their tab";
      btn.addEventListener("click", () => { send({ t: "repayOther", pid: row.pid, amount: row.loan }); sfx.chip(); });
      el.appendChild(btn);
    }
    board.appendChild(el);
  });
}

// ---------------------------------------------------------------------------
// no-limit betting: custom amount + all-in (chips handled by the .chip tray)
// ---------------------------------------------------------------------------
function setBetTo(amount) {
  if (mode !== "table" || state?.view.phase !== "betting") return;
  const n = Math.max(0, Math.floor(Number(amount) || 0));
  if (n <= 0) return;
  send({ t: "bet", amount: n });
  sfx.chip();
}
els.setBet.addEventListener("click", () => {
  setBetTo(els.betInput.value);
  els.betInput.value = "";
});
els.betInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    setBetTo(els.betInput.value);
    els.betInput.value = "";
  }
});
els.allinBtn.addEventListener("click", () => {
  if (mode !== "table" || !state) return;
  setBetTo(currentBet() + state.you.chips); // your whole bankroll on top of the current bet
});

// keyboard: M toggles THIS game's menu (Esc is left to the arcade overlay).
window.addEventListener("keydown", (e) => {
  if (e.target.tagName === "INPUT" || e.metaKey || e.ctrlKey) return;
  if (e.key.toLowerCase() === "m") {
    e.preventDefault();
    toggleMenu(els.gameMenu.hidden);
  }
});

// ---------------------------------------------------------------------------
// UNO renderer + interactions (DOM; the felt canvas is for blackjack only)
// ---------------------------------------------------------------------------
const UNO_COLORS = { R: "#d63a3a", Y: "#e2b93b", G: "#3aa564", B: "#3a78d6", W: "#222" };
const UNO_SYMBOL = { skip: "⊘", reverse: "⇄", draw2: "+2", wild: "★", wild4: "+4" };
const UNO_ICON = { skip: "uno-skip", reverse: "uno-reverse", draw2: "uno-draw2", wild: "uno-wild", wild4: "uno-wild4" };
const unoLabel = (c) => (c.color === "W" ? (c.value === "wild4" ? "+4" : "WILD") : UNO_SYMBOL[c.value] || c.value);
let unoPendingPlay = -1; // hand index of a wild awaiting a colour pick

function unoCardEl(card, { faceUp = true, legal = true, idx = -1 } = {}) {
  const el = document.createElement(idx >= 0 ? "button" : "div");
  el.className = "ucard" + (card.color === "W" ? " w" : "") + (legal ? "" : " dim");
  if (faceUp) {
    el.style.setProperty("--uc", UNO_COLORS[card.color] || "#444");
    // action cards show the forged icon sprite (falls back to the Unicode symbol)
    const iconKey = UNO_ICON[card.value];
    if (iconKey && hasSprite(iconKey)) {
      el.innerHTML = `<span class="uc-icon" style="background-image:url(/sprites/${iconKey}.png)"></span>`;
      el.classList.add("has-icon");
    } else {
      el.innerHTML = `<span class="uc-v">${unoLabel(card)}</span>`;
    }
    if (card.color === "W") el.classList.add(`wc-${card.value}`);
  } else {
    el.classList.add("back");
    if (hasSprite("uno-back")) {
      el.classList.add("has-sprite");
      el.style.backgroundImage = "url(/sprites/uno-back.png)";
    } else {
      el.textContent = "UNO";
    }
  }
  if (idx >= 0) {
    el.type = "button";
    el.dataset.idx = String(idx);
  }
  return el;
}

function renderUno(msg) {
  const v = msg.view;
  const me = msg.you.seatIdx;
  const myTurn = v.current === me && v.phase === "playing";
  const seats = v.seats.filter(Boolean);

  // info bar
  const dir = v.direction === 1 ? "↻" : "↺";
  const curName = seats.find((s) => s.idx === v.current)?.name || "—";
  // a pending draw-stack (feedback #13): show the running +N so everyone sees the pressure
  const stackBadge =
    v.toDraw > 0
      ? ` · <span class="uno-stack">DRAW&nbsp;+${v.toDraw}${myTurn ? ` — stack a ${v.drawType === "wild4" ? "+4" : "+2"} or take ${v.toDraw}` : ""}</span>`
      : myTurn && v.drewThisTurn
      ? ` · <span class="uno-must">you drew — play it</span>`
      : "";
  els_uno.info.innerHTML =
    v.phase === "lobby"
      ? `<b>Waiting for players…</b> sit + we deal at 2+`
      : v.phase === "roundover"
      ? `<b>Round over</b>`
      : `<span class="uturn">${myTurn ? "Your turn" : esc(curName) + " to play"}</span> · pot <b>${(v.pot || 0).toLocaleString()}</b> · ${dir} · <span class="uswatch" style="background:${UNO_COLORS[v.activeColor] || "#444"}"></span>${stackBadge}`;

  // discard top + deck
  els_uno.discard.innerHTML = "";
  if (v.top) els_uno.discard.appendChild(unoCardEl(v.top, { legal: true }));
  if (v.activeColor && v.top && v.top.color === "W") {
    els_uno.discard.firstChild.style.setProperty("--uc", UNO_COLORS[v.activeColor]);
  }
  if (hasSprite("uno-back")) {
    els_uno.deck.classList.add("has-sprite");
    els_uno.deck.style.backgroundImage = "url(/sprites/uno-back.png)";
  }
  els_uno.deck.textContent = v.deckCount ?? "";

  // opponents
  els_uno.opp.innerHTML = "";
  const race = v.unoRace;
  for (const s of seats) {
    if (s.idx === me) continue;
    const atUno = race && race.seat === s.idx; // vulnerable — hasn't called yet
    const d = document.createElement("div");
    d.className = "uopp" + (s.idx === v.current ? " active" : "") + (atUno ? " at-uno" : "");
    const flag = atUno
      ? '<span class="uno-flag vuln">AT&nbsp;UNO!</span>'
      : s.saidUno
      ? '<span class="uno-flag safe">UNO&nbsp;✓</span>'
      : "";
    d.innerHTML =
      `<div class="uopp-name">${esc(s.name)}${flag}</div>` +
      `<div class="uopp-cards">${'<span class="umini"></span>'.repeat(Math.min(s.count, 8))}</div>` +
      `<div class="uopp-count">${s.count} card${s.count === 1 ? "" : "s"}</div>`;
    els_uno.opp.appendChild(d);
  }

  // your hand
  els_uno.hand.innerHTML = "";
  const mySeat = seats.find((s) => s.idx === me);
  const legal = new Set(v.legal || []);
  if (mySeat && mySeat.hand) {
    mySeat.hand.forEach((c, i) => {
      const playable = myTurn && legal.has(i);
      const el = unoCardEl(c, { legal: playable || !myTurn, idx: i });
      el.disabled = !playable;
      els_uno.hand.appendChild(el);
    });
  } else if (me < 0) {
    els_uno.hand.innerHTML = '<div class="uno-spectate">Spectating — you\'ll be dealt in next round</div>';
  }

  // controls — the Draw button doubles as "Take N" when a draw-stack is pending; there
  // is no Pass button anymore (feedback #13: forced play / auto-advance handles it).
  els_uno.draw.hidden = !v.canDraw;
  els_uno.draw.textContent = v.toDraw > 0 ? `Take ${v.toDraw}` : "Draw";
  // the UNO! button is a LIVE RACE button: shown to every seated player whenever someone
  // is at 1 card. The placer presses once to be safe; anyone else presses TWICE to catch
  // them (→ they draw 2). First to their threshold wins.
  const btn = els_uno.unoBtn;
  if (race && me >= 0) {
    btn.hidden = false;
    if (race.seat === me) {
      btn.textContent = "UNO!";
      btn.className = "btn uno-call call-me";
      btn.title = "Call your UNO before someone catches you!";
    } else {
      const placer = seats.find((s) => s.idx === race.seat);
      const mine = (race.catch && race.catch[me]) || 0;
      btn.textContent = `CATCH ${placer ? esc(placer.name) : ""}! (${mine}/2)`;
      btn.className = "btn uno-call catch";
      btn.title = "Press twice to catch them before they call UNO!";
    }
  } else {
    btn.hidden = true;
    btn.className = "btn uno-call";
  }
  els_uno.colorpick.hidden = unoPendingPlay < 0;

  // status line
  if (v.phase === "roundover" && v.winner != null) {
    const w = seats.find((s) => s.idx === v.winner);
    const iWon = v.winner === me;
    els_uno.status.textContent = iWon ? `You win the ${(v.pot || 0).toLocaleString()} pot!` : `${w ? w.name : "Someone"} took the pot.`;
    els_uno.status.className = "uno-status " + (iWon ? "win" : "");
    if (!unoSettleDone) {
      unoSettleDone = true;
      iWon ? sfx.win() : sfx.lose();
      if (iWon && seats.length >= 4) window.__arcadeHome?.unlockAchievement?.("casino-uno-win-4p");
    }
  } else {
    els_uno.status.textContent = "";
    els_uno.status.className = "uno-status";
    unoSettleDone = false;
  }
}
let unoSettleDone = false;

const els_uno = {
  info: $("uno-info"), discard: $("uno-discard"), deck: $("uno-deck"), opp: $("uno-opponents"),
  hand: $("uno-hand"), draw: $("uno-draw"), unoBtn: $("uno-uno"),
  colorpick: $("uno-colorpick"), status: $("uno-status"),
};

els_uno.hand.addEventListener("click", (e) => {
  const btn = e.target.closest(".ucard");
  if (!btn || btn.disabled || btn.dataset.idx == null) return;
  const idx = Number(btn.dataset.idx);
  const card = state?.view.seats[state.you.seatIdx]?.hand[idx];
  if (!card) return;
  if (card.color === "W") {
    unoPendingPlay = idx; // pick a colour first
    els_uno.colorpick.hidden = false;
  } else {
    send({ t: "play", idx });
    sfx.card();
  }
});
els_uno.colorpick.querySelectorAll(".cp").forEach((b) =>
  b.addEventListener("click", () => {
    if (unoPendingPlay < 0) return;
    send({ t: "play", idx: unoPendingPlay, color: b.dataset.color });
    unoPendingPlay = -1;
    els_uno.colorpick.hidden = true;
    sfx.card();
  })
);
els_uno.draw.addEventListener("click", () => { send({ t: "draw" }); sfx.deal(); });
els_uno.unoBtn.addEventListener("click", () => { send({ t: "uno" }); sfx.turn(); });

// ---------------------------------------------------------------------------
// CRAPS renderer + interactions (felt table, dice, shooter, countdown)
// ---------------------------------------------------------------------------
let crapsAmt = 25;
const DIE_PIPS = { 1: "⚀", 2: "⚁", 3: "⚂", 4: "⚃", 5: "⚄", 6: "⚅" };
const SEAT_COLORS = ["#e7c66b", "#3a78d6", "#3aa564", "#d63a3a", "#b066ff", "#e2913b", "#3ac0c0", "#d6519a"];
let crapsLastRollN = -1;
let crapsPrevPhase = "comeout"; // the phase BEFORE the latest roll → picks the dealer's call
const seatColor = (i) => SEAT_COLORS[i % SEAT_COLORS.length];

// the stage is a fixed canvas scaled to fit; the board occupies ~200,138 → 1440,672.
const CRAPS_STAGE_W = 1640;
const CRAPS_STAGE_H = 820;
// pod slots around the betting field. The local player takes the prominent bottom-centre
// slot; everyone else fills the perimeter (left/right rails + top-right + bottom corners).
const CRAPS_SLOTS = [
  { left: 4, top: 250 }, // left-upper (below the dealer window)
  { left: 4, top: 430 }, // left-lower
  { left: 1448, top: 196 }, // right-upper
  { left: 1448, top: 376 }, // right-lower
  { left: 1080, top: 8 }, // top-right (right of the dice box)
  { left: 1240, top: 690 }, // bottom-right
];
const CRAPS_YOU_SLOT = { left: 80, top: 690, w: 340 };

/** The stickman's call for the latest roll (depends on whether it hit on the come-out). */
function crapsDealerLine(v, prevPhase) {
  const r = v.lastRoll;
  if (!r) return "Place your bets — comin' out!";
  const t = r.total;
  if (prevPhase !== "point") { // the roll was a come-out
    if (t === 7 || t === 11) return `${t}! Front-line winner — pay the line!`;
    if (t === 2 || t === 3 || t === 12) return `Craps, ${t}. Line away — comin' out again.`;
    return `Point is ${t}. Mark it up and back it up!`;
  }
  if (t === 7) return "Seven out! Line away — a new shooter's up.";
  if (v.phase !== "point") return `Winner ${t}! Pay the line — same shooter, comin' out.`;
  return `${t}. No decision — roll 'em again.`;
}

// the dealer roster — a girl (1-5) is picked per session (persisted), her face reacts to rolls
let crapsDealerGirl = 1;
let crapsDealerMood = "idle";
try {
  let gn = parseInt(localStorage.getItem("byte-casino.dealerGirl"), 10);
  if (!(gn >= 1 && gn <= 5)) {
    gn = 1 + Math.floor(Math.random() * 5);
    localStorage.setItem("byte-casino.dealerGirl", String(gn));
  }
  crapsDealerGirl = gn;
} catch {
  crapsDealerGirl = 1 + Math.floor(Math.random() * 5);
}

/** Set "your dealer" (1-5) locally + persist it. Shared by blackjack and craps —
 *  one consistent dealer across games. Clears the cached avatar so it repaints. */
function setLocalDealerGirl(n) {
  if (!(n >= 1 && n <= 5)) return;
  crapsDealerGirl = n;
  try { localStorage.setItem("byte-casino.dealerGirl", String(n)); } catch {}
  const bj = document.querySelector("#bj-dealer .cd-avatar");
  if (bj) delete bj.dataset.shown;
}

/** The cute dealer emotion that fits the latest roll. */
function crapsDealerEmotion(v, prevPhase) {
  const r = v.lastRoll;
  if (!r) return "idle";
  const t = r.total;
  if (prevPhase !== "point") {
    if (t === 7 || t === 11) return "cheer"; // front-line winner
    if (t === 2 || t === 3 || t === 12) return "aww"; // craps
    return "point"; // a point is set
  }
  if (t === 7) return "aww"; // seven out
  if (v.phase !== "point") return "cheer"; // point made
  return "wow"; // no decision, dice stay out
}

/** Paint the dealer avatar = dealer-<girl>-<emotion>, falling back to her idle. */
function setDealerAvatar(emotion) {
  const av = document.querySelector("#craps-dealer .cd-avatar");
  if (!av) return;
  const want = `dealer-${crapsDealerGirl}-${emotion}`;
  const key = hasSprite(want) ? want : hasSprite(`dealer-${crapsDealerGirl}-idle`) ? `dealer-${crapsDealerGirl}-idle` : null;
  if (!key || av.dataset.shown === key) return;
  av.dataset.shown = key;
  av.style.backgroundImage = `url(/sprites/${key}.png)`;
  av.classList.add("has-sprite");
}

/** The colourful casino name for a dice combo. */
function crapsRollName(d1, d2) {
  const t = d1 + d2;
  const hard = d1 === d2;
  if (t === 2) return "Snake Eyes";
  if (t === 3) return "Acey-Deucey";
  if (t === 11) return "Yo-leven!";
  if (t === 12) return "Boxcars";
  if (t === 7) return "Big Red — Seven";
  if (hard) return `Hard ${t} (${d1}·${d2})`;
  if (t === 4) return "Little Joe";
  if (t === 5) return "Fever Five";
  if (t === 6) return "Sixie";
  if (t === 8) return "Eighter from Decatur";
  if (t === 9) return "Centerfield Nine";
  return "Big Ten";
}

let crapsRollAnimAt = 0; // when the current roll overlay started (also the client anti-spam gate)
let crapsRollTumble = null;
let crapsRollHide = null;
/** Cinematic big-dice roll: tumble random faces, land on the real dice, then the call. */
function playCrapsRoll(v, prevPhase, seats, me) {
  const ov = $("craps-roll-overlay");
  const r = v.lastRoll;
  if (!ov || !r) return;
  const shooter = seats.find((s) => s.idx === v.shooter);
  $("cro-by").textContent = (shooter ? shooter.name : "Shooter") + " shoots…";
  ov.classList.remove("result");
  ov.hidden = false;
  crapsRollAnimAt = Date.now();
  sfx.deal();
  clearInterval(crapsRollTumble);
  clearTimeout(crapsRollHide);
  const rnd = () => 1 + Math.floor(Math.random() * 6);
  setDie($("cro-d1"), rnd());
  setDie($("cro-d2"), rnd());
  crapsRollTumble = setInterval(() => {
    setDie($("cro-d1"), rnd());
    setDie($("cro-d2"), rnd());
  }, 80);
  setTimeout(() => {
    clearInterval(crapsRollTumble);
    setDie($("cro-d1"), r.d1);
    setDie($("cro-d2"), r.d2);
    ov.classList.add("result");
    $("cro-total").textContent = r.total;
    $("cro-name").textContent = crapsRollName(r.d1, r.d2);
    let sub = crapsDealerLine(v, prevPhase);
    const winner = seats.filter((s) => (s.lastDelta || 0) > 0).sort((a, b) => b.lastDelta - a.lastDelta)[0];
    if (winner) sub = `<b class="cro-win">${esc(winner.name)} +${winner.lastDelta.toLocaleString()}</b> · ${sub}`;
    $("cro-sub").innerHTML = sub;
    const mine = me >= 0 ? seats.find((s) => s.idx === me) : null;
    if (mine && mine.lastDelta > 0) sfx.win();
  }, 760);
  crapsRollHide = setTimeout(() => { ov.hidden = true; }, 2500);
}

/** Show a die face: the PNG sprite if loaded, else the Unicode pip glyph. */
function setDie(el, n) {
  if (hasSprite(`die-${n}`)) {
    el.style.backgroundImage = `url(/sprites/die-${n}.png)`;
    el.classList.add("has-sprite");
    el.textContent = "";
  } else {
    el.style.backgroundImage = "";
    el.classList.remove("has-sprite");
    el.textContent = DIE_PIPS[n];
  }
}

const els_craps = {
  seats: $("craps-seats"), dice: $("craps-dice"), die1: $("die1"), die2: $("die2"),
  phase: $("craps-phase"), timer: $("craps-timer"), ring: $("craps-ring"), secs: $("craps-secs"),
  note: $("craps-shooter-note"), confirm: $("craps-confirm"), roll: $("craps-roll"), betlast: $("craps-betlast"),
};

function renderCraps(msg) {
  const v = msg.view;
  const me = msg.you.seatIdx;
  const seats = v.seats.filter(Boolean);
  const mySeat = seats.find((s) => s.idx === me);
  const bets = mySeat ? mySeat.bets : {};
  const iAmShooter = v.shooter === me && me >= 0;
  if (msg.table && msg.table.dealer >= 1 && msg.table.dealer <= 5) crapsDealerGirl = msg.table.dealer; // this table's dealer

  els_craps.phase.innerHTML = v.phase === "point" ? `POINT <b>${v.point}</b>` : `<span class="comeout">COME OUT</span>`;

  // dice — cinematic big-dice roll overlay on a fresh roll + the dealer's call
  const dealerEl = $("craps-dealer-line");
  if (v.lastRoll) {
    if (v.lastRoll.n !== crapsLastRollN) {
      crapsLastRollN = v.lastRoll.n;
      els_craps.dice.classList.remove("rolling");
      void els_craps.dice.offsetWidth;
      els_craps.dice.classList.add("rolling");
      crapsDealerMood = crapsDealerEmotion(v, crapsPrevPhase);
      playCrapsRoll(v, crapsPrevPhase, seats, me); // the big-dice cinematic + the call/winner
      if (dealerEl) {
        dealerEl.textContent = crapsDealerLine(v, crapsPrevPhase);
        dealerEl.classList.remove("pop");
        void dealerEl.offsetWidth;
        dealerEl.classList.add("pop");
      }
    }
    setDie(els_craps.die1, v.lastRoll.d1);
    setDie(els_craps.die2, v.lastRoll.d2);
  } else {
    crapsDealerMood = "idle";
    if (dealerEl) dealerEl.textContent = "Place your bets — comin' out!";
  }
  setDealerAvatar(crapsDealerMood);
  crapsPrevPhase = v.phase;

  const tableHasBets = seats.some((s) => Object.keys(s.bets).length);
  const shooter = seats.find((s) => s.idx === v.shooter);
  els_craps.note.textContent = shooter
    ? iAmShooter
      ? tableHasBets
        ? "YOU'RE THE SHOOTER — tap the dice or hit ROLL!"
        : "You're the shooter — place a bet, then roll"
      : `${shooter.name} has the dice…`
    : "place a bet to start the round";
  els_craps.note.classList.toggle("is-shooter", iAmShooter);
  els_craps.dice.classList.toggle("can-roll", iAmShooter && tableHasBets);

  // pods AROUND the field — the local player gets the prominent bottom slot, everyone
  // else fills the perimeter slots in seat order
  els_craps.seats.innerHTML = "";
  let slotI = 0;
  seats.forEach((s) => {
    const total = Object.values(s.bets).reduce((a, b) => a + b, 0);
    const slot = s.idx === me ? CRAPS_YOU_SLOT : CRAPS_SLOTS[slotI++ % CRAPS_SLOTS.length];
    const initial = esc(((s.name || "?").trim().charAt(0) || "?").toUpperCase());
    const delta = s.lastDelta || 0;
    const streak = s.streak || 0;
    const deltaStr = delta > 0 ? `+${delta.toLocaleString()}` : delta < 0 ? `−${Math.abs(delta).toLocaleString()}` : "";
    const streakStr = streak > 0 ? `W${streak}` : streak < 0 ? `L${-streak}` : "";
    const d = document.createElement("div");
    d.className = "cseat" + (s.idx === v.shooter ? " shooter" : "") + (s.idx === me ? " me" : "");
    d.style.left = slot.left + "px";
    d.style.top = slot.top + "px";
    d.style.width = (slot.w || 232) + "px";
    d.innerHTML =
      `<span class="cseat-av" style="background:${seatColor(s.idx)}">${initial}</span>` +
      `<div class="cseat-info">` +
      `<span class="cseat-name">${esc(s.name)}</span>` +
      `<div class="cseat-stats">` +
      `<span class="cs-wager" title="Wagered this roll"><b>${total ? total.toLocaleString() : "—"}</b><small>WAGER</small></span>` +
      `<span class="cs-delta ${delta > 0 ? "up" : delta < 0 ? "down" : ""}" title="Last roll"><b>${deltaStr || "—"}</b><small>LAST</small></span>` +
      `<span class="cs-streak ${streak > 0 ? "up" : streak < 0 ? "down" : ""}" title="Win/loss streak"><b>${streakStr || "—"}</b><small>STREAK</small></span>` +
      `</div>` +
      `</div>` +
      `${s.idx === v.shooter ? '<span class="cseat-roller" title="Current roller — they have the dice"><i class="pdie f5"></i></span>' : ""}` +
      `${s.idx === me ? '<span class="cseat-badge you">YOU</span>' : ""}` +
      `${s.confirmed ? '<span class="cseat-ok">ready</span>' : ""}`;
    els_craps.seats.appendChild(d);
  });

  // bet zones — your stake (gold) + small chips for everyone else's bets
  const onPoint = v.phase === "point";
  const canFire = v.phase === "comeout" && (v.firePoints || []).length === 0;
  document.querySelectorAll(".cbet").forEach((b) => {
    const type = b.dataset.bet;
    const mine = bets[type] || 0;
    b.querySelector(".cstake").textContent = mine ? mine.toLocaleString() : "";
    b.classList.toggle("has-bet", mine > 0);
    b.classList.toggle("on-point", onPoint && type === `place${v.point}`);
    // lock bets that can't be placed right now (come/dc need a point; fire needs
    // a fresh come-out) so the click can't bounce off a server rejection.
    const locked =
      ((type === "come" || type === "dontcome") && !onPoint) ||
      (type === "fire" && !canFire) ||
      ((type === "pass" || type === "dontpass") && onPoint); // line bets are come-out only
    b.classList.toggle("locked", locked);

    // traveled COME / DON'T-COME bets ride on the matching number box as a badge
    if (type.startsWith("place")) {
      const n = type.slice(5);
      const come = bets[`come${n}`] || 0;
      const dc = bets[`dontcome${n}`] || 0;
      let badge = b.querySelector(".come-badge");
      if (come || dc) {
        if (!badge) {
          badge = document.createElement("span");
          badge.className = "come-badge";
          b.appendChild(badge);
        }
        badge.innerHTML =
          (come ? `<i class="cb-come" title="Come ${come}">C ${come.toLocaleString()}</i>` : "") +
          (dc ? `<i class="cb-dc" title="Don't come ${dc}">D ${dc.toLocaleString()}</i>` : "");
      } else if (badge) {
        badge.remove();
      }
    }

    let chips = b.querySelector(".cbet-chips");
    if (!chips) {
      chips = document.createElement("span");
      chips.className = "cbet-chips";
      b.appendChild(chips);
    }
    chips.innerHTML = seats
      .filter((s) => s.idx !== me && s.bets[type])
      .map((s) => `<i style="background:${seatColor(s.idx)}" title="${esc(s.name)}: ${s.bets[type]}"></i>`)
      .join("");
  });

  // fire-bet progress: which unique points the shooter has banked (4/5/6 → pay)
  const firePips = $("fire-pips");
  if (firePips) {
    const made = v.firePoints || [];
    firePips.innerHTML = [4, 5, 6, 8, 9, 10]
      .map((n) => `<i class="${made.includes(n) ? "lit" : ""}">${n}</i>`)
      .join("");
    $("craps-fire").classList.toggle("hot", made.length >= 4);
  }

  // controls — the roll button is locked during the dice animation (anti-spam)
  const rolling = Date.now() - crapsRollAnimAt < 1600;
  els_craps.roll.hidden = !iAmShooter;
  els_craps.roll.disabled = !tableHasBets || rolling;
  els_craps.roll.classList.toggle("ready", iAmShooter && tableHasBets && !rolling); // big pulsing CTA
  els_craps.dice.classList.toggle("can-roll", iAmShooter && tableHasBets && !rolling);
  els_craps.confirm.hidden = me < 0;
  els_craps.confirm.disabled = !mySeat || !Object.keys(bets).length || mySeat.confirmed;
  els_craps.confirm.textContent = mySeat && mySeat.confirmed ? "Ready ✓" : "Confirm bets ✓";
  // Bet Last — re-place last roll's bets (shown once you have a saved set; disabled if broke)
  const lastTotal = mySeat ? mySeat.lastBetTotal || 0 : 0;
  const myBetTotal = Object.values(bets).reduce((a, b) => a + b, 0);
  els_craps.betlast.hidden = !(mySeat && lastTotal > 0);
  els_craps.betlast.disabled = (msg.you.chips || 0) + myBetTotal < lastTotal;
  els_craps.betlast.textContent = `Bet Last (${lastTotal.toLocaleString()}) ↻`;
  fitCraps();
}

/** Scale the whole craps STAGE (board + pods + dealer + roll panel) to fit the viewport
 *  so the play area never needs to scroll — the Craps Game.dc.html shell approach. */
function fitCraps() {
  if (!document.body.classList.contains("game-craps")) return;
  const wrap = $("craps-wrap"), stage = $("craps-stage");
  if (!wrap || !stage) return;
  const availW = wrap.clientWidth, availH = wrap.clientHeight;
  if (!availW || !availH) return;
  const s = Math.min(availW / CRAPS_STAGE_W, availH / CRAPS_STAGE_H);
  // origin top-left + explicit centring translate → deterministic (no grid/transform quirks)
  const tx = (availW - CRAPS_STAGE_W * s) / 2;
  const ty = (availH - CRAPS_STAGE_H * s) / 2;
  stage.style.transform = `translate(${tx}px, ${ty}px) scale(${s})`;
}
window.addEventListener("resize", fitCraps);
// the Oswald/Barlow webfonts land after first paint and change the board's size → refit
if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitCraps);

/** No roll timer — craps is chill, on your own time (the shooter rolls when ready). */
function updateCrapsTimer() {}

function setCrapsAmt(n) {
  crapsAmt = n;
  document.querySelectorAll("#craps-chips .camt").forEach((b) => b.classList.toggle("sel", Number(b.dataset.amt) === n));
}
document.querySelectorAll("#craps-chips .camt").forEach((b) => b.addEventListener("click", () => setCrapsAmt(Number(b.dataset.amt))));
setCrapsAmt(25);

document.querySelectorAll(".cbet").forEach((b) => {
  b.addEventListener("click", () => {
    if (b.classList.contains("locked")) return; // not placeable right now
    send({ t: "placeBet", bet: b.dataset.bet, amount: crapsAmt });
    sfx.chip();
  });
  b.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    send({ t: "removeBet", bet: b.dataset.bet });
  });
});
els_craps.roll.addEventListener("click", () => {
  if (Date.now() - crapsRollAnimAt < 1600) return; // mid-animation — ignore (anti-spam)
  send({ t: "roll" });
});
// tap the dice themselves to roll (when you're the shooter with bets on the table)
els_craps.dice.addEventListener("click", () => {
  if (!els_craps.dice.classList.contains("can-roll")) return;
  if (Date.now() - crapsRollAnimAt < 1600) return;
  send({ t: "roll" });
});
els_craps.confirm.addEventListener("click", () => {
  send({ t: "confirm" });
  sfx.chip();
});
els_craps.betlast.addEventListener("click", () => {
  send({ t: "betLast" });
  sfx.chip();
});

// the dealer window is a FREE-floating draggable overlay over the whole game area
// (#craps-wrap) — drag it anywhere, even to the far edges; the spot persists. Unscaled,
// so deltas are 1:1 screen pixels; clamped to the game area (re-clamped on resize).
(function makeDealerDraggable() {
  const el = $("craps-dealer");
  if (!el) return;
  const KEY = "byte-casino.crapsDealerPos";
  const bounds = () => {
    const w = $("craps-wrap");
    return {
      maxL: w ? Math.max(0, w.clientWidth - el.offsetWidth) : 1e5,
      maxT: w ? Math.max(0, w.clientHeight - el.offsetHeight) : 1e5,
    };
  };
  const clampToBounds = () => {
    const { maxL, maxT } = bounds();
    el.style.left = Math.max(0, Math.min(maxL, parseFloat(el.style.left) || 0)) + "px";
    el.style.top = Math.max(0, Math.min(maxT, parseFloat(el.style.top) || 0)) + "px";
  };
  try {
    const p = JSON.parse(localStorage.getItem(KEY) || "null");
    if (p && Number.isFinite(p.left) && Number.isFinite(p.top)) {
      el.style.left = p.left + "px";
      el.style.top = p.top + "px";
    }
  } catch {}
  let drag = false, sx = 0, sy = 0, bl = 0, bt = 0;
  const onMove = (e) => {
    if (!drag) return;
    const { maxL, maxT } = bounds();
    el.style.left = Math.max(0, Math.min(maxL, bl + (e.clientX - sx))) + "px";
    el.style.top = Math.max(0, Math.min(maxT, bt + (e.clientY - sy))) + "px";
    e.preventDefault();
  };
  const onUp = () => {
    if (!drag) return;
    drag = false;
    el.classList.remove("dragging");
    // window-level listeners (not pointer-capture) → robust even if a child swallows events
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onUp);
    try { localStorage.setItem(KEY, JSON.stringify({ left: parseFloat(el.style.left) || 0, top: parseFloat(el.style.top) || 0 })); } catch {}
  };
  el.addEventListener("pointerdown", (e) => {
    if (e.button != null && e.button !== 0) return; // left button / primary touch only
    drag = true;
    el.classList.add("dragging");
    sx = e.clientX; sy = e.clientY;
    bl = parseFloat(el.style.left) || el.offsetLeft;
    bt = parseFloat(el.style.top) || el.offsetTop;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    e.preventDefault();
  });
  window.addEventListener("resize", clampToBounds);
})();

// ---------------------------------------------------------------------------
// drop-in sprites (art pipeline): DOM chrome art + repaint when art loads.
// Canvas (blackjack) auto-repaints via the raf loop; DOM views (uno/craps/
// lobby) only repaint on server messages, so re-render the current one when a
// sprite finishes loading. See public/sprites.js + art/SPRITE-SPEC.md.
// ---------------------------------------------------------------------------
function applyDomSprites() {
  // the CYCLES token before every balance (the ◉ glyph)
  if (hasSprite("cycles-token")) {
    document.querySelectorAll(".chip-ico").forEach((el) => {
      el.classList.add("has-sprite");
      el.style.backgroundImage = "url(/sprites/cycles-token.png)";
    });
  }
  // (the craps-felt.png texture is retired — the new .craps-board carries its own felt)
  // generic icon slots: data-icon holds the manifest key, served at /sprites/<key>.png
  // (replaces emojis — the slot stays hidden until its PNG is forged + dropped in).
  document.querySelectorAll("[data-icon]").forEach((el) => {
    const key = el.dataset.icon;
    if (hasSprite(key)) {
      el.classList.add("has-sprite");
      el.style.backgroundImage = `url(/sprites/${key}.png)`;
    }
  });
  // game tiles (lobby section headers, create-dialog buttons, the chess soon-tile)
  document.querySelectorAll(".gicon[data-game]").forEach((el) => {
    const key = `tile-${el.dataset.game}`;
    if (hasSprite(key)) {
      el.classList.add("has-sprite");
      el.style.backgroundImage = `url(/sprites/${key}.png)`;
    }
  });
}
function onSpriteReady() {
  applyDomSprites();
  if (mode === "table" && state) {
    const g = state.view.game || "blackjack";
    if (g === "uno") renderUno(state);
    else if (g === "craps") renderCraps(state);
  } else if (mode === "lobby" && lastLobby) {
    renderTableList(lastLobby.tables || []); // ends with applyDomSprites()
  }
}
loadSprites(onSpriteReady);
applyDomSprites();

// resize canvas crispness
function fitCanvas() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = CW * dpr;
  canvas.height = CH * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  // the continuous drawFrame() raf paints the next frame
}
window.addEventListener("resize", fitCanvas);
fitCanvas();

// one-time input wiring for the chess + billiards UI modules (they delegate off
// their own containers, which their render() builds lazily on the first state msg).
initChessInput(send);
initBilliardsInput(send);

connect();

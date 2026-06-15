/**
 * Byte Casino — Chess UI (the view layer for the chess table).
 *
 * Dispatched exactly like renderUno / renderCraps: the integrator calls
 * `initChessInput(send)` once at boot, then `renderChess(msg, send)` on every
 * state message. We render into the existing-but-empty `#chess-wrap` container,
 * building our own child DOM on first render and caching it.
 *
 * The board is a single <canvas>: light/dark squares, last-move + check + legal-
 * target highlights, and pieces drawn as flat Unicode chess glyphs (U+2654..265F)
 * in the piece's colour — NOT colour-emoji. A drop-in sprite (`piece-w-q` etc.)
 * is blitted when forged, with the glyph as the always-present fallback.
 *
 * Dependency-free except the shared sprite loader.
 */

import { hasSprite, sprite } from "/sprites.js";

// ---------------------------------------------------------------------------
// constants + small helpers
// ---------------------------------------------------------------------------

const LIGHT = "#e9d7b7";
const DARK = "#9b6b43";
const SEL = "rgba(255, 214, 92, 0.55)";       // selected square
const TARGET = "rgba(90, 200, 120, 0.40)";    // a legal destination
const LAST = "rgba(255, 214, 92, 0.30)";      // last move from/to
const CHECK = "rgba(225, 70, 70, 0.55)";      // king in check
const DOT = "rgba(40, 60, 40, 0.45)";         // legal-target dot

// Unicode chess glyphs (flat typographic, not colour-emoji). We render WHITE
// pieces with the filled glyphs in a light fill + dark outline, and BLACK with
// the filled glyphs in a dark fill — so both read cleanly on either square.
const GLYPH = { k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" };

const FILES = "abcdefgh";
const idxToAlg = (i) => FILES[i & 7] + (8 - (i >> 3));

const esc = (s) =>
  String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ---------------------------------------------------------------------------
// module state
// ---------------------------------------------------------------------------

let _send = () => {};
let dom = null;          // cached child DOM (built once)
let lastMsg = null;      // most recent state (for input handlers + redraw)
let selected = -1;       // currently selected source square (0..63), or -1
let pendingPromo = null; // { from, to } awaiting a promotion choice, or null
let settleDone = false;  // one-shot guard so we don't spam result chrome

const BOARD_PX = 480;    // logical board size (canvas is DPR-scaled)

// ---------------------------------------------------------------------------
// public: init input (called ONCE)
// ---------------------------------------------------------------------------

export function initChessInput(send) {
  if (typeof send === "function") _send = send;
}

// ---------------------------------------------------------------------------
// DOM construction (first render)
// ---------------------------------------------------------------------------

function build() {
  const wrap = document.getElementById("chess-wrap");
  if (!wrap) return null;
  wrap.innerHTML = "";

  const root = document.createElement("div");
  root.className = "chess-root";
  root.innerHTML = `
    <div class="chess-top">
      <div class="chess-banner" id="chess-banner"></div>
    </div>
    <div class="chess-main">
      <div class="chess-side chess-side-top">
        <div class="chess-player" id="chess-opp"></div>
      </div>
      <div class="chess-boardbox">
        <canvas id="chess-canvas" width="${BOARD_PX}" height="${BOARD_PX}" aria-label="Chess board"></canvas>
        <div class="chess-promo" id="chess-promo" hidden>
          <span class="chess-promo-label">Promote to</span>
          <div class="chess-promo-row">
            <button class="chess-promo-btn" data-promo="q" type="button" title="Queen">&#9819;</button>
            <button class="chess-promo-btn" data-promo="r" type="button" title="Rook">&#9820;</button>
            <button class="chess-promo-btn" data-promo="b" type="button" title="Bishop">&#9821;</button>
            <button class="chess-promo-btn" data-promo="n" type="button" title="Knight">&#9822;</button>
          </div>
        </div>
      </div>
      <div class="chess-side chess-side-bottom">
        <div class="chess-player chess-you" id="chess-you"></div>
      </div>
    </div>
    <div class="chess-controls" id="chess-controls">
      <div class="chess-draw-offer" id="chess-draw-offer" hidden>
        <span id="chess-draw-text">Draw offered.</span>
        <button class="chess-btn ok" id="chess-accept" type="button">Accept</button>
        <button class="chess-btn" id="chess-decline" type="button">Decline</button>
      </div>
      <div class="chess-actions">
        <button class="chess-btn" id="chess-offer" type="button">Offer Draw</button>
        <button class="chess-btn danger" id="chess-resign" type="button">Resign</button>
      </div>
      <div class="chess-hint" id="chess-hint"></div>
    </div>
  `;
  wrap.appendChild(root);
  injectStyle();

  const cv = root.querySelector("#chess-canvas");
  dom = {
    root,
    canvas: cv,
    ctx: cv.getContext("2d"),
    banner: root.querySelector("#chess-banner"),
    opp: root.querySelector("#chess-opp"),
    you: root.querySelector("#chess-you"),
    promo: root.querySelector("#chess-promo"),
    drawOffer: root.querySelector("#chess-draw-offer"),
    drawText: root.querySelector("#chess-draw-text"),
    accept: root.querySelector("#chess-accept"),
    decline: root.querySelector("#chess-decline"),
    offer: root.querySelector("#chess-offer"),
    resign: root.querySelector("#chess-resign"),
    hint: root.querySelector("#chess-hint"),
    actions: root.querySelector(".chess-actions"),
  };

  // DPR-crisp canvas
  const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
  cv.width = BOARD_PX * dpr;
  cv.height = BOARD_PX * dpr;
  cv.style.width = BOARD_PX + "px";
  cv.style.height = BOARD_PX + "px";
  dom.ctx.scale(dpr, dpr);

  // --- input wiring (idempotent: build() runs once) ---
  cv.addEventListener("click", onBoardClick);
  dom.promo.addEventListener("click", (e) => {
    const b = e.target.closest(".chess-promo-btn");
    if (!b || !pendingPromo) return;
    _send({ t: "move", from: pendingPromo.from, to: pendingPromo.to, promo: b.dataset.promo });
    pendingPromo = null;
    selected = -1;
    dom.promo.hidden = true;
    redraw();
  });
  dom.offer.addEventListener("click", () => _send({ t: "offerDraw" }));
  dom.resign.addEventListener("click", () => {
    if (window.confirm("Resign this game? Your opponent takes the pot.")) _send({ t: "resign" });
  });
  dom.accept.addEventListener("click", () => _send({ t: "acceptDraw" }));
  dom.decline.addEventListener("click", () => _send({ t: "declineDraw" }));

  return dom;
}

// ---------------------------------------------------------------------------
// orientation: with my colour at the BOTTOM
// ---------------------------------------------------------------------------

/** Should the board be flipped (black at the bottom)? Only when the viewer is black. */
function flipped() {
  return lastMsg && lastMsg.view.yourColor === "b";
}

/** Board index (0..63, a8=0) -> on-screen { row, col } (0..7), honouring flip. */
function idxToScreen(i) {
  const r = i >> 3, c = i & 7;
  return flipped() ? { row: 7 - r, col: 7 - c } : { row: r, col: c };
}

/** On-screen { row, col } -> board index. */
function screenToIdx(row, col) {
  const r = flipped() ? 7 - row : row;
  const c = flipped() ? 7 - col : col;
  return r * 8 + c;
}

// ---------------------------------------------------------------------------
// input
// ---------------------------------------------------------------------------

function onBoardClick(e) {
  if (!lastMsg) return;
  const v = lastMsg.view;
  if (v.phase !== "playing") return;
  if (v.yourColor == null || v.yourColor !== v.toMove) return; // not your turn / spectator
  if (pendingPromo) return; // resolve the promo picker first

  const rect = dom.canvas.getBoundingClientRect();
  const cell = BOARD_PX / 8;
  const col = Math.floor(((e.clientX - rect.left) / rect.width) * 8);
  const row = Math.floor(((e.clientY - rect.top) / rect.height) * 8);
  if (col < 0 || col > 7 || row < 0 || row > 7) return;
  const idx = screenToIdx(row, col);
  void cell;

  const myMoves = v.legalMoves || [];
  // clicking a legal target for the selected piece → move (or open promo picker)
  if (selected >= 0) {
    const matches = myMoves.filter((m) => m.from === selected && m.to === idx);
    if (matches.length) {
      const promos = matches.filter((m) => m.promo);
      if (promos.length) {
        pendingPromo = { from: selected, to: idx };
        showPromo();
        return;
      }
      _send({ t: "move", from: selected, to: idx });
      selected = -1;
      redraw();
      return;
    }
  }
  // otherwise (re)select if the square holds one of my movable pieces
  const canSelect = myMoves.some((m) => m.from === idx);
  selected = canSelect ? idx : -1;
  redraw();
}

function showPromo() {
  // colour the promo glyphs to match the mover
  const white = lastMsg.view.yourColor === "w";
  dom.promo.querySelectorAll(".chess-promo-btn").forEach((b) => {
    b.style.color = white ? "#f7f3e8" : "#1c1712";
    b.style.textShadow = white ? "0 1px 2px rgba(0,0,0,.6)" : "0 1px 1px rgba(255,255,255,.35)";
  });
  dom.promo.hidden = false;
}

// ---------------------------------------------------------------------------
// rendering
// ---------------------------------------------------------------------------

export function renderChess(msg, send) {
  if (typeof send === "function") _send = send;
  if (!dom) build();
  if (!dom) return;
  lastMsg = msg;

  const v = msg.view;
  // clear a stale selection if it's no longer ours / not our turn
  if (v.phase !== "playing" || v.yourColor !== v.toMove) {
    selected = -1;
    pendingPromo = null;
    dom.promo.hidden = true;
  }

  drawPlayers(v, msg.you);
  drawBanner(v, msg.you);
  drawControls(v, msg.you, msg.table);
  redraw();
}

function redraw() {
  if (!dom || !lastMsg) return;
  drawBoard(lastMsg.view);
}

function drawBoard(v) {
  const ctx = dom.ctx;
  const cell = BOARD_PX / 8;
  ctx.clearRect(0, 0, BOARD_PX, BOARD_PX);

  const lastFrom = v.lastMove ? v.lastMove.from : -1;
  const lastTo = v.lastMove ? v.lastMove.to : -1;
  const myMoves = selected >= 0 ? (v.legalMoves || []).filter((m) => m.from === selected) : [];
  const targets = new Set(myMoves.map((m) => m.to));

  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const idx = screenToIdx(row, col);
      const x = col * cell, y = row * cell;
      const light = (row + col) % 2 === 0;
      ctx.fillStyle = light ? LIGHT : DARK;
      ctx.fillRect(x, y, cell, cell);

      // highlights (last move, selected, check) layered as translucent overlays
      if (idx === lastFrom || idx === lastTo) { ctx.fillStyle = LAST; ctx.fillRect(x, y, cell, cell); }
      if (idx === selected) { ctx.fillStyle = SEL; ctx.fillRect(x, y, cell, cell); }
      if (v.checkSquare === idx && v.inCheck) { ctx.fillStyle = CHECK; ctx.fillRect(x, y, cell, cell); }

      // rank/file coordinates along the left + bottom edges
      ctx.font = `600 ${Math.round(cell * 0.16)}px system-ui, sans-serif`;
      ctx.textBaseline = "top";
      ctx.textAlign = "left";
      ctx.fillStyle = light ? "rgba(120,80,45,.7)" : "rgba(240,225,200,.7)";
      if (col === 0) ctx.fillText(String(8 - (screenToIdx(row, 0) >> 3)), x + 3, y + 2);
      if (row === 7) {
        ctx.textAlign = "right";
        ctx.fillText(FILES[screenToIdx(7, col) & 7], x + cell - 3, y + cell - cell * 0.2);
      }
    }
  }

  // legal-target dots / capture rings (drawn over squares, under pieces)
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const idx = screenToIdx(row, col);
      if (!targets.has(idx)) continue;
      const x = col * cell, y = row * cell;
      const cx = x + cell / 2, cy = y + cell / 2;
      const occupied = !!v.board[idx];
      ctx.save();
      ctx.strokeStyle = TARGET;
      ctx.fillStyle = DOT;
      if (occupied) {
        ctx.lineWidth = Math.max(3, cell * 0.07);
        ctx.beginPath();
        ctx.arc(cx, cy, cell * 0.42, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(cx, cy, cell * 0.16, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  // pieces
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const idx = screenToIdx(row, col);
      const pc = v.board[idx];
      if (!pc) continue;
      drawPiece(ctx, pc, col * cell, row * cell, cell);
    }
  }
}

function drawPiece(ctx, pc, x, y, cell) {
  const color = pc[0]; // "w" | "b"
  const type = pc[1];
  // optional drop-in sprite, e.g. "piece-w-q"
  const key = `piece-${color}-${type}`;
  if (hasSprite(key)) {
    const img = sprite(key);
    const pad = cell * 0.08;
    ctx.drawImage(img, x + pad, y + pad, cell - 2 * pad, cell - 2 * pad);
    return;
  }
  // procedural glyph fallback. We always draw the FILLED glyph (U+265x) so the
  // shape is solid, then colour it per side with a contrasting outline.
  const glyph = GLYPH[type];
  ctx.save();
  ctx.font = `${Math.round(cell * 0.78)}px "Segoe UI Symbol", "Noto Sans Symbols2", "DejaVu Sans", system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const cx = x + cell / 2;
  const cy = y + cell / 2 + cell * 0.02;
  if (color === "w") {
    ctx.lineWidth = Math.max(2, cell * 0.045);
    ctx.strokeStyle = "#2a2018";
    ctx.fillStyle = "#f8f4ea";
    ctx.strokeText(glyph, cx, cy);
    ctx.fillText(glyph, cx, cy);
  } else {
    ctx.lineWidth = Math.max(1.5, cell * 0.03);
    ctx.strokeStyle = "rgba(235,225,205,.55)";
    ctx.fillStyle = "#181310";
    ctx.strokeText(glyph, cx, cy);
    ctx.fillText(glyph, cx, cy);
  }
  ctx.restore();
}

function seatLabel(v, msg, color) {
  const seat = (v.seats || []).find((s) => s && s.color === color);
  const name = seat ? seat.name : color === "w" ? "White" : "Black";
  const isMe = v.yourColor === color;
  return { name, isMe, present: !!seat };
}

function drawPlayers(v, you) {
  const myColor = v.yourColor;
  const topColor = myColor === "b" ? "w" : "b"; // opponent (or black for spectators) on top
  const botColor = myColor === "b" ? "b" : "w";
  const ante = (v.ante || 0).toLocaleString();
  const pot = (v.pot || 0).toLocaleString();

  const top = seatLabel(v, null, topColor);
  const bot = seatLabel(v, null, botColor);

  const tag = (color) =>
    color === "w" ? '<span class="chess-chip white">White</span>' : '<span class="chess-chip black">Black</span>';
  const turnDot = (color) =>
    v.phase === "playing" && v.toMove === color ? '<span class="chess-turn" title="To move"></span>' : "";

  dom.opp.innerHTML =
    `${turnDot(topColor)}${tag(topColor)}<b class="chess-pname">${esc(top.present ? top.name : "Waiting…")}</b>` +
    `<span class="chess-ante">ante ${ante}</span>`;
  dom.you.innerHTML =
    `${turnDot(botColor)}${tag(botColor)}<b class="chess-pname">${esc(bot.present ? bot.name : "Open seat")}${bot.isMe ? " (you)" : ""}</b>` +
    `<span class="chess-pot">Pot <b>${pot}</b></span>`;
}

function statusText(v) {
  switch (v.status) {
    case "checkmate": {
      const w = v.winner === "w" ? "White" : "Black";
      return { text: `Checkmate — ${w} wins`, cls: "over win" };
    }
    case "resigned": {
      const w = v.winner === "w" ? "White" : "Black";
      return { text: `${w} wins by resignation`, cls: "over win" };
    }
    case "stalemate":
      return { text: "Stalemate — draw", cls: "over draw" };
    case "draw": {
      const r = {
        threefold: "threefold repetition",
        fiftymove: "fifty-move rule",
        insufficient: "insufficient material",
        agreement: "agreement",
      }[v.drawReason] || "draw";
      return { text: `Draw — ${esc(r)}`, cls: "over draw" };
    }
    case "check":
      return { text: (v.toMove === v.yourColor ? "You are in check" : "Check"), cls: "check" };
    default:
      return null;
  }
}

function drawBanner(v, you) {
  if (v.phase === "lobby") {
    const seated = (v.seats || []).filter(Boolean).length;
    dom.banner.className = "chess-banner waiting";
    dom.banner.textContent = seated < 2 ? "Waiting for an opponent — sit and the game begins" : "Both seated — starting…";
    settleDone = false;
    return;
  }
  if (v.phase === "over") {
    const st = statusText(v) || { text: "Game over", cls: "over" };
    dom.banner.className = "chess-banner " + st.cls;
    let line = st.text;
    if (v.status === "checkmate" || v.status === "resigned") {
      const iWon = v.winner === v.yourColor;
      if (v.yourColor) line += iWon ? " — you take the pot!" : "";
    } else if ((v.status === "draw" || v.status === "stalemate") && v.yourColor) {
      line += " — antes refunded";
    }
    dom.banner.textContent = line;
    return;
  }
  // playing
  const st = statusText(v);
  if (st && st.cls === "check") {
    dom.banner.className = "chess-banner check";
    dom.banner.textContent = st.text;
  } else {
    const mine = v.toMove === v.yourColor;
    dom.banner.className = "chess-banner turn" + (mine ? " me" : "");
    if (v.yourColor == null) {
      dom.banner.textContent = `${v.toMove === "w" ? "White" : "Black"} to move (spectating)`;
    } else {
      dom.banner.textContent = mine ? "Your move" : "Opponent's move";
    }
  }
  settleDone = false;
}

function drawControls(v, you, table) {
  const seated = v.yourColor != null;
  const playing = v.phase === "playing";
  const myTurn = playing && v.yourColor === v.toMove;

  // resign + offer-draw only while seated & mid-game
  dom.actions.hidden = !(seated && playing);
  dom.offer.disabled = !v.canOfferDraw;
  dom.offer.textContent = v.drawOffer === v.yourColor ? "Draw offered…" : "Offer Draw";

  // incoming draw offer panel (to the receiver)
  if (v.drawOfferToYou) {
    dom.drawOffer.hidden = false;
    const offerer = v.drawOffer === "w" ? "White" : "Black";
    dom.drawText.textContent = `${offerer} offers a draw.`;
  } else {
    dom.drawOffer.hidden = true;
  }

  // hint line
  if (!seated) {
    dom.hint.textContent = v.phase === "lobby" ? "Take a seat to play — both seats ante into the pot." : "Spectating this game.";
  } else if (playing) {
    dom.hint.textContent = myTurn ? "Click a piece, then a highlighted square." : "Waiting for your opponent…";
  } else if (v.phase === "over") {
    dom.hint.textContent = "Next game starts shortly — stay seated for a rematch.";
  } else {
    dom.hint.textContent = "";
  }
}

// ---------------------------------------------------------------------------
// styles (scoped, injected once)
// ---------------------------------------------------------------------------

let styleInjected = false;
function injectStyle() {
  if (styleInjected) return;
  styleInjected = true;
  const css = `
  /* container visibility (#chess-wrap) is owned by the shared style.css; we only
     style our own inner .chess-* DOM here so there's no specificity tug-of-war. */
  .chess-root {
    display: flex; flex-direction: column; align-items: center; gap: 8px;
    width: 100%; padding: 10px 8px 16px; color: #f3ead8;
    font-family: system-ui, "Segoe UI", sans-serif;
  }
  .chess-top { width: min(520px, 96%); }
  .chess-banner {
    text-align: center; font-weight: 800; letter-spacing: .3px;
    padding: 8px 12px; border-radius: 10px; font-size: 15px;
    background: rgba(20,16,12,.55); border: 1px solid rgba(255,255,255,.08);
  }
  .chess-banner.turn.me { background: linear-gradient(180deg,#2c5a32,#1f3f23); border-color:#3c7a44; }
  .chess-banner.check { background: linear-gradient(180deg,#6e2a2a,#481c1c); border-color:#a04444; color:#ffe0e0; }
  .chess-banner.over.win { background: linear-gradient(180deg,#7a5a16,#4c3a10); border-color:#caa23c; color:#fff3d6; }
  .chess-banner.over.draw { background: linear-gradient(180deg,#3a3a44,#26262c); border-color:#6a6a78; }
  .chess-banner.waiting { color:#cdbf9f; }
  .chess-main { display: flex; flex-direction: column; align-items: center; gap: 6px; }
  .chess-boardbox { position: relative; }
  #chess-canvas {
    border-radius: 8px; box-shadow: 0 8px 26px rgba(0,0,0,.45);
    border: 3px solid #3a2a1c; cursor: pointer; touch-action: manipulation;
  }
  .chess-player {
    display: flex; align-items: center; gap: 8px; min-height: 26px;
    width: min(480px, 92vw); padding: 4px 6px; font-size: 14px;
  }
  .chess-side-bottom .chess-player { justify-content: flex-start; }
  .chess-chip { font-size: 11px; font-weight: 800; padding: 2px 7px; border-radius: 999px; text-transform: uppercase; letter-spacing: .5px; }
  .chess-chip.white { background:#efe7d4; color:#231b12; }
  .chess-chip.black { background:#211a13; color:#efe7d4; border:1px solid #4a3a28; }
  .chess-pname { font-weight: 700; }
  .chess-ante { color:#bfaf8c; font-size:12px; margin-left:auto; }
  .chess-pot { margin-left:auto; color:#e8cf86; font-size:13px; }
  .chess-pot b { color:#ffdf8a; }
  .chess-turn { width:9px; height:9px; border-radius:50%; background:#5ad06a; box-shadow:0 0 7px #5ad06a; }
  .chess-controls { display:flex; flex-direction:column; align-items:center; gap:8px; width:min(480px,92vw); }
  .chess-actions { display:flex; gap:10px; }
  .chess-btn {
    font: inherit; font-weight:700; font-size:13px; cursor:pointer; color:#f3ead8;
    background:#2b2118; border:1px solid #4a3a28; border-radius:8px; padding:7px 14px;
  }
  .chess-btn:hover { background:#3a2c20; }
  .chess-btn:disabled { opacity:.45; cursor:default; }
  .chess-btn.danger { border-color:#8a3a3a; color:#ffd6d6; }
  .chess-btn.danger:hover { background:#5a2424; }
  .chess-btn.ok { border-color:#3c7a44; color:#d8ffd8; }
  .chess-btn.ok:hover { background:#2c5a32; }
  .chess-draw-offer {
    display:flex; align-items:center; gap:10px; padding:8px 12px; border-radius:10px;
    background:rgba(60,50,20,.6); border:1px solid #caa23c; font-size:13px; font-weight:600;
  }
  .chess-hint { color:#a99c7e; font-size:12px; min-height:16px; text-align:center; }
  .chess-promo {
    position:absolute; inset:0; display:flex; flex-direction:column; align-items:center; justify-content:center;
    gap:10px; background:rgba(15,12,9,.82); border-radius:8px; backdrop-filter: blur(2px);
  }
  .chess-promo-label { font-weight:800; letter-spacing:.5px; }
  .chess-promo-row { display:flex; gap:10px; }
  .chess-promo-btn {
    width:64px; height:64px; font-size:42px; line-height:1; cursor:pointer;
    background:#e9d7b7; color:#1c1712; border:2px solid #3a2a1c; border-radius:10px;
  }
  .chess-promo-btn:hover { background:#fff0d2; transform: translateY(-2px); }
  `;
  const tag = document.createElement("style");
  tag.id = "chess-ui-style";
  tag.textContent = css;
  document.head.appendChild(tag);
}

// for parity with renderUno/renderCraps dispatch (the integrator may import either name)
export default renderChess;

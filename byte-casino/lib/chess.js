/**
 * Chess — a pure, deterministic, server-authoritative reducer (the fourth Byte
 * Casino GameModule). FULL legal move generation: all piece moves, castling
 * (with every legality condition), en-passant, promotion; check / checkmate /
 * stalemate; threefold repetition, fifty-move rule, insufficient material;
 * explicit draw offer/accept and resign. Verified by perft against the known
 * leaf counts for the start position and "Kiwipete".
 *
 * Each game is a head-to-head CYCLES wager: both seats ante into a pot at the
 * start; the winner takes the whole pot (a draw refunds both antes). The room
 * (chess-table.js) drives seating, the ante/pot/bankroll and the per-viewer
 * broadcast; this module owns only the rules + the redacted view.
 *
 * Board model: a 64-length array, index = rank*8 + file, index 0 = a8 (top-left
 * from white's view), index 56 = a1, index 63 = h1. Pieces are 2-char codes:
 * colour ("w"/"b") + type ("p","n","b","r","q","k"); empty squares are null.
 * Moves cross the wire as 0..63 indices: { from, to, promo? }.
 */

import { newServerSeed, commit as sha } from "./rng.js";

export const PHASES = Object.freeze({ LOBBY: "lobby", PLAYING: "playing", OVER: "over" });
export const WHITE = "w";
export const BLACK = "b";

export function defaultRules() {
  return { maxSeats: 2, ante: 100 };
}

// --- board geometry ---------------------------------------------------------

const sq = (r, c) => r * 8 + c;          // rank,file -> 0..63
const rankOf = (i) => i >> 3;            // 0 (top / black home) .. 7 (bottom / white home)
const fileOf = (i) => i & 7;             // 0 (a) .. 7 (h)
const inBounds = (r, c) => r >= 0 && r < 8 && c >= 0 && c < 8;

const colorOf = (pc) => (pc ? pc[0] : null);
const typeOf = (pc) => (pc ? pc[1] : null);
const enemy = (color) => (color === WHITE ? BLACK : WHITE);

/** Standard start position as a 64-array (index 0 = a8). */
export function startBoard() {
  const back = ["r", "n", "b", "q", "k", "b", "n", "r"];
  const b = new Array(64).fill(null);
  for (let c = 0; c < 8; c++) {
    b[sq(0, c)] = "b" + back[c];
    b[sq(1, c)] = "bp";
    b[sq(6, c)] = "wp";
    b[sq(7, c)] = "w" + back[c];
  }
  return b;
}

// --- algebraic helpers (used by view + tests) -------------------------------

const FILES = "abcdefgh";
/** 0..63 -> "e4". index 0 = a8. */
export function idxToAlg(i) {
  return FILES[fileOf(i)] + (8 - rankOf(i));
}
/** "e4" -> 0..63, or -1 if malformed. */
export function algToIdx(s) {
  if (typeof s !== "string" || s.length < 2) return -1;
  const f = FILES.indexOf(s[0].toLowerCase());
  const r = 8 - Number(s[1]);
  if (f < 0 || r < 0 || r > 7) return -1;
  return sq(r, f);
}

// --- game construction ------------------------------------------------------

function emptySeat(idx) {
  return { idx, id: null, name: "", occupied: false, color: idx === 0 ? WHITE : BLACK };
}

export function createGame(rules = defaultRules(), opts = {}) {
  return {
    rules: { ...defaultRules(), ...rules },
    phase: PHASES.LOBBY,
    seats: [emptySeat(0), emptySeat(1)], // seat 0 = white, seat 1 = black
    board: startBoard(),
    toMove: WHITE,
    castling: { wk: true, wq: true, bk: true, bq: true }, // king/queen-side rights per colour
    ep: -1,            // en-passant TARGET square (the square a pawn skipped over), or -1
    halfmove: 0,       // halfmove clock for the fifty-move rule (reset on pawn move / capture)
    fullmove: 1,
    status: "playing", // playing | check | checkmate | stalemate | draw | resigned
    winner: null,      // WHITE | BLACK | null (null = none yet OR a draw)
    drawReason: null,  // "stalemate"|"threefold"|"fiftymove"|"insufficient"|"agreement" when status==="draw"
    drawOffer: null,   // colour that has an OPEN draw offer (the other side may accept), or null
    lastMove: null,    // { from, to } of the most recent move (for highlighting)
    reps: {},          // positionKey -> count (threefold tracking)
    pot: 0,
    shoe: null,        // provably-fair record (no RNG used by chess, but kept for parity/audit)
    _opts: opts,
    log: [],
  };
}

// --- seating (the room calls these) -----------------------------------------

export function sit(g, idx, { id, name }) {
  if (g.phase === PHASES.PLAYING) return false; // join between games (spectate meanwhile)
  const s = g.seats[idx];
  if (!s || s.occupied) return false;
  s.occupied = true;
  s.id = id;
  s.name = name || "Player";
  return true;
}

export function leave(g, idx) {
  const s = g.seats[idx];
  if (!s || !s.occupied) return;
  g.seats[idx] = emptySeat(idx);
}

export const occupiedSeats = (g) => g.seats.filter((s) => s.occupied);

// --- attack + check detection -----------------------------------------------

const KNIGHT_D = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
const KING_D = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
const BISHOP_D = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
const ROOK_D = [[-1, 0], [1, 0], [0, -1], [0, 1]];

/**
 * Is square `target` (0..63) attacked by any piece of colour `by` on `board`?
 * Pure board scan — does NOT consider whose turn it is or pins.
 */
export function isAttacked(board, target, by) {
  const tr = rankOf(target);
  const tc = fileOf(target);

  // pawns: a `by`-pawn attacks diagonally "forward". White pawns move up the
  // board (toward rank 0), so they attack from rank tr+1; black from tr-1.
  const pr = by === WHITE ? tr + 1 : tr - 1;
  for (const dc of [-1, 1]) {
    const c = tc + dc;
    if (inBounds(pr, c) && board[sq(pr, c)] === by + "p") return true;
  }
  // knights
  for (const [dr, dc] of KNIGHT_D) {
    const r = tr + dr, c = tc + dc;
    if (inBounds(r, c) && board[sq(r, c)] === by + "n") return true;
  }
  // king (adjacency)
  for (const [dr, dc] of KING_D) {
    const r = tr + dr, c = tc + dc;
    if (inBounds(r, c) && board[sq(r, c)] === by + "k") return true;
  }
  // bishops / queen on diagonals
  for (const [dr, dc] of BISHOP_D) {
    let r = tr + dr, c = tc + dc;
    while (inBounds(r, c)) {
      const pc = board[sq(r, c)];
      if (pc) {
        if (colorOf(pc) === by && (typeOf(pc) === "b" || typeOf(pc) === "q")) return true;
        break;
      }
      r += dr; c += dc;
    }
  }
  // rooks / queen on ranks+files
  for (const [dr, dc] of ROOK_D) {
    let r = tr + dr, c = tc + dc;
    while (inBounds(r, c)) {
      const pc = board[sq(r, c)];
      if (pc) {
        if (colorOf(pc) === by && (typeOf(pc) === "r" || typeOf(pc) === "q")) return true;
        break;
      }
      r += dr; c += dc;
    }
  }
  return false;
}

/** Find the king of `color` on `board` (or -1 — should never happen mid-game). */
function kingIdx(board, color) {
  const k = color + "k";
  for (let i = 0; i < 64; i++) if (board[i] === k) return i;
  return -1;
}

/** Is `color`'s king currently in check on `board`? */
export function inCheck(board, color) {
  const k = kingIdx(board, color);
  if (k < 0) return false;
  return isAttacked(board, k, enemy(color));
}

// --- pseudo-legal move generation -------------------------------------------

/**
 * All PSEUDO-legal moves for `color` (no own-king-in-check filtering yet).
 * Each move: { from, to, promo?, flag? } where flag ∈ {"ep","castle","2step"}.
 * Promotions are expanded to one move per promotion piece (q/r/b/n).
 */
function pseudoMoves(g, color) {
  const board = g.board;
  const moves = [];
  const add = (from, to, extra) => moves.push({ from, to, ...extra });
  const them = enemy(color);

  for (let from = 0; from < 64; from++) {
    const pc = board[from];
    if (!pc || colorOf(pc) !== color) continue;
    const t = typeOf(pc);
    const r = rankOf(from), c = fileOf(from);

    if (t === "p") {
      const dir = color === WHITE ? -1 : 1;     // white moves toward rank 0
      const startRank = color === WHITE ? 6 : 1;
      const promoRank = color === WHITE ? 0 : 7;
      const one = sq(r + dir, c);
      // single push
      if (inBounds(r + dir, c) && !board[one]) {
        if (r + dir === promoRank) for (const p of "qrbn") add(from, one, { promo: p });
        else add(from, one);
        // double push
        if (r === startRank) {
          const two = sq(r + 2 * dir, c);
          if (!board[two]) add(from, two, { flag: "2step" });
        }
      }
      // captures (incl. promotion captures)
      for (const dc of [-1, 1]) {
        const cc = c + dc;
        if (!inBounds(r + dir, cc)) continue;
        const to = sq(r + dir, cc);
        const tp = board[to];
        if (tp && colorOf(tp) === them) {
          if (r + dir === promoRank) for (const p of "qrbn") add(from, to, { promo: p });
          else add(from, to);
        } else if (to === g.ep && g.ep >= 0) {
          add(from, to, { flag: "ep" });
        }
      }
    } else if (t === "n") {
      for (const [dr, dc] of KNIGHT_D) {
        const rr = r + dr, cc = c + dc;
        if (!inBounds(rr, cc)) continue;
        const to = sq(rr, cc);
        if (!board[to] || colorOf(board[to]) === them) add(from, to);
      }
    } else if (t === "k") {
      for (const [dr, dc] of KING_D) {
        const rr = r + dr, cc = c + dc;
        if (!inBounds(rr, cc)) continue;
        const to = sq(rr, cc);
        if (!board[to] || colorOf(board[to]) === them) add(from, to);
      }
      // castling — full legality (rights, empty path, king not in/through/into check)
      addCastles(g, color, from, add);
    } else {
      const dirs = t === "b" ? BISHOP_D : t === "r" ? ROOK_D : KING_D; // queen uses all 8
      for (const [dr, dc] of dirs) {
        let rr = r + dr, cc = c + dc;
        while (inBounds(rr, cc)) {
          const to = sq(rr, cc);
          const tp = board[to];
          if (!tp) add(from, to);
          else {
            if (colorOf(tp) === them) add(from, to);
            break;
          }
          rr += dr; cc += dc;
        }
      }
    }
  }
  return moves;
}

/** Castling moves for `color`'s king at `from`, appended via `add`. */
function addCastles(g, color, from, add) {
  const board = g.board;
  const them = enemy(color);
  const homeRank = color === WHITE ? 7 : 0;
  const kStart = sq(homeRank, 4);
  if (from !== kStart) return;                  // king must be on its home square
  if (isAttacked(board, kStart, them)) return;  // can't castle out of check

  const rights = color === WHITE ? { k: g.castling.wk, q: g.castling.wq } : { k: g.castling.bk, q: g.castling.bq };

  // king-side: squares f,g empty; king crosses f,g un-attacked; rook on h.
  if (rights.k) {
    const f = sq(homeRank, 5), gg = sq(homeRank, 6), h = sq(homeRank, 7);
    if (!board[f] && !board[gg] && board[h] === color + "r" &&
        !isAttacked(board, f, them) && !isAttacked(board, gg, them)) {
      add(kStart, gg, { flag: "castle" });
    }
  }
  // queen-side: squares b,c,d empty; king crosses d,c un-attacked; rook on a.
  if (rights.q) {
    const d = sq(homeRank, 3), cc = sq(homeRank, 2), bb = sq(homeRank, 1), a = sq(homeRank, 0);
    if (!board[d] && !board[cc] && !board[bb] && board[a] === color + "r" &&
        !isAttacked(board, d, them) && !isAttacked(board, cc, them)) {
      add(kStart, cc, { flag: "castle" });
    }
  }
}

// --- applying a move to a board (no legality, mutates a clone) ---------------

/**
 * Apply `mv` to a CLONE of `board`, returning the new board. Handles captures,
 * en-passant captures, castling rook hops and promotion. Does not touch game
 * metadata — `makeMove` owns castling rights / ep / clocks.
 */
function boardAfter(board, mv) {
  const b = board.slice();
  const pc = b[mv.from];
  const color = colorOf(pc);
  b[mv.from] = null;

  if (mv.flag === "ep") {
    // captured pawn sits on the mover's own rank, in the destination file
    const capRank = rankOf(mv.from);
    const capFile = fileOf(mv.to);
    b[sq(capRank, capFile)] = null;
  }
  if (mv.flag === "castle") {
    const homeRank = rankOf(mv.from);
    if (fileOf(mv.to) === 6) { // king-side: rook h -> f
      b[sq(homeRank, 5)] = b[sq(homeRank, 7)];
      b[sq(homeRank, 7)] = null;
    } else {                   // queen-side: rook a -> d
      b[sq(homeRank, 3)] = b[sq(homeRank, 0)];
      b[sq(homeRank, 0)] = null;
    }
  }
  b[mv.to] = mv.promo ? color + mv.promo : pc;
  return b;
}

/** Does playing `mv` leave `color`'s own king in check? (legality filter) */
function leavesKingInCheck(g, mv, color) {
  const b = boardAfter(g.board, mv);
  return inCheck(b, color);
}

/** All LEGAL moves for `color` (pseudo-legal filtered so the king is safe). */
export function legalMoves(g, color = g.toMove) {
  if (g.phase !== PHASES.PLAYING) return [];
  return pseudoMoves(g, color).filter((mv) => !leavesKingInCheck(g, mv, color));
}

// --- repetition / position key ----------------------------------------------

/**
 * A position key for threefold detection. Encodes piece placement + side to
 * move + castling rights + en-passant target (only when an EP capture is
 * actually available, matching FIDE). Two positions with the same key are the
 * "same position" for repetition.
 */
export function positionKey(g) {
  let s = "";
  for (let i = 0; i < 64; i++) s += g.board[i] ? g.board[i] : "..";
  s += "|" + g.toMove;
  s += "|" + (g.castling.wk ? "K" : "") + (g.castling.wq ? "Q" : "") + (g.castling.bk ? "k" : "") + (g.castling.bq ? "q" : "");
  // EP only matters if a pawn can actually take en passant this move.
  let epTag = "-";
  if (g.ep >= 0) {
    const epRank = rankOf(g.ep);
    const epFile = fileOf(g.ep);
    const mover = g.toMove;
    const fromRank = mover === WHITE ? epRank + 1 : epRank - 1;
    for (const dc of [-1, 1]) {
      const c = epFile + dc;
      if (inBounds(fromRank, c) && g.board[sq(fromRank, c)] === mover + "p") { epTag = idxToAlg(g.ep); break; }
    }
  }
  s += "|" + epTag;
  return s;
}

// --- insufficient material --------------------------------------------------

/** K vs K, K+minor vs K, and K+B vs K+B with same-colour bishops → dead draw. */
export function insufficientMaterial(board) {
  const pieces = [];
  for (let i = 0; i < 64; i++) {
    const pc = board[i];
    if (!pc) continue;
    const t = typeOf(pc);
    if (t === "p" || t === "r" || t === "q") return false; // any of these can mate
    if (t !== "k") pieces.push({ color: colorOf(pc), type: t, light: (rankOf(i) + fileOf(i)) % 2 === 0 });
  }
  if (pieces.length === 0) return true;             // K vs K
  if (pieces.length === 1) return true;             // K+B vs K or K+N vs K
  if (pieces.length === 2) {
    // K+B vs K+B is dead only when BOTH are bishops on the SAME colour square
    const [a, b] = pieces;
    if (a.type === "b" && b.type === "b" && a.color !== b.color && a.light === b.light) return true;
  }
  return false;
}

// --- making a move (the mutating intent) ------------------------------------

/**
 * Play a move for the side to move. `from`/`to` are 0..63; `promo` ∈ q/r/b/n
 * (defaults to queen for a promoting pawn). Returns { ok, status } or { error }.
 * Fully validates legality against the generated legal move set.
 */
export function move(g, color, from, to, promo) {
  if (g.phase !== PHASES.PLAYING) return { error: "not_playing" };
  if (color !== g.toMove) return { error: "not_your_turn" };
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || from > 63 || to < 0 || to > 63) {
    return { error: "bad_square" };
  }
  const wantPromo = promo && "qrbn".includes(promo) ? promo : null;

  // match against the legal set so every rule is enforced in one place
  const legal = legalMoves(g, color);
  let chosen = null;
  for (const mv of legal) {
    if (mv.from !== from || mv.to !== to) continue;
    if (mv.promo) {
      if ((wantPromo || "q") === mv.promo) { chosen = mv; break; }
    } else {
      chosen = mv; break;
    }
  }
  if (!chosen) return { error: "illegal" };

  applyMove(g, chosen);
  return { ok: true, status: g.status, winner: g.winner };
}

/** Mutate `g` by a KNOWN-legal move (updates board, rights, ep, clocks, status). */
function applyMove(g, mv) {
  const pc = g.board[mv.from];
  const color = colorOf(pc);
  const t = typeOf(pc);
  const isCapture = !!g.board[mv.to] || mv.flag === "ep";

  g.board = boardAfter(g.board, mv);

  // castling rights: moving the king or a rook (or capturing a rook) revokes them
  const homeRank = color === WHITE ? 7 : 0;
  if (t === "k") {
    if (color === WHITE) { g.castling.wk = false; g.castling.wq = false; }
    else { g.castling.bk = false; g.castling.bq = false; }
  }
  // a rook leaving its home corner (move or capture) kills that side's right
  const revokeRookRight = (idx) => {
    if (idx === sq(0, 0)) g.castling.bq = false;
    else if (idx === sq(0, 7)) g.castling.bk = false;
    else if (idx === sq(7, 0)) g.castling.wq = false;
    else if (idx === sq(7, 7)) g.castling.wk = false;
  };
  revokeRookRight(mv.from); // our rook moved off a corner
  revokeRookRight(mv.to);   // we captured a piece sitting on a corner (maybe a rook)

  // en-passant target: only a double pawn push sets it (to the skipped square)
  if (t === "p" && mv.flag === "2step") g.ep = sq((rankOf(mv.from) + rankOf(mv.to)) / 2, fileOf(mv.from));
  else g.ep = -1;

  // halfmove clock: reset on pawn move or capture, else increment
  if (t === "p" || isCapture) g.halfmove = 0;
  else g.halfmove += 1;

  if (color === BLACK) g.fullmove += 1;
  g.lastMove = { from: mv.from, to: mv.to };
  g.toMove = enemy(color);
  void homeRank;

  // repetition bookkeeping for the NEW position
  const key = positionKey(g);
  g.reps[key] = (g.reps[key] || 0) + 1;

  updateStatus(g, key);
}

/** Derive status (check / checkmate / stalemate / draws) for the side to move. */
function updateStatus(g, key) {
  const mover = g.toMove;
  const legal = legalMoves(g, mover);
  const checked = inCheck(g.board, mover);

  if (legal.length === 0) {
    if (checked) {
      g.status = "checkmate";
      g.winner = enemy(mover); // the side that just moved
    } else {
      g.status = "stalemate";
      g.winner = null;
      g.drawReason = "stalemate";
    }
    g.phase = PHASES.OVER;
    return;
  }
  // automatic draws
  if (insufficientMaterial(g.board)) {
    g.status = "draw"; g.winner = null; g.drawReason = "insufficient"; g.phase = PHASES.OVER; return;
  }
  if ((g.reps[key] || 0) >= 3) {
    g.status = "draw"; g.winner = null; g.drawReason = "threefold"; g.phase = PHASES.OVER; return;
  }
  if (g.halfmove >= 100) { // 50 full moves by each side = 100 halfmoves
    g.status = "draw"; g.winner = null; g.drawReason = "fiftymove"; g.phase = PHASES.OVER; return;
  }
  g.status = checked ? "check" : "playing";
}

// --- explicit draw / resign intents -----------------------------------------

export function offerDraw(g, color) {
  if (g.phase !== PHASES.PLAYING) return { error: "not_playing" };
  if (color !== WHITE && color !== BLACK) return { error: "bad_color" };
  g.drawOffer = color;
  return { ok: true };
}

export function declineDraw(g, color) {
  if (!g.drawOffer) return { error: "no_offer" };
  // either player may dismiss an open offer (the offerer retracts, the receiver declines)
  g.drawOffer = null;
  return { ok: true };
}

export function acceptDraw(g, color) {
  if (g.phase !== PHASES.PLAYING) return { error: "not_playing" };
  if (!g.drawOffer) return { error: "no_offer" };
  if (g.drawOffer === color) return { error: "own_offer" }; // can't accept your own offer
  g.status = "draw";
  g.winner = null;
  g.drawReason = "agreement";
  g.drawOffer = null;
  g.phase = PHASES.OVER;
  return { ok: true };
}

export function resign(g, color) {
  if (g.phase !== PHASES.PLAYING) return { error: "not_playing" };
  if (color !== WHITE && color !== BLACK) return { error: "bad_color" };
  g.status = "resigned";
  g.winner = enemy(color);
  g.drawOffer = null;
  g.phase = PHASES.OVER;
  return { ok: true };
}

// --- game lifecycle ---------------------------------------------------------

/** Start a fresh game from the seated players (white = seat 0, black = seat 1). */
export function startGame(g) {
  if (occupiedSeats(g).length < 2) return { error: "need_players" };
  g.board = startBoard();
  g.toMove = WHITE;
  g.castling = { wk: true, wq: true, bk: true, bq: true };
  g.ep = -1;
  g.halfmove = 0;
  g.fullmove = 1;
  g.status = "playing";
  g.winner = null;
  g.drawReason = null;
  g.drawOffer = null;
  g.lastMove = null;
  g.reps = {};
  g.pot = 0;
  const serverSeed = (g._opts && g._opts.serverSeed) || newServerSeed();
  g.shoe = { serverSeed, commit: sha(serverSeed), revealed: false };
  g.phase = PHASES.PLAYING;
  g.reps[positionKey(g)] = 1;
  return { ok: true };
}

/** Reset to the lobby after a game (the room releases departing seats first). */
export function endGame(g) {
  if (g.shoe) g.shoe.revealed = true;
  g.phase = PHASES.LOBBY;
  g.status = "playing";
  g.winner = null;
  g.drawReason = null;
  g.drawOffer = null;
  g.lastMove = null;
  g.board = startBoard();
  g.toMove = WHITE;
  g.ep = -1;
  g.reps = {};
}

// --- redacted view (the ONLY thing that crosses the wire) -------------------

/**
 * Per-viewer snapshot. The board is fully public (chess has no hidden info), but
 * `legalMoves` is only populated for the side to move AND only for the player who
 * controls that side — spectators (and the idle side) get [] so the UI can't
 * drive a move that isn't theirs. Moves are listed as { from, to, promo? }; a
 * promoting pawn yields four entries (one per piece) sharing from/to.
 */
export function view(g, viewerIdx = -1) {
  const yourColor = viewerIdx === 0 ? WHITE : viewerIdx === 1 ? BLACK : null;
  const controlsTurn = yourColor && yourColor === g.toMove && g.phase === PHASES.PLAYING;
  const legal = controlsTurn ? legalMoves(g, g.toMove).map((m) => ({ from: m.from, to: m.to, promo: m.promo })) : [];

  return {
    game: "chess",
    phase: g.phase,
    board: g.board.slice(),
    toMove: g.toMove,
    yourColor,                       // "w" | "b" | null (spectator)
    you: viewerIdx,
    legalMoves: legal,               // only your own moves when it's your turn
    inCheck: g.phase === PHASES.PLAYING ? inCheck(g.board, g.toMove) : false,
    checkSquare: inCheck(g.board, g.toMove) ? kingIdx(g.board, g.toMove) : -1,
    status: g.status,                // playing|check|checkmate|stalemate|draw|resigned
    winner: g.winner,                // "w"|"b"|null
    drawReason: g.drawReason,
    lastMove: g.lastMove,            // { from, to } | null
    canOfferDraw: !!controlsTurn && !g.drawOffer,
    drawOffer: g.drawOffer,          // colour with an open offer, or null
    drawOfferToYou: !!(g.drawOffer && yourColor && g.drawOffer !== yourColor && g.phase === PHASES.PLAYING),
    halfmoveClock: g.halfmove,
    fullmove: g.fullmove,
    ante: g.rules.ante,
    pot: g.pot,
    seats: g.seats.map((s) =>
      !s.occupied ? null : { idx: s.idx, id: s.id, name: s.name, color: s.color }
    ),
  };
}

// --- perft (move-generation correctness oracle) -----------------------------

/**
 * Count the leaf nodes of the legal move tree to `depth` from `g`. Used by the
 * tests to verify move generation against the canonical perft numbers. Mutates a
 * deep clone per branch (the input `g` is left untouched).
 */
export function perft(g, depth) {
  if (depth === 0) return 1;
  const color = g.toMove;
  const moves = legalMoves(g, color);
  if (depth === 1) return moves.length;
  let nodes = 0;
  for (const mv of moves) {
    const child = clonePosition(g);
    applyMove(child, mv);
    nodes += perft(child, depth - 1);
  }
  return nodes;
}

/** A minimal deep clone sufficient for perft/search (board + rule state). */
export function clonePosition(g) {
  return {
    rules: g.rules,
    phase: g.phase,
    seats: g.seats,        // seats irrelevant to move gen; shared ref is fine
    board: g.board.slice(),
    toMove: g.toMove,
    castling: { ...g.castling },
    ep: g.ep,
    halfmove: g.halfmove,
    fullmove: g.fullmove,
    status: g.status,
    winner: g.winner,
    drawReason: g.drawReason,
    drawOffer: g.drawOffer,
    lastMove: g.lastMove,
    reps: { ...g.reps },
    pot: g.pot,
    shoe: g.shoe,
    _opts: g._opts,
    log: g.log,
  };
}

// --- FEN loader (for perft test positions like Kiwipete) --------------------

/**
 * Load a position from a FEN string into a fresh game (PLAYING phase). Supports
 * the full 6-field FEN; used by the perft tests. Returns the game.
 */
export function fromFEN(fen, rules = defaultRules()) {
  const g = createGame(rules);
  const [placement, active, castle, ep, half, full] = fen.trim().split(/\s+/);
  const board = new Array(64).fill(null);
  let i = 0;
  for (const ch of placement) {
    if (ch === "/") continue;
    if (/\d/.test(ch)) { i += Number(ch); continue; }
    const color = ch === ch.toLowerCase() ? BLACK : WHITE;
    board[i++] = color + ch.toLowerCase();
  }
  g.board = board;
  g.toMove = active === "b" ? BLACK : WHITE;
  g.castling = {
    wk: castle.includes("K"), wq: castle.includes("Q"),
    bk: castle.includes("k"), bq: castle.includes("q"),
  };
  g.ep = ep && ep !== "-" ? algToIdx(ep) : -1;
  g.halfmove = Number(half) || 0;
  g.fullmove = Number(full) || 1;
  g.phase = PHASES.PLAYING;
  g.status = inCheck(g.board, g.toMove) ? "check" : "playing";
  g.reps = {};
  g.reps[positionKey(g)] = 1;
  return g;
}

/** Serialize the current position to FEN (handy for tests / debugging). */
export function toFEN(g) {
  let placement = "";
  for (let r = 0; r < 8; r++) {
    let empty = 0;
    for (let c = 0; c < 8; c++) {
      const pc = g.board[sq(r, c)];
      if (!pc) { empty++; continue; }
      if (empty) { placement += empty; empty = 0; }
      const letter = typeOf(pc);
      placement += colorOf(pc) === WHITE ? letter.toUpperCase() : letter;
    }
    if (empty) placement += empty;
    if (r < 7) placement += "/";
  }
  const castle =
    (g.castling.wk ? "K" : "") + (g.castling.wq ? "Q" : "") +
    (g.castling.bk ? "k" : "") + (g.castling.bq ? "q" : "") || "-";
  const ep = g.ep >= 0 ? idxToAlg(g.ep) : "-";
  return `${placement} ${g.toMove} ${castle} ${ep} ${g.halfmove} ${g.fullmove}`;
}

import { test } from "node:test";
import assert from "node:assert/strict";

import * as chess from "../lib/chess.js";
import { ChessTable } from "../lib/chess-table.js";

const { WHITE, BLACK } = chess;
const A = chess.algToIdx; // "e4" -> index

/** A fresh game in the standard start position, PLAYING (seats both filled). */
function freshGame() {
  const g = chess.createGame();
  chess.sit(g, 0, { id: "w", name: "White" });
  chess.sit(g, 1, { id: "b", name: "Black" });
  chess.startGame(g);
  return g;
}

// ---------------------------------------------------------------------------
// PERFT — the move-generation correctness oracle (the gold standard)
// ---------------------------------------------------------------------------

test("perft: start position depths 1-4 match the canonical counts", () => {
  const g = freshGame();
  assert.equal(chess.perft(g, 1), 20);
  assert.equal(chess.perft(g, 2), 400);
  assert.equal(chess.perft(g, 3), 8902);
  assert.equal(chess.perft(g, 4), 197281);
});

test("perft: Kiwipete depths 1-3 match the canonical counts", () => {
  const g = chess.fromFEN("r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1");
  assert.equal(chess.perft(g, 1), 48);
  assert.equal(chess.perft(g, 2), 2039);
  assert.equal(chess.perft(g, 3), 97862);
});

// A position rich in en-passant + promotion + checks (CPW "Position 3").
test("perft: Position 3 (ep/promotion heavy) depths 1-4", () => {
  const g = chess.fromFEN("8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1");
  assert.equal(chess.perft(g, 1), 14);
  assert.equal(chess.perft(g, 2), 191);
  assert.equal(chess.perft(g, 3), 2812);
  assert.equal(chess.perft(g, 4), 43238);
});

// ---------------------------------------------------------------------------
// move legality + special moves
// ---------------------------------------------------------------------------

test("FEN round-trips through toFEN", () => {
  const fen = "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1";
  const g = chess.fromFEN(fen);
  assert.equal(chess.toFEN(g), fen);
});

test("algToIdx / idxToAlg are inverses across the board", () => {
  for (let i = 0; i < 64; i++) assert.equal(chess.algToIdx(chess.idxToAlg(i)), i);
  assert.equal(chess.algToIdx("a8"), 0);
  assert.equal(chess.algToIdx("h1"), 63);
  assert.equal(chess.algToIdx("e1"), 60);
});

test("a legal opening move (e2-e4) sets the en-passant target", () => {
  const g = freshGame();
  const r = chess.move(g, WHITE, A("e2"), A("e4"));
  assert.equal(r.ok, true);
  assert.equal(g.toMove, BLACK);
  assert.equal(g.board[A("e4")], "wp");
  assert.equal(g.board[A("e2")], null);
  assert.equal(g.ep, A("e3")); // skipped square
});

test("a move that exposes your own king is rejected", () => {
  // white king e1, white bishop e2 pinned by black rook e8. Moving the bishop is illegal.
  const g = chess.fromFEN("4r3/8/8/8/8/8/4B3/4K3 w - - 0 1");
  const r = chess.move(g, WHITE, A("e2"), A("d3"));
  assert.equal(r.error, "illegal");
  // but capturing along the pin or king moves off the file are fine
  const ok = chess.move(g, WHITE, A("e1"), A("f1"));
  assert.equal(ok.ok, true);
});

test("white kingside castling moves king and rook", () => {
  const g = chess.fromFEN("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1");
  const r = chess.move(g, WHITE, A("e1"), A("g1"));
  assert.equal(r.ok, true);
  assert.equal(g.board[A("g1")], "wk");
  assert.equal(g.board[A("f1")], "wr"); // rook hopped h1->f1
  assert.equal(g.board[A("h1")], null);
  assert.equal(g.castling.wk, false);
  assert.equal(g.castling.wq, false);
});

test("queenside castling moves king to c1, rook to d1", () => {
  const g = chess.fromFEN("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1");
  const r = chess.move(g, WHITE, A("e1"), A("c1"));
  assert.equal(r.ok, true);
  assert.equal(g.board[A("c1")], "wk");
  assert.equal(g.board[A("d1")], "wr");
  assert.equal(g.board[A("a1")], null);
});

test("cannot castle THROUGH check", () => {
  // black rook on f8 attacks f1 — white can't castle kingside through it.
  const g = chess.fromFEN("5r2/8/8/8/8/8/8/R3K2R w KQ - 0 1");
  const r = chess.move(g, WHITE, A("e1"), A("g1"));
  assert.equal(r.error, "illegal");
});

test("cannot castle OUT of check", () => {
  // black rook e8 checks the white king on e1.
  const g = chess.fromFEN("4r3/8/8/8/8/8/8/R3K2R w KQ - 0 1");
  const r = chess.move(g, WHITE, A("e1"), A("g1"));
  assert.equal(r.error, "illegal");
});

test("cannot castle when the king has moved (no rights)", () => {
  const g = chess.fromFEN("r3k2r/8/8/8/8/8/8/R3K2R w kq - 0 1"); // white has NO castling rights
  const r = chess.move(g, WHITE, A("e1"), A("g1"));
  assert.equal(r.error, "illegal");
});

test("en passant capture removes the passed pawn", () => {
  // white pawn e5, black just played d7-d5 → ep target d6. White exd6 ep.
  const g = chess.fromFEN("4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1");
  const r = chess.move(g, WHITE, A("e5"), A("d6"));
  assert.equal(r.ok, true);
  assert.equal(g.board[A("d6")], "wp"); // pawn moved to d6
  assert.equal(g.board[A("d5")], null); // captured black pawn removed
  assert.equal(g.board[A("e5")], null);
});

test("pawn promotion defaults to a queen and honours an explicit choice", () => {
  const g = chess.fromFEN("8/P3k3/8/8/8/8/8/4K3 w - - 0 1");
  const def = chess.move(g, WHITE, A("a7"), A("a8"));
  assert.equal(def.ok, true);
  assert.equal(g.board[A("a8")], "wq"); // default queen

  const g2 = chess.fromFEN("8/P3k3/8/8/8/8/8/4K3 w - - 0 1");
  const kn = chess.move(g2, WHITE, A("a7"), A("a8"), "n");
  assert.equal(kn.ok, true);
  assert.equal(g2.board[A("a8")], "wn"); // chosen knight
});

test("checkmate is detected (fool's mate)", () => {
  const g = freshGame();
  // Fool's mate: 1.f3 e5 2.g4 Qh4#
  assert.equal(chess.move(g, WHITE, A("f2"), A("f3")).ok, true);
  assert.equal(chess.move(g, BLACK, A("e7"), A("e5")).ok, true);
  assert.equal(chess.move(g, WHITE, A("g2"), A("g4")).ok, true);
  const mate = chess.move(g, BLACK, A("d8"), A("h4"));
  assert.equal(mate.ok, true);
  assert.equal(g.status, "checkmate");
  assert.equal(g.winner, BLACK);
  assert.equal(g.phase, "over");
});

test("a stalemated side has zero legal moves and is not in check", () => {
  // black king f8, white pawn f7, white king f6 → black has no legal move, not in check.
  const stale = chess.fromFEN("5k2/5P2/5K2/8/8/8/8/8 b - - 0 1");
  assert.equal(chess.legalMoves(stale, BLACK).length, 0);
  assert.equal(chess.inCheck(stale.board, BLACK), false);
});

test("a move into stalemate ends the game as a draw", () => {
  // black king a8, white king c6, white queen b5; white plays Qb6 -> stalemate.
  const g = chess.fromFEN("k7/8/2K5/1Q6/8/8/8/8 w - - 0 1");
  const r = chess.move(g, WHITE, A("b5"), A("b6"));
  assert.equal(r.ok, true);
  assert.equal(g.status, "stalemate");
  assert.equal(g.winner, null);
  assert.equal(g.phase, "over");
});

test("insufficient material: K vs K and K+N vs K are draws", () => {
  assert.equal(chess.insufficientMaterial(chess.fromFEN("8/8/8/4k3/8/8/4K3/8 w - - 0 1").board), true);
  assert.equal(chess.insufficientMaterial(chess.fromFEN("8/8/8/4k3/8/8/3NK3/8 w - - 0 1").board), true);
  assert.equal(chess.insufficientMaterial(chess.fromFEN("8/8/8/4k3/8/8/3BK3/8 w - - 0 1").board), true);
  // same-colour bishops K+B vs K+B → dead draw. White Bc1 (dark) + black Bf6 (dark).
  assert.equal(chess.insufficientMaterial(chess.fromFEN("8/8/5b2/4k3/8/8/4K3/2B5 w - - 0 1").board), true);
  // a single pawn is sufficient (not a draw)
  assert.equal(chess.insufficientMaterial(chess.fromFEN("8/4P3/8/4k3/8/8/4K3/8 w - - 0 1").board), false);
  // opposite-colour bishops are NOT a forced draw by this rule. White Bf1 (light) + black Bf6 (dark).
  assert.equal(chess.insufficientMaterial(chess.fromFEN("8/8/5b2/4k3/8/8/4K3/5B2 w - - 0 1").board), false);
});

test("fifty-move rule draws the game", () => {
  const g = chess.fromFEN("8/8/8/4k3/8/8/8/R3K3 w - - 99 60");
  // a non-pawn, non-capture move pushes halfmove to 100 → draw
  const r = chess.move(g, WHITE, A("a1"), A("a2"));
  assert.equal(r.ok, true);
  assert.equal(g.status, "draw");
  assert.equal(g.drawReason, "fiftymove");
});

test("threefold repetition draws the game", () => {
  const g = freshGame();
  // shuffle knights back and forth: Nf3 Nf6 Ng1 Ng8 Nf3 Nf6 Ng1 Ng8 -> start pos seen 3x
  const seq = [
    [WHITE, "g1", "f3"], [BLACK, "g8", "f6"], [WHITE, "f3", "g1"], [BLACK, "f6", "g8"],
    [WHITE, "g1", "f3"], [BLACK, "g8", "f6"], [WHITE, "f3", "g1"], [BLACK, "f6", "g8"],
  ];
  let last;
  for (const [col, from, to] of seq) last = chess.move(g, col, A(from), A(to));
  assert.equal(last.ok, true);
  assert.equal(g.status, "draw");
  assert.equal(g.drawReason, "threefold");
});

test("view: only the side to move (controlled by the viewer) gets legalMoves", () => {
  const g = chess.createGame();
  chess.sit(g, 0, { id: "w", name: "White" });
  chess.sit(g, 1, { id: "b", name: "Black" });
  chess.startGame(g);
  const wv = chess.view(g, 0);
  assert.equal(wv.yourColor, WHITE);
  assert.equal(wv.legalMoves.length, 20); // white to move
  const bv = chess.view(g, 1);
  assert.equal(bv.yourColor, BLACK);
  assert.equal(bv.legalMoves.length, 0);  // not black's turn
  const spec = chess.view(g, -1);
  assert.equal(spec.yourColor, null);
  assert.equal(spec.legalMoves.length, 0); // spectator controls nothing
  assert.equal(spec.board.length, 64);     // but sees the full board
});

test("resign / draw offer + accept update status", () => {
  const g = chess.createGame();
  chess.sit(g, 0, { id: "w", name: "W" });
  chess.sit(g, 1, { id: "b", name: "B" });
  chess.startGame(g);
  // offer + accept
  assert.equal(chess.offerDraw(g, WHITE).ok, true);
  assert.equal(chess.acceptDraw(g, WHITE).error, "own_offer"); // can't accept your own
  assert.equal(chess.acceptDraw(g, BLACK).ok, true);
  assert.equal(g.status, "draw");
  assert.equal(g.drawReason, "agreement");

  // resign
  const g2 = chess.createGame();
  chess.sit(g2, 0, { id: "w", name: "W" });
  chess.sit(g2, 1, { id: "b", name: "B" });
  chess.startGame(g2);
  assert.equal(chess.resign(g2, WHITE).ok, true);
  assert.equal(g2.status, "resigned");
  assert.equal(g2.winner, BLACK);
});

// ---------------------------------------------------------------------------
// ROOM — wagering: ante / pot / payout conservation, resign-on-leave, draw refund
// ---------------------------------------------------------------------------

function mkAccount(id, name, chips) {
  return { id, name, chips, connected: true, send: () => {}, seatIdx: -1, tableId: null, pendingLeave: false };
}

function seatBoth(room, aChips = 1000, bChips = 1000) {
  const a = mkAccount("a", "Alice", aChips);
  const b = mkAccount("b", "Bob", bChips);
  room.join(a, {});
  room.join(b, {});
  return { a, b };
}

test("room: both ante into the pot when the game starts; conservation holds", () => {
  let t = 0;
  const room = new ChessTable({ id: "c1", name: "Chess", now: () => t, rules: { ante: 100 } });
  const { a, b } = seatBoth(room, 1000, 1000);
  const before = a.chips + b.chips + room.g.pot;
  t = 999999; room.tick(); // fire the ready countdown → start
  assert.equal(room.g.phase, "playing");
  assert.equal(a.chips, 900);
  assert.equal(b.chips, 900);
  assert.equal(room.g.pot, 200);
  assert.equal(a.chips + b.chips + room.g.pot, before); // nothing minted/vanished
});

test("room: winner takes the whole pot, paid exactly once (conservation)", () => {
  let t = 0;
  const room = new ChessTable({ id: "c1", name: "Chess", now: () => t, rules: { ante: 100 } });
  const { a, b } = seatBoth(room, 1000, 1000);
  const total = a.chips + b.chips;
  t = 999999; room.tick(); // start; antes taken, pot 200
  // White (Alice) delivers fool's mate as... white can't fool's-mate. Black mates white:
  // 1.f3 e5 2.g4 Qh4#
  room.handle(a, { t: "move", from: A("f2"), to: A("f3") });
  room.handle(b, { t: "move", from: A("e7"), to: A("e5") });
  room.handle(a, { t: "move", from: A("g2"), to: A("g4") });
  room.handle(b, { t: "move", from: A("d8"), to: A("h4") }); // Qh4# → Black wins
  assert.equal(room.g.status, "checkmate");
  assert.equal(room.g.winner, BLACK);
  assert.equal(b.chips, 1100); // Bob won the 200 pot (900 + 200)
  assert.equal(a.chips, 900);
  assert.equal(a.chips + b.chips, total); // total chips conserved across the whole game
  // pay-once guard: ticking again must not re-pay
  t += 999999; room.tick();
  assert.equal(b.chips, 1100);
});

test("room: resign mid-game hands the pot to the opponent", () => {
  let t = 0;
  const room = new ChessTable({ id: "c1", name: "Chess", now: () => t, rules: { ante: 100 } });
  const { a, b } = seatBoth(room, 1000, 1000);
  const total = a.chips + b.chips;
  t = 999999; room.tick();
  room.handle(a, { t: "resign" }); // white resigns → black wins
  assert.equal(room.g.status, "resigned");
  assert.equal(b.chips, 1100);
  assert.equal(a.chips, 900);
  assert.equal(a.chips + b.chips, total);
});

test("room: leaving mid-game forfeits the pot to the opponent (anti-rage-quit)", () => {
  let t = 0;
  const room = new ChessTable({ id: "c1", name: "Chess", now: () => t, rules: { ante: 100 } });
  const { a, b } = seatBoth(room, 1000, 1000);
  const total = a.chips + b.chips;
  t = 999999; room.tick();
  assert.equal(room.canLeave(a), false); // can't leave freely mid-game
  room.markLeaving(a);                    // forced leave → opponent wins
  assert.equal(room.g.winner, BLACK);
  assert.equal(b.chips, 1100);
  assert.equal(a.chips, 900);
  assert.equal(a.chips + b.chips, total);
});

test("room: a draw refunds both antes (each gets their own back)", () => {
  let t = 0;
  const room = new ChessTable({ id: "c1", name: "Chess", now: () => t, rules: { ante: 100 } });
  const { a, b } = seatBoth(room, 1000, 1000);
  const total = a.chips + b.chips;
  t = 999999; room.tick();
  assert.equal(a.chips, 900);
  assert.equal(b.chips, 900);
  room.handle(a, { t: "offerDraw" });
  room.handle(b, { t: "acceptDraw" });
  assert.equal(room.g.status, "draw");
  assert.equal(a.chips, 1000); // ante refunded
  assert.equal(b.chips, 1000);
  assert.equal(a.chips + b.chips, total);
});

test("room: solvency gate — a player who can't cover the ante stops the start", () => {
  let t = 0;
  const room = new ChessTable({ id: "c1", name: "Chess", now: () => t, rules: { ante: 100 } });
  const { a, b } = seatBoth(room, 1000, 50); // Bob can't afford 100
  t = 999999; room.tick();
  assert.equal(room.g.phase, "lobby");   // never started
  assert.equal(a.chips, 1000);           // any taken ante refunded
  assert.equal(b.chips, 50);
  assert.equal(room.g.pot, 0);
});

test("room: leaving while only one is seated (or pre-game) is free", () => {
  let t = 0;
  const room = new ChessTable({ id: "c1", name: "Chess", now: () => t, rules: { ante: 100 } });
  const a = mkAccount("a", "Alice", 1000);
  room.join(a, {});
  assert.equal(room.canLeave(a), true);
  room.markLeaving(a);
  room.remove(a);
  assert.equal(a.chips, 1000);
  assert.equal(room.isEmpty(), true);
});

test("room: stateFor + summary shape match the casino contract", () => {
  let t = 0;
  const room = new ChessTable({ id: "c1", name: "Chess Pit", now: () => t, rules: { ante: 250 } });
  const { a } = seatBoth(room, 1000, 1000);
  const st = room.stateFor(a);
  assert.equal(st.t, "state");
  assert.deepEqual(Object.keys(st.table).sort(), ["deadlineMs", "game", "id", "name"]);
  assert.equal(st.table.game, "chess");
  assert.equal(st.you.id, "a");
  assert.equal(st.view.game, "chess");
  const sum = room.summary();
  for (const k of ["id", "name", "game", "phase", "seated", "humans", "capacity", "joinable", "minBet", "maxBet", "ante", "ephemeral"]) {
    assert.ok(k in sum, `summary missing ${k}`);
  }
  assert.equal(sum.game, "chess");
  assert.equal(sum.capacity, 2);
  assert.equal(sum.ante, 250);
});

test("room: remove() mid-game forfeits + pays the opponent immediately (no tick needed)", () => {
  let t = 0;
  const room = new ChessTable({ id: "c1", name: "Chess", now: () => t, rules: { ante: 200 } });
  const { a, b } = seatBoth(room, 2000, 2000);
  const total = a.chips + b.chips;
  t = 999999; room.tick();           // start; antes taken, pot 400
  room.remove(a);                    // white removed mid-game → black wins the pot here & now
  assert.equal(room.g.winner, BLACK);
  assert.equal(b.chips, 2200);       // 1800 + 400 pot
  assert.equal(a.chips, 1800);
  assert.equal(a.chips + b.chips, total);
  assert.equal(room.g.pot, 0);       // pot fully disbursed, not stranded
});

test("room: disconnect mid-game (markLeaving) is conservation-safe and pays opponent", () => {
  let t = 0;
  const room = new ChessTable({ id: "c1", name: "Chess", now: () => t, rules: { ante: 300 } });
  const { a, b } = seatBoth(room, 5000, 5000);
  const total = a.chips + b.chips;
  t = 999999; room.tick();
  // simulate a disconnect: the casino marks the seat leaving mid-game
  b.connected = false;
  room.markLeaving(b);
  assert.equal(room.g.winner, WHITE);
  assert.equal(a.chips, 5300);
  assert.equal(b.chips, 4700);
  assert.equal(a.chips + b.chips, total);
  assert.ok(!Number.isNaN(a.chips) && a.chips >= 0);
});

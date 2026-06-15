/**
 * ChessTable — the room wrapping one Chess game on the shared Table Engine seam.
 * Implements the generic ROOM interface the casino calls (game / join / remove /
 * markLeaving / canLeave / refundOnLeave / handle / tick / summary / stateFor /
 * broadcast / departed / isEmpty), so the casino + server stay game-agnostic.
 *
 * Wagering (head-to-head, house-NOT-banked): EXACTLY 2 seats. When both fill, a
 * short READY countdown then START — both ante `rules.ante` into a pot. The
 * winner takes the whole pot; a DRAW refunds both antes (each gets their own
 * back). Resign / leave / disconnect mid-game forfeits the pot to the opponent
 * (anti-rage-quit). The conservation invariant — (both chips + pot) constant
 * across a game, pot == sum of antes, no mint/vanish — is enforced here and
 * covered by the room tests.
 */

import * as chess from "./chess.js";

const READY_MS = 6_000; // countdown once both seats fill and a game can start
const OVER_MS = 8_000;  // result pause before resetting to the lobby

const clampChips = (n, cap) => Math.max(0, Math.min(cap, Math.floor(Number(n) || 0)));

export class ChessTable {
  constructor({ id = "chess-1", name, now = () => Date.now(), rules, chipCap = 10_000_000, ephemeral = false } = {}) {
    this.id = id;
    this.name = name || id;
    this.now = now;
    this.chipCap = chipCap;
    this.ephemeral = ephemeral;
    this.g = chess.createGame({ ...chess.defaultRules(), ...(rules || {}) }, (rules && rules.gameOpts) || {});
    this.seatOwner = new Array(2).fill(null);
    this.members = new Set();
    this.deadline = null;
    this.settled = false; // pot paid-out guard (pay exactly once per game)
    this.departed = [];
  }

  get game() {
    return "chess";
  }

  // --- membership + seating -------------------------------------------------

  join(account, { seat = -1 } = {}) {
    this.members.add(account);
    account.tableId = this.id;
    account.seatIdx = -1;
    account.pendingLeave = false;
    if (seat >= 0) {
      if (!this.sitAt(account, seat)) this.autoSeat(account);
    } else {
      this.autoSeat(account);
    }
    this.maybeStartCountdown();
    return true;
  }

  autoSeat(account) {
    for (let i = 0; i < 2; i++) {
      if (!this.g.seats[i].occupied && this.sitAt(account, i)) return true;
    }
    account.seatIdx = -1; // full or mid-game → spectate
    return false;
  }

  sitAt(account, idx) {
    if (idx < 0 || idx >= 2) return false;
    if (!chess.sit(this.g, idx, { id: account.id, name: account.name })) return false;
    account.seatIdx = idx;
    this.seatOwner[idx] = account;
    return true;
  }

  remove(account) {
    const idx = account.seatIdx;
    // A seated player removed mid-game forfeits to the opponent (anti-rage-quit).
    // Settle the pot to the winner NOW (before vacating any seat) so the pot is
    // never stranded if no tick follows this removal.
    if (idx >= 0 && this.g.phase === chess.PHASES.PLAYING) {
      this.forfeit(account);
      this.afterSettleMaybe();
    }
    if (idx >= 0) {
      chess.leave(this.g, idx);
      if (!this.g.seats[idx].occupied) this.seatOwner[idx] = null;
    }
    account.seatIdx = -1;
    account.tableId = null;
    account.pendingLeave = false;
    this.members.delete(account);
    this.maybeStartCountdown();
  }

  markLeaving(account) {
    // A mid-game leave forfeits the pot to the opponent immediately (so the game
    // doesn't deadlock waiting on a player who's gone), then settles + resets.
    if (account.seatIdx >= 0 && this.g.phase === chess.PHASES.PLAYING) {
      this.forfeit(account);
      this.afterSettleMaybe();
      this.afterTransition();
      this.broadcast();
    }
    account.pendingLeave = true;
  }

  /** End the game NOW with `account`'s opponent as the winner (they ragequit). */
  forfeit(account) {
    if (this.g.phase !== chess.PHASES.PLAYING) return;
    const color = account.seatIdx === 0 ? chess.WHITE : chess.BLACK;
    chess.resign(this.g, color); // opponent becomes winner; phase → OVER
  }

  isEmpty() {
    for (const a of this.members) if (a.connected) return false;
    return this.members.size === 0;
  }

  // --- generic room interface ----------------------------------------------

  /** Chess: leave anytime while spectating or between games; locked mid-game. */
  canLeave(account) {
    if (account.seatIdx < 0) return true;
    return this.g.phase !== chess.PHASES.PLAYING;
  }

  refundOnLeave(account) {
    // Antes are only committed at game start; between games nothing is at stake.
    // A mid-game leave is handled by markLeaving/remove (opponent takes the pot),
    // so there is nothing of the player's OWN to hand back here.
  }

  handle(account, msg) {
    switch (msg.t) {
      case "move": return this.movePiece(account, msg);
      case "resign": return this.resignGame(account);
      case "offerDraw": return this.offerDraw(account);
      case "acceptDraw": return this.acceptDraw(account);
      case "declineDraw": return this.declineDraw(account);
      case "takeSeat": return this.takeSeat(account, msg.idx | 0);
      default: return { error: "unknown_type" };
    }
  }

  // --- player intents -------------------------------------------------------

  colorOf(account) {
    return account.seatIdx === 0 ? chess.WHITE : account.seatIdx === 1 ? chess.BLACK : null;
  }

  movePiece(account, msg) {
    const color = this.colorOf(account);
    if (!color) return { error: "no_seat" };
    const from = this.toIdx(msg.from);
    const to = this.toIdx(msg.to);
    const r = chess.move(this.g, color, from, to, msg.promo && String(msg.promo).toLowerCase());
    if (r.error) return r;
    // a real move clears any stale draw offer (it's been answered by playing on)
    this.g.drawOffer = null;
    this.afterMove();
    return { ok: true };
  }

  /** Accept either a 0..63 index or a { r, c } object as a square. */
  toIdx(sqr) {
    if (typeof sqr === "number") return sqr | 0;
    if (sqr && Number.isInteger(sqr.r) && Number.isInteger(sqr.c)) return sqr.r * 8 + sqr.c;
    return -1;
  }

  resignGame(account) {
    const color = this.colorOf(account);
    if (!color) return { error: "no_seat" };
    const r = chess.resign(this.g, color);
    if (r.error) return r;
    this.afterMove();
    return { ok: true };
  }

  offerDraw(account) {
    const color = this.colorOf(account);
    if (!color) return { error: "no_seat" };
    const r = chess.offerDraw(this.g, color);
    if (r.error) return r;
    this.broadcast();
    return { ok: true };
  }

  acceptDraw(account) {
    const color = this.colorOf(account);
    if (!color) return { error: "no_seat" };
    const r = chess.acceptDraw(this.g, color);
    if (r.error) return r;
    this.afterMove(); // a draw is terminal → settle (refund antes) + clock
    return { ok: true };
  }

  declineDraw(account) {
    const color = this.colorOf(account);
    if (!color) return { error: "no_seat" };
    const r = chess.declineDraw(this.g, color);
    if (r.error) return r;
    this.broadcast();
    return { ok: true };
  }

  takeSeat(account, idx) {
    if (account.seatIdx >= 0) return { error: "already_seated" };
    if (this.sitAt(account, idx)) {
      this.maybeStartCountdown();
      this.broadcast();
      return { ok: true };
    }
    return { error: "seat_taken" };
  }

  // --- game lifecycle -------------------------------------------------------

  seatedCount() {
    return this.g.seats.filter((s) => s.occupied).length;
  }

  maybeStartCountdown() {
    if (this.g.phase === chess.PHASES.LOBBY && this.seatedCount() === 2 && this.deadline == null) {
      this.deadline = this.now() + READY_MS;
    } else if (this.g.phase === chess.PHASES.LOBBY && this.seatedCount() < 2) {
      this.deadline = null;
    }
  }

  startGame() {
    const ante = this.g.rules.ante;
    // SOLVENCY GATE: both seats must cover the FULL ante or we don't start (symmetric
    // wager). Take antes, and if anything goes wrong, refund the player's OWN chips
    // losslessly (Math.max so a bankroll at the cap never down-clamps + burns).
    const a = this.seatOwner[0];
    const b = this.seatOwner[1];
    if (!a || !b || !this.g.seats[0].occupied || !this.g.seats[1].occupied) {
      this.deadline = null;
      return;
    }
    if (a.chips < ante || b.chips < ante) {
      // under-funded → wait in the lobby; nothing taken yet, nothing to refund
      this.deadline = null;
      this.maybeStartCountdown();
      this.broadcast();
      return;
    }
    const r = chess.startGame(this.g);
    if (r.error) {
      this.deadline = null;
      this.maybeStartCountdown();
      this.broadcast();
      return;
    }
    // both can cover it → debit antes and build the pot from exactly those antes
    a.chips -= ante;
    b.chips -= ante;
    this.g.pot = ante * 2;
    this.settled = false;
    this.afterTransition();
    this.broadcast();
  }

  /** Common post-move: settle a finished game, set the clock, broadcast. */
  afterMove() {
    this.afterSettleMaybe();
    this.afterTransition();
    this.broadcast();
  }

  /**
   * Pay out a finished game EXACTLY once. Decisive result → the winner takes the
   * whole pot (clamped to the chip cap). Draw → refund each player's OWN ante
   * (lossless: Math.max so a bankroll at the cap never burns the refund). The
   * `settled` guard makes this idempotent — re-ticks can't re-pay.
   */
  afterSettleMaybe() {
    if (this.g.phase !== chess.PHASES.OVER || this.settled) return;
    const pot = this.g.pot;
    if (pot <= 0) { this.settled = true; return; }
    this.settled = true;

    if (this.g.winner === chess.WHITE || this.g.winner === chess.BLACK) {
      const idx = this.g.winner === chess.WHITE ? 0 : 1;
      const owner = this.seatOwner[idx];
      if (owner) owner.chips = clampChips(owner.chips + pot, this.chipCap);
      else {
        // winner's seat somehow vacated (shouldn't happen): split the pot back to
        // whoever is still seated so chips never vanish.
        const other = this.seatOwner[idx === 0 ? 1 : 0];
        if (other) other.chips = clampChips(other.chips + pot, this.chipCap);
      }
    } else {
      // DRAW → refund each player their OWN ante (pot back 50/50). Lossless.
      const ante = Math.floor(pot / 2);
      const a = this.seatOwner[0];
      const b = this.seatOwner[1];
      if (a) a.chips = Math.max(0, a.chips + ante);
      if (b) b.chips = Math.max(0, b.chips + (pot - ante)); // any odd remainder to black
    }
    this.g.pot = 0;
  }

  afterTransition() {
    const t = this.now();
    if (this.g.phase === chess.PHASES.PLAYING) this.deadline = null; // no per-move clock (think freely)
    else if (this.g.phase === chess.PHASES.OVER) this.deadline = t + OVER_MS;
    else this.deadline = this.seatedCount() === 2 ? this.deadline ?? t + READY_MS : null;
  }

  tick() {
    if (this.deadline == null || this.now() < this.deadline) return;
    if (this.g.phase === chess.PHASES.LOBBY) {
      if (this.seatedCount() === 2) this.startGame();
      else this.deadline = null;
    } else if (this.g.phase === chess.PHASES.OVER) {
      // settle (paranoia — already done at the deciding move), then reset to lobby
      this.afterSettleMaybe();
      chess.endGame(this.g);
      this.finalizeSeats();
      this.deadline = null;
      this.maybeStartCountdown();
      this.broadcast();
    }
  }

  finalizeSeats() {
    for (let i = 0; i < 2; i++) {
      const owner = this.seatOwner[i];
      if (!owner) continue;
      if (owner.pendingLeave) {
        chess.leave(this.g, i);
        this.seatOwner[i] = null;
        owner.seatIdx = -1;
        owner.tableId = null;
        owner.pendingLeave = false;
        this.members.delete(owner);
        this.departed.push(owner);
      }
    }
  }

  // --- presence + broadcast -------------------------------------------------

  summary() {
    let seated = 0;
    let humans = 0;
    for (const s of this.g.seats) if (s.occupied) seated++;
    for (const a of this.members) if (a.connected) humans++;
    return {
      id: this.id,
      name: this.name,
      game: "chess",
      phase: this.g.phase,
      seated,
      humans,
      capacity: 2,
      joinable: seated < 2,
      minBet: this.g.rules.ante,
      maxBet: this.g.rules.ante,
      ante: this.g.rules.ante,
      ephemeral: this.ephemeral,
    };
  }

  stateFor(account) {
    const remaining = this.deadline == null ? null : Math.max(0, this.deadline - this.now());
    return {
      t: "state",
      table: { id: this.id, name: this.name, game: "chess", deadlineMs: remaining },
      you: { name: account.name, chips: account.chips, seatIdx: account.seatIdx, id: account.id, pendingLeave: !!account.pendingLeave },
      view: chess.view(this.g, account.seatIdx),
    };
  }

  broadcast() {
    for (const a of this.members) {
      if (!a.connected) continue;
      try {
        a.send(this.stateFor(a));
      } catch {
        /* dead socket cleaned up on close */
      }
    }
  }
}

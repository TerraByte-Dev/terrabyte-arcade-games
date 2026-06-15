/**
 * BilliardsTable — the room wrapping one 8-Ball game on the shared Table Engine
 * seam. Implements the generic ROOM interface the casino calls (game / join /
 * remove / markLeaving / canLeave / refundOnLeave / handle / tick / summary /
 * stateFor / broadcast / departed / isEmpty), so the casino + server stay
 * game-agnostic.
 *
 * Wagering (house-NOT-banked, head-to-head pot): EXACTLY 2 seats. When both fill,
 * a short READY countdown then START — on which BOTH players ante `rules.ante`
 * into a pot. The winner takes the WHOLE pot (paid exactly once). Resigning /
 * leaving / disconnecting mid-game hands the pot to the opponent (anti-rage-quit).
 * Between games (or while only 1 seated) leaving is free — no pot is at stake.
 *
 * CONSERVATION INVARIANT: chips are never minted or vanished. The pot is exactly
 * the sum of antes; (both players' chips + pot) is constant across a whole game.
 * Each seat's antePaid is reset before a fresh ante so a stale ante can never
 * inflate the pot. A SOLVENCY GATE refuses to start (refunding any taken ante)
 * unless BOTH players can cover the full ante.
 */

import * as pool from "./billiards.js";

const READY_MS = 6_000; // countdown once both seats are filled and a game can start
const OVER_MS = 7_000; // result pause before resetting to the lobby

const clampChips = (n, cap) => Math.max(0, Math.min(cap, Math.floor(Number(n) || 0)));

export class BilliardsTable {
  constructor({ id = "billiards-1", name, now = () => Date.now(), rules, chipCap = 10_000_000, ephemeral = false } = {}) {
    this.id = id;
    this.name = name || id;
    this.now = now;
    this.chipCap = chipCap;
    this.ephemeral = ephemeral;
    this.g = pool.createGame({ ...pool.defaultRules(), ...(rules || {}) }, (rules && rules.gameOpts) || {});
    this.seatOwner = new Array(this.g.rules.maxSeats).fill(null);
    this.members = new Set();
    this.deadline = null;
    this.settled = false;
    this.departed = [];
    this.nextBreaker = 0; // alternates the break between games
  }

  get game() {
    return "billiards";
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
    for (let i = 0; i < this.g.rules.maxSeats; i++) {
      if (!this.g.seats[i].occupied && this.sitAt(account, i)) return true;
    }
    account.seatIdx = -1; // full or mid-game → spectate
    return false;
  }

  sitAt(account, idx) {
    if (idx < 0 || idx >= this.g.rules.maxSeats) return false;
    if (!pool.sit(this.g, idx, { id: account.id, name: account.name })) return false;
    account.seatIdx = idx;
    this.seatOwner[idx] = account;
    return true;
  }

  remove(account) {
    const idx = account.seatIdx;
    if (idx >= 0) {
      pool.leave(this.g, idx);
      if (!this.g.seats[idx].occupied) this.seatOwner[idx] = null;
    }
    account.seatIdx = -1;
    account.tableId = null;
    account.pendingLeave = false;
    this.members.delete(account);
    this.maybeStartCountdown();
  }

  /**
   * A mid-game leave (the player walks while a game is live). canLeave() returns
   * false during PLAYING so the casino routes here: the OPPONENT wins the pot
   * (anti-rage-quit), then the game ends and the seat is finalized.
   */
  markLeaving(account) {
    const idx = account.seatIdx;
    if (idx >= 0 && this.g.phase === pool.PHASES.PLAYING) {
      // forfeit: the opponent wins the pot now
      pool.resign(this.g, idx); // sets winner = opponent, phase = GAME_OVER
      this.afterSettleMaybe();
    }
    if (idx >= 0) pool.leave(this.g, idx); // marks leaving (PLAYING) / vacates (else)
    account.pendingLeave = true;
    this.afterTransition();
    this.broadcast();
  }

  isEmpty() {
    for (const a of this.members) if (a.connected) return false;
    return this.members.size === 0;
  }

  // --- generic room interface ----------------------------------------------

  /** Billiards: leave anytime while spectating or between games; mid-game is a
   *  forfeit routed through markLeaving (so the opponent collects the pot). */
  canLeave(account) {
    if (account.seatIdx < 0) return true;
    return this.g.phase !== pool.PHASES.PLAYING;
  }

  refundOnLeave(account) {
    // Antes are only committed at the break (startGame); between games nothing is
    // at stake. A mid-game leave is handled by markLeaving (opponent wins the pot),
    // so there's nothing to refund here.
  }

  handle(account, msg) {
    switch (msg.t) {
      case "shoot": return this.shoot(account, msg);
      case "placeCue": return this.placeCue(account, msg);
      case "resign": return this.resignGame(account);
      case "takeSeat": return this.takeSeat(account, msg.idx | 0);
      default: return { error: "unknown_type" };
    }
  }

  // --- player intents -------------------------------------------------------

  shoot(account, msg) {
    if (account.seatIdx < 0) return { error: "no_seat" };
    const angle = Number(msg.angle);
    const power = Number(msg.power);
    const spin =
      msg.spin && typeof msg.spin === "object"
        ? { side: Number(msg.spin.side) || 0, vert: Number(msg.spin.vert) || 0 }
        : undefined;
    const r = pool.shoot(this.g, account.seatIdx, { angle, power, spin });
    if (r.error) return r;
    this.afterMove();
    return { ok: true };
  }

  placeCue(account, msg) {
    if (account.seatIdx < 0) return { error: "no_seat" };
    const r = pool.placeCue(this.g, account.seatIdx, Number(msg.x), Number(msg.y));
    if (r.error) return r;
    this.broadcast();
    return { ok: true };
  }

  resignGame(account) {
    if (account.seatIdx < 0) return { error: "no_seat" };
    const r = pool.resign(this.g, account.seatIdx);
    if (r.error) return r;
    this.afterMove();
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
    if (this.g.phase === pool.PHASES.LOBBY && this.seatedCount() >= 2 && this.deadline == null) {
      this.deadline = this.now() + READY_MS;
    } else if (this.g.phase === pool.PHASES.LOBBY && this.seatedCount() < 2) {
      this.deadline = null;
    }
  }

  startGame() {
    // BOTH players ante into the pot. Reset EVERY seat's antePaid first so a stale
    // ante can never inflate the pot.
    const ante = this.g.rules.ante;
    for (let i = 0; i < this.seatOwner.length; i++) {
      if (this.g.seats[i]) this.g.seats[i].antePaid = 0;
    }
    // SOLVENCY GATE: both seats must be occupied AND able to cover the full ante.
    const owners = [this.seatOwner[0], this.seatOwner[1]];
    const bothReady =
      this.g.seats[0].occupied &&
      this.g.seats[1].occupied &&
      owners[0] &&
      owners[1] &&
      owners[0].chips >= ante &&
      owners[1].chips >= ante;
    if (!bothReady) {
      // can't start a symmetric wager → bail back to the lobby (nothing was taken)
      this.deadline = null;
      this.maybeStartCountdown();
      this.broadcast();
      return;
    }
    // take the antes
    for (let i = 0; i < 2; i++) {
      owners[i].chips -= ante;
      this.g.seats[i].antePaid = ante;
    }
    const breaker = this.nextBreaker === 1 ? 1 : 0;
    const r = pool.startGame(this.g, breaker);
    if (r.error) {
      // refund anything taken and bail (shouldn't happen — both occupied here)
      for (let i = 0; i < 2; i++) {
        if (owners[i] && this.g.seats[i].antePaid) {
          owners[i].chips += this.g.seats[i].antePaid;
          this.g.seats[i].antePaid = 0;
        }
      }
      this.deadline = null;
      this.maybeStartCountdown();
      this.broadcast();
      return;
    }
    this.g.pot = this.g.seats.reduce((sum, s) => sum + (s.antePaid || 0), 0);
    this.nextBreaker = breaker === 0 ? 1 : 0; // alternate next game
    this.settled = false;
    this.afterTransition();
    this.broadcast();
  }

  /** Common post-move: settle a win, set the clock, broadcast. */
  afterMove() {
    this.afterSettleMaybe();
    this.afterTransition();
    this.broadcast();
  }

  /** Pay the pot to the winner exactly once. */
  afterSettleMaybe() {
    if (this.g.phase !== pool.PHASES.GAME_OVER || this.settled || this.g.winner == null || this.g.winner < 0) return;
    this.settled = true;
    const owner = this.seatOwner[this.g.winner];
    if (owner) owner.chips = clampChips(owner.chips + this.g.pot, this.chipCap);
    this.g.pot = 0; // zero at payout so (winner chips + pot) is conserved at EVERY observable instant
  }

  afterTransition() {
    const t = this.now();
    if (this.g.phase === pool.PHASES.PLAYING) this.deadline = null; // turn-based, no per-turn clock
    else if (this.g.phase === pool.PHASES.GAME_OVER) this.deadline = t + OVER_MS;
    else this.deadline = this.seatedCount() >= 2 ? (this.deadline ?? t + READY_MS) : null;
  }

  tick() {
    if (this.deadline == null || this.now() < this.deadline) return;
    if (this.g.phase === pool.PHASES.LOBBY) {
      if (this.seatedCount() >= 2) this.startGame();
      else this.deadline = null;
    } else if (this.g.phase === pool.PHASES.GAME_OVER) {
      pool.endRound(this.g);
      this.g.pot = 0;
      this.finalizeSeats();
      this.deadline = null;
      this.maybeStartCountdown();
      this.broadcast();
    }
    // PLAYING has no deadline → nothing ticks (players shoot on their own time)
  }

  finalizeSeats() {
    for (let i = 0; i < this.seatOwner.length; i++) {
      const seat = this.g.seats[i];
      // VACATE any seat the engine still marks leaving — endRound() set phase to
      // LOBBY, so pool.leave() now empties the seat (clears occupied + antePaid).
      if (seat && seat.leaving) pool.leave(this.g, i);
      const owner = this.seatOwner[i];
      if (!owner) continue;
      if (owner.pendingLeave) {
        pool.leave(this.g, i); // ensure the underlying seat is fully vacated
        this.seatOwner[i] = null;
        owner.seatIdx = -1;
        owner.tableId = null;
        owner.pendingLeave = false;
        this.members.delete(owner);
        this.departed.push(owner);
      } else if (!seat || !seat.occupied || seat.id !== owner.id) {
        this.seatOwner[i] = null;
        owner.seatIdx = -1;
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
      game: "billiards",
      phase: this.g.phase,
      seated,
      humans,
      capacity: this.g.rules.maxSeats,
      joinable: seated < this.g.rules.maxSeats,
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
      table: { id: this.id, name: this.name, game: "billiards", deadlineMs: remaining },
      you: { name: account.name, chips: account.chips, seatIdx: account.seatIdx, id: account.id, pendingLeave: !!account.pendingLeave },
      view: pool.view(this.g, account.seatIdx),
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

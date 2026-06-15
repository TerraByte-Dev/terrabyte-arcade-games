/**
 * UnoTable — the room that wraps one Uno game on the shared Table Engine seam.
 * Implements the generic ROOM interface the casino calls (game / join / remove /
 * markLeaving / canLeave / refundOnLeave / handle / tick / summary / stateFor /
 * broadcast / departed / isEmpty), so the casino + server stay game-agnostic.
 *
 * Wagering: each round every seated player antes the table's `ante` into a pot;
 * the player who empties their hand takes the whole pot (it credits the shared
 * CYCLES bankroll on the account, exactly like blackjack settles).
 */

import * as uno from "./uno.js";

const READY_MS = 6_000; // countdown once ≥2 are seated and a round can start
const TURN_MS = 30_000; // per-turn clock → auto draw+pass
const OVER_MS = 6_000; // result pause before the next round

const clampChips = (n, cap) => Math.max(0, Math.min(cap, Math.floor(Number(n) || 0)));

export class UnoTable {
  constructor({ id = "uno-1", name, now = () => Date.now(), rules, chipCap = 10_000_000, ephemeral = false } = {}) {
    this.id = id;
    this.name = name || id;
    this.now = now;
    this.chipCap = chipCap;
    this.ephemeral = ephemeral;
    this.g = uno.createGame({ ...uno.defaultRules(), ...(rules || {}) }, (rules && rules.gameOpts) || {});
    this.seatOwner = new Array(this.g.rules.maxSeats).fill(null);
    this.members = new Set();
    this.deadline = null;
    this.settled = false;
    this.departed = [];
  }

  get game() {
    return "uno";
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
    account.seatIdx = -1; // full or mid-round → spectate
    return false;
  }

  sitAt(account, idx) {
    if (idx < 0 || idx >= this.g.rules.maxSeats) return false;
    if (!uno.sit(this.g, idx, { id: account.id, name: account.name })) return false;
    account.seatIdx = idx;
    this.seatOwner[idx] = account;
    return true;
  }

  remove(account) {
    const idx = account.seatIdx;
    if (idx >= 0) {
      uno.leave(this.g, idx);
      if (!this.g.seats[idx].occupied) this.seatOwner[idx] = null;
    }
    account.seatIdx = -1;
    account.tableId = null;
    account.pendingLeave = false;
    this.members.delete(account);
    this.maybeStartCountdown();
  }

  markLeaving(account) {
    if (account.seatIdx >= 0) uno.leave(this.g, account.seatIdx); // → leaving=true; departs at round end
    account.pendingLeave = true;
    // if that leaves a single live player, end the round (they win the pot) so it
    // never deadlocks waiting for a hand that can't empty.
    if (this.checkSoleSurvivor()) {
      this.afterSettleMaybe();
      this.afterTransition();
      this.broadcast();
    }
  }

  /** If a mid-round departure leaves exactly one live seat, that seat wins now. */
  checkSoleSurvivor() {
    if (this.g.phase !== uno.PHASES.PLAYING) return false;
    const live = this.g.seats.filter((s) => s.occupied && !s.leaving);
    if (live.length === 1) {
      this.g.winner = live[0].idx;
      this.g.phase = uno.PHASES.ROUND_OVER;
      return true;
    }
    return false;
  }

  isEmpty() {
    for (const a of this.members) if (a.connected) return false;
    return this.members.size === 0;
  }

  // --- generic room interface ----------------------------------------------

  /** Uno: leave anytime while spectating or between rounds; queue mid-round. */
  canLeave(account) {
    if (account.seatIdx < 0) return true;
    return this.g.phase !== uno.PHASES.PLAYING;
  }

  refundOnLeave(account) {
    // Antes are only committed at the deal; between rounds nothing is at stake.
    // (A mid-round leave is queued via markLeaving and its ante rides to the end.)
  }

  handle(account, msg) {
    switch (msg.t) {
      case "play": return this.play(account, msg.idx | 0, msg.color);
      case "draw": return this.drawCard(account);
      // NOTE: no "pass" — the Pass button was removed (feedback #13). A drawn playable
      // card MUST be played; an unplayable draw auto-advances inside uno.draw().
      case "uno": return this.callUno(account);
      case "takeSeat": return this.takeSeat(account, msg.idx | 0);
      default: return { error: "unknown_type" };
    }
  }

  // --- player intents -------------------------------------------------------

  play(account, handIdx, color) {
    if (account.seatIdx < 0) return { error: "no_seat" };
    const r = uno.play(this.g, account.seatIdx, handIdx, color && String(color).toUpperCase());
    if (r.error) return r;
    this.afterMove();
    return { ok: true };
  }

  drawCard(account) {
    if (account.seatIdx < 0) return { error: "no_seat" };
    const r = uno.draw(this.g, account.seatIdx);
    if (r.error) return r;
    this.afterTransition();
    this.broadcast();
    return { ok: true };
  }

  // (passTurn removed — the Pass button is gone per feedback #13; uno.pass() is now only
  //  used by the turn-timeout in tick() to force-advance a walked-away player.)

  callUno(account) {
    if (account.seatIdx < 0) return { error: "no_seat" };
    const r = uno.callUno(this.g, account.seatIdx);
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

  // --- round lifecycle ------------------------------------------------------

  seatedCount() {
    return this.g.seats.filter((s) => s.occupied).length;
  }

  maybeStartCountdown() {
    if (this.g.phase === uno.PHASES.LOBBY && this.seatedCount() >= 2 && this.deadline == null) {
      this.deadline = this.now() + READY_MS;
    } else if (this.g.phase === uno.PHASES.LOBBY && this.seatedCount() < 2) {
      this.deadline = null;
    }
  }

  startRound() {
    // every seated player antes into the pot. Reset EVERY seat's antePaid first so
    // a stale ante (e.g. from a departed seat) can never inflate the pot.
    const ante = this.g.rules.ante;
    for (let i = 0; i < this.seatOwner.length; i++) {
      const owner = this.seatOwner[i];
      const seat = this.g.seats[i];
      seat.antePaid = 0;
      if (!owner || !seat.occupied) continue;
      // SOLVENCY GATE: only deal in players who can cover the FULL ante (symmetric wager).
      // An under-funded seat is dropped for this round — without this a 0-chip player
      // antes 0 yet could win the whole pot, free-rolling the funded players' antes. They
      // spectate + can re-sit once they top up (the Greedy Byte loan is one click away).
      if (owner.chips < ante) {
        uno.leave(this.g, i); // LOBBY-phase leave empties the seat (clears occupied + antePaid)
        this.seatOwner[i] = null;
        owner.seatIdx = -1;
        continue;
      }
      owner.chips -= ante;
      seat.antePaid = ante;
    }
    const r = uno.startRound(this.g);
    if (r.error) {
      // <2 solvent players left → refund the ones who anted and bail back to the lobby
      for (let i = 0; i < this.seatOwner.length; i++) {
        const owner = this.seatOwner[i];
        if (owner && this.g.seats[i].antePaid) {
          owner.chips += this.g.seats[i].antePaid;
          this.g.seats[i].antePaid = 0;
        }
      }
      this.deadline = null;
      this.maybeStartCountdown();
      this.broadcast();
      return;
    }
    this.g.pot = this.g.seats.reduce((sum, s) => sum + (s.antePaid || 0), 0);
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
    if (this.g.phase !== uno.PHASES.ROUND_OVER || this.settled || this.g.winner == null) return;
    this.settled = true;
    const owner = this.seatOwner[this.g.winner];
    if (owner) owner.chips = clampChips(owner.chips + this.g.pot, this.chipCap);
  }

  afterTransition() {
    const t = this.now();
    if (this.g.phase === uno.PHASES.PLAYING) this.deadline = t + TURN_MS;
    else if (this.g.phase === uno.PHASES.ROUND_OVER) this.deadline = t + OVER_MS;
    else this.deadline = this.seatedCount() >= 2 ? this.deadline ?? t + READY_MS : null;
  }

  tick() {
    if (this.deadline == null || this.now() < this.deadline) return;
    if (this.g.phase === uno.PHASES.LOBBY) {
      if (this.seatedCount() >= 2) this.startRound();
      else this.deadline = null;
    } else if (this.g.phase === uno.PHASES.PLAYING) {
      // turn timeout → force the turn to move on (anti-deadlock; a walked-away player
      // must never freeze the round + lock every ante in the pot). uno.draw() handles
      // all cases: a pending draw-stack is TAKEN (+advances); an unplayable single draw
      // auto-advances; a playable draw leaves a forced-play state that uno.pass() then
      // force-advances. The trailing pass is a harmless no-op when draw already advanced.
      const cur = this.g.current;
      if (cur >= 0) {
        uno.draw(this.g, cur); // takes the stack / auto-advances / sets forced-play
        uno.pass(this.g, cur); // advances the forced-play case; {error} otherwise is harmless
      }
      this.afterSettleMaybe();
      this.afterTransition();
      this.broadcast();
    } else if (this.g.phase === uno.PHASES.ROUND_OVER) {
      uno.endRound(this.g);
      this.finalizeSeats();
      this.deadline = null;
      this.maybeStartCountdown();
      this.broadcast();
    }
  }

  finalizeSeats() {
    for (let i = 0; i < this.seatOwner.length; i++) {
      const seat = this.g.seats[i];
      // VACATE any seat the engine still marks leaving — endRound() has set phase
      // to LOBBY, so uno.leave() now empties the seat (clears occupied + antePaid).
      // Without this the seat is orphaned (occupied, no owner) and its stale ante
      // re-inflates every future pot → phantom chips. (Review finding, fixed.)
      if (seat && seat.leaving) uno.leave(this.g, i);
      const owner = this.seatOwner[i];
      if (!owner) continue;
      if (owner.pendingLeave) {
        uno.leave(this.g, i); // ensure the underlying seat is fully vacated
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
      game: "uno",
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
      table: { id: this.id, name: this.name, game: "uno", deadlineMs: remaining },
      you: { name: account.name, chips: account.chips, seatIdx: account.seatIdx, id: account.id, pendingLeave: !!account.pendingLeave },
      view: uno.view(this.g, account.seatIdx),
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

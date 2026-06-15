/**
 * CrapsTable — the room wrapping one Craps game on the shared seam. Implements
 * the generic ROOM interface (game / handle / canLeave / refundOnLeave + join /
 * remove / tick / summary / stateFor / broadcast / departed / isEmpty).
 *
 * House-banked, like blackjack: placing a bet debits the bankroll, a winning
 * roll credits it. NO timer and NO auto-roll — the shooter rolls when they're
 * ready (chill, on your own time); the come-out↔point machine persists.
 */

import * as craps from "./craps.js";

const ROLL_COOLDOWN_MS = 1500; // anti-spam: no two rolls closer than this (covers the dice animation)
const clampChips = (n, cap) => Math.max(0, Math.min(cap, Math.floor(Number(n) || 0)));

export class CrapsTable {
  constructor({ id = "craps-1", name, now = () => Date.now(), rules, chipCap = 10_000_000, ephemeral = false } = {}) {
    this.id = id;
    this.name = name || id;
    this.now = now;
    this.chipCap = chipCap;
    this.ephemeral = ephemeral;
    this.g = craps.createGame({ ...craps.defaultRules(), ...(rules || {}) }, (rules && rules.gameOpts) || {});
    this.seatOwner = new Array(this.g.rules.maxSeats).fill(null);
    this.members = new Set();
    this.departed = [];
    // which of the 5 dealer girls hosts this table (chosen at creation; 1-5)
    const d = Math.floor(Number(rules && rules.dealer) || 0);
    this.dealer = d >= 1 && d <= 5 ? d : 1 + Math.floor(Math.random() * 5);
    this.lastRollAt = 0; // anti-spam: a minimum gap between rolls
  }

  get game() {
    return "craps";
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
    return true;
  }

  autoSeat(account) {
    for (let i = 0; i < this.g.rules.maxSeats; i++) {
      if (!this.g.seats[i].occupied && this.sitAt(account, i)) return true;
    }
    account.seatIdx = -1;
    return false;
  }

  sitAt(account, idx) {
    if (idx < 0 || idx >= this.g.rules.maxSeats) return false;
    if (!craps.sit(this.g, idx, { id: account.id, name: account.name })) return false;
    account.seatIdx = idx;
    this.seatOwner[idx] = account;
    return true;
  }

  remove(account) {
    const idx = account.seatIdx;
    if (idx >= 0) {
      craps.leave(this.g, idx);
      this.seatOwner[idx] = null;
    }
    account.seatIdx = -1;
    account.tableId = null;
    account.pendingLeave = false;
    this.members.delete(account);
  }

  markLeaving(account) {
    // Craps lets you leave anytime (canLeave === true), so this is only a fallback.
    this.refundOnLeave(account);
    account.pendingLeave = true;
  }

  isEmpty() {
    for (const a of this.members) if (a.connected) return false;
    return this.members.size === 0;
  }

  // --- generic room interface ----------------------------------------------

  canLeave() {
    return true; // bets are refunded on leave
  }

  /**
   * Refund the player's NON-contract chips on leave; contract bets (pass-on-point,
   * traveled come points, fire) are forfeited to the house — they ride irrevocably,
   * so handing them back on leave would let a player dodge a losing contract right
   * before a seven-out (house-edge bypass). They stay in seat.bets and are wiped
   * (kept by the house-bank) when craps.leave() empties the seat next.
   * The refund is lossless: these were the player's OWN chips (debited at placement),
   * so it must never down-clamp — a bankroll at CHIP_CAP would silently burn them.
   */
  refundOnLeave(account) {
    const idx = account.seatIdx;
    if (idx < 0) return;
    const seat = this.g.seats[idx];
    if (!seat) return;
    let back = 0;
    for (const [type, amt] of Object.entries(seat.bets)) {
      if (craps.isContractBet(this.g, type)) continue; // forfeited to the house on leave
      back += amt;
      delete seat.bets[type];
    }
    if (back) account.chips = Math.max(0, account.chips + back);
  }

  handle(account, msg) {
    switch (msg.t) {
      case "placeBet": return this.placeBet(account, String(msg.bet || ""), msg.amount);
      case "removeBet": return this.removeBet(account, String(msg.bet || ""));
      case "betLast": return this.betLast(account);
      case "confirm": return this.confirm(account);
      case "roll": return this.rollDice(account);
      case "takeSeat": return this.takeSeat(account, msg.idx | 0);
      default: return { error: "unknown_type" };
    }
  }

  /** Mark this seat "ready" — a social cue for the shooter. It does NOT roll;
   *  only the shooter rolling (tap dice / ROLL) ever advances the dice. */
  confirm(account) {
    if (account.seatIdx < 0) return { error: "no_seat" };
    const r = craps.confirm(this.g, account.seatIdx);
    if (r.error) return r;
    this.broadcast();
    return { ok: true };
  }

  // --- player intents -------------------------------------------------------

  placeBet(account, type, amount) {
    if (account.seatIdx < 0) return { error: "no_seat" };
    const r = craps.placeBet(this.g, account.seatIdx, type, amount, account.chips);
    if (r.error) return r;
    if (!Number.isFinite(r.debit)) return { error: "bad_amount" };
    account.chips -= r.debit;
    if (this.g.shooter < 0) this.g.shooter = account.seatIdx; // first bettor shoots first
    this.g.seats[account.seatIdx].confirmed = false; // changing a bet un-readies you
    this.broadcast();
    return { ok: true };
  }

  removeBet(account, type) {
    if (account.seatIdx < 0) return { error: "no_seat" };
    const r = craps.removeBet(this.g, account.seatIdx, type);
    if (r.error) return r;
    // lossless: a removed bet returns the player's OWN chips (the reducer already
    // blocked contract bets), so never down-clamp it (would burn chips at the cap).
    account.chips = Math.max(0, account.chips + (r.credit || 0));
    this.broadcast();
    return { ok: true };
  }

  /** Re-place the exact bet set from the last roll, if the player can afford it
   *  (refunds whatever's currently on the table first, so the result is the last set). */
  betLast(account) {
    if (account.seatIdx < 0) return { error: "no_seat" };
    const seat = this.g.seats[account.seatIdx];
    const last = seat.lastBets || {};
    const lastTotal = Object.values(last).reduce((a, b) => a + b, 0);
    if (lastTotal <= 0) return { error: "no_last" };
    // Reclaim ONLY the non-contract bets currently on the table — contract bets
    // (pass-on-point, traveled come points, fire) keep riding; refunding them would
    // let a player escape a losing contract right before a seven-out (house bypass).
    const refundable = Object.entries(seat.bets).filter(([type]) => !craps.isContractBet(this.g, type));
    const refund = refundable.reduce((sum, [, amt]) => sum + amt, 0);
    // afford check against the real spendable pile (wallet + what we'll reclaim)
    if (account.chips + refund < lastTotal) return { error: "insufficient" };
    for (const [type] of refundable) delete seat.bets[type];
    account.chips = Math.max(0, account.chips + refund); // own chips → lossless (never down-clamp)
    // re-place each saved bet. Skip a key already riding as a contract (can't double
    // it), and let placeBet reject anything that no longer fits the phase/min — those
    // chips simply stay with the player (no mint, no strand).
    for (const [type, amt] of Object.entries(last)) {
      if (seat.bets[type] != null && craps.isContractBet(this.g, type)) continue;
      const r = craps.placeBet(this.g, account.seatIdx, type, amt, account.chips);
      if (!r.error && Number.isFinite(r.debit)) account.chips -= r.debit;
    }
    if (this.g.shooter < 0) this.g.shooter = account.seatIdx;
    seat.confirmed = false;
    this.broadcast();
    return { ok: true };
  }

  rollDice(account) {
    if (account.seatIdx < 0) return { error: "no_seat" };
    if (!craps.hasBets(this.g)) return { error: "no_bets" };
    if (this.g.shooter >= 0 && account.seatIdx !== this.g.shooter) return { error: "not_shooter" };
    if (this.now() - this.lastRollAt < ROLL_COOLDOWN_MS) return { error: "rolling" }; // anti-spam
    this.doRoll();
    return { ok: true };
  }

  takeSeat(account, idx) {
    if (account.seatIdx >= 0) return { error: "already_seated" };
    if (this.sitAt(account, idx)) {
      this.broadcast();
      return { ok: true };
    }
    return { error: "seat_taken" };
  }

  // --- roll + clock ---------------------------------------------------------

  doRoll() {
    const r = craps.roll(this.g);
    if (r.error) return;
    this.lastRollAt = this.now();
    for (const [idx, credit] of Object.entries(r.returns)) {
      const owner = this.seatOwner[idx];
      if (owner) owner.chips = clampChips(owner.chips + credit, this.chipCap);
    }
    this.broadcast();
  }

  tick() {
    /* no timer, no auto-roll — the shooter rolls on their own time */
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
      game: "craps",
      phase: this.g.phase,
      seated,
      humans,
      capacity: this.g.rules.maxSeats,
      joinable: seated < this.g.rules.maxSeats,
      minBet: this.g.rules.minBet,
      maxBet: this.chipCap,
      ephemeral: this.ephemeral,
    };
  }

  stateFor(account) {
    return {
      t: "state",
      table: { id: this.id, name: this.name, game: "craps", deadlineMs: null, dealer: this.dealer },
      you: { name: account.name, chips: account.chips, seatIdx: account.seatIdx, id: account.id, pendingLeave: !!account.pendingLeave },
      view: craps.view(this.g, account.seatIdx),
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

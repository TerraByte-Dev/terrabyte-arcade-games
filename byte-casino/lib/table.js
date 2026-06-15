/**
 * BlackjackTable — one server-side ROOM wrapping a single Blackjack game `g`.
 *
 * This is the reusable "Table Engine" seam. It owns ONLY per-table concerns:
 *   - which seats are filled and by whom (seat ↔ account binding via seatOwner),
 *   - the phase clock (betting / insurance / action / settle deadlines on one
 *     cheap tick — turn-based ⇒ ~0 CPU between actions),
 *   - mirroring the engine's chip deltas onto the OWNING ACCOUNT's bankroll
 *     (debit at commit, credit at settle),
 *   - per-viewer broadcasts to the accounts seated/spectating at THIS table.
 *
 * It deliberately does NOT own identity, the cross-table bankroll, reconnect
 * grace, or one-session-per-identity — those are casino-wide and live in
 * `casino.js`. A table operates on `account` objects the Casino hands it:
 *
 *     account = { id, name, chips, connId, send, connected, tableId, seatIdx }
 *
 * The account is the single source of truth for an identity's chips and where it
 * is sitting; the table only reads/writes `account.chips` and `account.seatIdx`.
 * Because a table broadcasts only to its own members, table B's state can never
 * reach a player at table A — the multi-table redaction boundary is structural.
 *
 * No sockets, disk, or arcade-api here (server.js owns those edges), so a table
 * runs headless in tests/harnesses with injected `account.send` fns.
 */

import * as bj from "./blackjack.js";

export const BETTING_MS = 12_000;
export const INSURANCE_MS = 12_000;
export const ACTION_MS = 20_000;
export const SETTLE_MS = 4_500;

const clampChips = (n, cap) => Math.max(0, Math.min(cap, Math.floor(Number(n) || 0)));

export class BlackjackTable {
  /**
   * @param {object} o
   * @param {string} o.id        stable table id (room namespace)
   * @param {string} [o.name]    human label shown in the lobby browser
   * @param {() => number} [o.now]
   * @param {object} [o.rules]   blackjack rules override (e.g. min/max bet)
   * @param {object} [o.gameOpts] test hook (shoeCards forces a deal)
   * @param {number} [o.chipCap] bankroll clamp ceiling (from the casino)
   * @param {boolean} [o.ephemeral] player-created table; reaped when it empties
   */
  constructor({ id = "blackjack-1", name, now = () => Date.now(), rules, gameOpts = {}, chipCap = 10_000_000, ephemeral = false } = {}) {
    this.id = id;
    this.name = name || id;
    this.now = now;
    this.chipCap = chipCap;
    this.ephemeral = ephemeral;
    this.g = bj.createGame(rules || bj.defaultRules(), gameOpts);
    this.seatOwner = new Array(this.g.rules.maxSeats).fill(null); // seatIdx → account
    this.members = new Set(); // accounts at this table (seated or spectating)
    this.deadline = null; // ms timestamp for the current phase clock
    this.settled = false; // guard: credit returns exactly once per round
    this.departed = []; // accounts that finished leaving this tick (drained by the casino)
  }

  // --- membership + seating -------------------------------------------------

  /** An account enters this table; auto-seats into an open seat, else spectates. */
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
    account.seatIdx = -1; // table full → spectate
    return false;
  }

  sitAt(account, idx) {
    if (idx < 0 || idx >= this.g.rules.maxSeats) return false;
    if (this.g.seats[idx].occupied) return false;
    if (!bj.sit(this.g, idx, { id: account.id, name: account.name })) return false;
    account.seatIdx = idx;
    this.seatOwner[idx] = account;
    return true;
  }

  /**
   * Fully remove an account from the table NOW (release its seat). Safe only
   * when it holds no live wager — i.e. spectating, or during the betting window
   * (bj.leave refunds nothing; the caller refunds the standing bet). Mid-round
   * use markLeaving() instead so the hand settles and credits first.
   */
  remove(account) {
    const idx = account.seatIdx;
    if (idx >= 0) {
      bj.leave(this.g, idx);
      if (!this.g.seats[idx].occupied) this.seatOwner[idx] = null;
    }
    account.seatIdx = -1;
    account.tableId = null;
    account.pendingLeave = false;
    this.members.delete(account);
  }

  /** Queue a seated mid-round leave: auto-stand the hand, depart at round end. */
  markLeaving(account) {
    if (account.seatIdx >= 0) bj.leave(this.g, account.seatIdx); // → seat.leaving = true
    account.pendingLeave = true;
  }

  /** Stand up to spectate at THIS table (stay a member). Refund handled by caller. */
  standUp(account) {
    const idx = account.seatIdx;
    if (idx < 0) return;
    bj.leave(this.g, idx);
    if (!this.g.seats[idx].occupied) {
      this.seatOwner[idx] = null;
      account.seatIdx = -1;
    }
  }

  isEmpty() {
    for (const a of this.members) if (a.connected) return false;
    return this.members.size === 0;
  }

  // --- player intents (each takes the acting account) ----------------------

  bet(account, amount) {
    if (account.seatIdx < 0) return { error: "no_seat" };
    const r = bj.placeBet(this.g, account.seatIdx, amount, account.chips);
    if (r.error) return r;
    if (!Number.isFinite(r.debit)) return { error: "bad_amount" }; // belt: never NaN the bankroll
    account.chips -= r.debit;
    if (this.deadline == null) this.deadline = this.now() + BETTING_MS;
    this.broadcast();
    return { ok: true };
  }

  clearBet(account) {
    if (account.seatIdx < 0) return { error: "no_seat" };
    const r = bj.clearBet(this.g, account.seatIdx);
    if (r.error) return r;
    account.chips += r.credit || 0;
    if (!bj.hasBets(this.g)) this.deadline = null;
    this.broadcast();
    return { ok: true };
  }

  dealNow(account) {
    if (this.g.phase !== bj.PHASES.BETTING || !bj.hasBets(this.g)) return { error: "cant_deal" };
    this.startDeal();
    return { ok: true };
  }

  insurance(account, take) {
    if (account.seatIdx < 0) return { error: "no_seat" };
    const r = bj.takeInsurance(this.g, account.seatIdx, take, account.chips);
    if (r.error) return r;
    account.chips -= r.debit || 0;
    if (r.closed) this.closeInsurance();
    else {
      this.afterTransition();
      this.broadcast();
    }
    return { ok: true };
  }

  action(account, move) {
    if (account.seatIdx < 0) return { error: "no_seat" };
    // Double/split commit a matching wager — reject if the account can't cover
    // it (engine validates rules, the table validates the bankroll). Safe because
    // this check and the debit below run in one synchronous turn of the loop.
    if (move === "double" || move === "split") {
      const seat = this.g.seats[account.seatIdx];
      const hand = seat?.hands[seat.handIdx];
      if (hand && hand.bet > account.chips) return { error: "insufficient" };
    }
    const r = bj.act(this.g, account.seatIdx, move);
    if (r.error) return r;
    for (const ev of r.events || []) {
      if (ev.debit) {
        const owner = this.seatOwner[ev.seat];
        if (owner) owner.chips -= ev.debit;
      }
    }
    this.afterSettleMaybe();
    this.afterTransition();
    this.broadcast();
    return { ok: true };
  }

  /** Take a specific open seat while spectating (only between hands). */
  takeSeat(account, idx) {
    if (account.seatIdx >= 0) return { error: "already_seated" };
    if (this.g.phase !== bj.PHASES.BETTING) return { error: "wait_for_betting" };
    if (this.sitAt(account, idx)) {
      this.broadcast();
      return { ok: true };
    }
    return { error: "seat_taken" };
  }

  // --- generic ROOM interface (the casino calls these for ANY game) ---------

  /** The game id (lobby groups tables by this). */
  get game() {
    return "blackjack";
  }

  /** Game-specific intent dispatch — the casino forwards in-table messages here. */
  handle(account, msg) {
    switch (msg.t) {
      case "bet": return this.bet(account, msg.amount);
      case "clearBet": return this.clearBet(account);
      case "deal": return this.dealNow(account);
      case "insurance": return this.insurance(account, !!msg.take);
      case "action": return this.action(account, String(msg.move || ""));
      case "takeSeat": return this.takeSeat(account, msg.idx | 0);
      default: return { error: "unknown_type" };
    }
  }

  /** Can this account leave the table right now (else the casino queues the leave)? */
  canLeave(account) {
    if (account.seatIdx < 0) return true; // spectator
    return this.g.phase === bj.PHASES.BETTING; // seated: only between hands
  }

  /** Refund a standing (betting-window) bet to the bankroll before a clean leave. */
  refundOnLeave(account) {
    if (account.seatIdx < 0 || this.g.phase !== bj.PHASES.BETTING) return;
    const seat = this.g.seats[account.seatIdx];
    if (seat && seat.bet > 0) {
      account.chips = clampChips(account.chips + seat.bet, this.chipCap);
      seat.bet = 0;
    }
  }

  // --- transitions + clock --------------------------------------------------

  startDeal() {
    const res = bj.deal(this.g);
    if (res.error) return;
    this.settled = false;
    this.afterSettleMaybe();
    this.afterTransition();
    this.broadcast();
  }

  closeInsurance() {
    bj.closeInsurance(this.g);
    this.afterSettleMaybe();
    this.afterTransition();
    this.broadcast();
  }

  /** Credit settle returns to each seat's OWNING ACCOUNT exactly once per round. */
  afterSettleMaybe() {
    if (this.g.phase !== bj.PHASES.SETTLE || this.settled || !this.g.results) return;
    this.settled = true;
    for (const r of this.g.results.seats) {
      const owner = this.seatOwner[r.seat];
      if (owner) owner.chips = clampChips(owner.chips + r.returned, this.chipCap);
    }
  }

  /** Set the deadline appropriate to the current phase. */
  afterTransition() {
    const t = this.now();
    switch (this.g.phase) {
      case bj.PHASES.BETTING:
        this.deadline = bj.hasBets(this.g) ? this.deadline ?? t + BETTING_MS : null;
        break;
      case bj.PHASES.INSURANCE:
        this.deadline = t + INSURANCE_MS;
        break;
      case bj.PHASES.PLAYER:
        this.deadline = t + ACTION_MS;
        break;
      case bj.PHASES.DEALER:
      case bj.PHASES.SETTLE:
        this.deadline = t + SETTLE_MS;
        break;
      default:
        this.deadline = null;
    }
  }

  /** Drive timed transitions. Call ~4×/s from the server. */
  tick() {
    if (this.deadline == null) return;
    if (this.now() < this.deadline) return;

    switch (this.g.phase) {
      case bj.PHASES.BETTING:
        if (bj.hasBets(this.g)) this.startDeal();
        else this.deadline = null;
        break;
      case bj.PHASES.INSURANCE:
        for (const s of this.g.seats) {
          if (s.occupied && s.bet > 0 && !s.insuranceDecided) {
            bj.takeInsurance(this.g, s.idx, false, 0);
          }
        }
        this.closeInsurance();
        break;
      case bj.PHASES.PLAYER:
        if (this.g.toAct) bj.act(this.g, this.g.toAct.seat, "stand"); // timeout = stand
        this.afterSettleMaybe();
        this.afterTransition();
        this.broadcast();
        break;
      case bj.PHASES.DEALER:
      case bj.PHASES.SETTLE:
        bj.endRound(this.g);
        this.finalizeSeats();
        this.deadline = null;
        this.broadcast();
        break;
      default:
        this.deadline = null;
    }
  }

  /**
   * After a round ends: clear ownership of any seat the engine released, and
   * complete the departure of accounts that asked to leave mid-round (their hand
   * has now settled + credited). Departed accounts are queued for the casino to
   * move back to the lobby.
   */
  finalizeSeats() {
    for (let i = 0; i < this.seatOwner.length; i++) {
      const owner = this.seatOwner[i];
      if (!owner) continue;
      const seat = this.g.seats[i];
      const released = !seat || !seat.occupied || seat.id !== owner.id;
      if (released) {
        this.seatOwner[i] = null;
        owner.seatIdx = -1;
      }
      if (owner.pendingLeave) {
        // Fully depart: release any still-held seat and hand back to the lobby.
        if (this.seatOwner[i] === owner) {
          this.seatOwner[i] = null;
        }
        owner.seatIdx = -1;
        owner.tableId = null;
        owner.pendingLeave = false;
        this.members.delete(owner);
        this.departed.push(owner);
      }
    }
  }

  // --- presence + per-viewer broadcast --------------------------------------

  /** Lightweight summary for the lobby table browser. */
  summary() {
    let seated = 0;
    let humans = 0;
    for (let i = 0; i < this.g.rules.maxSeats; i++) if (this.g.seats[i].occupied) seated++;
    for (const a of this.members) if (a.connected) humans++;
    return {
      id: this.id,
      name: this.name,
      game: "blackjack",
      phase: this.g.phase,
      seated,
      humans,
      capacity: this.g.rules.maxSeats,
      joinable: seated < this.g.rules.maxSeats,
      minBet: this.g.rules.minBet,
      maxBet: this.g.rules.maxBet,
      ephemeral: this.ephemeral,
    };
  }

  /** A per-viewer state message (the only game data that crosses the wire). */
  stateFor(account) {
    const remaining = this.deadline == null ? null : Math.max(0, this.deadline - this.now());
    return {
      t: "state",
      table: { id: this.id, name: this.name, deadlineMs: remaining },
      you: { name: account.name, chips: account.chips, seatIdx: account.seatIdx, id: account.id, pendingLeave: !!account.pendingLeave },
      view: bj.view(this.g, account.seatIdx),
    };
  }

  broadcast() {
    for (const a of this.members) {
      if (!a.connected) continue;
      try {
        a.send(this.stateFor(a));
      } catch {
        /* a dead socket is cleaned up on its close event */
      }
    }
  }
}

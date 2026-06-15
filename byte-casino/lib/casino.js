/**
 * Casino — the multi-table manager that sits above the BlackjackTable rooms.
 *
 * It owns the CASINO-WIDE concerns that must be shared across every table:
 *   - identity + one-live-session-per-account (keyed by Cloudflare Access email),
 *   - the single authoritative cross-table BANKROLL (chips live on the account,
 *     so they follow you from table to table — never duplicated per table),
 *   - reconnect grace (your seat + table are held for a short window, and a
 *     reconnect resumes you exactly where you were — lobby or mid-hand),
 *   - the LOBBY / table browser (list, create, join, leave) and routing intents
 *     to whichever table an account is currently sitting at,
 *   - PRESENCE aggregation across all tables for the hub badge.
 *
 * A table (table.js) only ever sees the accounts the casino hands it, and only
 * ever broadcasts to its own members, so one table's state is structurally
 * incapable of leaking to a player at another table.
 *
 * No sockets/disk/arcade-api — server.js owns those edges and injects send fns.
 */

import { BlackjackTable } from "./table.js";
import { UnoTable } from "./uno-table.js";
import { CrapsTable } from "./craps-table.js";
import { ChessTable } from "./chess-table.js";
import { BilliardsTable } from "./billiards-table.js";
import * as bj from "./blackjack.js";
import { rollWheel, cooldownFor, isSpinKind, readyInMs, SUDOKU_MS } from "../public/spins.js";
import { generate as sudokuGen, verify as sudokuVerify } from "./sudoku.js";

export const STARTING_CHIPS = 10_000;
export const CHIP_CAP = 100_000_000_000; // think big — a 100-billion ceiling (was 10M)
const NO_LIMIT = CHIP_CAP; // "no max bet" — you're capped only by your bankroll
const RECONNECT_GRACE_MS = 60_000;
// Empty ephemeral tables now PERSIST (a casino should feel like rooms you can leave
// and come back to) — they're only swept after this long with NO one playing. Shrink
// this to test the idle sweep by hand. Seed/persistent tables are never swept.
export const IDLE_CLOSE_MS = 30 * 60 * 1000; // 30 min of zero activity → auto-close
const MAX_TABLES = 24; // RAM guard on the 2-core host (rooms are tiny, sockets aren't)

// The Greedy Byte (the loan shark): hands out UNLIMITED Bytecoins but charges a
// punishing, FAST 1%-every-5-minutes and keeps a very public "Hall of Debt". You can
// repay your own tab or anyone else's. Miss the 1-DAY payoff and you're cut off until
// you solve a 6×6 sudoku. Interest accrual is server-authoritative (the client never
// computes the debt — it only predicts the live counter between snapshots).
export const LOAN_CHUNK = 25_000; // Bytecoins per "Borrow" click (no max — borrow all you dare)
export const TICK_MS = 5 * 60 * 1000; // interest compounds every 5 minutes…
export const TICK_RATE = 1.01; // …by +1% of the outstanding balance per tick
export const TICK_RATE_PCT = 1; // the "+1%" shown to the player
export const LOAN_DUE_MS = 24 * 60 * 60 * 1000; // pay it ALL off within a day or get locked out
export const UNLOCK_LEVEL = "easy"; // the default-recovery puzzle is always a 6×6 (spins.js `easy`)
export const BORROWED_CAP = 100_000_000_000; // hard ceiling on owed + the cumulative-borrowed vanity stat (scales with CHIP_CAP)
const MAX_LOAN_TICKS = 50_000; // cap the exponent so Math.pow(1.01, ticks) can never overflow to Infinity
// ONE-TIME DEBT JUBILEE (set 2026-06-15): a clean-slate amnesty after the testing era.
// Any debt anchored BEFORE this instant is wiped to 0 on adopt (clearing the live server,
// every client's localStorage, and the arcade-api blob — see hello()). Debt borrowed AFTER
// it is kept, so the Greedy Byte keeps working going forward. Self-limiting; never reverted.
export const LOAN_JUBILEE_MS = 1781486471108;

const clampChips = (n) => Math.max(0, Math.min(CHIP_CAP, Math.floor(Number(n) || 0)));
const cleanName = (s, fallback) => {
  // Allow spaces + apostrophes (so "Ada's Den" survives); strip angle
  // brackets as an XSS belt (the client also escapes on render), collapse
  // whitespace, clamp length.
  const t = (typeof s === "string" ? s : "")
    .replace(/[<>]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 20);
  return t || fallback;
};

export class Casino {
  constructor({ now = () => Date.now(), seed = true, graceMs = RECONNECT_GRACE_MS, rng = Math.random } = {}) {
    this.now = now;
    this.graceMs = graceMs;
    this.rng = rng; // injected in tests for deterministic spins
    this.accounts = new Map(); // id (email) → account (the bankroll lives here)
    this.byConn = new Map(); // connId → account
    this.lastBalance = new Map(); // id → last authoritative chips (survives grace, this process)
    this.spinMemo = new Map(); // id → { regular, super } last-spin ms (survives grace, this process)
    this.loanMemo = new Map(); // id → { loan, borrowed } (survives grace, this process)
    this.leaveTimers = new Map(); // id → grace timeout
    this.tables = new Map(); // tableId → BlackjackTable
    this.tableSeq = 0;
    this.pidSeq = 0; // opaque public player ids (the Hall of Debt never leaks emails)
    this.tickCount = 0;
    if (seed) this.seedDefaults();
  }

  // NOTE: production starts with NO tables (server passes seed:false) — players
  // create their own. This seeded set is a tests/demo convenience only.
  seedDefaults() {
    this.addTable({ id: "newbie-nook", name: "Newbie Nook", rules: { minBet: 5, maxBet: NO_LIMIT } });
    this.addTable({ id: "the-felt", name: "The Felt", rules: { minBet: 50, maxBet: NO_LIMIT } });
    this.addTable({ id: "high-roller", name: "High Roller", rules: { minBet: 500, maxBet: NO_LIMIT } });
    this.addTable({ id: "uno-casual", name: "Uno · Casual", game: "uno", rules: { ante: 100 } });
    this.addTable({ id: "uno-stakes", name: "Uno · High Stakes", game: "uno", rules: { ante: 1000 } });
    this.addTable({ id: "craps-main", name: "The Dice Pit", game: "craps", rules: { minBet: 5 } });
  }

  addTable({ id, name, game = "blackjack", rules = {}, ephemeral = false, gameOpts = {} } = {}) {
    const tid = id || `t${++this.tableSeq}`;
    let table;
    if (game === "uno") {
      table = new UnoTable({ id: tid, name, now: this.now, rules, chipCap: CHIP_CAP, ephemeral });
    } else if (game === "craps") {
      table = new CrapsTable({ id: tid, name, now: this.now, rules, chipCap: CHIP_CAP, ephemeral });
    } else if (game === "chess") {
      table = new ChessTable({ id: tid, name, now: this.now, rules, chipCap: CHIP_CAP, ephemeral });
    } else if (game === "billiards") {
      table = new BilliardsTable({ id: tid, name, now: this.now, rules, chipCap: CHIP_CAP, ephemeral });
    } else {
      table = new BlackjackTable({
        id: tid,
        name,
        now: this.now,
        rules: { ...bj.defaultRules(), ...rules },
        gameOpts,
        chipCap: CHIP_CAP,
        ephemeral,
      });
    }
    table._lastActivityAt = this.now(); // idle-sweep clock (own prop, no wrapper collision)
    this.tables.set(tid, table);
    return table;
  }

  /** Stamp a table's idle-sweep clock — called whenever the casino routes REAL
   *  activity (create/join/leave/in-table action) to it. Property is namespaced
   *  (`_lastActivityAt`) so it never collides with a wrapper field. */
  touchTable(table) {
    if (table) table._lastActivityAt = this.now();
  }

  // --- identity + connection lifecycle -------------------------------------

  /** Returns {account} or {error}. Adopts the client's cached chips + spin times + loan ONCE. */
  hello(connId, send, { name, email, chips, spins, loan, borrowed, loanAt, borrowedSince, locked } = {}) {
    const id = (email && String(email)) || `guest:${connId}`;
    const existing = this.accounts.get(id);
    if (existing && existing.connected) return { error: "account_in_use" };

    let account;
    if (existing) {
      // Reconnect within grace: reclaim the SAME account (chips, table, seat, spins).
      clearTimeout(this.leaveTimers.get(id));
      this.leaveTimers.delete(id);
      account = existing;
      account.connId = connId;
      account.send = send;
      account.connected = true;
      // A reconnect within grace to a HEAD-TO-HEAD game (chess/billiards) cancels the
      // queued leave: a mid-game disconnect there forfeits the pot (settled once) and
      // sets pendingLeave, so without this the next result tick's finalizeSeats would
      // yank the just-returned player to the lobby. Scoped to chess/billiards only —
      // blackjack/uno/craps mirror a reducer-level seat.leaving flag that a bare clear
      // would desync (and they deliberately retire a long grace-absence even on
      // reconnect). The forfeit/payout is unchanged; this only fixes the eject UX.
      const reTb = this.tableOf(account);
      if (reTb && (reTb.game === "chess" || reTb.game === "billiards")) account.pendingLeave = false;
      if (name) account.name = cleanName(name, account.name);
    } else {
      // First-seen identity this process: adopt the client's cached chips + spin
      // cooldowns ONCE. If we've banked values for this id (even after the grace
      // record was dropped), use OURS — a stale/inflated localStorage replay can't
      // mint chips or reset a cooldown. (Cross-restart the memo is gone; full
      // server-side ledger is the documented later hardening.)
      const remembered = this.lastBalance.get(id);
      const chipsToUse =
        remembered != null ? remembered : chips == null ? STARTING_CHIPS : clampChips(chips);
      const rememberedSpins = this.spinMemo.get(id);
      const rememberedLoan = this.loanMemo.get(id);
      const clampTs = (t) => {
        const n = Math.floor(Number(t));
        return Number.isFinite(n) ? Math.max(0, Math.min(n, this.now())) : 0;
      };
      const clampBorrowed = (v) => Math.max(0, Math.min(BORROWED_CAP, Math.floor(Number(v) || 0)));
      const clampPastTs = (t) => {
        const n = Math.floor(Number(t));
        return Number.isFinite(n) && n > 0 ? Math.min(n, this.now()) : 0;
      };
      // `borrowed` is all-time cumulative principal; the outstanding `loan` is the
      // owed balance INCLUDING accrued interest, so it can legitimately exceed
      // `borrowed` — do NOT clamp loan to borrowed (that would forgive interest on
      // every restart). Timestamps are clamped to the PAST (a forged-future loanAt
      // can't skip interest).
      const rawLoan = Math.max(0, Math.min(Math.floor(Number(loan) || 0), BORROWED_CAP));
      // ONE-TIME DEBT JUBILEE: wipe any pre-amnesty debt (anchored before LOAN_JUBILEE_MS,
      // incl. malformed debt with no/zero loanAt → clampPastTs 0 < jubilee). This is the
      // only place all THREE debt stores converge: server memory is fresh on this deploy,
      // and the adopted localStorage/arcade-api debt is zeroed here, after which the client
      // saves the 0 back to both. Debt borrowed AFTER the jubilee survives untouched.
      const preJubilee = rawLoan > 0 && (clampPastTs(loanAt) || 0) < LOAN_JUBILEE_MS;
      const adoptedBorrowed = preJubilee ? 0 : clampBorrowed(borrowed);
      const adoptedLoan = preJubilee ? 0 : rawLoan;
      // DERIVE the lock/deadline server-side rather than trusting the client to CLEAR a
      // lock: a forged `locked:false` must not buy a free unlock across a restart, and a
      // missing/0 `borrowedSince` on a live debt is treated as already-overdue (locked),
      // never a fresh day. The ONLY way to flip locked→false is a real sudokuSolve. (A
      // forged RECENT borrowedSince can still reset the clock — the durable fix is a
      // server-side loan ledger; tracked in HANDOFF as the documented residual.)
      const adoptedLoanAt = adoptedLoan > 0 ? clampPastTs(loanAt) || this.now() : 0;
      const adoptedSince = adoptedLoan > 0 ? clampPastTs(borrowedSince) : 0;
      const adoptedOverdue = adoptedLoan > 0 && (!adoptedSince || this.now() - adoptedSince > LOAN_DUE_MS);
      const adoptedLocked = adoptedLoan > 0 && (!!locked || adoptedOverdue);
      account = {
        id,
        name: cleanName(name, "Player"),
        chips: chipsToUse,
        connId,
        send,
        connected: true,
        tableId: null, // null = in the lobby
        seatIdx: -1,
        pendingLeave: false,
        lastRegularSpin: rememberedSpins ? rememberedSpins.regular : clampTs(spins && spins.regular),
        lastSuperSpin: rememberedSpins ? rememberedSpins.super : clampTs(spins && spins.super),
        lastSudoku: rememberedSpins ? rememberedSpins.sudoku : clampTs(spins && spins.sudoku),
        sudoku: null, // the active puzzle's givens (set on sudokuStart)
        pid: `p${++this.pidSeq}`, // opaque public id for the Hall of Debt
        loan: rememberedLoan ? rememberedLoan.loan : adoptedLoan, // outstanding debt (accrues +1%/5min)
        borrowed: rememberedLoan ? rememberedLoan.borrowed : adoptedBorrowed, // cumulative ever borrowed
        loanAt: rememberedLoan ? rememberedLoan.loanAt : adoptedLoanAt,
        borrowedSince: rememberedLoan ? rememberedLoan.borrowedSince : adoptedSince,
        lenderLocked: rememberedLoan ? rememberedLoan.lenderLocked : adoptedLocked,
      };
      this.accounts.set(id, account);
    }
    this.byConn.set(connId, account);
    this.lastBalance.set(id, account.chips);
    this.bankSpins(account);
    this.accrueLoan(account); // apply any interest accrued while offline + the default check
    this.bankLoan(account);
    return { account };
  }

  /** Mirror an account's spin/sudoku cooldowns into the in-process memo. */
  bankSpins(account) {
    this.spinMemo.set(account.id, {
      regular: account.lastRegularSpin,
      super: account.lastSuperSpin,
      sudoku: account.lastSudoku || 0,
    });
  }

  /** Mirror an account's loan state into the in-process memo (so a reconnect within
   *  this process can't wipe a debt or reset the interest clock via a stale client). */
  bankLoan(account) {
    this.loanMemo.set(account.id, {
      loan: account.loan || 0,
      borrowed: account.borrowed || 0,
      loanAt: account.loanAt || 0,
      borrowedSince: account.borrowedSince || 0,
      lenderLocked: !!account.lenderLocked,
    });
  }

  /** Compound +1% for every WHOLE 5-minute tick elapsed since the anchor, then enforce
   *  the 1-day default lockout. Server-authoritative — the client never computes the
   *  debt, it only predicts the live counter. `loanAt` is advanced by whole ticks only
   *  (the sub-tick remainder carries over) so the 5-minute cadence stays fixed and
   *  repeated calls within one tick are a no-op. */
  accrueLoan(account, now = this.now()) {
    if (account.loan > 0) {
      const anchor = account.loanAt || now;
      const ticks = Math.floor((now - anchor) / TICK_MS);
      if (ticks > 0) {
        // cap the exponent + the result: a long-abandoned (or forged-old-anchor) loan
        // must never overflow to Infinity — that serializes as null and would poison the
        // casino-wide Hall of Debt for everyone, and makes the tab unrepayable.
        const grown = account.loan * Math.pow(TICK_RATE, Math.min(ticks, MAX_LOAN_TICKS));
        account.loan = Math.min(grown, BORROWED_CAP);
        account.loanAt = anchor + ticks * TICK_MS; // advance by REAL ticks → cadence/remainder hold
      } else if (!account.loanAt) {
        account.loanAt = now; // first sight of an un-anchored loan
      }
      if (account.loan < 1) {
        account.loan = 0;
        account.borrowedSince = 0;
        account.lenderLocked = false;
      } else if (account.borrowedSince && now - account.borrowedSince > LOAN_DUE_MS) {
        account.lenderLocked = true; // missed the 1-day payoff → cut off until a 6×6 solve
      }
    } else {
      account.loan = 0;
      account.loanAt = now;
      account.borrowedSince = 0;
      account.lenderLocked = false;
    }
  }

  disconnect(connId) {
    const account = this.byConn.get(connId);
    if (!account) return;
    this.byConn.delete(connId);
    if (account.connId !== connId) return; // superseded by a reconnect
    account.connected = false;
    this.lastBalance.set(account.id, account.chips); // bank the authoritative balance
    const t = setTimeout(() => {
      if (account.connected) return;
      const table = this.tableOf(account);
      if (table && account.seatIdx >= 0 && !table.canLeave(account)) {
        // Mid-round: queue the leave so the standing hand settles + credits THIS
        // account ("can't rage-quit a loss"). KEEP it in `accounts` so the credit
        // lands on the real account (never a ghost) and a reconnect inside the
        // settle window reclaims it; drainDeparted retires it once it's been paid.
        table.markLeaving(account);
      } else {
        if (table) {
          this.refundStandingBet(account); // refund a standing betting-window bet (don't burn it)
          table.remove(account);
          this.touchTable(table); // a disconnect-emptied table restarts the 30-min idle clock at the empty moment (parity with leaveTable)
        }
        this.lastBalance.set(account.id, account.chips); // bank the post-refund balance
        this.accounts.delete(account.id);
      }
      this.reapEphemeral();
      this.broadcastLobby();
    }, this.graceMs);
    this.leaveTimers.set(account.id, t);
  }

  // --- lobby: browse / create / join / leave -------------------------------

  tableOf(account) {
    return account.tableId ? this.tables.get(account.tableId) || null : null;
  }

  lobbyState(account) {
    return {
      t: "lobby",
      you: { name: account.name, chips: account.chips, id: account.id },
      tables: [...this.tables.values()].map((tb) => tb.summary()),
      canCreate: this.tables.size < MAX_TABLES,
      spins: this.spinState(account),
    };
  }

  // --- spin / rewards (the cross-game CYCLES top-up) -----------------------

  /** Current reward availability for the client (absolute server timestamps). */
  spinState(account, now = this.now()) {
    return {
      regularAt: account.lastRegularSpin,
      superAt: account.lastSuperSpin,
      sudokuAt: account.lastSudoku || 0,
      regularReadyInMs: readyInMs("regular", account.lastRegularSpin, now),
      superReadyInMs: readyInMs("super", account.lastSuperSpin, now),
      sudokuReadyInMs: Math.max(0, SUDOKU_MS - (now - (account.lastSudoku || 0))),
    };
  }

  spinsMessage(account, result = null) {
    return { t: "spins", chips: account.chips, result, ...this.spinState(account) };
  }

  /**
   * Award a spin (server-authoritative). Enforces the cooldown, rolls a weighted
   * prize, credits the shared bankroll, and stamps the cooldown. Returns
   * {ok, amount} or {error}. The credited CYCLES are wagerable in every game.
   */
  spin(connId, kind) {
    const account = this.byConn.get(connId);
    if (!account) return { error: "no_account" };
    if (!isSpinKind(kind)) return { error: "bad_spin" };
    const now = this.now();
    const last = kind === "super" ? account.lastSuperSpin : account.lastRegularSpin;
    if (now - last < cooldownFor(kind)) return { error: "spin_cooldown" };

    const { amount } = rollWheel(kind, this.rng);
    account.chips = clampChips(account.chips + amount);
    if (kind === "super") account.lastSuperSpin = now;
    else account.lastRegularSpin = now;
    this.lastBalance.set(account.id, account.chips);
    this.bankSpins(account);

    this.send(account, this.spinsMessage(account, { kind, amount }));
    this.refreshView(account);
    return { ok: true, amount };
  }

  // --- sudoku reward (solve a puzzle → a level-scaled prize) ---------------

  /** Hand out a fresh puzzle. The normal reward puzzle obeys the hourly cooldown and
   *  pays its level prize. An `unlock` puzzle is the Greedy-Byte default-recovery path:
   *  always a 6×6, available ONLY while locked, ignores the cooldown, and pays NOTHING
   *  (so it can never be farmed for prize money) — it just buys back access. */
  sudokuStart(connId, level, unlock = false) {
    const account = this.byConn.get(connId);
    if (!account) return { error: "no_account" };
    const now = this.now();
    if (unlock) {
      this.accrueLoan(account, now);
      if (!account.lenderLocked) return { error: "not_locked" }; // nothing to unlock
    } else if (now - (account.lastSudoku || 0) < SUDOKU_MS) {
      return { error: "spin_cooldown" };
    }
    const gen = sudokuGen(unlock ? UNLOCK_LEVEL : level, this.rng);
    // Store the givens + geometry + prize so the submission can be verified + paid.
    // An unlock puzzle carries no prize and an `unlock` flag the solver keys off.
    account.sudoku = { puzzle: gen.puzzle, n: gen.n, bh: gen.bh, bw: gen.bw, prize: unlock ? 0 : gen.prize, unlock };
    this.send(account, { t: "sudoku", puzzle: gen.puzzle, n: gen.n, level: gen.level, prize: unlock ? 0 : gen.prize, unlock });
    return { ok: true };
  }

  /** Verify a submitted grid. A REWARD solve (obeys the hourly cooldown) credits the
   *  level prize; an UNLOCK solve pays nothing and just buys back Greedy-Byte access.
   *  Either kind lifts a default lockout and resets the 1-day clock (the debt stands). */
  sudokuSolve(connId, grid) {
    const account = this.byConn.get(connId);
    if (!account) return { error: "no_account" };
    const puz = account.sudoku;
    if (!puz) return { error: "no_puzzle" };
    const now = this.now();
    const isUnlock = !!puz.unlock;
    if (!isUnlock && now - (account.lastSudoku || 0) < SUDOKU_MS) return { error: "spin_cooldown" };
    const submitted = Array.isArray(grid) ? grid.map((n) => Math.floor(Number(n)) || 0) : [];
    if (!sudokuVerify(submitted, puz.puzzle, puz.n, puz.bh, puz.bw)) return { error: "sudoku_wrong" };

    const prize = isUnlock ? 0 : puz.prize; // unlock puzzles never pay → can't be farmed
    account.sudoku = null;
    if (!isUnlock) {
      account.chips = clampChips(account.chips + prize);
      account.lastSudoku = now; // only a paid reward consumes the hourly cooldown
      this.lastBalance.set(account.id, account.chips);
      this.bankSpins(account);
    }

    // Solving (either kind) buys back access to the Greedy Byte after a default and
    // resets the 1-day clock (the debt + its interest still stand).
    this.accrueLoan(account, now);
    let unlocked = false;
    if (account.lenderLocked) {
      account.lenderLocked = false;
      if (account.loan > 0) account.borrowedSince = now; // fresh day
      this.bankLoan(account);
      unlocked = true;
    }

    if (!isUnlock) this.send(account, this.spinsMessage(account, { kind: "sudoku", amount: prize }));
    if (unlocked) {
      this.send(account, this.lenderMessage(account, { kind: "unlocked" }));
      this.broadcastLender();
    }
    this.refreshView(account);
    return { ok: true, amount: prize, unlock: isUnlock };
  }

  /** Re-send the account's current view so its bankroll updates immediately. */
  refreshView(account) {
    const table = this.tableOf(account);
    this.send(account, table ? table.stateFor(account) : this.lobbyState(account));
  }

  // --- the Greedy Byte loan shark (uncapped loans, +1%/5min, a public Hall of Debt) ---

  accountByPid(pid) {
    for (const a of this.accounts.values()) if (a.pid === pid) return a;
    return null;
  }

  /** Borrow a chunk of Bytecoins — UNLIMITED (+1%/5min interest applies). Blocked while
   *  the player is locked out (a defaulted day) until they solve a 6×6 sudoku. */
  borrow(connId) {
    const account = this.byConn.get(connId);
    if (!account) return { error: "no_account" };
    this.accrueLoan(account);
    if (account.lenderLocked) return { error: "lender_locked" };
    // clamp-then-measure on BOTH ceilings: only lend what we can book as recoverable
    // debt (BORROWED_CAP headroom) AND only credit what fits the bankroll (CHIP_CAP),
    // then book exactly the chips received. Without the loan-side clamp, a loan pinned
    // at BORROWED_CAP let each borrow credit chips while accrueLoan's Math.min clamp
    // erased the fresh principal next tick — a repeatable mint into the shared bankroll.
    const before = account.chips;
    const want = Math.min(LOAN_CHUNK, Math.max(0, BORROWED_CAP - account.loan));
    account.chips = clampChips(account.chips + want);
    const amount = account.chips - before;
    if (amount <= 0) return { error: account.loan >= BORROWED_CAP ? "loan_cap" : "chip_cap" };
    if (account.loan <= 0) {
      account.borrowedSince = this.now(); // start the 1-day payoff clock
      account.loanAt = this.now(); // anchor the first 5-min tick to this borrow
    }
    // NB: do NOT reset loanAt on a re-borrow — accrueLoan already advanced it by whole
    // ticks (keeping the sub-tick remainder), so the next +1% still lands on schedule
    // (resetting it here let a sub-5-min re-borrow loop dodge interest entirely).
    account.loan += amount; // amount <= BORROWED_CAP - loan, so owed never exceeds the cap
    account.borrowed = Math.min(BORROWED_CAP, account.borrowed + amount);
    this.lastBalance.set(account.id, account.chips);
    this.bankLoan(account);
    this.refreshView(account);
    this.send(account, this.lenderMessage(account, { kind: "borrow", amount }));
    this.broadcastLender();
    return { ok: true, amount };
  }

  /** Pay down your OWN loan from your bankroll. */
  repay(connId, amount) {
    const account = this.byConn.get(connId);
    if (!account) return { error: "no_account" };
    return this.applyRepay(account, account, amount);
  }

  /** Pay down ANOTHER borrower's loan (by public pid) from YOUR bankroll. */
  repayOther(connId, pid, amount) {
    const payer = this.byConn.get(connId);
    if (!payer) return { error: "no_account" };
    const target = this.accountByPid(pid);
    if (!target) return { error: "no_borrower" };
    return this.applyRepay(payer, target, amount);
  }

  /** Move `amount` (clamped to the target's owed + payer's chips) from payer→debt.
   *  Fully paying off a tab clears the interest clock AND lifts any lockout. */
  applyRepay(payer, target, amount) {
    amount = Math.floor(Number(amount));
    if (!Number.isFinite(amount) || amount <= 0) return { error: "bad_amount" };
    this.accrueLoan(payer);
    this.accrueLoan(target);
    // settle against the FLOOR of the float debt so a payoff never burns a sub-chip;
    // the `< 1 → 0` rule below clears the harmless fractional remainder.
    const owed = Math.floor(target.loan);
    if (owed <= 0) return { error: "no_loan" };
    if (payer.chips <= 0) return { error: "insufficient" };
    const pay = Math.min(amount, owed, payer.chips);
    if (pay <= 0) return { error: "insufficient" };
    payer.chips = clampChips(payer.chips - pay);
    target.loan = Math.max(0, target.loan - pay);
    if (target.loan < 1) {
      target.loan = 0;
      target.borrowedSince = 0;
      target.lenderLocked = false; // paid off → out of default, Greedy Byte access restored
    }
    this.lastBalance.set(payer.id, payer.chips);
    this.bankLoan(payer);
    this.bankLoan(target);
    this.refreshView(payer);
    this.send(payer, this.lenderMessage(payer, { kind: "repay", amount: pay, other: target !== payer ? target.name : null }));
    if (target !== payer) {
      this.refreshView(target);
      this.send(target, this.lenderMessage(target, { kind: "repaid", amount: pay, by: payer.name }));
    }
    this.broadcastLender();
    return { ok: true, amount: pay };
  }

  /** The lender panel data for `account`: your standing (interest-accrued) + the
   *  Hall of Debt. Accrues everyone to `now` so the owed figures are current. */
  lenderState(account) {
    const now = this.now();
    // belt-and-suspenders: accrueLoan already clamps owed to BORROWED_CAP, but never let a
    // non-finite balance serialize as `null` into a broadcast that reaches every player.
    const owedOf = (a) => (Number.isFinite(a.loan) ? Math.round(a.loan) : BORROWED_CAP);
    this.accrueLoan(account, now);
    const board = [...this.accounts.values()]
      .map((a) => {
        this.accrueLoan(a, now); // accrual-on-view: keep the memo in step (the tick broadcasts lock-flips)
        this.bankLoan(a);
        return a;
      })
      .filter((a) => a.loan > 0 || a.borrowed > 0)
      .map((a) => ({ pid: a.pid, name: a.name, loan: owedOf(a), borrowed: a.borrowed, locked: !!a.lenderLocked, you: a.id === account.id }))
      .sort((x, y) => y.loan - x.loan || y.borrowed - x.borrowed)
      .slice(0, 12);
    const totalOwed = [...this.accounts.values()].reduce((s, a) => s + owedOf(a), 0);
    const onTab = account.loan > 0;
    const dueInMs = onTab && account.borrowedSince ? Math.max(0, LOAN_DUE_MS - (now - account.borrowedSince)) : null;
    // ms until the next +1% lands (so the client can run a live 5-min countdown that
    // re-syncs exactly on the next snapshot — no clock-skew, no server polling).
    const nextTickInMs = onTab ? Math.max(0, TICK_MS - ((now - (account.loanAt || now)) % TICK_MS)) : null;
    return {
      you: {
        loan: owedOf(account),
        borrowed: account.borrowed,
        chips: account.chips,
        pid: account.pid,
        locked: !!account.lenderLocked,
        dueInMs,
        nextTickInMs,
        loanAt: account.loanAt || 0,
        borrowedSince: account.borrowedSince || 0,
      },
      chunk: LOAN_CHUNK,
      tickMs: TICK_MS, // 5 min — the client predicts each +1% between snapshots
      ratePct: TICK_RATE_PCT, // +1% per tick
      dueMs: LOAN_DUE_MS, // 1 day — the payoff deadline
      totalOwed,
      board,
    };
  }

  lenderMessage(account, result = null) {
    return { t: "lender", result, ...this.lenderState(account) };
  }

  /** Send the lender panel to one account (on request / hello). */
  sendLender(connId) {
    const account = this.byConn.get(connId);
    if (!account) return { error: "no_account" };
    this.send(account, this.lenderMessage(account));
    return { ok: true };
  }

  /** Push the (updated) Hall of Debt to everyone — open panels refresh live. */
  broadcastLender() {
    for (const a of this.accounts.values()) if (a.connected) this.send(a, this.lenderMessage(a));
  }

  createTable(connId, { game = "blackjack", name, stake, dealer } = {}) {
    const account = this.byConn.get(connId);
    if (!account) return { error: "no_account" };
    if (this.tables.size >= MAX_TABLES) return { error: "casino_full" };
    if (account.tableId && !this.canLeaveNow(account)) return { error: "in_hand" };
    if (!["blackjack", "uno", "craps", "chess", "billiards"].includes(game)) return { error: "bad_game" };
    const kind =
      game === "uno" ? "Uno" : game === "craps" ? "Craps" : game === "chess" ? "Chess" : game === "billiards" ? "Billiards" : "Table";
    const label = cleanName(name, `${account.name}'s ${kind}`);
    const s = Math.max(1, Math.floor(Number(stake) || 0));
    let rules;
    if (game === "uno") rules = { ante: s || 100 };
    else if (game === "craps") rules = { minBet: s || 5, dealer: Math.max(1, Math.min(5, Math.floor(Number(dealer) || 0))) };
    else if (game === "chess" || game === "billiards") rules = { ante: s || 100 }; // head-to-head, winner takes the pot
    else rules = { minBet: s || 25, maxBet: NO_LIMIT };
    const table = this.addTable({ game, name: label, ephemeral: true, rules });
    return this.joinTable(connId, table.id);
  }

  /** True only when an account can leave its current table immediately. */
  canLeaveNow(account) {
    const table = this.tableOf(account);
    return !table || table.canLeave(account);
  }

  joinTable(connId, tableId, seatIdx = -1) {
    const account = this.byConn.get(connId);
    if (!account) return { error: "no_account" };
    const table = this.tables.get(tableId);
    if (!table) return { error: "no_table" };
    if (account.tableId === tableId) return { ok: true }; // already here
    if (account.tableId) {
      if (!this.canLeaveNow(account)) return { error: "in_hand" };
      this.refundStandingBet(account); // refund BEFORE remove() clears the seat pointer
      this.tableOf(account)?.remove(account);
    }
    table.join(account, { seat: seatIdx });
    this.touchTable(table); // someone sat down → keep the room alive
    this.send(account, table.stateFor(account));
    this.reapEphemeral();
    this.broadcastLobby();
    return { ok: true };
  }

  leaveTable(connId) {
    const account = this.byConn.get(connId);
    if (!account) return { error: "no_account" };
    const table = this.tableOf(account);
    if (!table) return { ok: true }; // already in the lobby
    this.touchTable(table); // a leave is real activity → restart the idle clock
    if (account.seatIdx >= 0 && !table.canLeave(account)) {
      table.markLeaving(account); // mid-round: depart at round end
      this.send(account, table.stateFor(account));
      return { ok: true, pending: true };
    }
    this.refundStandingBet(account);
    table.remove(account);
    this.send(account, this.lobbyState(account));
    this.reapEphemeral();
    this.broadcastLobby();
    return { ok: true };
  }

  /** Manually close an EMPTY ephemeral table from the lobby (right-click → close) —
   *  the same gate as the idle sweep, just on demand, so you don't have to wait the
   *  full IDLE_CLOSE_MS to clear a lingering empty room. Protects seed/persistent
   *  tables and any table with players present (even disconnected-in-grace). */
  closeTable(connId, tableId) {
    const account = this.byConn.get(connId);
    if (!account) return { error: "no_account" };
    const table = this.tables.get(tableId);
    if (!table) return { ok: true, closed: tableId }; // already gone — treat as success
    if (!table.ephemeral) return { error: "cannot_close" }; // seed/persistent rooms stay
    if (table.members.size !== 0) return { error: "occupied" }; // someone present → keep it
    this.tables.delete(tableId);
    this.broadcastLobby();
    return { ok: true, closed: tableId };
  }

  /** Refund a seat's standing (betting-window) bet back to the bankroll. */
  refundStandingBet(account) {
    this.tableOf(account)?.refundOnLeave(account);
  }

  // --- in-table intent routing ---------------------------------------------

  /** Route a gameplay intent to the account's current table (test helper). */
  intent(connId, fn) {
    const account = this.byConn.get(connId);
    if (!account) return { error: "no_account" };
    const table = this.tableOf(account);
    if (!table) return { error: "not_at_table" };
    return fn(table, account);
  }

  /** Forward a wire message to the account's table's game-specific handler. */
  tableIntent(connId, msg) {
    const account = this.byConn.get(connId);
    if (!account) return { error: "no_account" };
    const table = this.tableOf(account);
    if (!table) return { error: "not_at_table" };
    this.touchTable(table); // any in-table action keeps the room alive
    return table.handle(account, msg);
  }

  // --- tick + presence ------------------------------------------------------

  tick() {
    this.tickCount++;
    for (const table of this.tables.values()) {
      table.tick();
      if (table.departed.length) this.drainDeparted(table);
    }
    // Keep the bankroll memo fresh from authoritative chips (so a grace-expiry
    // drop banks the post-settle balance, never a stale pre-settle one).
    for (const a of this.accounts.values()) this.lastBalance.set(a.id, a.chips);
    if (this.tickCount % 4 === 0) this.broadcastLobby(); // ~1×/s live browser refresh
    // ~every 30s: accrue interest + enforce the 1-week default lockout even for idle
    // players; push the Hall of Debt only when someone's lock state flips.
    if (this.tickCount % 120 === 0) {
      const now = this.now();
      let lockChanged = false;
      for (const a of this.accounts.values()) {
        const wasLocked = a.lenderLocked;
        this.accrueLoan(a, now);
        this.bankLoan(a);
        if (a.lenderLocked !== wasLocked) lockChanged = true;
      }
      if (lockChanged) this.broadcastLender();
      // …and on the same ~30s cadence, close ephemeral tables left empty + idle for
      // IDLE_CLOSE_MS. Broadcast the lobby so the room vanishes cleanly for browsers.
      if (this.sweepIdleTables(now)) this.broadcastLobby();
    }
  }

  /** Accounts that finished a mid-round leave → back to the lobby. */
  drainDeparted(table) {
    const gone = table.departed.splice(0);
    let structural = false;
    for (const account of gone) {
      this.lastBalance.set(account.id, account.chips); // bank the post-settle balance
      if (account.connected) {
        this.send(account, this.lobbyState(account)); // a live player returned to the lobby
      } else if (this.accounts.get(account.id) === account) {
        this.accounts.delete(account.id); // grace already expired → retire it now that it's paid
      }
      structural = true;
    }
    if (structural) {
      this.reapEphemeral();
      this.broadcastLobby();
    }
  }

  /** Empty ephemeral tables are NO LONGER reaped just for being empty — a casino
   *  should let you leave an Uno/Craps room open and wander back to it. They only
   *  close via the idle sweep (sweepIdleTables) after IDLE_CLOSE_MS of no activity.
   *  Kept as a no-op (still called on the create/join/leave/grace paths) so those
   *  call sites stay correct if the policy ever changes again. */
  reapEphemeral() {
    /* intentionally empty: empty ephemeral tables now persist (idle sweep closes them) */
  }

  /** Idle sweep: close an ephemeral table only when it is (a) empty by the SAME
   *  check reapEphemeral used (no members at all → no connected players AND no
   *  in-grace seat mid-settle) AND (b) untouched for longer than IDLE_CLOSE_MS.
   *  Seed/persistent tables are never swept. Runs on the low-freq tick cadence.
   *  Returns true if it deleted anything (so the caller can broadcast the lobby). */
  sweepIdleTables(now = this.now()) {
    let swept = false;
    for (const [id, table] of this.tables) {
      if (!table.ephemeral) continue; // seed/persistent rooms stay forever
      if (table.members.size !== 0) continue; // anyone present (even disconnected-in-grace) → keep
      if (now - (table._lastActivityAt || 0) <= IDLE_CLOSE_MS) continue; // recently active → keep
      this.tables.delete(id);
      swept = true;
    }
    return swept;
  }

  presence() {
    let humans = 0;
    let seated = 0;
    let capacity = 0;
    let joinable = false;
    for (const a of this.accounts.values()) if (a.connected) humans++;
    for (const table of this.tables.values()) {
      const s = table.summary();
      seated += s.seated;
      capacity += s.capacity;
      if (s.joinable) joinable = true;
    }
    const tables = this.tables.size;
    return {
      game: "byte-casino",
      mode: `Casino · ${tables} table${tables === 1 ? "" : "s"}`,
      humans,
      seated,
      capacity,
      joinable: joinable && humans < capacity,
      tables,
    };
  }

  // --- broadcast helpers ----------------------------------------------------

  send(account, msg) {
    if (!account.connected) return;
    try {
      account.send(msg);
    } catch {
      /* dead socket cleaned up on its close event */
    }
  }

  broadcastLobby() {
    for (const a of this.accounts.values()) {
      if (a.connected && a.tableId == null) this.send(a, this.lobbyState(a));
    }
  }
}

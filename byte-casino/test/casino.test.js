import { test } from "node:test";
import assert from "node:assert/strict";

import { Casino, LOAN_CHUNK, CHIP_CAP, BORROWED_CAP, LOAN_JUBILEE_MS, IDLE_CLOSE_MS } from "../lib/casino.js";

const DAY = 24 * 60 * 60 * 1000;
const sudokuRng = (seed) => () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
import { parseCard } from "../lib/deck.js";
import { generate as sudokuGen } from "../lib/sudoku.js";

const noop = () => {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// shoe that deals seat0 10,10 (=20) vs dealer 9,9 (=18) ⇒ a clean even-money win.
const WIN_SHOE = () => ({ shoeCards: ["10S", "9D", "10H", "9C"].map(parseCard) });

test("hello adopts the client's cached chips once and lands in the lobby", () => {
  const c = new Casino({ seed: false });
  const r = c.hello("c1", noop, { email: "a@x", chips: 4200, name: "Ada" });
  assert.equal(r.account.chips, 4200);
  assert.equal(r.account.tableId, null); // lobby, not auto-seated
  assert.equal(r.account.name, "Ada");
});

test("a fresh identity with no cached chips gets the starting grant", () => {
  const c = new Casino({ seed: false });
  const r = c.hello("c1", noop, { email: "new@x" });
  assert.equal(r.account.chips, 10_000);
});

test("a second live session for the same identity is rejected", () => {
  const c = new Casino({ seed: false });
  c.hello("c1", noop, { email: "a@x", chips: 500 });
  const r = c.hello("c2", noop, { email: "a@x", chips: 500 });
  assert.equal(r.error, "account_in_use");
});

test("reconnect reclaims the account + table + seat and IGNORES a client chip claim", () => {
  const c = new Casino({ seed: false });
  c.addTable({ id: "t1" });
  c.hello("c1", noop, { email: "a@x", chips: 1000 });
  c.joinTable("c1", "t1");
  const seat = c.byConn.get("c1").seatIdx;
  c.intent("c1", (tb, a) => tb.bet(a, 100)); // chips → 900
  c.disconnect("c1");
  clearTimeout(c.leaveTimers.get("a@x")); // stop the real 60s grace from lingering

  const r = c.hello("c2", noop, { email: "a@x", chips: 999999 }); // lie about chips
  assert.equal(r.account.chips, 900); // server kept authoritative balance
  assert.equal(r.account.tableId, "t1"); // resumed at the same table
  assert.equal(r.account.seatIdx, seat);
});

test("returning after the grace window uses the server's banked balance, not a client claim", () => {
  const c = new Casino({ seed: false });
  c.addTable({ id: "t1" });
  c.hello("c1", noop, { email: "a@x", chips: 1000 });
  c.joinTable("c1", "t1");
  c.intent("c1", (tb, a) => tb.bet(a, 200)); // chips → 800
  c.disconnect("c1"); // banks 800 into lastBalance
  clearTimeout(c.leaveTimers.get("a@x"));
  c.accounts.delete("a@x"); // simulate the 60s grace timer firing (record dropped)

  const r = c.hello("c2", noop, { email: "a@x", chips: 999999 }); // inflated localStorage replay
  assert.equal(r.account.chips, 800); // memo wins; the claim is ignored
});

test("the bankroll is shared across tables and survives switching tables", () => {
  const c = new Casino({ seed: false });
  c.addTable({ id: "t1" });
  c.addTable({ id: "t2" });
  c.hello("c1", noop, { email: "a@x", chips: 1000 });
  c.joinTable("c1", "t1");
  c.intent("c1", (tb, a) => tb.bet(a, 100)); // 900 staked at t1 (betting window)
  const jr = c.joinTable("c1", "t2"); // switch during betting → bet refunded
  assert.equal(jr.ok, true);
  const acc = c.byConn.get("c1");
  assert.equal(acc.tableId, "t2");
  assert.equal(acc.chips, 1000); // bankroll intact, bet refunded on leave
});

test("you cannot switch tables mid-hand (standing bet can't be abandoned)", () => {
  const c = new Casino({ seed: false });
  c.addTable({ id: "t1" });
  c.addTable({ id: "t2" });
  c.hello("c1", noop, { email: "a@x", chips: 1000 });
  c.joinTable("c1", "t1");
  c.intent("c1", (tb, a) => tb.bet(a, 100));
  c.intent("c1", (tb, a) => tb.dealNow(a)); // now mid-hand
  const jr = c.joinTable("c1", "t2");
  assert.equal(jr.error, "in_hand");
  assert.equal(c.byConn.get("c1").tableId, "t1"); // stayed put
});

test("presence aggregates humans + seated across all tables", () => {
  const c = new Casino(); // seeds 3 default tables
  c.hello("c1", noop, { email: "a@x" });
  c.hello("c2", noop, { email: "b@x" });
  c.joinTable("c1", "the-felt");
  c.joinTable("c2", "high-roller");
  const p = c.presence();
  assert.equal(p.game, "byte-casino");
  assert.equal(p.humans, 2);
  assert.equal(p.seated, 2);
  assert.equal(p.tables, c.tables.size); // all seeded tables (blackjack + uno)
  assert.equal(p.joinable, true);
});

test("one table's state can never reach a player at another table", () => {
  const c = new Casino({ seed: false });
  c.addTable({ id: "alpha" });
  c.addTable({ id: "beta" });
  const aMsgs = [];
  const bMsgs = [];
  c.hello("c1", (m) => aMsgs.push(m), { email: "a@x", chips: 1000 });
  c.hello("c2", (m) => bMsgs.push(m), { email: "b@x", chips: 1000 });
  c.joinTable("c1", "alpha");
  c.joinTable("c2", "beta");
  aMsgs.length = 0;
  bMsgs.length = 0;
  c.intent("c1", (tb, a) => tb.bet(a, 50)); // broadcasts to alpha members only
  c.intent("c1", (tb, a) => tb.dealNow(a));
  assert.ok(aMsgs.some((m) => m.t === "state" && m.table.id === "alpha"));
  assert.ok(bMsgs.every((m) => m.t !== "state" || m.table.id === "beta"), "b only ever sees beta state");
});

test("createTable makes an ephemeral room, joins it, and it PERSISTS while empty (only the idle sweep closes it)", () => {
  let t = 1_000_000_000_000;
  const c = new Casino({ seed: false, now: () => t });
  c.hello("c1", noop, { email: "a@x", chips: 1000 });
  const r = c.createTable("c1", { name: "Ada's Den" });
  assert.equal(r.ok, true);
  const acc = c.byConn.get("c1");
  assert.ok(acc.tableId);
  const created = c.tables.get(acc.tableId);
  assert.equal(created.ephemeral, true);
  assert.equal(created.name, "Ada's Den"); // table names keep spaces (escaped on render)
  // leaving empties it but — unlike the old policy — the room STAYS OPEN so you can
  // wander back to it. It is no longer reaped the instant it goes empty.
  c.leaveTable("c1");
  assert.equal(c.tables.has(created.id), true, "empty ephemeral table persists");
  // a sweep-cadence tick with recent activity must NOT close it
  t += IDLE_CLOSE_MS - 1000;
  for (let i = 0; i < 120; i++) c.tick();
  assert.equal(c.tables.has(created.id), true, "still open — activity was recent");
  // …but once it's been idle past IDLE_CLOSE_MS, the next sweep closes it
  t += IDLE_CLOSE_MS + 1000;
  for (let i = 0; i < 120; i++) c.tick();
  assert.equal(c.tables.has(created.id), false, "auto-closed after the idle window");
});

// --- regression: the 5 bugs the adversarial review found -------------------

test("REGRESSION: a non-numeric / omitted / NaN bet is rejected and never NaNs the bankroll", () => {
  const c = new Casino({ seed: false });
  c.addTable({ id: "t1" });
  c.hello("c1", noop, { email: "a@x", chips: 1000 });
  c.joinTable("c1", "t1");
  for (const bad of ["abc", undefined, NaN, {}, Infinity, null]) {
    const r = c.intent("c1", (tb, a) => tb.bet(a, bad));
    assert.ok(r && r.error, `bet(${String(bad)}) must error, got ${JSON.stringify(r)}`);
  }
  const acc = c.byConn.get("c1");
  assert.equal(acc.chips, 1000); // finite + untouched
  assert.equal(Number.isFinite(acc.chips), true);
});

test("REGRESSION: disconnect during the betting window refunds the standing bet at grace expiry", async () => {
  const c = new Casino({ seed: false, graceMs: 20 });
  c.addTable({ id: "t1" });
  c.hello("c1", noop, { email: "a@x", chips: 1000 });
  c.joinTable("c1", "t1");
  c.intent("c1", (tb, a) => tb.bet(a, 300)); // chips 700, seat.bet 300
  c.disconnect("c1");
  await sleep(50); // grace fires
  assert.equal(c.accounts.has("a@x"), false);
  assert.equal(c.lastBalance.get("a@x"), 1000, "the 300 standing bet was refunded, not burned");
  const r = c.hello("c2", noop, { email: "a@x", chips: 999999 });
  assert.equal(r.account.chips, 1000); // fresh login uses the refunded memo
});

test("REGRESSION: mid-round grace-drop credits the REAL account (no ghost) and a reconnect reclaims it", async () => {
  const c = new Casino({ seed: false, graceMs: 20 });
  c.addTable({ id: "t1", gameOpts: WIN_SHOE() });
  const orig = c.hello("c1", noop, { email: "a@x", chips: 1000 }).account;
  c.joinTable("c1", "t1");
  c.intent("c1", (tb, a) => tb.bet(a, 100)); // 900
  c.intent("c1", (tb, a) => tb.dealNow(a)); // PLAYER phase, player has 20
  c.disconnect("c1");
  await sleep(50); // grace fires mid-round → markLeaving, account stays tracked
  // reconnect inside the settle window must reclaim the SAME account object
  const r = c.hello("c2", noop, { email: "a@x", chips: 999999 });
  assert.equal(r.account, orig, "reclaimed the real account, not a freshly-minted ghost");
  assert.equal(r.account.tableId, "t1", "resumed at the table");
  const tb = c.tables.get("t1");
  tb.deadline = 0;
  c.tick(); // PLAYER → leaving seat auto-stands at 20 → dealer 18 → SETTLE credits the real account
  assert.equal(orig.chips, 1100, "the win was credited to the real account, not a ghost");
  tb.deadline = 0;
  c.tick(); // SETTLE → endRound → finalize → drainDeparted → back to lobby
  assert.equal(c.lastBalance.get("a@x"), 1100, "banked the won balance, not a stale pre-win one");
  assert.equal(orig.tableId, null); // returned to the lobby after the long absence
});

test("REGRESSION: mid-round grace-drop WITHOUT a reconnect still banks the win for a later login", async () => {
  const c = new Casino({ seed: false, graceMs: 20 });
  c.addTable({ id: "t1", gameOpts: WIN_SHOE() });
  c.hello("c1", noop, { email: "a@x", chips: 1000 });
  c.joinTable("c1", "t1");
  c.intent("c1", (tb, a) => tb.bet(a, 100));
  c.intent("c1", (tb, a) => tb.dealNow(a));
  c.disconnect("c1");
  await sleep(50);
  const tb = c.tables.get("t1");
  tb.deadline = 0;
  c.tick(); // settle credits 1100
  tb.deadline = 0;
  c.tick(); // round-end retires the disconnected account
  assert.equal(c.accounts.has("a@x"), false);
  assert.equal(c.lastBalance.get("a@x"), 1100);
  const r = c.hello("c9", noop, { email: "a@x", chips: 5 });
  assert.equal(r.account.chips, 1100, "a fresh login recovers the won balance");
});

test("leaveTable during the betting window returns to the lobby immediately + refunds", () => {
  const c = new Casino({ seed: false });
  c.addTable({ id: "t1" });
  c.hello("c1", noop, { email: "a@x", chips: 1000 });
  c.joinTable("c1", "t1");
  c.intent("c1", (tb, a) => tb.bet(a, 100)); // 900, bet on felt
  const lr = c.leaveTable("c1");
  assert.equal(lr.ok, true);
  assert.equal(lr.pending, undefined);
  const acc = c.byConn.get("c1");
  assert.equal(acc.tableId, null);
  assert.equal(acc.chips, 1000); // refunded
});

// --- spin / rewards + no bet limit -----------------------------------------

test("a regular spin credits CYCLES and enforces the 30-minute cooldown", () => {
  let t = 1_000_000_000;
  const c = new Casino({ seed: false, now: () => t, rng: () => 0 }); // rng 0 → smallest segment
  c.hello("c1", noop, { email: "a@x", chips: 100 });
  const r = c.spin("c1", "regular");
  assert.equal(r.ok, true);
  assert.equal(r.amount, 200);
  assert.equal(c.byConn.get("c1").chips, 300); // 100 + 200
  assert.equal(c.spin("c1", "regular").error, "spin_cooldown"); // immediately again → blocked
  t += 30 * 60 * 1000; // 30 min later
  assert.equal(c.spin("c1", "regular").ok, true);
});

test("a super spin has its own 6-hour cooldown and reaches 100,000", () => {
  let t = 1_000_000_000;
  const c = new Casino({ seed: false, now: () => t, rng: () => 0.99999 }); // largest segment
  c.hello("c1", noop, { email: "a@x", chips: 0 });
  assert.equal(c.spin("c1", "super").amount, 100_000);
  assert.equal(c.byConn.get("c1").chips, 100_000);
  assert.equal(c.spin("c1", "super").error, "spin_cooldown");
  assert.equal(c.spin("c1", "regular").ok, true); // regular is independent
  t += 6 * 60 * 60 * 1000;
  assert.equal(c.spin("c1", "super").ok, true);
});

test("spin cooldowns are adopted once; a replayed old timestamp can't farm spins", () => {
  let t = 1_000_000_000;
  const c = new Casino({ seed: false, now: () => t, rng: () => 0 });
  c.hello("c1", noop, { email: "a@x", chips: 0, spins: { regular: t - 60_000, super: t - 60_000 } });
  assert.equal(c.spin("c1", "regular").error, "spin_cooldown"); // adopted the recent spin
  c.disconnect("c1");
  clearTimeout(c.leaveTimers.get("a@x"));
  c.accounts.delete("a@x"); // grace dropped the live record (memo persists)
  c.hello("c2", noop, { email: "a@x", chips: 0, spins: { regular: 0, super: 0 } }); // lie: "never spun"
  assert.equal(c.spin("c2", "regular").error, "spin_cooldown"); // server memo wins
});

test("bad spin kind is rejected", () => {
  const c = new Casino({ seed: false });
  c.hello("c1", noop, { email: "a@x", chips: 0 });
  assert.equal(c.spin("c1", "mega").error, "bad_spin");
});

test("NO bet limit — you can stake your whole bankroll in a single bet", () => {
  const c = new Casino({ seed: false });
  c.addTable({ id: "t1" });
  c.hello("c1", noop, { email: "a@x", chips: 5_000_000 });
  c.joinTable("c1", "t1");
  const r = c.intent("c1", (tb, a) => tb.bet(a, 5_000_000)); // far above the old 5000 cap
  assert.equal(r.ok, true);
  assert.equal(c.byConn.get("c1").chips, 0);
  assert.equal(c.tables.get("t1").g.seats[0].bet, 5_000_000);
});

test("seeded blackjack tables advertise no max bet (capped only by bankroll)", () => {
  const c = new Casino(); // seeded
  for (const tb of c.tables.values()) {
    if (tb.summary().game !== "blackjack") continue;
    assert.equal(tb.summary().maxBet, CHIP_CAP, `${tb.id} should have no practical max`);
  }
});

test("sudoku: a correct solve credits the level prize and starts the hourly cooldown", () => {
  const lcg = ((s) => () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff))(31);
  let t = 1_000_000_000_000;
  const c = new Casino({ seed: false, now: () => t });
  const gen = sudokuGen("classic", lcg); // deterministic 9×9, prize 30k
  const acc = c.hello("c1", noop, { email: "a@x", chips: 100 }).account;
  acc.sudoku = { puzzle: gen.puzzle, n: gen.n, bh: gen.bh, bw: gen.bw, prize: gen.prize };

  // a wrong grid is rejected and does NOT consume the puzzle
  const wrong = gen.solution.slice();
  const blank = gen.puzzle.findIndex((v) => v === 0);
  wrong[blank] = (gen.solution[blank] % gen.n) + 1;
  assert.equal(c.sudokuSolve("c1", wrong).error, "sudoku_wrong");

  const r = c.sudokuSolve("c1", gen.solution);
  assert.equal(r.ok, true);
  assert.equal(r.amount, gen.prize);
  assert.equal(acc.chips, 100 + gen.prize);
  assert.equal(acc.sudoku, null); // consumed
  // now on cooldown
  assert.equal(c.sudokuStart("c1", "tiny").error, "spin_cooldown");
  assert.equal(c.sudokuSolve("c1", gen.solution).error, "no_puzzle");
  t += 60 * 60 * 1000; // an hour later
  assert.equal(c.sudokuStart("c1", "tiny").ok, true);
});

// --- the Greedy Lender ------------------------------------------------------

test("lender: borrowing is UNCAPPED — the loan shark never says no", () => {
  let t = 1e12;
  const c = new Casino({ seed: false, now: () => t });
  const acc = c.hello("c1", noop, { email: "a@x", chips: 0 }).account;
  for (let i = 0; i < 30; i++) assert.equal(c.borrow("c1").ok, true); // 30 × 10k = 300k
  assert.equal(acc.loan, 30 * LOAN_CHUNK); // way past the old 200k cap
  assert.equal(acc.borrowed, 30 * LOAN_CHUNK);
  assert.equal(acc.chips, 30 * LOAN_CHUNK);
});

const FIVE_MIN = 5 * 60 * 1000;

test("lender: +1% compounds on the outstanding balance every 5 minutes", () => {
  let t = 1e12;
  const c = new Casino({ seed: false, now: () => t });
  const acc = c.hello("c1", noop, { email: "a@x", chips: 0 }).account;
  c.borrow("c1"); // owe one chunk
  t += FIVE_MIN;
  assert.equal(c.lenderState(acc).you.loan, Math.round(LOAN_CHUNK * 1.01));
  t += FIVE_MIN;
  assert.equal(c.lenderState(acc).you.loan, Math.round(LOAN_CHUNK * 1.01 * 1.01)); // compounds
  // a partial tick (4:59) charges NOTHING — the fixed 5-min cadence holds
  t += FIVE_MIN - 1000;
  assert.equal(c.lenderState(acc).you.loan, Math.round(LOAN_CHUNK * 1.01 * 1.01)); // unchanged
});

test("lender: lenderState exposes the live-counter fields (next tick + deadline + rate)", () => {
  let t = 1e12;
  const c = new Casino({ seed: false, now: () => t });
  const acc = c.hello("c1", noop, { email: "a@x", chips: 0 }).account;
  c.borrow("c1");
  const s = c.lenderState(acc);
  assert.equal(s.tickMs, FIVE_MIN);
  assert.equal(s.ratePct, 1);
  assert.equal(s.dueMs, DAY);
  assert.equal(s.you.nextTickInMs, FIVE_MIN); // a fresh borrow → a full tick to go
  assert.equal(s.you.dueInMs, DAY); // a full day to pay off
  t += 2 * 60 * 1000; // 2 min in
  const s2 = c.lenderState(acc);
  assert.equal(s2.you.nextTickInMs, FIVE_MIN - 2 * 60 * 1000); // 3 min to the next +1%
  assert.equal(s2.you.dueInMs, DAY - 2 * 60 * 1000);
});

test("lender: borrow can't mint chips once the loan is pinned at BORROWED_CAP (money-review regression)", () => {
  let t = 1e12;
  const c = new Casino({ seed: false, now: () => t });
  const acc = c.hello("c1", noop, { email: "a@x", chips: 0 }).account;
  // Arrange the exploit precondition: a loan pinned at the cap, account unlocked,
  // chips spent to 0 (so the chip-side guard can't block). Previously each borrow
  // here minted LOAN_CHUNK chips while accrueLoan's clamp erased the fresh principal.
  acc.loan = BORROWED_CAP;
  acc.borrowed = BORROWED_CAP;
  acc.borrowedSince = t; // a fresh day → not overdue → not locked
  acc.loanAt = t;
  acc.chips = 0;
  t += FIVE_MIN + 1; // advance a tick so borrow()'s opening accrueLoan runs the clamp
  const before = acc.chips;
  const r = c.borrow("c1");
  assert.equal(r.error, "loan_cap"); // refused — no headroom to book recoverable debt
  assert.equal(acc.chips, before); // ZERO chips minted
  assert.ok(acc.loan <= BORROWED_CAP); // owed never exceeds the cap
});

test("lender: a borrow near BORROWED_CAP books exactly the chips it credits (no over-cap phantom)", () => {
  let t = 1e12;
  const c = new Casino({ seed: false, now: () => t });
  const acc = c.hello("c1", noop, { email: "a@x", chips: 0 }).account;
  acc.loan = BORROWED_CAP - 10_000; // only 10k of debt headroom left
  acc.borrowed = BORROWED_CAP - 10_000;
  acc.borrowedSince = t;
  acc.loanAt = t;
  acc.chips = 0;
  const before = acc.chips;
  const r = c.borrow("c1"); // wants 25k but only 10k of cap headroom
  assert.equal(r.ok, true);
  assert.equal(r.amount, 10_000); // lent only what fits under the cap
  assert.equal(acc.chips - before, 10_000); // chips received == debt booked
  assert.equal(acc.loan, BORROWED_CAP); // owed lands exactly on the cap, never past it
});

test("lender: miss the 1-day payoff → locked, then a 6×6 unlock solve gets you back in (no prize, fresh day)", () => {
  let t = 1e12;
  const c = new Casino({ seed: false, now: () => t });
  const acc = c.hello("c1", noop, { email: "a@x", chips: 0 }).account;
  c.borrow("c1"); // 1-day clock starts
  t += DAY + 60_000; // a day+ passes unpaid
  assert.equal(c.borrow("c1").error, "lender_locked"); // cut off
  const st = c.lenderState(acc);
  assert.equal(st.you.locked, true);
  assert.equal(st.you.dueInMs, 0);
  assert.ok(st.you.loan > 10_000); // interest grew the debt

  // the UNLOCK puzzle: forced 6×6, requires being locked, pays nothing (can't be farmed)
  const start = c.sudokuStart("c1", "classic", true); // requested level ignored → forced 6×6
  assert.equal(start.ok, true);
  assert.equal(acc.sudoku.n, 6); // always a 6×6
  assert.equal(acc.sudoku.unlock, true);
  assert.equal(acc.sudoku.prize, 0);

  // solve it (swap in a deterministic 6×6 we know the solution to)
  const gen = sudokuGen("easy", sudokuRng(7));
  assert.equal(gen.n, 6);
  acc.sudoku = { puzzle: gen.puzzle, n: gen.n, bh: gen.bh, bw: gen.bw, prize: 0, unlock: true };
  const chipsBefore = acc.chips;
  const solved = c.sudokuSolve("c1", gen.solution);
  assert.equal(solved.ok, true);
  assert.equal(solved.unlock, true);
  assert.equal(acc.chips, chipsBefore); // an unlock solve pays NOTHING
  assert.equal(acc.lastSudoku, 0); // …and never consumes the hourly reward cooldown
  assert.equal(acc.lenderLocked, false);
  assert.equal(acc.borrowedSince, t); // fresh day from the solve
  assert.ok(acc.loan > 10_000); // debt unchanged by the solve
  assert.equal(c.borrow("c1").ok, true); // can borrow again
  assert.equal(c.sudokuStart("c1", "easy", true).error, "not_locked"); // nothing to unlock now
});

test("lender: fully repaying clears the interest clock AND lifts a lockout", () => {
  let t = 1e12;
  const c = new Casino({ seed: false, now: () => t });
  const acc = c.hello("c1", noop, { email: "a@x", chips: 1_000_000 }).account;
  c.borrow("c1");
  t += DAY + 60_000; // a day+ unpaid → locked; ~1 day of 1%/5min ≈ 176k owed (chips cover it)
  assert.equal(c.lenderState(acc).you.locked, true);
  const owed = c.lenderState(acc).you.loan;
  assert.equal(c.repay("c1", owed).ok, true);
  assert.equal(acc.loan, 0);
  assert.equal(acc.lenderLocked, false);
  assert.equal(acc.borrowedSince, 0);
  assert.equal(c.borrow("c1").ok, true); // access restored by clearing the tab
});

test("lender: repay your own tab from your bankroll (clamped to the loan and your chips)", () => {
  let t = 1e12;
  const c = new Casino({ seed: false, now: () => t });
  const acc = c.hello("c1", noop, { email: "a@x", chips: 0 }).account;
  c.borrow("c1"); // chips 10k, loan 10k
  const r = c.repay("c1", 999_999); // over-repay clamps to the owed
  assert.equal(r.amount, LOAN_CHUNK);
  assert.equal(acc.loan, 0);
  assert.equal(acc.chips, 0);
  assert.equal(acc.borrowed, LOAN_CHUNK); // cumulative is all-time, never decreases
  assert.equal(c.repay("c1", 100).error, "no_loan");

  // repay is clamped to available chips (can't go negative)
  c.borrow("c1"); // loan 10k, chips 10k
  acc.chips = 3000;
  assert.equal(c.repay("c1", 10_000).amount, 3000);
  assert.equal(acc.chips, 0);
  assert.equal(acc.loan, LOAN_CHUNK - 3000);
});

test("lender: you can pay off ANOTHER borrower's tab from your own chips", () => {
  let t = 1e12;
  const c = new Casino({ seed: false, now: () => t });
  const a = c.hello("c1", noop, { email: "a@x", chips: 50_000, name: "A" }).account;
  const b = c.hello("c2", noop, { email: "b@x", chips: 0, name: "B" }).account;
  c.borrow("c2"); // B owes 10k
  const r = c.repayOther("c1", b.pid, 999_999);
  assert.equal(r.ok, true);
  assert.equal(r.amount, LOAN_CHUNK);
  assert.equal(a.chips, 50_000 - LOAN_CHUNK); // A paid the tab
  assert.equal(b.loan, 0); // B's tab cleared
  assert.equal(b.chips, LOAN_CHUNK); // B KEEPS the borrowed chips — that's the gift
  assert.equal(c.repayOther("c1", "nope", 100).error, "no_borrower");
});

test("lender: the Hall of Debt ranks by outstanding loan, leaks no emails", () => {
  let t = 1e12;
  const c = new Casino({ seed: false, now: () => t });
  const a = c.hello("c1", noop, { email: "a@x", chips: 0, name: "A" }).account;
  c.hello("c2", noop, { email: "b@x", chips: 0, name: "B" });
  c.borrow("c1"); // A owes 10k
  c.borrow("c2");
  c.borrow("c2"); // B owes 20k
  const state = c.lenderState(a);
  assert.equal(state.board[0].name, "B"); // biggest debtor first
  assert.equal(state.board[0].loan, 2 * LOAN_CHUNK);
  assert.equal(state.board[1].name, "A");
  assert.equal(state.totalOwed, 3 * LOAN_CHUNK);
  for (const row of state.board) assert.ok(/^p\d+$/.test(row.pid), "board uses opaque pids, never emails");
});

test("lender: borrowing at the chip cap books only the chips actually credited (no phantom debt)", () => {
  let t = 1e12;
  const c = new Casino({ seed: false, now: () => t });
  // near the cap: only 3000 of the chunk can land
  const a = c.hello("c1", noop, { email: "a@x", chips: CHIP_CAP - 3000 }).account;
  const r = c.borrow("c1");
  assert.equal(r.ok, true);
  assert.equal(r.amount, 3000); // booked = credited
  assert.equal(a.chips, CHIP_CAP);
  assert.equal(a.loan, 3000); // debt == chips received, never more
  assert.equal(a.borrowed, 3000);
  // exactly at the cap: nothing to give, rejected (no phantom debt)
  const b = c.hello("c2", noop, { email: "b@x", chips: CHIP_CAP }).account;
  assert.equal(c.borrow("c2").error, "chip_cap");
  assert.equal(b.loan, 0);
});

test("lender: a defaulted loan SURVIVES a server restart (lock + interest preserved, no free unlock)", () => {
  // a cold restart = a fresh Casino (empty loanMemo) re-adopting the client's persisted
  // loan state (server.js forwards loanAt/borrowedSince/locked). The lock must hold and
  // the accrued debt must not be clawed back to principal nor the deadline reset.
  const t = LOAN_JUBILEE_MS + 30 * DAY; // post-jubilee so the adopted debt isn't amnesty-wiped
  const c = new Casino({ seed: false, now: () => t });
  const acc = c.hello("c1", noop, {
    email: "a@x", chips: 0,
    loan: 14_775, borrowed: 10_000, // a 10k principal grown by interest
    loanAt: t, borrowedSince: t - 2 * DAY, locked: true, // 2 days unpaid (past the 1-day deadline)
  }).account;
  assert.equal(acc.loan, 14_775); // interest preserved (NOT clawed to the 10k principal)
  assert.equal(acc.lenderLocked, true); // still locked — a restart is not a free unlock
  assert.equal(c.lenderState(acc).you.locked, true);
  assert.equal(c.borrow("c1").error, "lender_locked"); // can't borrow until a 6×6 solve

  // adopt no longer caps loan at borrowed (interest means owed may exceed principal)
  const b = c.hello("c2", noop, { email: "b@x", chips: 0, loan: 30_000, borrowed: 10_000, loanAt: t, borrowedSince: t }).account;
  assert.equal(b.loan, 30_000);
});

test("lender: a forged client can't self-unlock across a restart (overdue → re-locked despite locked:false)", () => {
  const t = LOAN_JUBILEE_MS + 30 * DAY; // post-jubilee so the adopted debt isn't amnesty-wiped
  const c = new Casino({ seed: false, now: () => t });
  // a defaulter forges {locked:false} to dodge the 6×6 after a redeploy (empty memo)
  const acc = c.hello("c1", noop, {
    email: "a@x", chips: 0, loan: 50_000, borrowed: 10_000,
    loanAt: t, borrowedSince: t - 2 * DAY, locked: false, // LIE: claims unlocked
  }).account;
  assert.equal(acc.lenderLocked, true); // server re-derives the lock from the stale deadline
  assert.equal(c.lenderState(acc).you.locked, true);
  assert.equal(c.borrow("c1").error, "lender_locked"); // still cut off — must solve a 6×6
  assert.equal(acc.loan, 50_000); // …and the debt is NOT wiped

  // a live debt with NO borrowedSince is treated as overdue (locked), never a fresh day
  const b = c.hello("c2", noop, {
    email: "b@x", chips: 0, loan: 30_000, borrowed: 10_000,
    loanAt: t, borrowedSince: 0, locked: false,
  }).account;
  assert.equal(b.lenderLocked, true);
});

test("lender: a long-abandoned loan can't overflow the debt to Infinity (clamped, still repayable)", () => {
  // post-jubilee loan (so it isn't amnesty-wiped) left ~100 years → millions of ticks; the
  // MAX_LOAN_TICKS clamp must keep owed finite. (A pre-jubilee forged-ancient loanAt is now
  // simply wiped by the debt jubilee, so the overflow guard only needs to hold for real debt.)
  const t = LOAN_JUBILEE_MS + 100 * 365 * DAY;
  const c = new Casino({ seed: false, now: () => t });
  const acc = c.hello("c1", noop, {
    email: "a@x", chips: 0, loan: 10_000, borrowed: 10_000,
    loanAt: LOAN_JUBILEE_MS + 1, borrowedSince: LOAN_JUBILEE_MS + 1, locked: true,
  }).account;
  assert.ok(Number.isFinite(acc.loan), "owed stays finite (no Infinity)");
  const s = c.lenderState(acc);
  assert.ok(Number.isFinite(s.totalOwed), "casino-wide total never serializes null");
  assert.ok(Number.isFinite(s.you.loan));
  // the runaway debt is capped and still reaches 0 when fully repaid
  acc.chips = s.you.loan;
  assert.equal(c.repay("c1", s.you.loan).ok, true);
  assert.equal(acc.loan, 0);
});

test("lender: re-borrowing under 5 min does NOT dodge interest (loanAt remainder is preserved)", () => {
  let t = 1e12;
  const c = new Casino({ seed: false, now: () => t });
  const acc = c.hello("c1", noop, { email: "a@x", chips: 0 }).account;
  c.borrow("c1"); // one chunk at t0, the tick is anchored to t0
  t += 4 * 60 * 1000; // 4 min later…
  c.borrow("c1"); // …re-borrow → two chunks, but the tick anchor must STAY at t0
  t += 2 * 60 * 1000; // t0 + 6 min total → one 5-min tick has elapsed
  assert.equal(c.lenderState(acc).you.loan, Math.round(2 * LOAN_CHUNK * 1.01)); // interest landed on the full balance
});

test("lender: a debt survives a grace expiry via the loan memo (a stale client can't wipe it)", async () => {
  let t = 1_000_000_000_000;
  const c = new Casino({ seed: false, now: () => t, graceMs: 10 });
  c.hello("c1", noop, { email: "a@x", chips: 0 });
  c.borrow("c1"); // loan 10k
  c.disconnect("c1");
  await sleep(40); // grace expires → the account is retired, but the loan memo is kept
  const back = c.hello("c2", noop, { email: "a@x", chips: 999_999, loan: 0, borrowed: 0 }).account;
  assert.equal(back.loan, LOAN_CHUNK); // restored from the memo, NOT the client's claimed 0
  assert.equal(back.borrowed, LOAN_CHUNK);
});

test("uno: a round antes every player into a pot and the winner takes it", () => {
  let t = 1_000_000_000_000;
  const c = new Casino({ seed: false, now: () => t });
  c.addTable({ id: "u1", name: "Uno", game: "uno", rules: { ante: 100 } });
  c.hello("c1", noop, { email: "a@x", chips: 1000 });
  c.hello("c2", noop, { email: "b@x", chips: 1000 });
  c.joinTable("c1", "u1");
  c.joinTable("c2", "u1");
  const a = c.byConn.get("c1");
  const b = c.byConn.get("c2");
  const tb = c.tables.get("u1");

  tb.deadline = 0; // force the ready countdown to fire → deal
  c.tick();
  assert.equal(tb.g.phase, "playing");
  assert.equal(a.chips, 900); // each anted 100
  assert.equal(b.chips, 900);
  assert.equal(tb.g.pot, 200);

  // rig a win for seat a: a single playable card, then play it
  const seat = tb.g.seats[a.seatIdx];
  seat.hand = [{ color: tb.g.activeColor, value: "0" }];
  seat.saidUno = true;
  tb.g.current = a.seatIdx;
  assert.equal(tb.handle(a, { t: "play", idx: 0 }).ok, true);
  assert.equal(tb.g.phase, "roundover");
  assert.equal(tb.g.winner, a.seatIdx);
  assert.equal(a.chips, 1100); // 900 + the 200 pot
});

test("REGRESSION uno: a mid-round leave ends the round (sole survivor wins), no phantom chips", () => {
  let t = 1_000_000_000_000;
  const c = new Casino({ seed: false, now: () => t });
  c.addTable({ id: "u1", name: "Uno", game: "uno", rules: { ante: 100 } });
  c.hello("c1", noop, { email: "a@x", chips: 1000 });
  c.hello("c2", noop, { email: "b@x", chips: 1000 });
  c.joinTable("c1", "u1");
  c.joinTable("c2", "u1");
  const a = c.byConn.get("c1");
  const b = c.byConn.get("c2");
  const tb = c.tables.get("u1");
  const totalBefore = a.chips + b.chips; // 2000

  tb.deadline = 0;
  c.tick(); // deal: each antes 100 → pot 200
  assert.equal(tb.g.phase, "playing");

  // b leaves mid-round → a is the sole survivor → wins the pot immediately
  c.leaveTable("c2");
  assert.equal(tb.g.phase, "roundover");
  assert.equal(tb.g.winner, a.seatIdx);
  assert.equal(a.chips, 1100); // 900 + the 200 pot
  assert.equal(a.chips + b.chips, totalBefore, "no chips minted (b's ante went to a)");

  tb.deadline = 0;
  c.tick(); // round-over → lobby; finalizeSeats vacates b's seat (no ghost)
  assert.equal(tb.g.seats.filter((s) => s.occupied).length, 1, "b's seat fully vacated");

  // a new round must NOT carry a phantom ante from the departed seat
  c.hello("c3", noop, { email: "d@x", chips: 1000 });
  c.joinTable("c3", "u1");
  const d = c.byConn.get("c3");
  tb.deadline = 0;
  c.tick(); // a + d ante 100 each
  assert.equal(tb.g.pot, 200, "pot is exactly the two real antes — no phantom 100");
  assert.equal(a.chips, 1000); // 1100 - 100
  assert.equal(d.chips, 900);
});

test("uno table reports game:'uno' + ante stakes to the lobby", () => {
  const c = new Casino({ seed: false });
  c.addTable({ id: "u1", name: "Uno", game: "uno", rules: { ante: 250 } });
  const s = c.tables.get("u1").summary();
  assert.equal(s.game, "uno");
  assert.equal(s.ante, 250);
  assert.equal(s.capacity, 6);
});

test("REGRESSION uno: a turn timeout never deadlocks after the player already drew (pot can't lock)", () => {
  let t = 1e12;
  const c = new Casino({ seed: false, now: () => t });
  c.addTable({ id: "u1", name: "Uno", game: "uno", rules: { ante: 100 } });
  c.hello("c1", noop, { email: "a@x", chips: 1000 });
  c.hello("c2", noop, { email: "b@x", chips: 1000 });
  c.joinTable("c1", "u1");
  c.joinTable("c2", "u1");
  const tb = c.tables.get("u1");
  tb.deadline = 0;
  c.tick(); // deal
  assert.equal(tb.g.phase, "playing");
  const cur = tb.g.current;
  tb.handle(tb.seatOwner[cur], { t: "draw" }); // current player draws, then idles
  // Feedback #13 rule: an UNPLAYABLE single draw auto-advances immediately; a PLAYABLE
  // draw leaves a forced-play state (drewThisTurn) the timeout must force past. Either
  // way the turn can never deadlock on `cur`.
  if (tb.g.current === cur) {
    assert.equal(tb.g.drewThisTurn, true); // forced-play state → still cur's turn until timeout
    tb.deadline = 0;
    tb.tick(); // turn timeout — must advance, NOT loop forever on the drawn-and-idle seat
  }
  assert.notEqual(tb.g.current, cur, "the turn moved on (no deadlock)");
});

test("REGRESSION uno: an under-funded (0-chip) player is dropped from the round, not free-rolled", () => {
  let t = 1e12;
  const c = new Casino({ seed: false, now: () => t });
  c.addTable({ id: "u1", name: "Uno", game: "uno", rules: { ante: 100 } });
  c.hello("c1", noop, { email: "a@x", chips: 1000 });
  c.hello("c2", noop, { email: "b@x", chips: 1000 });
  c.hello("c3", noop, { email: "d@x", chips: 0 }); // can't cover the ante
  c.joinTable("c1", "u1");
  c.joinTable("c2", "u1");
  c.joinTable("c3", "u1");
  const tb = c.tables.get("u1");
  const broke = c.byConn.get("c3");
  tb.deadline = 0;
  c.tick(); // deal
  assert.equal(tb.g.phase, "playing");
  assert.equal(broke.seatIdx, -1, "the 0-chip player is dropped, not dealt in");
  assert.equal(tb.g.pot, 200, "pot = the two FULL antes only (no 0-ante free-roller)");
  assert.equal(tb.g.seats.filter((s) => s.occupied).length, 2);
});

test("craps: a bet debits the bankroll and a winning roll credits it (house-banked)", () => {
  const c = new Casino({ seed: false });
  c.addTable({ id: "cr", name: "Craps", game: "craps", rules: { gameOpts: { forceDice: [[3, 4]] } } });
  c.hello("c1", noop, { email: "a@x", chips: 1000 });
  c.joinTable("c1", "cr");
  const a = c.byConn.get("c1");
  const tb = c.tables.get("cr");
  assert.equal(tb.handle(a, { t: "placeBet", bet: "pass", amount: 100 }).ok, true);
  assert.equal(a.chips, 900); // debited
  assert.equal(tb.handle(a, { t: "roll" }).ok, true); // come-out 7 → pass wins 1:1
  assert.equal(a.chips, 1100); // 900 + 200 back
  assert.equal(c.tables.get("cr").summary().game, "craps");
});

test("craps: leaving the table refunds the chips still on the felt", () => {
  const c = new Casino({ seed: false });
  c.addTable({ id: "cr", name: "Craps", game: "craps" });
  c.hello("c1", noop, { email: "a@x", chips: 1000 });
  c.joinTable("c1", "cr");
  const tb = c.tables.get("cr");
  tb.handle(c.byConn.get("c1"), { t: "placeBet", bet: "field", amount: 200 });
  assert.equal(c.byConn.get("c1").chips, 800);
  c.leaveTable("c1");
  assert.equal(c.byConn.get("c1").chips, 1000); // field bet refunded on leave
});

test("craps: betLast keeps contract bets riding and never refunds them (money-review regression)", () => {
  const c = new Casino({ seed: false });
  c.addTable({ id: "cr", name: "Craps", game: "craps", rules: { gameOpts: { forceDice: [[2, 4]] } } }); // come-out 6 → point
  c.hello("c1", noop, { email: "a@x", chips: 1000 });
  c.joinTable("c1", "cr");
  const a = c.byConn.get("c1");
  const tb = c.tables.get("cr");
  tb.handle(a, { t: "placeBet", bet: "pass", amount: 100 });  // chips 900
  tb.handle(a, { t: "placeBet", bet: "place6", amount: 60 }); // chips 840
  tb.handle(a, { t: "roll" });                                // 6 → point; pass + place6 ride; lastBets snapshot
  assert.equal(tb.g.phase, "point");
  assert.equal(a.chips, 840);
  const r = tb.handle(a, { t: "betLast" });
  assert.equal(r.ok, true);
  // pass is a contract on the point — it must NOT be refunded or doubled by betLast
  assert.equal(tb.g.seats[0].bets.pass, 100);
  // place6 is takeable — reclaimed then re-placed (net zero), still on the felt
  assert.equal(tb.g.seats[0].bets.place6, 60);
  assert.equal(a.chips, 840);
  // conservation: total wealth (wallet + on-table) is unchanged — no chip vanish/mint
  const onTable = Object.values(tb.g.seats[0].bets).reduce((x, y) => x + y, 0);
  assert.equal(a.chips + onTable, 1000);
});

test("craps: leaving forfeits contract bets to the house but refunds takeable bets (money-review regression)", () => {
  const c = new Casino({ seed: false });
  c.addTable({ id: "cr", name: "Craps", game: "craps", rules: { gameOpts: { forceDice: [[2, 4]] } } });
  c.hello("c1", noop, { email: "a@x", chips: 1000 });
  c.joinTable("c1", "cr");
  const a = c.byConn.get("c1");
  const tb = c.tables.get("cr");
  tb.handle(a, { t: "placeBet", bet: "pass", amount: 100 });  // becomes a contract once the point is set
  tb.handle(a, { t: "placeBet", bet: "place6", amount: 60 }); // takeable
  tb.handle(a, { t: "roll" });                                // 6 → point established
  assert.equal(tb.g.phase, "point");
  c.leaveTable("c1");
  // place6 (takeable) refunded; the pass-line CONTRACT is forfeited to the house —
  // leaving must not be a risk-free escape from a losing contract before a seven-out.
  assert.equal(a.chips, 900); // 840 + 60; the contract 100 stays with the house
});

test("debt jubilee: pre-amnesty debt is wiped to 0 on adopt; post-amnesty debt survives", () => {
  const fixedNow = LOAN_JUBILEE_MS + 60_000;
  const c = new Casino({ seed: false, now: () => fixedNow });
  // a player whose cached debt was anchored BEFORE the jubilee → fully wiped
  const pre = c.hello("c1", noop, {
    email: "old@x", chips: 5000,
    loan: 50_000, borrowed: 50_000,
    loanAt: LOAN_JUBILEE_MS - 1000, borrowedSince: LOAN_JUBILEE_MS - 1000, locked: true,
  }).account;
  assert.equal(pre.loan, 0);
  assert.equal(pre.borrowed, 0);
  assert.equal(pre.lenderLocked, false);
  assert.equal(pre.borrowedSince, 0);
  assert.equal(pre.chips, 5000); // chips are untouched — only the debt resets
  // a player whose debt was borrowed AFTER the jubilee → kept (the loan shark still works).
  // loanAt == now so no interest accrues, isolating the keep-vs-wipe behaviour.
  const post = c.hello("c2", noop, {
    email: "new@x", chips: 5000,
    loan: 30_000, borrowed: 30_000,
    loanAt: fixedNow, borrowedSince: fixedNow, locked: false,
  }).account;
  assert.equal(post.loan, 30_000);
  assert.equal(post.borrowed, 30_000);
});

test("reconnect within grace clears a queued mid-game leave at a head-to-head table (money-review regression)", () => {
  const c = new Casino({ seed: false });
  c.addTable({ id: "ch", name: "Chess", game: "chess", rules: { ante: 100 } });
  const a = c.hello("c1", noop, { email: "a@x", chips: 1000 }).account;
  c.joinTable("c1", "ch");
  // simulate a mid-game disconnect that forfeited the head-to-head pot + queued the leave
  a.pendingLeave = true;
  a.connected = false;
  // reconnecting within grace reclaims the SAME account and CANCELS the queued leave,
  // so the next result-tick's finalizeSeats won't yank the just-returned player to the lobby.
  const r = c.hello("c9", noop, { email: "a@x" });
  assert.equal(r.account, a); // same account reclaimed
  assert.equal(a.tableId, "ch"); // still at the chess table
  assert.equal(a.pendingLeave, false); // leave intent cleared → not ejected
});

test("reconnect does NOT clear a queued leave for blackjack/uno (preserves the retire-after-absence design)", () => {
  const c = new Casino({ seed: false });
  c.addTable({ id: "bj", name: "BJ" }); // blackjack
  const a = c.hello("c1", noop, { email: "a@x", chips: 1000 }).account;
  c.joinTable("c1", "bj");
  a.pendingLeave = true;
  a.connected = false;
  c.hello("c9", noop, { email: "a@x" });
  assert.equal(a.pendingLeave, true); // unchanged for non-head-to-head games
});

test("sudoku cooldown is adopted once (a replayed old timestamp can't farm 25k)", () => {
  let t = 1_000_000_000_000;
  const c = new Casino({ seed: false, now: () => t });
  c.hello("c1", noop, { email: "a@x", chips: 0, spins: { sudoku: t - 60_000 } }); // claim: solved 1 min ago
  assert.equal(c.sudokuStart("c1").error, "spin_cooldown"); // adopted the recent solve
  c.disconnect("c1");
  clearTimeout(c.leaveTimers.get("a@x"));
  c.accounts.delete("a@x");
  c.hello("c2", noop, { email: "a@x", chips: 0, spins: { sudoku: 0 } }); // lie: "never solved"
  assert.equal(c.sudokuStart("c2").error, "spin_cooldown"); // server memo wins
});

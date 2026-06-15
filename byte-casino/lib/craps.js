/**
 * Craps — a pure, server-authoritative reducer (the third Byte Casino game).
 * 1–8 co-op seats bet against the house on one shooter; a come-out↔point phase
 * machine. Payouts are the verified Wizard-of-Odds figures (the brainstorm's
 * craps pass found ZERO math errors). House-banked: a bet debits the bankroll
 * when placed and a win credits it (the room mirrors the deltas), exactly like
 * blackjack. Provably-fair dice: a fresh server seed per roll, committed before
 * and revealed after.
 */

import { newServerSeed, commit as sha, makeRng } from "./rng.js";

export const PHASES = Object.freeze({ COMEOUT: "comeout", POINT: "point" });
export const POINTS = [4, 5, 6, 8, 9, 10];

// type → { num, den } profit, plus metadata for the resolver. Payouts are the
// verified Wizard-of-Odds "to one" figures (a winning one-roll bet returns the
// stake + profit; place/hard/big winners keep their stake working).
export const BETS = {
  pass: { kind: "line", num: 1, den: 1 },
  dontpass: { kind: "line", num: 1, den: 1 },
  come: { kind: "come", num: 1, den: 1 }, // a come bet awaiting its own come-out
  dontcome: { kind: "come", dark: true, num: 1, den: 1 },
  field: { kind: "oneroll" },
  any7: { kind: "oneroll", num: 4, den: 1 },
  anycraps: { kind: "oneroll", num: 7, den: 1 }, // the "C" circle (2/3/12)
  eleven: { kind: "oneroll", n: 11, num: 15, den: 1 }, // the "E" / yo
  two: { kind: "oneroll", n: 2, num: 30, den: 1 }, // aces / snake-eyes
  three: { kind: "oneroll", n: 3, num: 15, den: 1 }, // ace-deuce
  twelve: { kind: "oneroll", n: 12, num: 30, den: 1 }, // boxcars / midnight
  ce: { kind: "ce" }, // C & E combo: 3:1 on 2/3/12, 7:1 on 11
  horn: { kind: "horn" }, // one-roll on 2·3·11·12, stake split 4 ways (2/12 → 30:1, 3/11 → 15:1 per unit)
  big6: { kind: "big", n: 6, num: 1, den: 1 }, // 6 before 7, even money (worse than place)
  big8: { kind: "big", n: 8, num: 1, den: 1 },
  fire: { kind: "fire" }, // hot-shooter bonus: unique points made before sevening out
  place4: { kind: "place", n: 4, num: 9, den: 5 },
  place5: { kind: "place", n: 5, num: 7, den: 5 },
  place6: { kind: "place", n: 6, num: 7, den: 6 },
  place8: { kind: "place", n: 8, num: 7, den: 6 },
  place9: { kind: "place", n: 9, num: 7, den: 5 },
  place10: { kind: "place", n: 10, num: 9, den: 5 },
  hard4: { kind: "hard", n: 4, num: 7, den: 1 },
  hard6: { kind: "hard", n: 6, num: 9, den: 1 },
  hard8: { kind: "hard", n: 8, num: 9, den: 1 },
  hard10: { kind: "hard", n: 10, num: 7, den: 1 },
};

// Fire Bet: pays on the count of UNIQUE points the shooter makes before sevening
// out (4/5/6 points). Capped — it's a lottery-style side bet with a 999:1 top.
export const FIRE_PAYS = { 4: 24, 5: 249, 6: 999 }; // "to one"
export const FIRE_MAX = 50; // per-seat cap on the fire stake

const minBetFor = (type) => {
  const b = BETS[type];
  if (!b) return 1;
  if (b.kind === "place" && (b.n === 6 || b.n === 8)) return 6; // clean 7:6
  if (b.kind === "place") return 5; // clean 7:5 / 9:5
  return 1;
};

export function defaultRules() {
  return { maxSeats: 8, minBet: 5 };
}

const profit = (amount, num, den) => Math.floor((amount * num) / den);

function emptySeat(idx) {
  // lastWin = chips credited this roll; lastDelta = realized net this roll (+won / −lost);
  // streak = consecutive winning (+) or losing (−) rolls (only decisions move it).
  return { idx, id: null, name: "", occupied: false, leaving: false, bets: {}, lastBets: {}, lastWin: 0, lastDelta: 0, streak: 0, confirmed: false };
}

export function createGame(rules = defaultRules(), opts = {}) {
  return {
    rules,
    phase: PHASES.COMEOUT,
    point: 0,
    shooter: -1, // seat whose turn it is to roll; passes clockwise on a seven-out
    firePoints: [], // UNIQUE points the current shooter has made (drives the Fire Bet)
    seats: Array.from({ length: rules.maxSeats }, (_, i) => emptySeat(i)),
    lastRoll: null, // { d1, d2, total, hard, seed, commit }
    rollCount: 0,
    _opts: opts, // test hook: opts.forceDice = [[d1,d2], ...]
    log: [],
  };
}

const firstOccupied = (g) => (occupiedSeats(g)[0] ? occupiedSeats(g)[0].idx : -1);

function nextShooter(g, from) {
  const occ = occupiedSeats(g).map((s) => s.idx);
  if (!occ.length) return -1;
  const pos = occ.indexOf(from);
  return occ[(pos + 1) % occ.length]; // clockwise = next occupied seat
}

/** Mark a seat's bets confirmed (lets the roll skip the timer once all confirm). */
export function confirm(g, idx) {
  const s = g.seats[idx];
  if (!s || !s.occupied) return { error: "no_seat" };
  s.confirmed = true;
  return { ok: true };
}

export const allConfirmed = (g) => {
  const occ = occupiedSeats(g);
  return occ.length > 0 && occ.every((s) => s.confirmed);
};

// --- seating ----------------------------------------------------------------

export function sit(g, idx, { id, name }) {
  const s = g.seats[idx];
  if (!s || s.occupied) return false;
  s.occupied = true;
  s.leaving = false;
  s.id = id;
  s.name = name || "Player";
  s.bets = {};
  return true;
}

export function leave(g, idx) {
  const s = g.seats[idx];
  if (!s || !s.occupied) return;
  // If the shooter departs, the dice pass clockwise and their hot streak ends.
  // Otherwise a stale g.firePoints would pay OTHER players' fire bets on the next
  // seven-out (a chip mint). Compute the next shooter BEFORE emptying the seat so
  // nextShooter's indexOf still finds it. (Phase/point are intentionally left as-is
  // so other players' contract bets riding the current point aren't disrupted.)
  if (idx === g.shooter) {
    g.shooter = nextShooter(g, idx);
    g.firePoints = [];
  }
  g.seats[idx] = emptySeat(idx);
}

export const occupiedSeats = (g) => g.seats.filter((s) => s.occupied);
export const hasBets = (g) => g.seats.some((s) => s.occupied && Object.keys(s.bets).length);

// --- betting ----------------------------------------------------------------

/** Add `amount` to a bet. Returns {debit} or {error}. */
export function placeBet(g, idx, type, amount, availableChips) {
  const s = g.seats[idx];
  if (!s || !s.occupied) return { error: "no_seat" };
  if (!BETS[type]) return { error: "bad_bet" };
  amount = Math.floor(Number(amount));
  if (!Number.isFinite(amount) || amount <= 0) return { error: "bad_amount" };
  if (amount < Math.max(g.rules.minBet, minBetFor(type))) return { error: "below_min" };
  // line bets (pass/dontpass) can only be made on the come-out
  if ((type === "pass" || type === "dontpass") && g.phase !== PHASES.COMEOUT) return { error: "no_point_line" };
  // come/don't-come only once a point is ON (they ride to their own come-point)
  if ((type === "come" || type === "dontcome") && g.phase !== PHASES.POINT) return { error: "no_come_yet" };
  // the fire bet must be down before the shooter's first point (a fresh come-out)
  if (type === "fire") {
    if (g.phase !== PHASES.COMEOUT || g.firePoints.length > 0) return { error: "fire_late" };
    if ((s.bets.fire || 0) + amount > FIRE_MAX) return { error: "fire_max" };
  }
  if (amount > availableChips) return { error: "insufficient" };
  s.bets[type] = (s.bets[type] || 0) + amount;
  return { debit: amount };
}

/**
 * Is `type` a CONTRACT bet right now — one the house holds irrevocably until it
 * resolves (it can't be taken down, refunded on leave, or reclaimed via Bet-Last)?
 *   - pass / dontpass once a point is ON (a line contract);
 *   - come / dontcome and their traveled point boxes (come5, dontcome9, …);
 *   - the fire bet (rides the whole hand).
 * The single source of truth shared by removeBet, refundOnLeave and betLast so
 * none of them can hand a locked stake back to the player (a house-edge bypass).
 */
export function isContractBet(g, type) {
  if ((type === "pass" || type === "dontpass") && g.phase === PHASES.POINT) return true;
  return type === "come" || type === "dontcome" || /^(dont)?come\d+$/.test(type) || type === "fire";
}

/** Take a bet down (allowed for non-contract bets before a roll). Returns {credit}. */
export function removeBet(g, idx, type) {
  const s = g.seats[idx];
  if (!s || !s.occupied) return { error: "no_seat" };
  const amt = s.bets[type] || 0;
  if (!amt) return { error: "no_bet" };
  if (isContractBet(g, type)) return { error: "contract" };
  delete s.bets[type];
  return { credit: amt };
}

// --- the roll ---------------------------------------------------------------

function rollDice(g) {
  if (g._opts.forceDice && g._opts.forceDice.length) {
    const [d1, d2] = g._opts.forceDice.shift();
    return { d1, d2, seed: "fixed", commit: "fixed" };
  }
  const seed = newServerSeed();
  const rng = makeRng(seed, String(g.rollCount));
  const d1 = 1 + Math.floor(rng() * 6);
  const d2 = 1 + Math.floor(rng() * 6);
  return { d1, d2, seed, commit: sha(seed) };
}

/**
 * Roll the dice and resolve every seat's bets atomically. Returns
 * { roll, returns } where returns[seatIdx] is the chips to credit back. The
 * room applies those credits to each seat owner's bankroll.
 */
export function roll(g) {
  if (!hasBets(g)) return { error: "no_bets" };
  if (g.shooter < 0 || !g.seats[g.shooter] || !g.seats[g.shooter].occupied) g.shooter = firstOccupied(g);
  const { d1, d2, seed, commit } = rollDice(g);
  const total = d1 + d2;
  const hard = d1 === d2;
  g.rollCount++;
  g.lastRoll = { d1, d2, total, hard, seed, commit };

  const returns = {};
  const add = (idx, c) => (returns[idx] = (returns[idx] || 0) + c);

  for (const s of occupiedSeats(g)) {
    const wageredBefore = Object.values(s.bets).reduce((a, b) => a + b, 0);
    s.lastBets = { ...s.bets }; // snapshot for the "Bet Last" repeat (the bets going into this roll)
    // Resolve against a SNAPSHOT, then apply any come→come-point moves AFTER all
    // removals — so a come box landing on a number isn't clobbered by the delete
    // of a same-number come-point that won on this very roll.
    const moves = [];
    for (const [type, amount] of Object.entries({ ...s.bets })) {
      const res = resolveBet(g, type, amount, total, hard);
      if (res.credit) add(s.idx, res.credit);
      if (res.remove) delete s.bets[type];
      if (res.move) moves.push(res.move);
    }
    for (const m of moves) s.bets[m.to] = (s.bets[m.to] || 0) + m.amount;
    const wageredAfter = Object.values(s.bets).reduce((a, b) => a + b, 0);
    const credited = returns[s.idx] || 0;
    s.lastWin = credited; // chips credited back to this seat this roll
    // realized net THIS roll = credited − the stakes that LEFT the table (won-and-cleared
    // returned stakes + lost stakes) ⇒ +profit on a win, −stake on a loss, 0 on a ride.
    s.lastDelta = credited - (wageredBefore - wageredAfter);
    // streak only moves on a DECISION (a stake left the table, or a win paid)
    if (credited || wageredBefore !== wageredAfter) {
      if (s.lastDelta > 0) s.streak = s.streak > 0 ? s.streak + 1 : 1;
      else if (s.lastDelta < 0) s.streak = s.streak < 0 ? s.streak - 1 : -1;
      // a true push (net 0 with a decision) leaves the streak as-is
    }
  }

  // advance the come-out↔point machine AFTER resolving (line bets already used the old phase)
  advancePhase(g, total);
  for (const s of g.seats) s.confirmed = false; // fresh confirm round after each roll
  return { roll: g.lastRoll, returns };
}

/** Resolve one bet on this roll. Returns { credit, remove } (credit includes the
 *  returned stake for resolved bets; place/hard winners keep their stake on). */
function resolveBet(g, type, amount, total, hard) {
  // Traveled come-point bets (created dynamically — no BETS entry). They are
  // ALWAYS working: the number wins (1:1), a 7 loses, otherwise they ride.
  const comeM = /^come(\d+)$/.exec(type);
  if (comeM) {
    const n = Number(comeM[1]);
    if (total === n) return { credit: amount + profit(amount, 1, 1), remove: true };
    if (total === 7) return { credit: 0, remove: true };
    return { remove: false };
  }
  const dcM = /^dontcome(\d+)$/.exec(type);
  if (dcM) {
    const n = Number(dcM[1]);
    if (total === 7) return { credit: amount + profit(amount, 1, 1), remove: true };
    if (total === n) return { credit: 0, remove: true };
    return { remove: false };
  }

  const b = BETS[type];
  if (!b) return { remove: false };
  const onComeout = g.phase === PHASES.COMEOUT;

  if (type === "pass") {
    if (onComeout) {
      if (total === 7 || total === 11) return { credit: amount + profit(amount, 1, 1), remove: true };
      if (total === 2 || total === 3 || total === 12) return { credit: 0, remove: true };
      return { remove: false }; // point established → bet rides
    }
    if (total === g.point) return { credit: amount + profit(amount, 1, 1), remove: true };
    if (total === 7) return { credit: 0, remove: true };
    return { remove: false };
  }
  if (type === "dontpass") {
    if (onComeout) {
      if (total === 2 || total === 3) return { credit: amount + profit(amount, 1, 1), remove: true };
      if (total === 12) return { credit: amount, remove: true }; // bar-12 → push (stake back)
      if (total === 7 || total === 11) return { credit: 0, remove: true };
      return { remove: false };
    }
    if (total === 7) return { credit: amount + profit(amount, 1, 1), remove: true };
    if (total === g.point) return { credit: 0, remove: true };
    return { remove: false };
  }
  if (b.kind === "come") {
    // A come/don't-come bet runs its OWN come-out on the next roll, regardless of
    // the table phase. 7/11 (or 2/3 for the dark side) decide it; a point number
    // moves the stake to its come-point box. Hence on a seven-out the come box
    // (7) WINS while the table's pass line loses — the authentic behaviour.
    if (!b.dark) {
      if (total === 7 || total === 11) return { credit: amount + profit(amount, 1, 1), remove: true };
      if (total === 2 || total === 3 || total === 12) return { credit: 0, remove: true };
      return { remove: true, move: { to: `come${total}`, amount } }; // 4/5/6/8/9/10
    }
    if (total === 2 || total === 3) return { credit: amount + profit(amount, 1, 1), remove: true };
    if (total === 12) return { credit: amount, remove: true }; // bar-12 → push
    if (total === 7 || total === 11) return { credit: 0, remove: true };
    return { remove: true, move: { to: `dontcome${total}`, amount } };
  }
  if (b.kind === "oneroll") {
    if (type === "field") {
      if (total === 2) return { credit: amount + profit(amount, 2, 1), remove: true };
      if (total === 12) return { credit: amount + profit(amount, 3, 1), remove: true };
      if ([3, 4, 9, 10, 11].includes(total)) return { credit: amount + profit(amount, 1, 1), remove: true };
      return { credit: 0, remove: true };
    }
    if (type === "any7") return total === 7 ? { credit: amount + profit(amount, 4, 1), remove: true } : { credit: 0, remove: true };
    if (type === "anycraps") return [2, 3, 12].includes(total) ? { credit: amount + profit(amount, 7, 1), remove: true } : { credit: 0, remove: true };
    // single-number one-roll props: two / three / eleven / twelve
    if (b.n != null) return total === b.n ? { credit: amount + profit(amount, b.num, b.den), remove: true } : { credit: 0, remove: true };
  }
  if (b.kind === "ce") {
    // C & E: an even split on Any-Craps + Eleven, quoted on the TOTAL wager.
    if (total === 2 || total === 3 || total === 12) return { credit: amount + profit(amount, 3, 1), remove: true };
    if (total === 11) return { credit: amount + profit(amount, 7, 1), remove: true };
    return { credit: 0, remove: true };
  }
  if (b.kind === "horn") {
    // Horn: the stake rides on 2·3·11·12 split into 4 units. The winning number's
    // unit (amount/4) pays its prop odds + stake back; the other 3 units lose.
    // 2/12 → 30:1 (credit 31×unit) · 3/11 → 15:1 (credit 16×unit). One-roll.
    if (total === 2 || total === 12) return { credit: Math.floor((amount * 31) / 4), remove: true };
    if (total === 3 || total === 11) return { credit: amount * 4, remove: true }; // 16×(amount/4)
    return { credit: 0, remove: true };
  }
  if (b.kind === "big") {
    // Big 6 / Big 8: even money, wins on the number before a 7, stays working.
    // OFF on the come-out (rides, neither wins nor loses) — the Wizard-of-Odds default.
    if (onComeout) return { remove: false };
    if (total === 7) return { credit: 0, remove: true };
    if (total === b.n) return { credit: profit(amount, b.num, b.den), remove: false };
    return { remove: false };
  }
  if (b.kind === "fire") {
    // Resolves only on a seven-out (a 7 while a point is ON); rides otherwise.
    if (total === 7 && g.phase === PHASES.POINT) {
      const pay = FIRE_PAYS[g.firePoints.length] || 0;
      return pay > 0 ? { credit: amount + profit(amount, pay, 1), remove: true } : { credit: 0, remove: true };
    }
    return { remove: false };
  }
  if (b.kind === "place") {
    if (onComeout) return { remove: false }; // OFF on the come-out — rides, no win/no loss
    if (total === 7) return { credit: 0, remove: true }; // seven out kills place bets
    if (total === b.n) return { credit: profit(amount, b.num, b.den), remove: false }; // pays + stays
    return { remove: false };
  }
  if (b.kind === "hard") {
    if (onComeout) return { remove: false }; // OFF on the come-out (Wizard-of-Odds default)
    if (total === b.n && hard) return { credit: profit(amount, b.num, b.den), remove: false }; // pays + stays
    if (total === 7 || (total === b.n && !hard)) return { credit: 0, remove: true }; // 7 or easy-made → lose
    return { remove: false };
  }
  return { remove: false };
}

function advancePhase(g, total) {
  if (g.phase === PHASES.COMEOUT) {
    if (POINTS.includes(total)) {
      g.point = total;
      g.phase = PHASES.POINT;
    }
  } else if (total === 7) {
    g.point = 0;
    g.phase = PHASES.COMEOUT;
    g.firePoints = []; // seven-out → new shooter, hot streak resets
    g.shooter = nextShooter(g, g.shooter); // SEVEN OUT → dice pass clockwise
  } else if (total === g.point) {
    if (!g.firePoints.includes(g.point)) g.firePoints.push(g.point); // made a point (unique)
    g.point = 0;
    g.phase = PHASES.COMEOUT; // point made → the same shooter keeps the dice
  }
}

// --- view -------------------------------------------------------------------

export function view(g, viewerIdx = -1) {
  return {
    game: "craps",
    phase: g.phase,
    point: g.point,
    shooter: g.shooter,
    firePoints: g.firePoints.slice(), // unique points the shooter has made (Fire Bet progress)
    allConfirmed: allConfirmed(g),
    lastRoll: g.lastRoll ? { d1: g.lastRoll.d1, d2: g.lastRoll.d2, total: g.lastRoll.total, hard: g.lastRoll.hard, seed: g.lastRoll.seed, n: g.rollCount } : null,
    you: viewerIdx,
    minBet: g.rules.minBet,
    seats: g.seats.map((s) =>
      !s.occupied
        ? null
        : { idx: s.idx, id: s.id, name: s.name, bets: s.bets, lastWin: s.lastWin, lastDelta: s.lastDelta, streak: s.streak, lastBetTotal: Object.values(s.lastBets || {}).reduce((a, b) => a + b, 0), leaving: s.leaving, confirmed: s.confirmed }
    ),
  };
}

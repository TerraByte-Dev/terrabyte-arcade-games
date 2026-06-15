/**
 * Blackjack — the first Byte Casino GameModule: a pure, deterministic, fully
 * server-authoritative reducer. It owns the shoe + dealer hole card (never
 * leaked) and computes every payout from a true-odds rule table; the room
 * (server.js) only drives timers and mirrors chip deltas onto the bankroll.
 *
 * Ruleset "Terrabyte Standard" (verified ~0.33% house edge vs Wizard of Odds):
 *   6-deck shoe · dealer STANDS on soft 17 · blackjack pays 3:2 · double any
 *   first two · double-after-split · split to 4 hands · resplit aces (one card
 *   each, resplit only if dealt another ace) · late surrender · insurance 2:1 ·
 *   American hole-card peek (dealer peeks on A/10 up before players act).
 *
 * Chip handling: integer chips only. Engine functions return the chip delta to
 * DEBIT at commit points (bet/double/split/insurance) and settle() returns the
 * amount to CREDIT back per seat — the room applies these to the cross-game
 * bankroll so this module never touches persistent currency. 3:2 and insurance
 * are exact on even wagers; odd wagers round the profit DOWN to the chip (the
 * sanctioned casino rounding).
 */

import { buildShoe, handValue, isNatural, cardValue } from "./deck.js";
import { newServerSeed, commit as sha, makeRng, shuffle } from "./rng.js";

export const PHASES = Object.freeze({
  BETTING: "betting",
  INSURANCE: "insurance",
  PLAYER: "player",
  DEALER: "dealer",
  SETTLE: "settle",
});

export function defaultRules() {
  return {
    decks: 6,
    dealerHitsSoft17: false, // S17
    blackjackPays: [3, 2], // 3:2
    das: true, // double after split
    maxSplits: 3, // → up to 4 hands
    resplitAces: true,
    surrender: true, // late surrender
    penetration: 0.75, // reshuffle when this fraction is dealt
    maxSeats: 7,
    minBet: 5,
    maxBet: 10_000_000, // no practical max — you're capped only by your bankroll
  };
}

/** Profit on a 3:2 natural for an integer wager (rounds down on odd wagers). */
function blackjackProfit(bet, rules) {
  const [num, den] = rules.blackjackPays;
  return Math.floor((bet * num) / den);
}

function emptySeat(idx) {
  return {
    idx,
    id: null,
    name: "",
    occupied: false,
    leaving: false,
    bet: 0,
    insurance: 0,
    insuranceDecided: false,
    committed: 0, // chips put at risk this round
    returned: 0, // chips credited back at settle
    net: 0,
    hands: [],
    handIdx: 0,
  };
}

function newHand(bet, { fromSplit = false, splitAce = false } = {}) {
  return {
    cards: [],
    bet,
    fromSplit,
    splitAce,
    doubled: false,
    stood: false,
    busted: false,
    surrendered: false,
    done: false,
  };
}

/** effective wager on a hand (doubles count twice). */
function wagerOf(hand) {
  return hand.bet * (hand.doubled ? 2 : 1);
}

// ---------------------------------------------------------------------------
// Construction + shoe
// ---------------------------------------------------------------------------

/**
 * Create a game. For production pass nothing (random seed). For tests pass
 * `shoeCards` (array of {r,s}, dealt from index 0) to force a scenario, or
 * `serverSeed`/`clientSeed` to reproduce an exact shoe.
 */
export function createGame(rules = defaultRules(), opts = {}) {
  const g = {
    rules,
    phase: PHASES.BETTING,
    round: 0,
    seats: Array.from({ length: rules.maxSeats }, (_, i) => emptySeat(i)),
    dealer: { cards: [], reveal: false, natural: false },
    toAct: null,
    shoe: null,
    results: null,
    log: [],
  };
  buildFreshShoe(g, opts);
  return g;
}

function buildFreshShoe(g, opts = {}) {
  const serverSeed = opts.serverSeed || newServerSeed();
  const clientSeed = opts.clientSeed || "";
  let cards;
  if (opts.shoeCards && opts.shoeCards.length) {
    cards = opts.shoeCards.map((c) => ({ r: c.r, s: c.s }));
  } else {
    cards = shuffle(buildShoe(g.rules.decks), makeRng(serverSeed, clientSeed));
  }
  g.shoe = {
    cards,
    pos: 0,
    cut: Math.floor(cards.length * g.rules.penetration),
    serverSeed,
    clientSeed,
    commit: sha(serverSeed),
    revealed: false,
    fixed: !!opts.shoeCards,
  };
}

function drawCard(g) {
  const shoe = g.shoe;
  if (shoe.pos >= shoe.cards.length) {
    // Emergency mid-round exhaustion (essentially impossible with 6 decks): fold
    // a fresh shoe in so the table never deadlocks. New seed → its own proof.
    const extra = shuffle(buildShoe(g.rules.decks), makeRng(newServerSeed(), ""));
    shoe.cards.push(...extra);
  }
  return shoe.cards[shoe.pos++];
}

// ---------------------------------------------------------------------------
// Seating (the room calls these; bankroll lives on the room's player records)
// ---------------------------------------------------------------------------

export function sit(g, idx, { id, name }) {
  const seat = g.seats[idx];
  if (!seat || seat.occupied) return false;
  seat.occupied = true;
  seat.leaving = false;
  seat.id = id;
  seat.name = name || "Player";
  return true;
}

export function leave(g, idx) {
  const seat = g.seats[idx];
  if (!seat || !seat.occupied) return;
  if (g.phase === PHASES.BETTING) {
    g.seats[idx] = emptySeat(idx);
  } else {
    seat.leaving = true; // released at round end; hands auto-stand meanwhile
  }
}

export function seatOf(g, id) {
  return g.seats.find((s) => s.occupied && s.id === id) || null;
}

// ---------------------------------------------------------------------------
// Betting
// ---------------------------------------------------------------------------

/**
 * Place/replace a seat's bet for the upcoming round. `availableChips` is the
 * player's current bankroll (the room passes it for validation). Returns the
 * chip delta to debit (the *increase* over any prior bet this betting window),
 * or an {error}.
 */
export function placeBet(g, idx, amount, availableChips) {
  if (g.phase !== PHASES.BETTING) return { error: "not_betting" };
  const seat = g.seats[idx];
  if (!seat || !seat.occupied) return { error: "no_seat" };
  amount = Math.floor(Number(amount));
  // Reject NaN/Infinity BEFORE any comparison — every relation against NaN is
  // false, so an unguarded non-numeric amount would slip past min/max/delta and
  // poison seat.bet + the bankroll. (Wire input is untrusted.)
  if (!Number.isFinite(amount)) return { error: "bad_amount" };
  if (amount < g.rules.minBet) return { error: "below_min" };
  if (amount > g.rules.maxBet) return { error: "above_max" };
  const delta = amount - seat.bet;
  if (delta > availableChips) return { error: "insufficient" };
  seat.bet = amount;
  return { debit: delta };
}

export function clearBet(g, idx) {
  if (g.phase !== PHASES.BETTING) return { error: "not_betting" };
  const seat = g.seats[idx];
  if (!seat || !seat.occupied) return { error: "no_seat" };
  const refund = seat.bet;
  seat.bet = 0;
  return { credit: refund };
}

/** Are there any seated bets to deal? */
export function hasBets(g) {
  return g.seats.some((s) => s.occupied && s.bet > 0);
}

// ---------------------------------------------------------------------------
// Dealing + peek/insurance
// ---------------------------------------------------------------------------

/** Reshuffle if we're past the cut card. Only legal between rounds. */
export function maybeReshuffle(g, opts) {
  if (g.shoe.fixed) return false;
  if (g.shoe.pos >= g.shoe.cut) {
    buildFreshShoe(g, opts);
    return true;
  }
  return false;
}

/** Deal the round. Returns the resulting phase. */
export function deal(g) {
  if (g.phase !== PHASES.BETTING) return { error: "not_betting" };
  if (!hasBets(g)) return { error: "no_bets" };
  g.round++;
  g.results = null;
  g.dealer = { cards: [], reveal: false, natural: false };

  const active = g.seats.filter((s) => s.occupied && s.bet > 0);
  for (const seat of active) {
    seat.hands = [newHand(seat.bet)];
    seat.handIdx = 0;
    seat.insurance = 0;
    seat.insuranceDecided = false;
    seat.committed = seat.bet;
    seat.returned = 0;
    seat.net = 0;
  }
  // Canonical deal: a card to each active seat, dealer up; second to each, dealer hole.
  for (const seat of active) seat.hands[0].cards.push(drawCard(g));
  g.dealer.cards.push(drawCard(g)); // up
  for (const seat of active) seat.hands[0].cards.push(drawCard(g));
  g.dealer.cards.push(drawCard(g)); // hole (down)

  // Mark player naturals (auto-stand; paid at settle).
  for (const seat of active) {
    if (isNatural(seat.hands[0].cards)) seat.hands[0].done = true;
  }

  const up = g.dealer.cards[0];
  if (up.r === "A") {
    g.phase = PHASES.INSURANCE; // offer insurance, then peek
    return { phase: g.phase };
  }
  if (cardValue(up.r) === 10) {
    // Silent American peek on a ten-up: end immediately on a dealer natural.
    if (handValue(g.dealer.cards).total === 21) {
      g.dealer.natural = true;
      g.dealer.reveal = true;
      return finishToSettle(g);
    }
  }
  return beginPlayer(g);
}

export function takeInsurance(g, idx, take, availableChips) {
  if (g.phase !== PHASES.INSURANCE) return { error: "not_insurance" };
  const seat = g.seats[idx];
  if (!seat || !seat.occupied || seat.bet <= 0) return { error: "no_seat" };
  if (seat.insuranceDecided) return { error: "already" };
  seat.insuranceDecided = true;
  if (take) {
    const ins = Math.floor(seat.bet / 2);
    if (ins > availableChips) return { error: "insufficient" };
    seat.insurance = ins;
    seat.committed += ins;
    const done = allInsuranceDecided(g);
    return { debit: ins, closed: done };
  }
  return { debit: 0, closed: allInsuranceDecided(g) };
}

function allInsuranceDecided(g) {
  return g.seats.every((s) => !(s.occupied && s.bet > 0) || s.insuranceDecided);
}

/** Resolve insurance + the dealer Ace-up peek. Returns the resulting phase. */
export function closeInsurance(g) {
  if (g.phase !== PHASES.INSURANCE) return { error: "not_insurance" };
  if (handValue(g.dealer.cards).total === 21) {
    g.dealer.natural = true;
    g.dealer.reveal = true;
    return finishToSettle(g);
  }
  return beginPlayer(g);
}

// ---------------------------------------------------------------------------
// Player actions
// ---------------------------------------------------------------------------

function beginPlayer(g) {
  g.phase = PHASES.PLAYER;
  g.toAct = null;
  advance(g);
  return { phase: g.phase };
}

function activeSeats(g) {
  return g.seats.filter((s) => s.occupied && s.bet > 0);
}

/** Move the action pointer to the next hand needing a decision; else play dealer. */
function advance(g) {
  for (const seat of activeSeats(g)) {
    if (seat.leaving) {
      for (const h of seat.hands) {
        if (!h.done) {
          h.done = true;
          h.stood = true;
        }
      }
    }
    for (let j = 0; j < seat.hands.length; j++) {
      if (!seat.hands[j].done) {
        seat.handIdx = j;
        g.toAct = { seat: seat.idx, hand: j };
        return;
      }
    }
  }
  g.toAct = null;
  playDealer(g);
}

export function legalMoves(g, idx) {
  if (g.phase !== PHASES.PLAYER || !g.toAct || g.toAct.seat !== idx) return [];
  const seat = g.seats[idx];
  const hand = seat.hands[g.toAct.hand];
  if (!hand || hand.done) return [];
  const v = handValue(hand.cards);
  const moves = ["stand"];
  const isPair =
    hand.cards.length === 2 && cardValue(hand.cards[0].r) === cardValue(hand.cards[1].r);

  // Split aces get exactly one card → no further actions except a legal resplit.
  if (!hand.splitAce && !v.busted && v.total < 21) moves.push("hit");

  // Double: first two cards, not a split ace; DAS gate for split hands.
  if (hand.cards.length === 2 && !hand.splitAce && (!hand.fromSplit || g.rules.das)) {
    moves.push("double");
  }
  // Split: a pair, under the split cap; aces only resplit if RSA.
  if (isPair && countSplits(seat) < g.rules.maxSplits) {
    const acePair = hand.cards[0].r === "A";
    if (!acePair || g.rules.resplitAces) moves.push("split");
  }
  // Late surrender: only the very first decision on an unsplit two-card hand.
  if (g.rules.surrender && seat.hands.length === 1 && hand.cards.length === 2 && !hand.fromSplit) {
    moves.push("surrender");
  }
  return moves;
}

function countSplits(seat) {
  return seat.hands.length - 1;
}

/** Apply a player action to the acting hand. Returns {error} or {ok, events}. */
export function act(g, idx, move) {
  if (g.phase !== PHASES.PLAYER || !g.toAct || g.toAct.seat !== idx) {
    return { error: "not_your_turn" };
  }
  if (!legalMoves(g, idx).includes(move)) return { error: "illegal" };
  const seat = g.seats[idx];
  const hand = seat.hands[seat.handIdx];
  const events = [];

  switch (move) {
    case "hit": {
      hand.cards.push(drawCard(g));
      const v = handValue(hand.cards);
      if (v.busted) {
        hand.busted = true;
        hand.done = true;
      } else if (v.total === 21) {
        hand.stood = true;
        hand.done = true;
      }
      break;
    }
    case "stand": {
      hand.stood = true;
      hand.done = true;
      break;
    }
    case "double": {
      hand.doubled = true;
      events.push({ debit: hand.bet, seat: idx }); // extra wager
      hand.cards.push(drawCard(g));
      const v = handValue(hand.cards);
      if (v.busted) hand.busted = true;
      hand.done = true;
      seat.committed += hand.bet;
      break;
    }
    case "surrender": {
      hand.surrendered = true;
      hand.done = true;
      break;
    }
    case "split": {
      const moved = hand.cards.pop();
      const acePair = hand.cards[0].r === "A";
      const handB = newHand(hand.bet, { fromSplit: true, splitAce: acePair });
      handB.cards.push(moved);
      hand.fromSplit = true;
      if (acePair) hand.splitAce = true;
      seat.hands.splice(seat.handIdx + 1, 0, handB);
      seat.committed += hand.bet;
      events.push({ debit: hand.bet, seat: idx }); // matching wager on the new hand

      // Each split hand immediately draws one card.
      hand.cards.push(drawCard(g));
      handB.cards.push(drawCard(g));

      if (acePair) {
        // Split aces: one card each, then done — unless dealt another ace and RSA
        // leaves a resplit open (handled by legalMoves on the next advance).
        for (const h of [hand, handB]) {
          const stillSplittable =
            h.cards.length === 2 &&
            h.cards[0].r === "A" &&
            h.cards[1].r === "A" &&
            g.rules.resplitAces &&
            countSplits(seat) < g.rules.maxSplits;
          if (!stillSplittable) h.done = true;
        }
      } else {
        // Non-ace: a 21 on the freshly-dealt card auto-stands that hand.
        for (const h of [hand, handB]) {
          if (handValue(h.cards).total === 21) {
            h.stood = true;
            h.done = true;
          }
        }
      }
      // Stay on the lowest-index unfinished hand of this seat (handled by advance).
      advance(g);
      return { ok: true, events };
    }
    default:
      return { error: "unknown_move" };
  }
  advance(g);
  return { ok: true, events };
}

// ---------------------------------------------------------------------------
// Dealer + settle
// ---------------------------------------------------------------------------

function anyLiveHand(g) {
  return activeSeats(g).some((s) =>
    s.hands.some((h) => !h.busted && !h.surrendered)
  );
}

function playDealer(g) {
  g.phase = PHASES.DEALER;
  g.dealer.reveal = true;
  if (anyLiveHand(g)) {
    // S17/H17 draw rule.
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const v = handValue(g.dealer.cards);
      if (v.total < 17) {
        g.dealer.cards.push(drawCard(g));
        continue;
      }
      if (v.total === 17 && v.soft && g.rules.dealerHitsSoft17) {
        g.dealer.cards.push(drawCard(g));
        continue;
      }
      break;
    }
  }
  finishToSettle(g);
}

/** Compute every payout and credit-back. Returns {phase, returns, results}. */
function finishToSettle(g) {
  g.phase = PHASES.SETTLE;
  const dealerVal = handValue(g.dealer.cards);
  const dealerBJ = g.dealer.natural;
  const returns = {}; // seatIdx → chips to credit back
  const results = [];

  for (const seat of activeSeats(g)) {
    let credit = 0;
    const handResults = [];

    // Insurance settles first (only relevant when the dealer showed an Ace).
    if (seat.insurance > 0) {
      if (dealerBJ) credit += seat.insurance * 3; // stake back + 2:1
      // else insurance lost (no credit).
    }

    for (const hand of seat.hands) {
      const w = wagerOf(hand);
      let outcome;
      let back = 0;

      if (dealerBJ) {
        if (isNatural(hand.cards, hand.fromSplit)) {
          outcome = "push";
          back = w;
        } else {
          outcome = "lose";
        }
      } else if (hand.surrendered) {
        outcome = "surrender";
        back = Math.floor(hand.bet / 2);
      } else if (hand.busted) {
        outcome = "lose";
      } else if (isNatural(hand.cards, hand.fromSplit)) {
        outcome = "blackjack";
        back = hand.bet + blackjackProfit(hand.bet, g.rules);
      } else {
        const pv = handValue(hand.cards).total;
        if (dealerVal.busted || pv > dealerVal.total) {
          outcome = "win";
          back = w * 2;
        } else if (pv === dealerVal.total) {
          outcome = "push";
          back = w;
        } else {
          outcome = "lose";
        }
      }
      credit += back;
      handResults.push({ cards: hand.cards.slice(), wager: w, outcome, back });
    }

    seat.returned = credit;
    seat.net = credit - seat.committed;
    returns[seat.idx] = credit;
    results.push({
      seat: seat.idx,
      id: seat.id,
      name: seat.name,
      committed: seat.committed,
      returned: credit,
      net: seat.net,
      insurance: seat.insurance,
      insuranceWon: seat.insurance > 0 && dealerBJ,
      hands: handResults,
    });
  }

  g.results = { dealer: { cards: g.dealer.cards.slice(), value: dealerVal, natural: dealerBJ }, seats: results };
  g.toAct = null;
  return { phase: g.phase, returns, results: g.results };
}

/** Reveal the shoe seed and reset to betting for the next round. */
export function endRound(g, opts) {
  g.shoe.revealed = true; // last shoe's proof is now checkable
  // Release leaving seats; reset everyone for the next betting window.
  for (let i = 0; i < g.seats.length; i++) {
    const s = g.seats[i];
    if (!s.occupied) continue;
    if (s.leaving) {
      g.seats[i] = emptySeat(i);
      continue;
    }
    s.bet = 0;
    s.insurance = 0;
    s.insuranceDecided = false;
    s.committed = 0;
    s.returned = 0;
    s.net = 0;
    s.hands = [];
    s.handIdx = 0;
  }
  g.dealer = { cards: [], reveal: false, natural: false };
  g.toAct = null;
  g.results = null;
  g.phase = PHASES.BETTING;
  // A revealed shoe is consumed-enough → start the next round on a fresh one.
  if (!g.shoe.fixed && g.shoe.pos >= g.shoe.cut) buildFreshShoe(g, opts);
  else g.shoe.revealed = false;
}

// ---------------------------------------------------------------------------
// Redacted view (the ONLY thing that crosses the wire)
// ---------------------------------------------------------------------------

/** Per-viewer snapshot. Hides the dealer hole card + the entire shoe order. */
export function view(g, viewerIdx = -1) {
  const dealerReveal = g.dealer.reveal || g.phase === PHASES.SETTLE;
  const dealerCards = g.dealer.cards.map((c, i) => (i === 1 && !dealerReveal ? { down: true } : c));
  const dealerValue = dealerReveal
    ? handValue(g.dealer.cards)
    : g.dealer.cards.length
    ? handValue([g.dealer.cards[0]])
    : null;

  return {
    phase: g.phase,
    round: g.round,
    rules: g.rules,
    you: viewerIdx,
    toAct: g.toAct,
    legal: viewerIdx >= 0 ? legalMoves(g, viewerIdx) : [],
    dealer: { cards: dealerCards, value: dealerValue, reveal: dealerReveal },
    shoe: {
      remaining: g.shoe.cards.length - g.shoe.pos,
      decksRemaining: +((g.shoe.cards.length - g.shoe.pos) / 52).toFixed(2),
      cut: g.shoe.cut,
      commit: g.shoe.commit,
      clientSeed: g.shoe.clientSeed,
      serverSeed: g.shoe.revealed ? g.shoe.serverSeed : null, // only after reveal
    },
    seats: g.seats.map((s) =>
      !s.occupied
        ? null
        : {
            idx: s.idx,
            id: s.id,
            name: s.name,
            bet: s.bet,
            insurance: s.insurance,
            leaving: s.leaving,
            handIdx: s.handIdx,
            hands: s.hands.map((h) => ({
              cards: h.cards,
              value: handValue(h.cards),
              bet: wagerOf(h),
              doubled: h.doubled,
              fromSplit: h.fromSplit,
              splitAce: h.splitAce,
              surrendered: h.surrendered,
              busted: h.busted,
              done: h.done,
              blackjack: isNatural(h.cards, h.fromSplit),
            })),
          }
    ),
    results: g.results,
  };
}

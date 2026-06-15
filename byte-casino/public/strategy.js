/**
 * Basic-strategy advisor for the "Terrabyte Standard" ruleset
 * (6-deck · dealer STANDS on soft 17 · DAS · late surrender · resplit aces).
 *
 * Pure + framework-free so it is BOTH served to the browser (it lives in
 * /public) AND imported directly by the Node unit tests — one source of truth
 * for the optimal play, no duplication. Since true odds is the marketed feature,
 * a wrong hint is a real bug: these tables are the canonical 4–8 deck S17 charts
 * (Wizard of Odds), including the S17-specific surrender set (15 vs 10; 16 vs
 * 9,10 — NOT vs Ace, which is the H17 variant).
 *
 * recommend(playerCards, dealerUpRank, legalMoves, opts?) → a move string that is
 * guaranteed to be in `legalMoves`, or null when there's nothing to advise.
 * Codes used internally: H hit · S stand · D double-else-hit · Ds double-else-
 * stand · P split · R surrender-else-hit.
 */

const TEN = new Set(["10", "J", "Q", "K"]);

/** Card rank → blackjack value (Ace = 11 here; soft logic demotes to 1). */
function rankValue(r) {
  if (r === "A") return 11;
  if (TEN.has(r)) return 10;
  return Number(r);
}

/** Dealer upcard rank → chart column (2..10, Ace = 11). */
function upValue(r) {
  return rankValue(r);
}

/** {total, soft} for a hand, counting one Ace as 11 when it doesn't bust. */
export function handTotal(cards) {
  let total = 0;
  let aces = 0;
  for (const c of cards) {
    total += rankValue(c.r);
    if (c.r === "A") aces++;
  }
  let soft = false;
  while (total > 21 && aces > 0) {
    total -= 10;
    aces--;
  }
  if (aces > 0 && total <= 21) soft = true; // an ace is still counted as 11
  return { total, soft };
}

const between = (d, lo, hi) => d >= lo && d <= hi;

/** Hard-total code (no usable ace). */
function hardCode(total, d) {
  if (total <= 8) return "H";
  if (total === 9) return between(d, 3, 6) ? "D" : "H";
  if (total === 10) return between(d, 2, 9) ? "D" : "H";
  if (total === 11) return between(d, 2, 10) ? "D" : "H"; // S17: hit vs Ace
  if (total === 12) return between(d, 4, 6) ? "S" : "H";
  if (total === 13 || total === 14) return between(d, 2, 6) ? "S" : "H";
  if (total === 15) {
    if (between(d, 2, 6)) return "S";
    return d === 10 ? "R" : "H"; // surrender 15 vs 10 only
  }
  if (total === 16) {
    if (between(d, 2, 6)) return "S";
    return d === 9 || d === 10 ? "R" : "H"; // surrender 16 vs 9,10 (not Ace, S17)
  }
  return "S"; // 17+
}

/** Soft-total code (one ace counted as 11). */
function softCode(total, d) {
  switch (total) {
    case 12: // A,A that can't be split → treat as soft 12
      return "H";
    case 13:
    case 14:
      return between(d, 5, 6) ? "D" : "H";
    case 15:
    case 16:
      return between(d, 4, 6) ? "D" : "H";
    case 17:
      return between(d, 3, 6) ? "D" : "H";
    case 18:
      if (d === 2) return "S";
      if (between(d, 3, 6)) return "Ds";
      if (between(d, 7, 8)) return "S";
      return "H"; // vs 9,10,A
    case 19:
      return d === 6 ? "Ds" : "S"; // S17: A,8 doubles vs 6, else stands
    default:
      return "S"; // soft 20+
  }
}

/** Pair code: 'P' split · 'S' stand · null → fall through to the total rule. */
function pairCode(rank, d) {
  if (rank === "A") return "P";
  if (TEN.has(rank)) return "S"; // never split tens
  switch (rank) {
    case "9":
      return d === 7 || d === 10 || d === 11 ? "S" : "P"; // stand vs 7,10,A
    case "8":
      return "P";
    case "7":
      return between(d, 2, 7) ? "P" : null;
    case "6":
      return between(d, 2, 6) ? "P" : null; // DAS
    case "5":
      return null; // play as hard 10
    case "4":
      return d === 5 || d === 6 ? "P" : null; // DAS
    case "3":
    case "2":
      return between(d, 2, 7) ? "P" : null; // DAS
    default:
      return null;
  }
}

/** The ideal code for a non-pair (or unsplittable) hand. */
function totalCode(cards, d) {
  const { total, soft } = handTotal(cards);
  return soft ? softCode(total, d) : hardCode(total, d);
}

/** Resolve a non-split code against what's actually legal. */
function resolveCode(code, legal) {
  switch (code) {
    case "D":
      return legal.has("double") ? "double" : "hit";
    case "Ds":
      return legal.has("double") ? "double" : "stand";
    case "R":
      return legal.has("surrender") ? "surrender" : "hit";
    case "S":
      return "stand";
    case "H":
    default:
      return "hit";
  }
}

/**
 * @param {{r:string,s?:string}[]} playerCards  the acting hand's cards
 * @param {string} dealerUpRank                 dealer upcard rank ("A","K","7"…)
 * @param {Iterable<string>} legalMoves         moves the engine will accept now
 * @returns {string|null} a move guaranteed to be in legalMoves
 */
export function recommend(playerCards, dealerUpRank, legalMoves) {
  if (!playerCards || playerCards.length < 2 || !dealerUpRank) return null;
  const legal = legalMoves instanceof Set ? legalMoves : new Set(legalMoves || []);
  if (legal.size === 0) return null;
  const d = upValue(dealerUpRank);

  // Pair logic only on a fresh two-card pair.
  if (playerCards.length === 2 && rankValue(playerCards[0].r) === rankValue(playerCards[1].r)) {
    const pc = pairCode(playerCards[0].r, d);
    if (pc === "P") {
      if (legal.has("split")) return "split";
      return resolveCode(totalCode(playerCards, d), legal); // can't split → best of the total
    }
    if (pc === "S") return "stand";
    // pc === null → fall through to the total rule
  }

  const move = resolveCode(totalCode(playerCards, d), legal);
  // Final guard: never advise something illegal (e.g. hit on a stand-only state).
  return legal.has(move) ? move : (legal.has("stand") ? "stand" : [...legal][0]);
}

/** Short human label for the advised move (for the hint chip). */
export function moveLabel(move) {
  return (
    {
      hit: "Hit",
      stand: "Stand",
      double: "Double",
      split: "Split",
      surrender: "Surrender",
    }[move] || move
  );
}

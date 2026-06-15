/**
 * Card + shoe primitives shared by the card games (Blackjack first; UNO/Poker
 * reuse the multi-deck shoe + value helpers later).
 *
 * A card is a plain { r, s } object: r ∈ RANKS, s ∈ SUITS. Kept as data (not a
 * class) so it serializes straight onto the wire and into test fixtures.
 */

export const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
export const SUITS = ["S", "H", "D", "C"]; // spades, hearts, diamonds, clubs

/** Blackjack value of a rank. Aces are 11 here; handValue() demotes them as needed. */
export function cardValue(rank) {
  if (rank === "A") return 11;
  if (rank === "10" || rank === "J" || rank === "Q" || rank === "K") return 10;
  return Number(rank);
}

/** A fresh `decks`-deck shoe in canonical order (caller shuffles). */
export function buildShoe(decks) {
  const cards = [];
  for (let d = 0; d < decks; d++) {
    for (const s of SUITS) {
      for (const r of RANKS) cards.push({ r, s });
    }
  }
  return cards;
}

/**
 * Best blackjack value of a hand: total, whether it is "soft" (an ace still
 * counted as 11), and whether it busts. e.g. A-6 → {17, soft:true}; A-6-10 →
 * {17, soft:false}; A-A → {12, soft:true}.
 */
export function handValue(cards) {
  let total = 0;
  let aces = 0;
  for (const c of cards) {
    total += cardValue(c.r);
    if (c.r === "A") aces++;
  }
  let acesAs11 = aces;
  while (total > 21 && acesAs11 > 0) {
    total -= 10;
    acesAs11--;
  }
  return { total, soft: acesAs11 > 0, busted: total > 21 };
}

/** A natural blackjack: exactly two cards totalling 21 (split hands pass fromSplit=true → not a natural). */
export function isNatural(cards, fromSplit = false) {
  return !fromSplit && cards.length === 2 && handValue(cards).total === 21;
}

/** Short code for a card, e.g. {r:"10",s:"H"} → "10H". Handy for fixtures/logs. */
export function cardCode(c) {
  return `${c.r}${c.s}`;
}

/** Parse "10H" / "AS" back into a card (used by deterministic test fixtures). */
export function parseCard(code) {
  const s = code.slice(-1);
  const r = code.slice(0, -1);
  return { r, s };
}

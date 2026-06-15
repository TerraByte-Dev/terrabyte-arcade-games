/**
 * Uno — a pure, deterministic, server-authoritative reducer (the second Byte
 * Casino GameModule). Strict Mattel-ish rules: 108-card deck, turn pointer +
 * direction, all action cards, Wild + Wild-Draw-Four with legality, an UNO-call
 * window, hidden hands. Each round is a CYCLES wager: every seated player antes
 * into a pot at the deal and the player who empties their hand takes it.
 *
 * The room (uno-table.js) drives seating, timers, the pot/bankroll, and the
 * per-viewer broadcast; this module owns only the rules + the redacted view.
 */

import { newServerSeed, commit as sha, makeRng, shuffle } from "./rng.js";

export const PHASES = Object.freeze({ LOBBY: "lobby", PLAYING: "playing", ROUND_OVER: "roundover" });
export const COLORS = ["R", "Y", "G", "B"];
const ACTIONS = ["skip", "reverse", "draw2"];

export function defaultRules() {
  return { maxSeats: 6, ante: 100, unoPenalty: 2, turnMs: 30_000 };
}

const card = (color, value) => ({ color, value });

/** The 108-card Uno deck. */
export function buildDeck() {
  const d = [];
  for (const c of COLORS) {
    d.push(card(c, "0"));
    for (let n = 1; n <= 9; n++) d.push(card(c, String(n)), card(c, String(n)));
    for (const a of ACTIONS) d.push(card(c, a), card(c, a));
  }
  for (let i = 0; i < 4; i++) d.push(card("W", "wild"), card("W", "wild4"));
  return d;
}

/** Point value of a card (for end-of-round scoring / display). */
export function cardPoints(c) {
  if (c.color === "W") return 50;
  if (ACTIONS.includes(c.value)) return 20;
  return Number(c.value);
}

function emptySeat(idx) {
  return { idx, id: null, name: "", occupied: false, leaving: false, hand: [], saidUno: false, antePaid: 0 };
}

export function createGame(rules = defaultRules(), opts = {}) {
  return {
    rules,
    phase: PHASES.LOBBY,
    seats: Array.from({ length: rules.maxSeats }, (_, i) => emptySeat(i)),
    deck: [],
    discard: [],
    current: -1,
    direction: 1,
    activeColor: null,
    pot: 0,
    winner: null,
    toDraw: 0, // pending draw-stack: draw2/wild4 accumulate here; the next player stacks a same-type draw card or TAKES the stack
    drawType: null, // "draw2" | "wild4" — which card type may be stacked onto the pending draw (null = none pending)
    drewThisTurn: false,
    drewIndex: -1, // after drawing on your turn you may ONLY play the drawn card (Mattel)
    // The live "UNO!" race: opens when a player plays down to exactly 1 card. The
    // placer must press UNO once to be safe; any OTHER player pressing twice first
    // catches them → they draw the penalty. null when no one is racing.
    unoRace: null, // { seat, catch: { seatIdx: presses } }
    shoe: null, // provably-fair seed record
    _opts: opts, // test hook: opts.deck forces the draw order
    log: [],
  };
}

// --- seating (the room calls these) ----------------------------------------

export function sit(g, idx, { id, name }) {
  if (g.phase === PHASES.PLAYING) return false; // join between rounds (spectate meanwhile)
  const s = g.seats[idx];
  if (!s || s.occupied) return false;
  s.occupied = true;
  s.leaving = false;
  s.id = id;
  s.name = name || "Player";
  s.hand = [];
  return true;
}

export function leave(g, idx) {
  const s = g.seats[idx];
  if (!s || !s.occupied) return;
  if (g.phase === PHASES.PLAYING) s.leaving = true; // finished out at round end
  else g.seats[idx] = emptySeat(idx);
}

export const occupiedSeats = (g) => g.seats.filter((s) => s.occupied);

// --- dealing ----------------------------------------------------------------

function freshShoe(g) {
  const serverSeed = g._opts.serverSeed || newServerSeed();
  let cards;
  if (g._opts.deck && g._opts.deck.length) cards = g._opts.deck.map((c) => ({ ...c }));
  else cards = shuffle(buildDeck(), makeRng(serverSeed, ""));
  g.shoe = { serverSeed, commit: sha(serverSeed), revealed: false, fixed: !!g._opts.deck, reshuffles: 0 };
  return cards;
}

/** Start a round: ante every seated player, deal 7 each, flip the start card. */
export function startRound(g) {
  const players = occupiedSeats(g);
  if (players.length < 2) return { error: "need_players" };
  g.deck = freshShoe(g);
  g.discard = [];
  g.pot = 0;
  g.winner = null;
  g.toDraw = 0;
  g.drawType = null;
  g.drewThisTurn = false;
  g.drewIndex = -1;
  g.unoRace = null;
  for (const s of players) {
    s.hand = [];
    s.saidUno = false;
    s.leaving = false;
  }
  for (let n = 0; n < 7; n++) for (const s of players) s.hand.push(g.deck.pop());
  // flip the start card — reflip wilds until a coloured card (current printed rule)
  let start = g.deck.pop();
  while (start.color === "W") {
    g.deck.unshift(start);
    start = g.deck.pop();
  }
  g.discard.push(start);
  g.activeColor = start.color;
  g.phase = PHASES.PLAYING;
  // first player is the dealer's left (seat after the lowest occupied); apply the
  // start card's action to them (skip/reverse/draw2 act on the opener).
  g.direction = 1;
  g.current = players[0].idx;
  applyStartAction(g, start);
  return { ok: true };
}

function applyStartAction(g, start) {
  if (start.value === "reverse") {
    g.direction = -1;
    if (liveSeats(g).length === 2) advance(g, 1); // 2-player reverse-as-start = skip (matches in-play)
  } else if (start.value === "skip") advance(g, 1);
  else if (start.value === "draw2") {
    // open a draw-2 stack the opener must answer (stack another draw2 or take 2) —
    // consistent with the in-play stacking rule; the opener keeps the turn.
    g.toDraw = 2;
    g.drawType = "draw2";
  }
}

// --- turn helpers -----------------------------------------------------------

function nextIdx(g, from, step = 1) {
  const order = liveSeats(g);
  if (!order.length) return -1;
  const pos = order.indexOf(from);
  if (pos >= 0) {
    const i = (((pos + step * g.direction) % order.length) + order.length) % order.length;
    return order[i];
  }
  // `from` has departed (no longer in liveSeats): walk the FULL seat ring from `from`
  // in the current direction to the first live seat = the step-1 successor, then take
  // the remaining steps. (The old `base = 0` fallback silently skipped real players.)
  const n = g.seats.length;
  let i = from;
  do {
    i = (((i + g.direction) % n) + n) % n;
  } while ((!g.seats[i] || !g.seats[i].occupied || g.seats[i].leaving) && i !== from);
  const p = order.indexOf(i);
  if (p < 0) return order[0];
  const j = (((p + (step - 1) * g.direction) % order.length) + order.length) % order.length;
  return order[j];
}

/** seats still in the round (occupied, not departed). */
function liveSeats(g) {
  return g.seats.filter((s) => s.occupied && !s.leaving).map((s) => s.idx);
}

function advance(g, step = 1) {
  g.current = nextIdx(g, g.current, step);
  g.drewThisTurn = false;
  g.drewIndex = -1;
}

/** Close the UNO race if its placer no longer holds exactly 1 card (e.g. a draw2/
 *  wild4 bumped them up, or they drew). The race only lives while someone's at UNO. */
function reconcileUno(g) {
  if (g.unoRace && (!g.seats[g.unoRace.seat] || g.seats[g.unoRace.seat].hand.length !== 1)) g.unoRace = null;
}

const topCard = (g) => g.discard[g.discard.length - 1];

/** Can this card be played on the current discard/active colour? */
export function playable(g, c) {
  const top = topCard(g);
  if (!top) return false;
  // A pending draw-stack restricts you to stacking a SAME-TYPE draw card (colour-agnostic);
  // everything else is illegal until you stack or take the stack (see draw()).
  if (g.toDraw > 0) return c.value === g.drawType;
  if (c.color === "W") {
    if (c.value === "wild4") return true; // legality (no matching colour) is checked at play()
    return true;
  }
  return c.color === g.activeColor || c.value === top.value;
}

export function legalPlays(g, idx) {
  const s = g.seats[idx];
  if (g.phase !== PHASES.PLAYING || g.current !== idx || !s) return [];
  // after drawing, the ONLY playable card is the one you drew (else you pass)
  if (g.drewThisTurn && g.drewIndex >= 0) {
    return playable(g, s.hand[g.drewIndex]) ? [g.drewIndex] : [];
  }
  return s.hand.map((c, i) => (playable(g, c) ? i : -1)).filter((i) => i >= 0);
}

function drawCards(g, idx, n) {
  const s = g.seats[idx];
  for (let k = 0; k < n; k++) {
    if (!g.deck.length) reshuffleFromDiscard(g);
    if (!g.deck.length) break;
    s.hand.push(g.deck.pop());
  }
  s.saidUno = false;
}

function reshuffleFromDiscard(g) {
  if (g.discard.length <= 1) return;
  const top = g.discard.pop();
  const recycled = g.discard.map((c) => (c.color === "W" ? card("W", c.value) : c)); // wilds lose their chosen colour
  // derive from the SAME committed serverSeed (distinct suffix) so the post-reveal
  // audit can replay each reshuffle deterministically (provably fair, not a private seed)
  if (g.shoe) g.shoe.reshuffles = (g.shoe.reshuffles || 0) + 1;
  const seed = g.shoe ? g.shoe.serverSeed : newServerSeed();
  g.deck = shuffle(recycled, makeRng(seed, `reshuffle:${g.shoe ? g.shoe.reshuffles : 0}`));
  g.discard = [top];
}

// --- moves ------------------------------------------------------------------

/**
 * Play a card. `chosenColor` is required for wilds. Returns {ok, events} or
 * {error}. Enforces Wild-Draw-Four legality (only if you have no card of the
 * active colour). On reaching 1 card you must have called UNO or you're flagged.
 */
export function play(g, idx, handIndex, chosenColor) {
  if (g.phase !== PHASES.PLAYING) return { error: "not_playing" };
  if (g.current !== idx) return { error: "not_your_turn" };
  const s = g.seats[idx];
  const c = s && s.hand[handIndex];
  if (!c) return { error: "no_card" };
  if (!playable(g, c)) return { error: "illegal" };
  // after you elect to draw, you may play ONLY that drawn card (else pass) — Mattel
  if (g.drewThisTurn && handIndex !== g.drewIndex) return { error: "must_play_drawn" };
  if (c.color === "W" && !COLORS.includes(chosenColor)) return { error: "pick_color" };
  if (c.value === "wild4" && g.toDraw === 0) {
    // the no-matching-colour rule only gates STARTING a wild4; stacking one onto a
    // pending wild4 stack is always allowed (color match is irrelevant to a stack).
    const hasColor = s.hand.some((h, i) => i !== handIndex && h.color === g.activeColor);
    if (hasColor) return { error: "wild4_illegal" }; // must have no matching colour
  }

  s.hand.splice(handIndex, 1);
  g.discard.push(c);
  g.activeColor = c.color === "W" ? chosenColor : c.color;
  const events = [];

  // Down to exactly 1 card → open the live UNO race. The placer must press UNO once
  // to be safe; any OTHER player who double-presses first catches them (they draw the
  // penalty in callUno). No silent auto-penalty anymore — it's a button race.
  if (s.hand.length === 1) {
    s.saidUno = false;
    g.unoRace = { seat: idx, catch: {} };
    events.push({ type: "uno_open", seat: idx });
  } else {
    s.saidUno = false;
    if (g.unoRace && g.unoRace.seat === idx) g.unoRace = null;
  }

  // win?
  if (s.hand.length === 0) {
    g.unoRace = null;
    g.toDraw = 0; // a last-card draw2/wild4 wins here (before the stack accrues) — don't leave a stale stack in the ROUND_OVER snapshot
    g.drawType = null;
    g.winner = idx;
    g.phase = PHASES.ROUND_OVER;
    events.push({ type: "win", seat: idx });
    return { ok: true, events };
  }

  // action effects on the NEXT player
  let step = 1;
  switch (c.value) {
    case "reverse":
      g.direction *= -1;
      if (liveSeats(g).length === 2) step = 2; // 2-player reverse acts as skip
      break;
    case "skip":
      step = 2;
      break;
    case "draw2": {
      // STACKABLE: don't draw or skip — accumulate the penalty and pass it to the next
      // player, who stacks another draw2 or takes the whole stack (see draw()).
      g.toDraw += 2;
      g.drawType = "draw2";
      events.push({ type: "stack", seat: idx, value: "draw2", toDraw: g.toDraw });
      step = 1;
      break;
    }
    case "wild4": {
      g.toDraw += 4;
      g.drawType = "wild4";
      events.push({ type: "stack", seat: idx, value: "wild4", toDraw: g.toDraw });
      step = 1;
      break;
    }
    default:
      break;
  }
  advance(g, step);
  reconcileUno(g); // a draw2/wild4 may have bumped the racing placer off 1 card
  return { ok: true, events };
}

/**
 * Draw on your turn. Two cases:
 *  - A draw-stack is pending (g.toDraw > 0): drawing TAKES the whole stack — you draw
 *    g.toDraw cards and your turn ends (you couldn't or chose not to stack a draw card).
 *  - No stack pending: you draw ONE card. House rule (feedback #13): if that card is
 *    playable you MUST play it (only it is legal now — no Pass button); if it's
 *    unplayable your turn passes automatically. There is no manual pass.
 */
export function draw(g, idx) {
  if (g.phase !== PHASES.PLAYING) return { error: "not_playing" };
  if (g.current !== idx) return { error: "not_your_turn" };
  if (g.toDraw > 0) {
    const n = g.toDraw;
    drawCards(g, idx, n); // take the accumulated stack
    g.toDraw = 0;
    g.drawType = null;
    reconcileUno(g);
    advance(g, 1); // taking the stack consumes your turn
    return { ok: true, took: n };
  }
  if (g.drewThisTurn) return { error: "already_drew" };
  drawCards(g, idx, 1);
  const drawnIndex = g.seats[idx].hand.length - 1; // the just-drawn card
  reconcileUno(g); // if the drawer was the racing placer, they're off 1 card now
  const drawn = g.seats[idx].hand[drawnIndex];
  if (playable(g, drawn)) {
    // FORCED PLAY: only the drawn card is legal and it MUST be played — no pass.
    g.drewThisTurn = true;
    g.drewIndex = drawnIndex;
    return { ok: true, canPlay: true };
  }
  // unplayable → the turn passes automatically (no Pass button)
  advance(g, 1);
  return { ok: true, canPlay: false };
}

/**
 * Advance the turn after a draw. NOT a player intent anymore (the Pass button was
 * removed per feedback #13) — kept ONLY for the room's turn-timeout resolution, which
 * draws then force-advances a player who walked away mid forced-play.
 */
export function pass(g, idx) {
  if (g.phase !== PHASES.PLAYING) return { error: "not_playing" };
  if (g.current !== idx) return { error: "not_your_turn" };
  if (!g.drewThisTurn) return { error: "must_draw_first" };
  advance(g, 1);
  return { ok: true };
}

/**
 * Press the "UNO!" button. It's a live race that opens when a player plays down to
 * exactly 1 card (g.unoRace):
 *  - the PLACER pressing once → they're safe (saidUno).
 *  - any OTHER player pressing TWICE (before the placer's one press) → the placer is
 *    caught and draws the penalty (2). First to their threshold wins.
 * Pressing with no race open is a harmless no-op.
 */
export function callUno(g, idx) {
  const s = g.seats[idx];
  if (!s || !s.occupied) return { error: "no_seat" };
  const race = g.unoRace;
  if (!race) return { ok: true, noop: true }; // nobody's at UNO — harmless press
  if (idx === race.seat) {
    s.saidUno = true; // the placer called their own UNO → safe
    g.unoRace = null;
    return { ok: true, called: true, seat: idx };
  }
  // a catcher presses on the placer; TWO presses catch them
  race.catch[idx] = (race.catch[idx] || 0) + 1;
  if (race.catch[idx] >= 2) {
    const victim = race.seat;
    drawCards(g, victim, g.rules.unoPenalty); // the placer draws 2 (drawCards clears saidUno)
    g.unoRace = null;
    return { ok: true, caught: true, victim, by: idx, n: g.rules.unoPenalty };
  }
  return { ok: true, catching: true, by: idx, presses: race.catch[idx] };
}

/** Reset to the lobby after a round (the room releases leaving seats first). */
export function endRound(g) {
  g.shoe && (g.shoe.revealed = true);
  for (const s of g.seats) {
    if (!s.occupied) continue;
    s.hand = [];
    s.saidUno = false;
  }
  g.discard = [];
  g.deck = [];
  g.current = -1;
  g.winner = null;
  g.unoRace = null;
  g.toDraw = 0;
  g.drawType = null;
  g.drewThisTurn = false;
  g.drewIndex = -1;
  g.phase = PHASES.LOBBY;
}

// --- redacted view (the ONLY thing that crosses the wire) ------------------

/** Per-viewer snapshot — you see your own hand; everyone else only a count. */
export function view(g, viewerIdx = -1) {
  const top = topCard(g);
  return {
    game: "uno",
    phase: g.phase,
    current: g.current,
    direction: g.direction,
    activeColor: g.activeColor,
    pot: g.pot,
    winner: g.winner,
    toDraw: g.toDraw, // pending draw-stack count (0 = none)
    drawType: g.drawType, // "draw2" | "wild4" | null — which card stacks onto the pending draw
    drewThisTurn: g.drewThisTurn, // true → you drew a playable card and MUST play it (no pass)
    you: viewerIdx,
    // the live UNO race (who's at 1 card, and how far each catcher has pressed) so
    // the client can show "CALL UNO!" to the placer and "CATCH!" to everyone else
    unoRace: g.unoRace ? { seat: g.unoRace.seat, catch: { ...g.unoRace.catch } } : null,
    legal: viewerIdx >= 0 ? legalPlays(g, viewerIdx) : [],
    canDraw: viewerIdx >= 0 && g.current === viewerIdx && g.phase === PHASES.PLAYING && !g.drewThisTurn,
    top: top || null,
    deckCount: g.deck.length,
    ante: g.rules.ante,
    seats: g.seats.map((s) =>
      !s.occupied
        ? null
        : {
            idx: s.idx,
            id: s.id,
            name: s.name,
            count: s.hand.length,
            saidUno: s.saidUno,
            leaving: s.leaving,
            // only the viewer's own hand is sent
            hand: s.idx === viewerIdx ? s.hand : undefined,
          }
    ),
  };
}

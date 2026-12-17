# Byte Casino

A cozy tabletop/casino collection for the **Terrabyte Arcade**, built around
**true casino odds** so it doubles as a free, no-real-money strategy table for
the friend group.
**Slice 1: Blackjack** — multi-seat, server-authoritative, with a
persistent CYCLES bankroll. It also proves the generic **Table Engine** seam
(lobby → seats → turn/phase machine → provably-fair shoe → reconnect →
bankroll). Craps, Uno, Chess and Billiards tables now plug into that seam
(`lib/*-table.js`), with a Sudoku side game under **Free money**. The rest of
this README covers Blackjack.

## Play

Open the game from the arcade hub. You're auto-seated at the table.

- **Bet:** click chips **5 / 25 / 100 / 500** (or keys **1–4**), **Clear** / **C**, **Deal** / **⏎**
- **Act:** **H**it · **S**tand · **D**ouble · **P** split · **R** surrender
- **Insurance:** **Y** / **N** (the table tells you to skip it — it's a ~7.5% sucker bet)
- **Esc** opens the Wii HOME overlay (Pattern A — the game doesn't bind Esc)

### Ruleset "Terrabyte Standard" (house edge ≈ 0.33% with basic strategy)

6-deck shoe · dealer **stands on soft 17** · **blackjack pays 3:2** · double any
first two · double-after-split · split to 4 hands · resplit aces (one card each)
· late surrender · insurance 2:1 · American hole-card peek · ~75% penetration.
3:2 and insurance are exact on even wagers; odd wagers round the profit **down**
to the chip (sanctioned casino rounding).

## Architecture

```
lib/rng.js        provably-fair RNG: commit-reveal serverSeed + HMAC shuffle
lib/deck.js       cards, multi-deck shoe, hand value (soft/hard)
lib/blackjack.js  pure, deterministic, server-authoritative rules reducer
lib/table.js      the room: seats↔players, bankroll, timers, reconnect, broadcast
server.js         node:http static + GET /presence + WS /ws; trusted identity
public/           DOM-chrome + canvas-felt client; arcade-api persistence
test/             node:test — rules, payouts, Monte-Carlo edge, RNG
scripts/          verify-slice.mjs (wire-level E2E), playtest.py (screenshots)
```

- **Hidden info** (dealer hole card + shoe order) is hidden in **one place**,
  `blackjack.view(state, viewer)` — the only thing that crosses the wire.
- **Provably fair:** the server commits `sha256(serverSeed)` before each shoe and
  reveals the seed when it's retired; anyone can recompute the shoe.
- **Bankroll** is server-authoritative within a session; it persists across
  sessions via the arcade-api `/api/character` client-mediated store (localStorage
  fallback in standalone dev). Identity for the shared bankroll comes from the
  trusted Cloudflare Access email header, not the client's claim.

## Develop

```bash
npm install
npm start        # http://localhost:3000  (/__arcade/home.js 404s locally — expected)
npm test         # unit tests (rules + payouts + RNG + Monte-Carlo edge)
npm run verify   # end-to-end over the real WebSocket (the Phase-1 gate)
```

(On Windows, use `npm.cmd` in PowerShell.) The arcade contract + the `verify` CLI live in
the public starter kit: https://github.com/TerraByte-Dev/TerraByte-Arcade-Blueprints

## Credits

Built for the Terrabyte Arcade. Odds verified against **Wizard of Odds**.
Reuses patterns proven by **four-ponq** (node-ws session layer) and the
**Gauntlet** game (arcade-api persistence, server-authoritative economy).

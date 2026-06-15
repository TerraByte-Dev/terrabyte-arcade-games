# AGENTS.md — Byte Casino (a Terrabyte Arcade worked example)

> **For AI coding agents (Codex, Claude Code) and curious humans.** This repo is a
> **complete, runnable worked example** of a game built for the **Terrabyte Arcade** —
> a friends-only, Wii-style web arcade. Clone it, read it, copy the patterns into your
> own game. It's **reference code**, not a maintained product.

## What this game is

A cozy **casino / tabletop collection** built on *true casino odds* (no real money) for
1–7 players. This slice ships **server-authoritative multi-seat Blackjack** plus the
generic **Table Engine** seam it proves: lobby → seats → turn/phase machine →
provably-fair shoe → reconnect → bankroll. See [`lib/`](./lib/) and [`server.js`](./server.js).

**Stack:** a single **Node server** (`server.js`) that serves the static client *and*
the WebSocket on one port; **in-memory state** (the bankroll lives server-side, not on disk).

## How it integrates with the arcade (the parts worth copying)

- **One container, port 3000, bound `0.0.0.0`** (see the [`Dockerfile`](./Dockerfile)).
  No published host ports; **in-memory state only** (no DB, no disk saves).
- **WebSockets** connect to `` `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws` `` —
  never a hardcoded host/IP. See [`public/app.js`](./public/app.js).
- **Wii HOME overlay** — `index.html` loads `<script src="/__arcade/home.js" defer></script>`.
  It 404s in local dev (the game boots fine without it; every `window.__arcadeHome?.…`
  call is guarded with `?.`). The game **pauses** on the `arcade:home-open` window event
  and **resumes** on `arcade:home-close`, and **never binds `Esc`** — the overlay owns it
  (use `M` for the in-game menu).
- **Live roster** — push the seated players to the overlay's P1–P4 strip via
  `window.__arcadeHome?.setPlayers?.(…)`.
- **Achievements** — unlock via `window.__arcadeHome?.unlockAchievement?.(id)`.
- **Manifest** — [`terrabyte-arcade.json`](./terrabyte-arcade.json) declares the id,
  subdomain, players, tags, and accent.

## Run it locally

```bash
npm install
npm start          # node server.js → http://localhost:3000
npm test           # node --test (the Table Engine unit tests)
```

## Learn the arcade contract

The rules every arcade game follows, plus the overlay / multiplayer / session-layer /
persistence blueprints, live in the **public starter kit**:

**https://github.com/TerraByte-Dev/TerraByte-Arcade-Blueprints**

Building your own game? **Start from that kit — don't fork this repo.** This one is here
to show you *one finished shape*; the kit is the scaffold and the canonical contract.

## Note for agents

This is published reference code. There is **no live server, deploy step, or secret**
in here — don't try to deploy it, SSH anywhere, or touch infrastructure. Your job, if any,
is to read and learn from the code.

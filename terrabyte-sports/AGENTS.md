# AGENTS.md — Terrabyte Sports (a Terrabyte Arcade worked example)

> **For AI coding agents (Codex, Claude Code) and curious humans.** This repo is a
> **complete, runnable worked example** of a game built for the **Terrabyte Arcade** —
> a friends-only, Wii-style web arcade. Clone it, read it, copy the patterns into your
> own game. It's **reference code**, not a maintained product.

## What this game is

A cozy, Wii-Sports-style **sports collection** (Baseball deep, Tennis too) for 1–2
players: a head-to-head **pitcher-vs-batter** duel where *the mouse is your bat*. Plays
online 1v1 or solo vs a fair CPU. All sound is **synthesized in-repo** (no samples).

**Stack:** a **Phaser 3** + Vite client + an authoritative **Node WebSocket server**,
with the universal arcade **session layer** (spectate → "jump in" → ready-up countdown).
See [`src/`](./src/), [`server/`](./server/), and [`shared/`](./shared/).

## How it integrates with the arcade (the parts worth copying)

- **One container, port 3000, bound `0.0.0.0`** (see the [`Dockerfile`](./Dockerfile)).
  No published host ports; **in-memory state only** (no DB, no disk saves).
- **WebSockets** connect to `` `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws` `` —
  never a hardcoded host/IP. See [`src/net/`](./src/net/).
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
npm run build      # generates audio, bundles the client (dist/) + compiles the server
npm start          # serves the client AND the /ws socket on http://localhost:3000
# dev (client hot-reload): npm run dev
# tests: npm test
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

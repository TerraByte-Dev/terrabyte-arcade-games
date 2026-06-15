# AGENTS.md — Necrobyte Rivals (a Terrabyte Arcade worked example)

> **For AI coding agents (Codex, Claude Code) and curious humans.** This repo is a
> **complete, runnable worked example** of a game built for the **Terrabyte Arcade** —
> a friends-only, Wii-style web arcade. Clone it, read it, copy the patterns into your
> own game. It's **reference code**, not a maintained product.

## What this game is

A 1v1 head-to-head **tower defense** (Bloons TD Battles mold): hold your own lane
against an escalating tide of undead while spending the *same wallet* to raid your
rival's lane with attack-troops. Last lane standing wins. 2–4 players.

**Stack:** a TypeScript **Vite** client + an **authoritative Node WebSocket server**.
The simulation is a pure, headless module (`src/sim/`, no DOM/renderer) so the same
code runs in the browser and on the server — see [`src/sim/`](./src/sim/),
[`server/`](./server/), and the shared protocol in [`shared/`](./shared/).

## How it integrates with the arcade (the parts worth copying)

- **One container, port 3000, bound `0.0.0.0`** (see the [`Dockerfile`](./Dockerfile)).
  No published host ports; **in-memory state only** (no DB, no disk saves).
- **WebSockets** connect to `` `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws` `` —
  never a hardcoded host/IP. See [`src/net/client.ts`](./src/net/client.ts).
- **Wii HOME overlay** — `index.html` loads `<script src="/__arcade/home.js" defer></script>`.
  It 404s in local dev (the game boots fine without it; every `window.__arcadeHome?.…`
  call is guarded with `?.`). The game **pauses** on the `arcade:home-open` window event
  and **resumes** on `arcade:home-close`, and **never binds `Esc`** — the overlay owns it
  (use `M` for the in-game menu).
- **Live roster** — pushes the seated players to the overlay's P1–P4 strip via
  `window.__arcadeHome?.setPlayers?.(…)`.
- **Achievements** — unlock via `window.__arcadeHome?.unlockAchievement?.(id)`.
- **Manifest** — [`terrabyte-arcade.json`](./terrabyte-arcade.json) declares the id,
  subdomain, players, tags, and accent.

## Run it locally

```bash
npm install
npm run build      # bundles the client (dist/) + compiles the server (dist-server/)
npm start          # serves the client AND the /ws socket on http://localhost:3000
# dev (client hot-reload): npm run dev
# headless sim smoke: npm run smoke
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

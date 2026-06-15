# AGENTS.md — Gauntlet of the Mad Byte (a Terrabyte Arcade worked example)

> **For AI coding agents (Codex, Claude Code) and curious humans.** This repo is a
> **complete, runnable worked example** of a game built for the **Terrabyte Arcade** —
> a friends-only, Wii-style web arcade. Clone it, read it, copy the patterns into your
> own game. It's **reference code**, not a maintained product.

## What this game is

A modernized **Realm of the Mad God** for 1–8 friends: a co-op **free-roam danmaku
roguelike**. Spawn in the Nexus, walk into the corrupted Realm, fight glitch-minions, get
jumped by event gods and dungeon rifts, level + loot, then bank your best gear in the
**Vault** before the next run. Perma-death wipes the life; the vault and glory ledger persist.

**Stack:** the `node-ws` shape — a TypeScript **Vite** client + an authoritative **Node
WebSocket server**, with a headless **sim** (`src/sim/`) backed by **determinism +
golden-replay + a large smoke-test suite** (`npm run check`). See [`server/`](./server/),
[`src/`](./src/), and [`shared/`](./shared/).

## How it integrates with the arcade (the parts worth copying)

- **One container, port 3000, bound `0.0.0.0`** (see the [`Dockerfile`](./Dockerfile)).
  No published host ports; **in-memory state only** (no DB, no disk saves — the Vault /
  ledger are server-side in memory).
- **WebSockets** connect to `` `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws` `` —
  never a hardcoded host/IP. See [`src/net/`](./src/net/).
- **Wii HOME overlay** — `index.html` loads `<script src="/__arcade/home.js" defer></script>`.
  It 404s in local dev (the game boots fine without it; every `window.__arcadeHome?.…`
  call is guarded with `?.`). The game **pauses** on the `arcade:home-open` window event
  and **resumes** on `arcade:home-close`, and **never binds `Esc`** — the overlay owns it
  (use `M` for the in-game menu).
- **Achievements** — unlock via `window.__arcadeHome?.unlockAchievement?.(id)`.
- **Manifest** — [`terrabyte-arcade.json`](./terrabyte-arcade.json) declares the id,
  subdomain, players, tags, and accent.

## Run it locally

```bash
npm install
npm run build      # bundles the client (dist/) + compiles the server (dist-server/)
npm start          # serves the client AND the /ws socket on http://localhost:3000
# dev (client hot-reload): npm run dev
# determinism + golden-replay + the full sim smoke suite: npm run check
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

# Terrabyte Arcade — Games

Five complete, runnable **worked examples** of browser games built for the
**Terrabyte Arcade**: a friends-only, Wii-style web arcade where a handful of friends
play small multiplayer games together. Each game is server-authoritative, ships as a
single Docker container, and integrates the arcade's HOME overlay / roster / achievements.

These are published so friends (and their AI coding agents) can **clone them, read them,
and copy the patterns** into their own games. They're **reference code** — there's no
live server, deploy step, or secret in here.

> 🏗️ Building your own game? **Start from the starter kit, not by forking this repo:**
> **[TerraByte-Arcade-Blueprints](https://github.com/TerraByte-Dev/TerraByte-Arcade-Blueprints)** —
> the scaffold, the canonical contract, and the overlay / multiplayer / session-layer /
> persistence blueprints. This repo shows you *finished shapes*; the kit is the starting line.

## The games

| Game | What it is | Players | Stack |
|---|---|---|---|
| [**necrobyte-rivals**](./necrobyte-rivals) | 1v1 head-to-head tower defense (Bloons TD Battles mold) — defend your lane, spend the same wallet to raid your rival's | 2–4 | TS Vite client + authoritative Node WS server; pure headless sim |
| [**terrabyte-sports**](./terrabyte-sports) | Wii-Sports-style baseball (+tennis) — the mouse is your bat; pitcher-vs-batter duel, online or vs CPU | 1–2 | Phaser 3 + Node WS, fully synthesized audio, session layer |
| [**platform-byte-racing**](./platform-byte-racing) | Platform Racing 2-style charged-jump foot-racing on community tracks, with a level editor | 1–4 | `node-ws`; pure movement sim + determinism / golden-replay harness |
| [**byte-casino**](./byte-casino) | Casino/tabletop collection on *true odds* — Blackjack, Craps, Uno, Chess and Billiards tables on one generic Table Engine, plus a Sudoku side game | 1–7 | Single Node server (`server.js`) serving client + WebSocket |
| [**gauntlet-of-the-mad-byte**](./gauntlet-of-the-mad-byte) | Realm of the Mad God-style co-op free-roam danmaku roguelike — Nexus → Realm → dungeons, perma-death, persistent Vault | 1–8 | `node-ws`; headless sim + determinism + a large smoke-test suite |

## Run any of them locally

Each folder is a self-contained project. The typical flow (see each game's `README.md`
for specifics — `byte-casino` is a plain `node server.js`):

```bash
cd <game>
npm install
npm run build      # where there's a build step (client → dist/, server → dist-server/)
npm start          # serves the game (and its /ws socket) on http://localhost:3000
```

The Wii HOME overlay (`/__arcade/home.js`) only exists on the live arcade, so it **404s
locally — that's expected**; every game boots fine without it.

## What makes these "arcade-compatible"

The short version (full contract in the [blueprints kit](https://github.com/TerraByte-Dev/TerraByte-Arcade-Blueprints)):

- One Docker container serving HTTP on **port 3000**, bound to **`0.0.0.0`**; no published host ports.
- **In-memory state only** — no database, no disk saves.
- WebSockets use `` `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws` `` — never a hardcoded host/IP.
- `index.html` loads the **HOME overlay** (`<script src="/__arcade/home.js" defer>`), pauses on
  `arcade:home-open` / resumes on `arcade:home-close`, and **never binds `Esc`** (the overlay owns it; `M` is the in-game menu).
- A `terrabyte-arcade.json` manifest declares the id, subdomain, players, tags, and accent.

## Notes

- **Art:** each game's `art/` folder holds the sprite-generation specs (`SPRITE-SPEC.md`,
  `ITEM-LIST.md`) and generated `sprites/`. Missing sprites fall back to procedural placeholders.
- **License:** none — published as reference for the Terrabyte friend group.

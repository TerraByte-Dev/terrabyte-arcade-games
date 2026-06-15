# Necrobyte Rivals

**A 1v1 head-to-head tower defense for the Terrabyte Arcade** — in the Bloons TD
Battles mold. Hold your own lane against an endless, escalating tide of undead
beasts while spending the *same wallet* to raid your rival's lane with attack-
troops. Last lane standing wins.



## Play it locally

Networked play needs the Node server (it serves the client **and** the `/ws`
socket on one port):

```bash
npm install
npm run build      # bundles the client (dist/) + compiles the server (dist-server/)
npm start          # serves http+ws on 0.0.0.0:3000
```

Open **http://localhost:3000** in two browser windows/tabs (or two machines on
the LAN). Both click **READY** → you play each other. Alone? Click READY and the
empty side is filled by a warm-up **bot**.

For pure UI iteration, `npm run dev` runs Vite on its own — but multiplayer needs
the built server (the client derives its socket from `location`, so it only finds
a `/ws` when the Node server is the one serving the page).

## Controls (mouse-first)

| Do this | Action |
|---|---|
| Click a tower in the **palette** → click a glowing **node** on YOUR lane | Build (right-click cancels) |
| Click a **placed tower** | Select → upgrade its 3 paths, set target mode, or sell |
| Click a **SEND** button | Raid your rival's lane with that tower's attack-troop |
| **READY** (or Enter) | Start the match · **REMATCH** (or R) after a win |
| Keys **1-9** | Quick-select a palette tower · **X**/Backspace cancels |
| **Esc** | Opens the Wii HOME overlay (Pattern A) — pauses the match for both players |

Towers follow the **BTD6 "4-2-0" crosspath rule**: 3 paths × 4 tiers, invest in at
most 2, only one path past tier 2; each tower's third (utility) path caps at tier 2.

## Scripts

```bash
npm test     # compile the sim + run the headless unit/integration suite (node:test)
npm run smoke   # run a full bot-vs-bot match headless + a determinism check
npm run build   # production build (client bundle + compiled server)
```

## Architecture (the four-ponq / gauntlet pattern)

Server-authoritative; the **pure sim** is the keystone and runs identically headless
(tests) and on the server.

```
shared/protocol.ts     wire protocol — single source of truth, imported by both ends
src/sim/               PURE simulation (DOM-free; compiles under the server's no-DOM lib)
  types · constants · math · rng
  content/   towers · creeps · sends · maps · waves · index   ← all game data lives here
  economy.ts           4-2-0 crosspath legality, costs, eco
  targeting.ts         target selection (camo/flying/range/mode)
  engine.ts            createMatch + command appliers + stepMatch (the authoritative step)
server/
  index.ts             http static serving + /ws upgrade + /presence
  room.ts              one match: slots↔sides, tick loop, per-client snapshots, idle-stop
  bot.ts               warm-up AI for empty sides
src/net/client.ts      command sender + snapshot interpolation (~100ms behind)
src/render/            shapes (category tokens) · game (lanes + HUD + hit-testing)
src/main.ts            bootstrap, input, HOME-overlay pause, render loop
```

**Data-driven content.** Adding a tower, creep, send, or map is one object in
`src/sim/content/*` — the engine, renderer, and palette pick it up automatically.

**Contract compliance.** Serves on port 3000, binds `0.0.0.0`, in-memory state
only, no published ports, `/__arcade/home.js` overlay tag, pause on
`arcade:home-open`. It passes the arcade contract `verify` check (see the
[blueprints kit](https://github.com/TerraByte-Dev/TerraByte-Arcade-Blueprints)).

## What's in this build

- **12 towers across all 5 categories**, each with full 3-path/4-tier trees + a Basic
  attack-troop: Marksmen (Average Joe, Renegade, Droid), Siege (Cannoneer, Bombardier),
  Arcane (Mage, Cryomancer, Pyromancer), Shadow (Shinobi, Plague Doctor), Support
  (Crusader, Monk).
- The persistent **eco economy** (decay + soft cap), bounties, lives, win/lose.
- The **send system** (Basic troops, tied to your owned towers) — sabotage (detection
  jam), splitters, camo flyers, regen runners, armored bodies.
- The full **undead bestiary + deterministic wave ladder** with mini-boss (Marrowhulk)
  and behemoth (Bonewyrm) cadence; damage types, armor, camo/detection, anti-air, status
  effects (slow/freeze/burn/poison/curse/mark), splash, pierce, support auras.
- **2 geometric maps** (Serpentine, Crossbones), 1v1, bot-fill, HOME-overlay pause.

What's next: Sacrifice sends, 2v2, the remaining 8 towers, and balance tuning — all
data/config on top of the engine that already exists.

## Credits

Built for the Terrabyte Arcade. Stack & netcode patterns adapted from `four-ponq`
and `gauntlet-of-the-mad-byte`. Geometric placeholder art (colored category tokens)
stands in until real sprites land in `art/`.

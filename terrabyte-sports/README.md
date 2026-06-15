# Terrabyte Sports — Baseball

A cozy, Wii-Sports-style **Baseball** game for the Terrabyte Arcade. One container that grows one sport
at a time; v1 ships Baseball deep. It's a head-to-head **pitcher-vs-batter** duel where **the mouse is
your bat** — arm the swing (hold LMB), *flick* at the contact instant, and on contact the defending
player actively **fields** the ball: the race between glove and ball decides an out, a single, or a
home run. Plays online 1v1, or solo vs a fair CPU. Cozy, fully **synthesized** sound (no voice-over).

Working title id: `terrabyte-sports` · subdomain `terrabyte-sports.terrabyte.vip`.


## Play

| Action | Mouse (primary) | Keyboard Timing Mode (toggle: `T`) |
|---|---|---|
| **Pitch** (windup) | Move to aim over the zone · `1/2/3` pick fastball/curve/change · **hold LMB + flick** to throw | Arrow keys aim · `Space` on the pitch ring |
| **Bat** (pitch incoming) | **Hold LMB, flick to swing** — flick *speed* = power, *direction* = aim/launch, *curl* = spray, and **timing beats power** | `Space` on the timing ring · `A/D` aim · `Up/Down` power tier · `Shift` spray |
| **Take a pitch** | (don't swing) or `X` | `X` |
| **Field** (ball in play) | Steer the mouse toward the ball's ground-shadow | Steer with the mouse |
| **Pause / arcade menu** | The floating **house** button (Esc is owned by the arcade overlay — Pattern A) | same |

PERFECT timing (±50 ms) center-cuts a screamer; EARLY pulls, LATE pushes — predictably, so you learn to
aim into the gaps. A pop-up the fielder can camp under is an out; a deep liner drops for extra bases; a
ball over the fence is a home run. 3 strikes / 4 balls; default 3 innings; walk-offs and extra innings.

## Develop

```bash
npm install
npm run gen:audio   # bake the cozy WAVs into public/audio/ (also runs as part of build)
npm run dev         # Vite dev server (client only; /__arcade/home.js 404s locally — expected)
npm run build       # gen-audio → tsc + vite build (dist/) → compile server (dist-server/)
npm start           # serve the built game on 0.0.0.0:3000 (open two tabs to play online)
npm test            # vitest — 48 pure-sim unit tests (rules, feel, fielding, determinism)
npm run test:e2e    # build + Playwright 2-client online match (needs `npx playwright install chromium`)
```

Arcade-compatibility rules + the `verify` CLI live in the public starter kit:
[TerraByte-Arcade-Blueprints](https://github.com/TerraByte-Dev/TerraByte-Arcade-Blueprints).

## Architecture

- **`src/sim/`** — the pure, DOM-free, deterministic simulation (the make-or-break feel lives here):
  `math.ts` (flick analysis, seeded RNG), `pitch.ts`, `physics.ts` (batted-ball flight), `swing.ts`
  (the timing judge), `fielding.ts` (time-to-ball → outs/bases/runs), `game.ts` (the authoritative
  state machine), `bot.ts` (fair AI = reaction latency + Gaussian error cone, never stat inflation).
  The same code runs on the server AND on the client for offline play.
- **`server/`** — `index.ts` (http static + `/presence` + `ws` on `0.0.0.0:3000`) and `room.ts` (the
  session FSM: lobby→countdown→playing→matchOver, ready flags, spectator = slot −1, FIFO join queue
  seated at the next half-inning). Forks four-ponq's proven session layer.
- **`src/net/`** — `source.ts` (the `GameSource` interface the renderer talks to), `client.ts`
  (`NetClient`, online), `local.ts` (`LocalGame`, offline vs CPU). One renderer, two sources.
- **`src/`** — `main.ts` (the Phaser scene: channel menu, 2.5D field, flick input, HUD, juice, arcade
  overlay), `field.ts` (the 2.5D "tabletop tilt" projection), `input.ts` (the flick gesture controller),
  `audio.ts` (the audio bus, forked from four-ponq), `audio` assets baked by `tools/gen-audio.mjs`.
- **`shared/protocol.ts`** — the single wire-protocol source of truth (client + server).

Proven multiplayer constants (from four-ponq): 60 Hz sim / 30 Hz snapshots / interpolate-friendly,
in-memory only. Baseball's netcode is event-driven (deterministic pitch + batted-ball; only the brief
fielding window streams a position) so latency is hidden by design — easy on the 2-core host.

## Credits

Vibe-coded for the Terrabyte Arcade. All audio is synthesized in-repo (`tools/gen-audio.mjs`, hand-
rolled DSP → WAV — no runtime audio deps, no third-party samples). Built on the open-source Phaser 3
engine. Session/audio patterns adapted from `four-ponq`.

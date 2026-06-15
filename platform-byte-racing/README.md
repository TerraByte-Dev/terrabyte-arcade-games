# Platform Byte Racing

A faithful **Platform Racing 2** for the Terrabyte friend group — fast, tight,
charged-super-jump foot-racing on community-built tracks — fused with **Exit
Path's** FLOW momentum and lethal trap-gauntlets as a track category in the same
game. HTML5, so it outlives Flash.

- **Design source of truth:** [`DESIGN.md`](./DESIGN.md) · research:
  [`RESEARCH.md`](./RESEARCH.md).
- **Live:** https://platform-byte-racing.terrabyte.vip (behind the arcade Google
  sign-in).

## Stack

`node-ws` shape (the four-ponq / gauntlet skeleton): a TypeScript Vite client
(`dist/`) served by a DOM-free, compiled-to-CommonJS Node server (`dist-server/`)
that also handles the authoritative WebSocket at `/ws`. Binds `0.0.0.0:3000`.
The movement **sim is a pure, headless module** (`src/sim/`, arriving in STEP 1)
imported by *both* the server and the client, so ghosts/replays are byte-exact.

## Commands (use `npm.cmd` in PowerShell)

```powershell
npm.cmd install
npm.cmd run dev      # vite dev client (boots fine without /__arcade/home.js — it 404s in dev)
npm.cmd run build    # client (dist/) + compiled server (dist-server/)
npm.cmd start        # run the built server on 0.0.0.0:3000
npm.cmd run check    # headless build + smoke (no browser, no socket); seed of the golden-replay harness
```

## Status

**STEP 0 — deploy pipeline proven (this scaffold).** Minimal but real: the full
node-ws build deploys and serves a digital-glitch-neon boot splash with Pattern A
pause (freeze on `arcade:home-open`, resume on `arcade:home-close`) and a live
`/ws` racer-count readout — so the browser → Cloudflare → Caddy → container path
is verified end-to-end before any game logic. STEP 1 (the pure-sim movement core
+ golden-replay harness + dev client) builds on this.

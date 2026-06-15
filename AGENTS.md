# AGENTS.md — Terrabyte Arcade Games (a worked-example collection)

> **For AI coding agents (Codex, Claude Code) and curious humans.** This repo is a
> **read-only collection of five complete, runnable worked examples** of games built for
> the **Terrabyte Arcade** — a friends-only, Wii-style web arcade. It's reference code to
> learn from, not a maintained product.

## Layout

Each game lives in its own top-level folder and is a self-contained project with its **own
`AGENTS.md`** (the per-game details: stack, how it integrates the overlay/roster/achievements,
how to run it):

- [`necrobyte-rivals/`](./necrobyte-rivals) — 1v1 tower defense (TS Vite + Node WS)
- [`terrabyte-sports/`](./terrabyte-sports) — Wii-Sports baseball/tennis (Phaser 3 + Node WS)
- [`platform-byte-racing/`](./platform-byte-racing) — Platform-Racing-2-style racer (node-ws)
- [`byte-casino/`](./byte-casino) — casino/tabletop on true odds (Node `server.js` + ws)
- [`gauntlet-of-the-mad-byte/`](./gauntlet-of-the-mad-byte) — co-op danmaku roguelike (node-ws)

Open the folder of the game you care about and read its `AGENTS.md` first.

## If you're helping build a NEW game

**Don't fork this repo.** Start from the public starter kit, which has the scaffold, the
canonical contract, and the blueprints:

**https://github.com/TerraByte-Dev/TerraByte-Arcade-Blueprints**

Use these games as references for *one finished shape each* — netcode, the session layer,
the HOME overlay, art pipelines — but build your game in the kit.

## Hard rule for agents

This is published reference code. There is **no live server, deploy step, or secret** in
here. **Do not** try to deploy anything, SSH anywhere, edit DNS/Cloudflare, or touch any
infrastructure — there's nothing to touch, and it's the arcade owner's job. Read and learn.

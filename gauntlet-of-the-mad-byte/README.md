# Gauntlet of the Mad Byte

A modernized **Realm of the Mad God** for 1–8 friends, built for the **Terrabyte
Arcade** as a co-op **free-roam danmaku roguelike**. Spawn in the Nexus, walk into
the corrupted Realm of the Mad Byte, fight scattered glitch-minions, get jumped by
event **gods** and dungeon **rifts**, level + loot, then bank your best gear in the
**Vault** before the next run. Perma-death wipes the life — but the vault and your
glory ledger persist.


> **Status: playable free-roam build.** The loop runs end-to-end: **Nexus** (realm
> portal · functional Vault · account ledger · gossip leaderboard) → **Realm**
> (5 distinct enemy behaviors + a director firing surges / data-storms / **boss**
> events / dungeon **rifts**) → **Dungeons** (instanced: a roster + a boss at the
> core) → perma-death back to the Nexus (vault survives). Bosses `CHKDSK.EXE` +
> `K3RN3L P4N1C` run the pattern-VM danmaku with the Oryx-3 combo→stagger rhythm.
> Shooting, XP + gear, soulbound loot, the vault, and the localStorage+gossip board
> are all in. One class (Wizard) — **no new class until the boss pool hits five**
> (spec). Desktop only. UI scales with DPR + viewport.

## Controls (RotMG keybinds, where they count)

| Input | Action |
|---|---|
| **WASD** / arrows | Move (screen-relative — rotates with the camera) |
| **Mouse** | Aim |
| **LMB** | **Toggle** autofire toward the cursor |
| **Space / RMB** | Wizard **Spell** (mana) |
| **Q / E** | Rotate the camera |
| **O / P** | Zoom out / in |
| **R** | Return to the Nexus |
| Walk into a **portal** | Realm portal (Nexus) · rift "⌖ THE BREACH" (Realm) · exit (Dungeon) |
| **Click** an inventory slot | Equip / take loot; at the **Vault** prop, deposit/withdraw gear |
| Floating **HOME** button | Wii HOME overlay (pause) — **Pattern A, Esc is never bound** |
| **1 / 2 / 3** | Dev scenes: Game · 400-bullet stress test · Pattern-VM demo |

## The loop

**Nexus** (safe hub: realm portal · **Vault** · account ledger · glory leaderboard)
→ walk the portal → **Realm** (a 3600×2600 free-roam world; a director keeps a
player-scaled population alive and every ~30–50s fires an **event**: a bit-rot
**surge**, a **data storm** of turrets, a realm **god** boss, or a dungeon **rift**)
→ fight the five enemy archetypes (swarm / kite / orbit / turret / charger), grab
soulbound floor bags, level up → optionally walk a **rift** into an **instanced
dungeon** (a roster + a boss at the core; clear it, loot, walk the exit) → **R** back
to the Nexus and **bank your best gear in the Vault** (it survives death) → repeat.

**Bosses** run HP-threshold phases; each phase is a named **combo** of pattern
primitives, and completing it opens a ~5s **stagger** window at full damage (≈35%
outside it) over an unclearable ambient drip. **Perma-death** drops you to a fresh
L1 in the Nexus — the vault and your glory ledger persist.

## Run it locally

```powershell
npm.cmd install
npm.cmd run dev        # vite dev server
# or the production path the container runs:
npm.cmd run build      # client → dist/, server → dist-server/
npm.cmd start          # serves dist/ + /ws on 0.0.0.0:3000
```

`/__arcade/home.js` 404s in local dev (only the hub serves it) — overlay calls
are guarded, so the game boots fine standalone.

### Tests

```powershell
npm.cmd run check                  # determinism + golden-replay + the 3 sim smokes (no server)
# the sim smokes individually (each boots the authoritative Room in-process):
node scripts/smoke-combat.mjs      # fire→enemyHit→kill→XP · all 5 behaviors · boss damage-gate
node scripts/smoke-dungeon.mjs     # rift→enter→per-zone isolation→boss loot→exit→teardown
node scripts/smoke-vault.mjs       # vaultSync→deposit→perma-death survival→withdraw→gating
```

## Architecture — and the deliberate deviations from BP/04

Built on the four-ponq netcode skeleton: **60 Hz sim / 30 Hz snapshots / ~100 ms
interpolation / idle-stop loop**, one authoritative `Room` per container. Pure sim
modules (`src/sim/*`) run identically on the Node server and in the browser; the
server tsconfig is **DOM-free**, so it doubles as proof the sim is headless.

This game makes **two deliberate authority deviations from BP/04** for the 2-core
CPU budget. They are intentional and load-bearing — **do not "fix" them**:

1. **The server never instantiates danmaku bullets.** Each enemy/boss attack is
   ONE broadcast `{t:"pattern", type, shotId, params, origin, seed, tick, dmg}`,
   and *both* the server and every client unfold the 200–400 live bullets from the
   **same shared module** (`src/sim/patterns.ts`) — seeded RNG, integer ticks,
   identical float-op order ⇒ identical positions on every screen. The server
   *does* register each `shotId`'s damage so `{t:"selfHit"}` is validated against
   its own table. Determinism is insured by the **golden-replay test** (the spec's
   boss-#2 gate): `scripts/golden-replay.mjs`.
2. **Hits are trust-the-client, server-validated.** Player shots broadcast as
   `{t:"playerFire"}` so everyone sees them; the firing client detects hits and
   reports `{t:"enemyHit"}` / `{t:"selfHit"}`. The server applies authoritative
   damage from *its own* tables, clamps fire rate, and ignores stale shotIds. Fine
   among four allow-listed friends, and it keeps per-bullet collision off the
   server's hot path.

More spec guardrails baked in (**also do not "fix"**):

- **Enemy/boss bullets never exceed run speed** — enforced *structurally* in
  `patterns.ts`. Player shots are intentionally faster (RotMG). Intensify danmaku
  with density + geometry, never speed.
- **Leaderboard AND Vault = localStorage + gossip + RAM**, best-effort by design.
  Account state, the shared board, and your **vault** live client-side; on connect
  the client gossips them, the server holds the authoritative copy in RAM (rebuilding
  vault item stats from `ITEM_DEFS` by `key`), validates moves, and echoes them back
  to persist. The vault is **account-scoped**, so it outlives a life. **Never add a
  volume/DB** — the vault is the leaderboard pattern extended to items, on purpose.
- **Dungeons are in-memory zones.** `SimState.zones` is a dynamic
  `Map<ZoneId, ZoneState>` (`nexus`/`realm` permanent, `dungeon:<n>` ephemeral). Per-zone
  snapshots are unchanged — you only ever receive your own zone's entities; instances
  are torn down when empty. No disk, consistent with "state in memory only."
- **No bots, ever** (min 1 human, max 8).

### Ghost-on-HOME

Pattern A. On `arcade:home-open` — and on `visibilitychange` to hidden — the
client releases keys, mutes, **keeps rendering**, and asks the server to ghost it.
After a 1.5 s grace the character is untargetable / zero-DPS, so the boss never
punishes the table for one doorbell. HOME-close / tab-visible un-ghosts.

## Layout

```
shared/protocol.ts   wire protocol (single source, both ends)
src/sim/             pure sim (DOM-free) — math · rng · constants · types · world · combat ·
                     patterns (the danmaku VM) · monsters (behaviors) · boss · dungeons · items · glory
server/              authoritative Room (run loop · combat · zones/dungeons · vault) + HTTP/WS + /presence
src/net/             client.ts (interp + prediction + collision) · leaderboard.ts · vault.ts (gossip)
src/render/          camera · glow · sprites(+placeholder) · sprite-manifest · telegraphs · game (HUD + boss bar
                     + panel/vault) · stress · patterns-demo
art/                 vite publicDir — SPRITE-SPEC.md · ITEM-LIST.md · sprites/ (drop forge PNGs here)
scripts/             determinism-check · golden-replay · smoke-combat · smoke-dungeon · smoke-vault
```

## Art

Sprites are generated externally (the Codex sprite forge) from
**`art/SPRITE-SPEC.md`** and dropped into `art/sprites/` by filename — served at
`/sprites/<file>`, no code change. Until a real PNG exists the loader draws a
correctly-sized solid-color placeholder. Bullets, shots, telegraphs, and HUD are
procedural, never sprites.

## Credits

- Design: the Terrabyte Arcade gauntlet bake-off.
- Netcode skeleton + session layer: adapted from **four-ponq** (BP/04 + BP/06).
- References: Realm of the Mad God, Hades, Enter the Gungeon / Touhou, Brotato,
  Risk of Rain 2, Left 4 Dead.

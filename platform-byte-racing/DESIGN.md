# Platform Byte Racing — Design

> **Status:** design complete, **no code yet** (brainstorm → handoff, 2026-06-12).
> Source-of-truth for the build.
> PR2 + Exit Path research distilled in `RESEARCH.md`.

A faithful **Platform Racing 2** for the Terrabyte friend group — fast, tight,
charged-super-jump foot-racing on community-built tracks, where the beloved "glitches"
are reborn as **blessed, codex-discovered race tech** — fused with **Exit Path's**
FLOW momentum and lethal trap-gauntlets as a track category in the *same* game.
HTML5, so it outlives Flash.

---

## 1. Locked decisions (the brainstorm output)

| # | Decision | Choice | Why |
|---|---|---|---|
| 1 | Core vision | **Faithful PR2 + glitch-canon** | Exactly what the owner loves: custom levels + glitches-as-mechanics. |
| 2 | Tech philosophy | **Hybrid Codex** | Tech is reliable but *not* spoiled in-game; a Tech Codex auto-fills as you/friends first land each move. Discovery stays social; execution stays fair. |
| 3 | Solo-viability | **Async ghosts in v1** | Race all friends' ghosts at once; dethrone the track-record holder. A quiet lobby still feels like a full pack. |
| 4 | Exit Path fit | **Merge into one game** | "Different sports," same engine. Exit Path = a *track category* (Gauntlet) + a few blocks + FLOW/verbs. No second game, no mode seam. |
| 5 | Name | **`platform-byte-racing`** | Clear homage; fits the Byte universe; subdomain `platform-byte-racing.terrabyte.vip`. |
| 6 | Art | **Digital-glitch neon** | Executing tech triggers tasteful glitch VFX — the thesis made visible. Colder/austere variant for Gauntlet tracks. |
| 7 | Ghost UX | **All ghosts + WR to dethrone** | Max "populated" feel; "someone beat your time" nudge. |
| 8 | v1 progression | **Cosmetic only** | Cosmetic hats + cosmetic rank, **no content-gating** → sidesteps PR2's "simming" exploit entirely in a friends-only context. |

**Defaults (override-able):** ability hats **off** for v1 (cosmetic only — the Codex +
build-gated tech already deliver the "loadout unlocks moves" depth, and ability hats were
PR2's worst-exploit source); add 1–2 blessed ones (Propeller glide) post-launch.

---

## 2. Feel targets (the whole game)

The single most-cited reason PR2 felt great was the *feel*. Protect it above all (PR3
died by being slower with more features).

- **High top-speed ceiling**, tall jumps, **strong mid-air air control** (steer a leap in
  flight to correct routes — expressive but forgiving).
- **Acceleration *is* the friction knob:** low Accel = ice-slide / momentum-heavy, high
  Accel = snappy stops/turns. Slipperiness is the **player's choice**, not global physics.
- **A fall costs *time*, not a life:** drop to the level's lowest point (or last
  checkpoint), climb back, clock keeps running. No instant-fail → high tempo, risky lines
  stay viable.
- **Win = bump the Finish Block first** — but 2nd–4th **keep racing for placement** (every
  position matters for EXP/leaderboard in a tiny lobby).
- Physics-sensitive audience: **grippy, predictable platform physics + low input latency
  outrank extra content** (the explicit Exit Path 2 regression lesson).

---

## 3. The moveset

| Verb | Input (proposed) | Notes |
|---|---|---|
| Run | ←/→ or A/D | Accel-curve to top speed; Accel stat sets grip. |
| Jump | ↑ / W | Tall; strong air control; height set by Jump stat. |
| **Charged super-jump** | hold ↓ (rooted ~2s, interruptible), release | **The signature verb.** Big height with a landing cap *below* the peak (release-timing skill). Partial charge also useful (trap escapes). |
| **FLOW** | hold a key (e.g. Shift) once meter is charged | Momentum-as-resource: fill by *moving continuously*, spend for a speed surge, **tap to conserve**. Build = baseline, FLOW = ceiling. Decide stack-vs-reset vs other boosts deliberately. |
| **Slide** | ↓ while running | Low profile under hazards; carries momentum. (Exit Path borrow; new editor vocabulary.) |
| **Wall-jump / wall-slide** | jump into/off a wall | Vertical traversal PR2 lacked; lets builders design wall sections. |
| **Mid-air dash** | dash key | Short burst; chains with double-jump/slide. |
| Use item | Space | Single-use, from item blocks (Sandbox tracks). |

**Apex item-stack** (canon combo): fire the Super-Jump *item* at the apex of a charged
super-jump → ~double height. Tight-but-consistent timing window; tutorialized on one
campaign track.

> **Momentum-stacking is a core feel decision** (open question): does FLOW / a boost pad /
> the charged super-jump **stack** or **reset** prior momentum? Exit Path 2's
> momentum-*negating* double-jump was divisive — pick deliberately, lean toward *stack*
> (rewards mastery).

---

## 4. The 3-stat build + the meta-fix

Speed / Acceleration / Jumping. Everyone starts **50/50/50 (150 pts)**, redistribute
**before every race** (0–100 each), +1 per rank. Whole meta on three numbers.

- **The fix for PR2's flaw:** PR2's meta collapsed to "max Speed, pin Jump at 50." We
  design tracks so **each stat is situationally king** (flat sprints reward Speed; vertical
  gauntlets reward Jump; technical mazes reward Accel) — *plus* build-gated Codex tech
  (below) and **FLOW** (which makes top speed an earned skill, not just a bought stat). The
  meta can't collapse because every build is the only key to certain routes.

---

## 5. Movement tech & the Tech Codex (hybrid codex)

Tech is **reliable but not signposted**; a **Tech Codex** auto-fills the first time you (or
a friend) land each move — discovery stays social ("did you know you can…"), execution
stays fair. **Your stat build secretly unlocks moves others can't do.**

**Glitch-canon table — how each beloved PR2 glitch is reborn as intended tech:**

| PR2 tech | What it was | How we bless it |
|---|---|---|
| Charged super-jump + apex item-stack | Intended control + combo | Core verb; deterministic height/landing-cap gap; apex-stack timing window. Never RNG. |
| **Head-hitbox wedge clip** ⭐ | Fragile head-collision leak | **The head box is deterministically *smaller* than the torso**, so a precise player slips the head under a protruding block's lip into a 1×1 gap — the solid cube behaves like a beveled wedge exactly where you thread it. Builders author these as **"pinch gaps."** Pure skill, no RNG. *(The owner's favorite mechanic.)* |
| Mine/laser **recoil launches** | Knockback flinging you (flagship) | Bless self-launch off your *own* mine/laser recoil as **intended physics** — a predictable impulse you aim by holding a direction. The headline high-level tech. |
| **Fall-Through-Corners** (Accel-dependent) | Stat-triggered geometry leak | **Keep & expand** → build-gated tech (your stats are a key). |
| Wall-clips (Fly/Swim-Through-Blocks) | Fragile collision leaks | Promote to builder-placed **phase blocks** / soft ceilings (+ the head-wedge clip above). |
| Teleport phasing | Already deterministic item | Keep ~as-is: **4-tile** blink, fires only if landing tile clear, ignores what's between. Ghost-preview the landing. |
| Ice-slide jump-cancel · arrow-ramp launches · crumble top-speed chain-break | Momentum interactions | Formalize as taught racecraft; design-able-around. |

**Build-gated Codex tech (your loadout is a key):**

| Tech | Stat window | Fantasy |
|---|---|---|
| **Corner-drop** (slip a block's corner) | Acceleration ~25–55 | faithful Fall-Through-Corners |
| **Wall-kick** (grippy corner clip) | high Acceleration | snappy builds get wall-tech |
| **Overspeed cascade** (crumble column chain-breaks, carries you, no braking) | high Speed | speed demons phase through floors |
| **Float-skip** (long glide-arc to a hidden ledge) | high Jump | jumpers reach routes others can't |
| **Charge-slide** (move while charging) | any, easiest at low Accel | universal, build-flavored |

The Codex reveals the requirement **once discovered** → discoverable-then-legible.

---

## 6. Items (Sandbox tracks)

Small, legible roster of **6**, **placed by the level designer** (a map dial, not a personal
cooldown). Per-level **allowed-items set** lets a track be clean speedrun *or* mayhem — and
setting it to *empty* is exactly how a **Gauntlet** track turns items off.

**Speed Burst · Super-Jump item · Teleport · Lightning · Mine · Laser.** Each is tempo
(Speed Burst), tech-feeding (Mine + Laser = recoil-launch sources → double as Codex tech),
mobility (Super-Jump, Teleport), or comeback (Lightning's mass-stun smooths skill gaps).
**Cut from v1:** Jet Pack (lets you *ignore* platforming), Sword ("worst item"), Ice Wave
(late add) — easy v2 additions.

---

## 7. Lethal traps + the Gauntlet track-tag (the Exit Path merge)

Exit Path becomes a **track category**, not a mode. A **Gauntlet** track is just a track
built with: items **off**, **lethal traps**, **checkpoints**, and a **cold theme** — all via
the editor's existing per-level knobs.

- **Checkpoint-respawn rule (formalize it):** every hazard is instant-kill, but dying
  respawns you at your **last activated checkpoint** and you keep racing — death costs
  *seconds/position*, never elimination. This rule is the **enabler**: adopt it first, then
  hazards can be deadly without producing unwinnable troll levels. (We already have ~90% of
  it via "fall = time, not a life.")
- **Lethal trap blocks** (≈5 new editor blocks): **rotating saw**, **swinging axe**,
  **laser/strobe**, **crusher / falling block**, **collapsing floor**, **treadmill**
  (conveyor — can reuse/extend the arrow-block). Telegraphed + rhythmic = solvable patterns
  to thread with good FLOW timing, not random death.
- **FLOW shines here** (and in Sandbox): surviving lethal choreography at speed is the
  Gauntlet's whole skill.
- **Curate** Gauntlet tracks as their own feed/tag so the two "sports" stay legible.

> **Graceful-degrade note:** this *is* the "merge" option. If we ever want sharper
> separation, the same content promotes to a distinct mode with a rule-profile seam — but
> v1 keeps it as a track category for minimum scope.

---

## 8. The level editor (the actual product)

PR2's longevity came from the editor, not the race engine. Ship it **early**.

**MVP block palette (~14, by behavior class):**
1. Solid (+cosmetic skins) · 2. **Ice** (low-friction) · 3. **Mine** (static hazard) ·
4. **Crumble** (force-sensitive; top-speed chain-break) · 5. **Vanish** (timing platform) ·
6. **Arrow/conveyor** (directional momentum; doubles as treadmill) · 7. **Phase block**
(authored wall-clip) · 8. **Item dispenser** (one-shot) · 9. **Infinite item dispenser** ·
10. **Player start** · 11. **Finish block** · 12. **Checkpoint** (respawnable) ·
13. **Lethal trap** (parametric: saw / axe / laser / crusher) · 14. one stateful spare
(move/rotate/water — pick one; defer the rest to v2).

> ⚠️ **Checkpoint semantics:** PR2's "Safety Net" actually **yanks you back** to your last
> safe block (an anti-shortcut reset) — it is *not* a checkpoint. The real checkpoints are
> the *respawnable blocks*. Ship a clean, clearly-labeled **Checkpoint** block; if we want
> a reset block, make it a separate, distinctly-labeled tile.

- **Freehand multi-layer neon art pen** (per-layer depth/parallax + selectable backgrounds)
  — collision fully separate from decoration. *This, more than blocks, gives levels their
  soul.* Non-negotiable in v1.
- **Per-level global knobs:** gravity · time limit (incl. Infinite) · **allowed-items set**
  (empty = Gauntlet) · **theme/background** (bright neon vs cold gauntlet) · track-category
  tag (Sandbox / Gauntlet).
- **Frictionless loop:** in-editor playtest with **any** stat/hat build · save-without-
  publish · keep-editing-after-save · one-click publish.
- **Publish-time verify/lint:** reject un-fun exploits (player-start embedded in a hazard,
  no/unreachable Finish, a Gauntlet track with no checkpoints) **without** sanding off
  legitimate emergent routing. (Spirit of the arcade CLI's `verify`.)
- **Discovery:** **Newest** feed + **1–5 star** rating from day one; add Today's-Best /
  All-Time-Best / sortable search once there's a library to sort. Separate **Gauntlet** feed.

---

## 9. Ghost / async system (makes it alive for ~6 friends)

- **Race all friends' ghosts at once** on a track (toggleable), with the **track-record
  holder highlighted** as the one to dethrone. **"Someone beat your time on your level"**
  nudge.
- A ghost is a **deterministic replay** of recorded position/input snapshots — which the
  authoritative sim already produces. The **editor playtest is your first ghost for free.**
- Per-track leaderboards stored via arcade-api. **Medal/target times** (author/gold/silver)
  give a solo goal *before* friends post times (no cold-start).
- The game is **single-player-first** (boots fine with no one online → satisfies the
  "must work without `/api`" rule) and scales straight up to live ≤4-player races.

---

## 10. Multiplayer architecture

- **≤4 racers** per live race on the **four-ponq baseline**: 60 Hz fixed sim / 30 Hz
  snapshots / interpolate ~100 ms behind / canonical coordinate space = the level's tile
  grid. Server-authoritative.
- **Two-tier split** (mirrors PR2's own): one **in-memory WebSocket game server**
  (`wss://${location.host}/ws`) holds ephemeral race state + lobby chat; **all durable data**
  (accounts/EXP/stats, published levels, ratings, ghosts/leaderboards) rides the shared
  **arcade-api `/api/*` pattern the Gauntlet game already proved** — client-mediated, game
  server network-isolated, **localStorage fallback** for standalone dev.
- **Lobby = a social room, not a queue:** shared friend chat + a browsable grid of level
  "slots" you click into; opt-in **Play/Cancel** ready countdown (solo starts immediately).
  Spectate/queue holds 6–8 people socializing while ≤4 race a slot (BP/06 session layer).
- **Anti-cheat is first-class:** server-authoritative movement + server-side EXP validation.
  (Friends-only makes "simming" a non-threat, but keep it clean.)

---

## 11. Art direction — digital-glitch neon

- **Neon-on-dark vector world.** Executing Codex tech triggers a **tasteful glitch VFX**
  (RGB-split, scanline tear, datamosh flash) — the "glitches are features" thesis made
  literally visible and celebratory.
- **Cold Gauntlet variant:** for Gauntlet tracks, lean the palette **colder/austere**
  (desaturated steel + red-alarm accents, scanline/CRT hazard telegraphs) so the menace
  reads. The neon "corrupted data-stream" fiction sits comfortably inside Exit Path's
  "escape the surveillance-state" dystopia — reskin, don't go monochrome.
- **Legibility outranks spectacle:** glitch VFX must **never** obscure a hazard hitbox.
  High-contrast, telegraphed traps are what make fast play feel fair.

---

## 12. v1 scope — in / out / deferred

**In:** core racer (the feel + moveset incl. FLOW + slide/wall-jump/dash) · charged
super-jump + apex stack · 3 stats + meta-fix · Tech Codex + head-wedge clip + build-gated
tech · 6 items · ~14 editor blocks incl. lethal traps + checkpoint + phase block · freehand
neon art pen · per-level knobs incl. Gauntlet tagging · ghost/async + leaderboards + medals ·
≤4 live races (four-ponq) · arcade-api durable store · Newest feed + star ratings · ~6
starter tracks (teaching ladder, below) · cosmetic hats + cosmetic rank.

**Out / deferred:** ability hats · content-gated unlocks · Jet Pack/Sword/Ice Wave ·
rotate/water/move blocks · Today's-Best/All-Time-Best feeds + sortable search · a distinct
Gauntlet *mode* with a rule-profile seam · "kudos" social-XP.

**Starter tracks (teaching ladder + cold-start content), ~6:** First Steps (move/finish) →
Charge It (super-jump) → Slip (ice + Accel) → Flow (FLOW intro) → Recoil (mine launch → first
Codex unlock) → Pinch (head-wedge clip) → The Gauntlet (graduation: apex-stack + a lethal
section). Each seeds a Codex entry.

---

## 13. Open questions / next decisions

- **Momentum-stacking rule:** does FLOW / boost-pad / charged super-jump **stack or reset**
  prior momentum? (Lean *stack*.) Core feel decision — pick before tuning.
- **FLOW × Accel-as-friction × air-control** interaction: needs hands-on tuning once the
  core sim exists; risk of destabilizing the feel.
- **Editor scope for v1:** which single stateful "spare" block (move / rotate / water)?
- **Gauntlet items:** items merely toggled off, or excluded by the level validator? Any
  "fair" hazard-style items survive?
- **Fork vs reference** the open-source MIT Exit Path reimplementation
  (`github.com/exit-path`) for trap physics/feel — without dragging in incompatible arch.
- **Exact theme split** for the cold Gauntlet variant (quick art spike).
- **Hats:** confirm cosmetic-only for v1 (recommended).

---

## 14. Suggested build phases

1. **Contract-first scaffold** — `package.json`, `terrabyte-arcade.json`, the
   `node-ws` `Dockerfile` (present), `.dockerignore`, served `index.html`
   with the `/__arcade/home.js` overlay tag; bind `0.0.0.0:3000`; **Pattern A** pause on
   `arcade:home-open` / resume on `arcade:home-close`.
2. **Pure-sim core (headless, no DOM/Phaser)** — tile-grid platformer: run/jump/charged
   super-jump/**FLOW**/slide/wall-jump/dash, Accel-as-friction, finish + checkpoint-respawn.
   Determinism + golden-replay harness (gauntlet pattern) so ghosts/replays are exact.
3. **Single-player + ghosts** — playtest the feel solo; record/replay ghosts; medal times.
   *(The whole game must be fun here — async-first.)*
4. **Editor + durable levels** — ~14 blocks, neon art pen, per-level knobs, publish/lint,
   round-trip levels through arcade-api (compact JSON blob, like the gauntlet character).
5. **Discovery** — Newest feed + star ratings; per-track leaderboards; "beat your time" nudge.
6. **Live multiplayer** — four-ponq authoritative room + `/ws`, interpolation/prediction,
   lobby + ready countdown + chat; session layer (BP/06).
7. **Gauntlet content** — lethal-trap blocks, checkpoint tooling, cold theme, curated feed.
8. **Verify + playtest** — CLI `verify` exit 0 (check `ports:` by eye); 2-window friend
   playtests; screenshots at root.

---

## 15. Contract notes (the arcade hard rules)

Serve HTTP on **container port 3000**, bind **`0.0.0.0`** (never localhost) · kebab-case id
`platform-byte-racing` · **no host ports** (no `ports:` block) · **live state in memory
only** — durable data via **arcade-api** (the only allowed persistence; reuse gauntlet's
client-mediated `/api/*`) · lean Alpine `node-ws` image · derive WS URL from the page
(`wss://${location.host}/ws`) · include `<script src="/__arcade/home.js" defer></script>` ·
**pause on `arcade:home-open` / resume on `arcade:home-close`** · don't bind Esc (Pattern A).
`/__arcade/home.js` 404s in local dev — boot fine without it. Use `npm.cmd` in PowerShell.

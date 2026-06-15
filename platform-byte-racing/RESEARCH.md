# Research — Platform Racing 2 & Exit Path (distilled, fact-checked)

> Distilled from two multi-agent web-research sweeps (2026-06-12) with an adversarial
> fact-check pass on the movement-tech and editor-block claims. This is the source
> material for `DESIGN.md` — kept so the build session doesn't have to re-research.
> ⚠️ marks corrections the adversarial pass made (cite these, not the common myths).

---

## Part A — Platform Racing 2 (the north star)

**What it is.** Jiggmin (Jacob Grahn), 2008, Flash. A side-scroll **foot-race** for up
to 4 players: be **first to bump the Finish Block**. 33M+ Kongregate plays; beloved 15+
years; still has a live fan revival. Beloved for *feel* and for its **level editor**, not
the race engine. **PR3 (2010, Sparkworkz) had more features (8 players, 4 modes, 50-level
campaign) and died** — slower pacing diluted the feel, mode-fragmentation split the social
race, plus launch bugs + a contract that barred fixes. **More features killed the sequel.**

**Core racing & feel.**
- **Fast, tight, responsive** — high top-speed ceiling, tall jumps, strong mid-air air
  control. The headline reason it felt great.
- **Win = bump Finish Block first;** race does **not** end for everyone when 1st finishes —
  2nd–4th keep racing for placement EXP. (There is **no** king-of-the-hill mode — that was
  a research-prompt misconception; the "Crown" is a cosmetic hat, not a mode.)
- **No lives in Race mode:** a fall drops you to the lowest point (or last respawnable
  block), clock keeps running. Lives only exist in the separate Deathmatch mode.
- **Charged Super Jump** (the signature control): hold **Down** ~2s (rooted, interruptible —
  a Laser cancels it), release → ~15-block height but lands on the **13th** (precision cap).
  **Apex item-stack:** fire the Super-Jump *item* at the charge's apex → ~35 blocks.

**3-stat build.** Speed / Acceleration / Jumping. Start **50/50/50 (150 pts)**, **freely
redistributable from the very first race** (0–100 each ⚠️ *not only via rank-ups*), +1/rank.
- **Acceleration = the friction knob:** low Accel = ice-slide/momentum-heavy, high = snappy.
  Slipperiness is a **player choice**, not global physics.
- **Meta flaw to fix:** it collapsed to "max Speed, pin Jump at 50, dump Accel." Speed was
  king everywhere. (Our fix: tracks where each stat is situationally best + build-gated tech
  + FLOW.)

**The glitch catalog (the crown jewel — "glitches that felt like mechanics").**
- **Head-clip / "Fly Through Blocks"** ⭐: position so your **head** passes the bottom edge
  of a block, hold direction + up to push through — the head's collision gap lets you thread
  a 1×1 gap under a protruding lip (the owner's favorite: "cube behaves like a wedge").
  **Jiggmin patched it, the community revolted, he REINSTATED it** — the literal proof the
  community treated glitches as legit, beloved tech.
- **Mine launch** (flagship): mine knockback flings you, even through solid blocks. The
  strongest launch vector; basis for the biggest skips.
- **Laser-recoil clip · underwater Super-Jump ceiling clip · water+arrow clips** — separate
  named clips in the same "pass through solid blocks" family (⚠️ the wiki names them
  distinctly, not all as "Fly Through Blocks").
- **Fall-Through-Corners** — triggers only at certain **Acceleration values** (your *build*
  unlocks tech others can't do). Beautiful; we expand it into build-gated tech.
- **Move-While-Charging · arrow-ramp launches · ice-slide jump-cancel · crumble top-speed
  chain-break.**
- ⚠️ **"Start-Inside-Block" editor exploit** → mines above spawn = unavoidable hat-remover.
  Fence this off at publish (validate start placement).

**Editor & block palette (the actual product).** ~30 behavior-class blocks + a **freehand
multi-layer ART tool** (per-layer depth/parallax) — *the art tool, more than blocks, gave
levels their soul*. Per-level knobs: **gravity, time limit, allowed-items set**, min-rank,
background, song. In-editor playtest with any build; save-without-publish; one-click publish.
Levels are **server-hosted objects with numeric IDs** (not paste-codes). Discovery: **Newest
/ Today's Best / All-Time Best** feeds (81 levels/9 pages each) + **1–5 star** rating + a
sortable **search** (date/rating/popularity).
- Blocks: Basic(+skins), **Ice** (slip), Brick (destructible), **Mine** (touch = explode),
  **Crumble** (breaks after 1–5 hits by force; ⚠️ a top-speed fall down a crumble column
  chain-breaks it all and you can't brake), **Vanish** (timing), **Move** (⚠️ purple, the
  arrow glows **white** right before it shifts — a player-readable tell), **Push**, **Rotate**
  (reorients player + camera), **Arrow** (directional conveyor), **Water** (swim), **Item /
  Infinite-Item** dispensers, **Heart** (temp weapon immunity; extra life in Deathmatch),
  **Egg Minion** (placeable AI enemy; ⚠️ also the *collectible objective* in Alien Eggs mode),
  **Finish**, **Player Start**.
- ⚠️ **"Safety Net" is NOT a checkpoint** — it *yanks you back* to your last safe block (an
  anti-shortcut reset). The real checkpoints are the **respawnable blocks**. (Ship a clean,
  clearly-labeled Checkpoint block; don't replicate the confusing Net semantics.)

**Items (8–9; designer-placed via item blocks, a *map resource*).** Super Jump · Speed
Burst · Jet Pack (hold to fly, ~3 charges) · **Teleport** (⚠️ **4 tiles** per the canonical
wiki — sources disagreed 3/4/5; fires only if the landing tile is clear, ignores what's
between) · **Lightning** (mass-stun — premier comeback item) · Laser (3 shots; knocks hat
off; breaks Brick/Crumble) · Sword ("worst item") · **Ice Wave** (⚠️ added 2013 by community
*vote* in a "Motley Monday" contest — the only post-beta item).

**Hats (deferred for our v1, but noted).** Cosmetic *and* functional: Propeller (glide),
Moon (low-grav), Top Hat (phase vanish blocks), Crown (weapon immunity), Party (Lightning
immunity), EXP Hat (+EXP, **stacks to ~5×** — the engine of "simming" farms). ⚠️ Hats grant
**combat immunities** that hard-counter specific items, a hidden balance layer a designer
can't fully control → part of why we ship cosmetic-only hats in v1.

**Community / revival.** Two-tier architecture: named realtime **relay servers** + a central
**HTTP server** for levels/accounts (maps 1:1 onto WS-game-server + HTTP-persistence). Lobby
= a **social chatroom** + level browser, not a queue. **Jiggmin's Village** (jiggmin2.com,
2017) keeps it live post-Flash via the standalone Flash Projector (Ruffle's AS3 is
incomplete). Open-source backend: `github.com/jacob-grahn/platform-racing-2-server` (PHP).
⚠️ EXP was farmable via **multi-account "simming"** (25 + (rank+5)/other-player, ×~5 with 4
EXP hats, daily diminishing ×2/×1.5/×1) → validate EXP server-side; friends-only neutralizes
it (we go cosmetic-rank, no content-gating).

---

## Part B — Exit Path / Exit Path 2 (the merge source)

**What it is.** ⚠️ **John Cooney ("jmtb02"), Armor Games — Exit Path 2010, Exit Path 2
2011** (the research-prompt's "Brandon Klassen / DarkMP, ~2011/2013" was wrong; every source
credits jmtb02). A **lethal trap-gauntlet racer**: up to **5** manually-controlled stick
runners sprint a **linear deadly tube** to an EXIT, first-to-finish wins. Servers were sunset
(EP2 multiplayer Jan 2016) — single-player + fan preservation only.

**The two ideas worth stealing (the merge).**
1. **FLOW** (the #1 borrow): a momentum meter you fill **by never standing still**, then
   spend (hold Shift/Space) for a sustained **speed surge**; over-spending slows you, so
   experts **tap to conserve**. Turns "going fast" into an in-the-moment skill, not a bought
   stat. **Directly fixes PR2's "speed is bought / max-Speed" meta collapse.** Build =
   baseline, FLOW = ceiling, they **stack cleanly**.
2. **Checkpoint-respawn lethal racing:** instant-kill traps, but death **respawns you at your
   last checkpoint and you keep racing** — costs *seconds/position*, never elimination. The
   *enabler* that makes constant lethality fun, not rage-quitting. **We already have ~90%**
   ("a fall costs time, not a life").

**Also borrowable.**
- **Richer verbs:** slide (under hazards / carry momentum), wall-jump/wall-slide, mid-air
  dash, chainable double-jump — widen the editor's traversal vocabulary (wall sections,
  slide-gaps, dash-chains) PR2's grid couldn't express. ⚠️ Decide **momentum stack vs reset**
  deliberately — EP2's momentum-*negating* double-jump was divisive.
- **Lethal trap roster:** rotating saws/turntables, swinging axes, lasers/strobes, crushers,
  collapsing/falling floors, treadmills/conveyors, bouncers, teleporters, spike balls.
  **Telegraphed + rhythmic** = solvable patterns to thread, not random death.
- **Cosmetic-only meta:** one XP ladder to a named pinnacle (**Grandmaster**, 102,500 XP),
  **kudos** social-XP (rewards being nice in lobby — soft anti-toxicity), 60+ purely
  cosmetic "flair," pay-what-you-want exitPASS that **explicitly granted no MP advantage**.
  Matches our cosmetic-hats + cosmetic-rank v1 defaults — free to share, not a 2nd system.
- **Open-source MIT HTML5 reimplementation exists:** `github.com/exit-path` (TS/HTML5 client
  + C# server + open level/times DB) — can **fork for trap physics/feel** rather than
  reverse-engineer a dead SWF.

**Why merge, not clone (the key verdict).** PR2 (open item-chaos sandbox) and Exit Path
(precision deterministic death-gauntlet) are **"different sports"** — fully fusing risks a
game "too random for precision fans, too punishing for sandbox fans." But everything
*underneath* is identical to what we already speced (tile-grid sim, four-ponq netcode,
editor + library, async ghosts, arcade-api, cosmetic progression). → **One game, Exit Path
as a "Gauntlet" track category** (items off + lethal traps + checkpoints + cold theme via
existing per-level knobs) + FLOW/verbs as engine features. The lesson echoes PR3: a tiny
(~6–8) player base can't fill two competitive lobbies; concentrate them in one game.

**Art note.** Exit Path's stark dystopian minimalism is tonally opposite our **digital-glitch
neon** — but a glitch-neon "corrupted data-stream" fiction sits comfortably inside "escape
the surveillance-state." **Reskin, don't go monochrome:** keep neon-on-dark but lean
**colder/austere** for Gauntlet content (steel + red-alarm, scanline/CRT hazard telegraphs).
Both prize **legibility** — telegraphed, high-contrast traps; VFX must never hide a hitbox.

---

## Canonical sources

**PR2:** platformracing2.fandom.com (Block / Item / Level_Editor / Super_Jump_(Control) /
Hats) · jiggmin.fandom.com (Platform_Racing_2 / Glitches / Changes_From_PR2_to_PR3) ·
kongregatecentral.wordpress.com (the PR2 guide) · jiggmin2.com (live revival) ·
github.com/jacob-grahn/platform-racing-2-server · speedrun.com/p_r_2.

**Exit Path:** armorgames.com/play/5917 & /11887 · jayisgames.com/review/exit-path(-2) ·
en.wikipedia.org/wiki/John_Cooney_(video_game_developer) · archive.org "Exit Path - Flash
Game Series" · exitpath-maker.net (fan editor + ~3,993 community levels) ·
**github.com/exit-path** (MIT HTML5 reimplementation) · speedrun.com/ep1 & /ep2.

/**
 * Terrabyte Sports — Phaser client. The duel: a behind-the-plate PITCH VIEW
 * (read the incoming pitch, place your zone, pick a swing type, time it) cuts to
 * a 2.5D FIELD VIEW on contact (the ball flies, fielders pursue, runners run).
 * Renders from a GameSource (LocalGame vs AI, or NetClient online). Arcade
 * contract: the arcade overlay owns Esc (we never bind it), pause + mute on
 * arcade:home-open; this game's OWN settings/records live in an M menu.
 */

import Phaser from "phaser";
import "./styles.css";

import { AudioBus } from "./audio";
import { FIELD, BASE_POS, fencePoints, project } from "./field";
import { clamp, clamp01, lerp } from "./sim/math";
import { FENCE_DISTANCE } from "./sim/game";
import { HITSTOP_MAX_MS, HITSTOP_MIN_MS, PCI_RADIUS, PITCH_CONFIG, type AiDifficulty } from "./sim/constants";
import type { PitchType, SwingQuality, SwingType } from "./sim/types";
import type { AvatarConfig, GameView, PlayerView, PresenceInfo, SportId, TennisSwing, TennisView } from "../shared/protocol";
import { LocalGame } from "./net/local";
import { NetClient } from "./net/client";
import type { GameSource, NetEvent, Role, SessionInfo } from "./net/source";
import { sportSim } from "./sports";
import { HIT_HEIGHT_MAX, NET_HEIGHT, PERFECT_GAP, WRONG_SIDE_REACH } from "./sports/tennis/constants";
import { Sprites } from "./sprites";
import { SPRITES } from "./sprite-manifest";
import { adoptArcadeName, emptyWinLoss, loadWinLoss, saveWinLoss, type WinLoss } from "./account";

// --- Sunday Plastic palette -------------------------------------------------
const C = {
  skyTop: 0x8fd4f0,
  skyBot: 0xbfe9ff,
  turf: 0x5fbf60,
  clay: 0xe0a06a,
  clayLine: 0xf0d9b8,
  ink: 0x283645,
  panel: 0xf2f4f7,
  ball: 0xffffff,
  fence: 0xcfe8d8,
  gold: 0xffd24a,
  flash: 0xffffff,
  shadow: 0x223018,
  teams: [0xff6b5e, 0x3fa9f5, 0xffc542, 0x37d69e],
  grape: 0x9b6bff
};
const SKIN = [0xf2c79a, 0xe0a878, 0xc6895c, 0x9c6b43, 0xf6d3b0, 0x7a5236];

/** A stable Byte avatar derived from a display name (FNV-1a hash) — gives each
 *  friend a distinct, consistent "pfp" in the stands without an avatar-picker UI.
 *  Seated baseball players still tint by SEAT; this drives tennis players + the
 *  spectator chips. */
function avatarFromName(name: string): AvatarConfig {
  let h = 0x811c9dc5;
  for (let i = 0; i < name.length; i += 1) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  const u = h >>> 0;
  return { color: u % C.teams.length, cap: (u >>> 4) % 10, skin: (u >>> 8) % SKIN.length };
}
// Oswald = a condensed, athletic sports face (self-hosted, see index.html); the
// rest are graceful fallbacks until/if the woff2 loads (text re-renders each frame
// so it swaps in seamlessly once ready).
const FONT = '"Oswald", "Trebuchet MS", "Segoe UI", system-ui, sans-serif';

// Slot 4 is the Changeup (LMB). Holding RMB on it is a SECRET knuckleball — the UI
// must NOT reveal it (player feedback: it's an undocumented throw to discover).
const PITCH_NAMES: Record<PitchType, string> = { fastball: "Fastball", curve: "Curve", slider: "Slider", changeup: "Changeup" };

// Pitcher-panel metadata: display + the chip color/abbr for the primitive fallback.
const PITCH_LIST: { type: PitchType; name: string; color: number; abbr: string }[] = [
  { type: "fastball", name: "Fastball", color: 0xff6b5e, abbr: "FB" },
  { type: "curve", name: "Curve", color: 0x3fa9f5, abbr: "CU" },
  { type: "slider", name: "Slider", color: 0xffc542, abbr: "SL" },
  { type: "changeup", name: "Changeup", color: 0x37d69e, abbr: "CH" }
];

// drawByteAt pose → sprite key (undefined poses stay primitive). The batter is
// handled separately (drawBatter), since its swing-arc is always procedural.
const BYTE_POSE_KEY: Record<string, string | undefined> = {
  pitch: "byte-pitcher",
  run: "byte-runner",
  field: "byte-fielder",
  tennis: "byte-tennis"
};

// Strike-zone box on screen (the duel view). Plate coords [-1,1] map into it.
const ZX = 480;
const ZY = 300;
const ZW = 96;
const ZH = 120;
/** Screen y where the pitcher stands — tuned to sit on the painted mound in duel-bg
 *  (just above the strike-zone top at ZY−ZH=180). The pitch releases ~here too. */
const MOUND_Y = 185;
const zs = (px: number, py: number) => ({ x: ZX + px * ZW, y: ZY + py * ZH });

type Screen = "home" | "session";

/** The Wii-style game roster on the home channel. `live` = playable (offline at
 *  least); `online` = can "Play a Friend" (shares the one room — Tennis is offline
 *  vs CPU only until M2). `sportId` selects the sim. `blurb` lines fill the panel. */
interface Sport {
  name: string;
  icon: string;
  live: boolean;
  online: boolean;
  sportId?: SportId;
  blurb: string[];
}
const SPORTS: Sport[] = [
  { name: "Baseball", icon: "⚾", live: true, online: true, sportId: "baseball", blurb: ["Read the pitch.", "Place your zone.", "Time the swing."] },
  { name: "Bowling", icon: "🎳", live: false, online: false, blurb: ["Coming soon."] },
  { name: "Tennis", icon: "🎾", live: true, online: true, sportId: "tennis", blurb: ["Read the bounce.", "Place your shot.", "Time the swing."] },
  { name: "Golf", icon: "⛳", live: false, online: false, blurb: ["Coming soon."] },
  { name: "Boxing", icon: "🥊", live: false, online: false, blurb: ["Coming soon."] }
];

// --- top-down Tennis court projection (court meters → screen px) -------------
// Net at court y=0; near side (0) at the bottom of the screen, far side (1) at the
// top, with a mild perspective shrink toward the far baseline (Wii-Tennis read).
const T_Y_NEAR = 522;
const T_Y_FAR = 104;
const T_FAR_SCALE = 0.74;
const T_PXX = 46; // px per court-meter across (at the near baseline)
const T_ZLIFT = 11; // px lift per meter of ball height

interface Button {
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  onClick: () => void;
  enabled: boolean;
  primary?: boolean;
}

class TextPool {
  private pool: Phaser.GameObjects.Text[] = [];
  private used = 0;
  constructor(private scene: Phaser.Scene) {}
  begin(): void {
    this.used = 0;
  }
  label(x: number, y: number, str: string, size: number, color = "#283645", align: "left" | "center" | "right" = "center", bold = true): void {
    let t = this.pool[this.used];
    if (!t) {
      t = this.scene.add.text(0, 0, "", {}).setDepth(50);
      this.pool.push(t);
    }
    t.setText(str)
      .setStyle({ fontFamily: FONT, fontSize: `${size}px`, color, fontStyle: bold ? "bold" : "normal" })
      .setOrigin(align === "center" ? 0.5 : align === "right" ? 1 : 0, 0.5)
      .setPosition(x, y)
      .setVisible(true)
      .setDepth(50);
    this.used += 1;
  }
  end(): void {
    for (let i = this.used; i < this.pool.length; i += 1) this.pool[i].setVisible(false);
  }
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  color: number;
  size: number;
  gravity: number;
}

class SportsScene extends Phaser.Scene {
  private audio = new AudioBus();
  private sprites = new Sprites(SPRITES, 10, FIELD.W, FIELD.H);
  private source: GameSource | null = null;
  private screen: Screen = "home";

  private bg!: Phaser.GameObjects.Graphics;
  private g!: Phaser.GameObjects.Graphics;
  private fx!: Phaser.GameObjects.Graphics;
  private hud!: Phaser.GameObjects.Graphics;
  private text!: TextPool;

  private buttons: Button[] = [];
  private particles: Particle[] = [];

  // input state
  private pitchType: PitchType = "fastball";
  private pciX = 0;
  private pciY = 0;
  private meterT = 0.5; // pitch accuracy meter sweep (0..1)

  // animation timers (ms)
  private swingAnim = 0;
  private releaseAnim = 0;
  private hitStopMs = 0;
  private resultFlashMs = 0;
  /** Previous projected outfielder screen pos — for the dive motion streak. */
  private prevFieldScreen: { x: number; y: number } | null = null;
  /** M-menu sliders (audio) — rebuilt each render; dragged via the pointer. */
  private menuSliders: { x: number; y: number; w: number; h: number; set: (v: number) => void }[] = [];
  private draggingSlider = -1;

  // arcade
  private paused = false;
  /** Last roster JSON pushed to the overlay's P1-P4 strip — debounces setPlayers
   *  (the loop runs every frame; only push when the roster actually changes). */
  private lastRosterJson = "";
  /** Esc opens the arcade Wii HOME overlay; M opens THIS game's own menu (settings
   *  + records). Both pause the local sim (derived in syncPause). */
  private overlayOpen = false;
  private menuOpen = false;
  private name = "You";
  private record: WinLoss = emptyWinLoss();
  private avatar: AvatarConfig = { color: 0, cap: 0, skin: 0 };
  private difficulty: AiDifficulty = "medium";

  // home channel (Wii-style game select)
  /** Hovered/selected sport in the home list (drives the left detail panel). */
  private homeSel = 0;
  /** Live room roster polled from /presence so the detail panel shows who's in
   *  the game BEFORE you join (null until first fetch / when the server is absent). */
  private presence: PresenceInfo | null = null;
  private presenceFetchAt = -1e9;
  /** The blurred HD ballpark backdrop on the home channel (lazily created once the
   *  texture loads; toggled per screen). Null until the PNG is available. */
  private menuBg: Phaser.GameObjects.Image | null = null;

  preload(): void {
    this.audio.preload(this);
    this.sprites.preload(this);
  }

  create(): void {
    this.cameras.main.setBackgroundColor(C.skyTop);
    // bg(0): sky, below the textured turf/dirt tiles (2/3) and backdrop (1).
    this.bg = this.add.graphics().setDepth(0);
    this.g = this.add.graphics().setDepth(5);
    this.fx = this.add.graphics().setDepth(20);
    this.hud = this.add.graphics().setDepth(40);
    this.text = new TextPool(this);
    this.audio.init(this);
    this.audio.loadPrefs(); // restore persisted music/sfx levels + mute
    this.input.mouse?.disableContextMenu();

    this.bindInput();
    this.bindArcadeOverlay();
    this.audio.playMusic("mMenu", true);
    this.maybeExposeE2EHook();
    void this.bootAccount();
    this.warmFonts();
  }

  /** Best-effort: pull the Oswald weights into the document font set so the menu
   *  doesn't flash the fallback face. Harmless if the API/font is unavailable. */
  private warmFonts(): void {
    const fonts = (document as unknown as { fonts?: { load?: (f: string) => Promise<unknown> } }).fonts;
    if (!fonts?.load) return;
    for (const w of ["400", "500", "700"]) void fonts.load(`${w} 24px Oswald`)?.catch(() => {});
  }

  /** Adopt the hub display name + load the durable PvP record (best-effort; the
   *  game plays fine if arcade-api is unreachable). See blueprints/07. */
  private async bootAccount(): Promise<void> {
    const [name, rec] = await Promise.all([adoptArcadeName(this.name), loadWinLoss()]);
    this.name = name;
    this.avatar = avatarFromName(name); // a stable look per friend (for the stands + tennis)
    this.record = rec;
    this.source?.setName(name);
    this.source?.setAvatar(this.avatar);
    this.source?.reportRecord(rec.wins, rec.losses);
  }

  /** Persist a PvP win/loss from the authoritative result (casual trust — each
   *  client owns its own record). vs-CPU practice doesn't count. */
  private recordResult(winner: number | null | undefined): void {
    if (!this.source || winner == null) return;
    const sess = this.source.session();
    if (sess.slot < 0) return; // spectator
    const opp = sess.players.find((p) => p.slot !== sess.slot);
    if (this.source.kind !== "net" || !opp || opp.isBot) return; // PvP (human opponent) only
    if (winner === sess.slot) this.record = { ...this.record, wins: this.record.wins + 1 };
    else this.record = { ...this.record, losses: this.record.losses + 1 };
    saveWinLoss(this.record);
    this.source.reportRecord(this.record.wins, this.record.losses);
  }

  /** Gated debug surface for the Playwright 2-client test (only with ?e2e). */
  private maybeExposeE2EHook(): void {
    if (!new URLSearchParams(location.search).has("e2e")) return;
    (window as unknown as { __ts?: unknown }).__ts = {
      startOnline: () => this.startOnline(),
      startLocal: () => this.startLocal(),
      // Start a SPECIFIC sport vs CPU (selects its channel tile first).
      startSport: (id: string) => {
        const i = SPORTS.findIndex((s) => s.sportId === id);
        if (i >= 0) this.homeSel = i;
        this.startLocal();
      },
      // Start a SPECIFIC sport ONLINE (asks the room to run it).
      startOnlineSport: (id: string) => {
        const i = SPORTS.findIndex((s) => s.sportId === id);
        if (i >= 0) this.homeSel = i;
        this.startOnline();
      },
      ready: (on = true) => this.source?.ready(on),
      join: () => this.source?.join(),
      // Pitch a strike down the middle with good accuracy.
      pitch: () => {
        this.source?.sendInput({ g: "baseball", t: "pitchAim", targetX: 0, targetY: 0, pitchType: "fastball" });
        this.source?.sendInput({ g: "baseball", t: "throwPitch", accuracy: 0.9 });
      },
      // Swing only when the ball is near the plate, zone placed on it → solid contact.
      swing: () => {
        const v = this.source?.view() as GameView | null | undefined;
        if (v?.pitch && v.pitch.u > 0.82) {
          this.source?.sendInput({ g: "baseball", t: "swing", zoneX: v.pitch.bx, zoneY: v.pitch.by, swingType: "power", timingMs: v.pitch.t - v.pitch.flightMs });
        }
      },
      take: () => this.source?.sendInput({ g: "baseball", t: "take" }),
      // Set a display name + its derived avatar (so the spectator-stands demo shows
      // distinct faces). e2e-only.
      setLook: (name = "") => {
        this.name = name;
        this.avatar = avatarFromName(name);
        this.source?.setName(name);
        this.source?.setAvatar(this.avatar);
      },
      state: () => {
        if (!this.source) return { screen: this.screen };
        const sess = this.source.session();
        return { screen: this.screen, mode: sess.mode, slot: sess.slot, sport: sess.sport, role: this.source.role(), joinPending: sess.joinPending, view: this.source.view() };
      }
    };
  }

  // --- input ---------------------------------------------------------------

  private bindInput(): void {
    this.input.on("pointerdown", (p: Phaser.Input.Pointer) => this.onPointerDown(p));
    this.input.on("pointerup", () => (this.draggingSlider = -1)); // end an audio-slider drag
    const kb = this.input.keyboard;
    if (kb) {
      const guard = (fn: () => void) => () => {
        if (!this.paused) fn();
      };
      kb.on("keydown-ONE", guard(() => (this.pitchType = "fastball")));
      kb.on("keydown-TWO", guard(() => (this.pitchType = "curve")));
      kb.on("keydown-THREE", guard(() => (this.pitchType = "slider")));
      kb.on("keydown-FOUR", guard(() => (this.pitchType = "changeup")));
      kb.on("keydown-SPACE", guard(() => this.onKeyAction()));
      kb.on("keydown-X", guard(() => this.maybeTake()));
      // M = this game's own menu (settings + records). Unguarded so it also CLOSES
      // while paused. Esc stays the arcade overlay's (we never bind it). The overlay
      // traps keys while open, so M can't fight it.
      kb.on("keydown-M", () => this.toggleGameMenu());
      // Home channel: arrow up/down browse the game list, Enter plays the live one.
      // Gated to the home screen so they never fight gameplay or the Esc overlay
      // (which traps its own arrows in the capture phase while open).
      kb.on("keydown-UP", () => this.moveHomeSel(-1));
      kb.on("keydown-DOWN", () => this.moveHomeSel(1));
      kb.on("keydown-ENTER", () => this.homeEnter());
    }
  }

  /** Move the home-channel selection (only on the home screen). */
  private moveHomeSel(d: number): void {
    if (this.screen !== "home" || this.menuOpen || this.overlayOpen) return;
    const next = clamp(this.homeSel + d, 0, SPORTS.length - 1);
    if (next !== this.homeSel) {
      this.homeSel = next;
      this.audio.play("tick", { volume: 0.6 });
    }
  }

  /** Enter on the home channel: start the selected sport if it's playable. */
  private homeEnter(): void {
    if (this.screen !== "home" || this.menuOpen || this.overlayOpen) return;
    if (SPORTS[this.homeSel]?.live) this.startLocal();
  }

  /** Poll the room's /presence for the home detail panel's live roster. Cheap
   *  (HTTP, no WS — so menu browsers don't inflate the hub badge), throttled, and
   *  silent on failure (local dev / no server → the panel just shows no roster). */
  private pollPresence(): void {
    if (this.time.now - this.presenceFetchAt < 2500) return;
    this.presenceFetchAt = this.time.now;
    fetch("/presence", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: PresenceInfo | null) => {
        if (d && typeof d.humans === "number") this.presence = d;
      })
      .catch(() => {
        /* offline / local dev — leave the panel roster-less */
      });
  }

  private heldSwingType(power = false): SwingType {
    const kb = this.input.keyboard;
    if (power) return "power";
    return kb?.addKey("SHIFT")?.isDown ? "contact" : "normal";
  }

  private onPointerDown(p: Phaser.Input.Pointer): void {
    // M-menu sliders first (so a drag starts on the audio bars).
    if (this.menuOpen) {
      const si = this.menuSliders.findIndex((s) => p.x >= s.x - 12 && p.x <= s.x + s.w + 12 && p.y >= s.y && p.y <= s.y + s.h);
      if (si >= 0) {
        this.draggingSlider = si;
        this.menuSliders[si].set(clamp01((p.x - this.menuSliders[si].x) / this.menuSliders[si].w));
        return;
      }
    }
    const hit = this.buttons.find((b) => b.enabled && p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h);
    // Buttons stay clickable while OUR menu is open (it's the only thing drawn then);
    // the arcade overlay (Esc) is a DOM layer that intercepts its own clicks.
    if (hit && (!this.paused || this.menuOpen)) {
      this.audio.play("tick", { volume: 0.8 });
      hit.onClick();
      return;
    }
    if (this.paused) return; // no game actions behind the overlay / menu
    if (this.screen !== "session" || !this.source) return;
    if (this.source.sport() === "tennis") {
      this.tennisSwing(p);
      return;
    }
    const role = this.source.role();
    // PITCH: LMB = slow variant, RMB = fast variant (the knuckle ignores it).
    if (role === "pitch") this.throwNow(p.rightButtonDown());
    else if (role === "bat") this.swingNow(this.heldSwingType(p.rightButtonDown()));
  }

  private onKeyAction(): void {
    if (!this.source) return;
    const role = this.source.role();
    if (role === "pitch") this.throwNow(false); // Space throws the slow (LMB) variant
    else if (role === "bat") this.swingNow(this.heldSwingType(false));
  }

  private throwNow(fast: boolean): void {
    const accuracy = clamp01(1 - Math.abs(this.meterT - 0.5) * 1.7);
    this.source?.sendInput({ g: "baseball", t: "throwPitch", accuracy, fast });
  }

  private swingNow(swingType: SwingType): void {
    const v = this.source?.view() as GameView | null | undefined;
    if (!v?.pitch) return;
    const timingMs = v.pitch.t - v.pitch.flightMs;
    this.source?.sendInput({ g: "baseball", t: "swing", zoneX: this.pciX, zoneY: this.pciY, swingType, timingMs });
  }

  private maybeTake(): void {
    if (this.source?.role() === "bat") this.source.sendInput({ g: "baseball", t: "take" });
  }

  // --- arcade overlay ------------------------------------------------------

  private bindArcadeOverlay(): void {
    // Esc = the arcade Wii HOME overlay (it owns Esc; we never bind it). It mutes
    // while open. Our OWN game settings live in the M menu (drawGameMenu), not here.
    window.addEventListener("arcade:home-open", () => {
      this.overlayOpen = true;
      this.audio.setMuted(true);
      this.syncPause();
    });
    window.addEventListener("arcade:home-close", () => {
      this.overlayOpen = false;
      this.audio.setMuted(this.audio.muted); // restore the USER mute pref, not unconditional
      this.syncPause();
    });
  }

  /** Local sim is paused while EITHER the arcade overlay (Esc) or our menu (M) is open. */
  private syncPause(): void {
    this.paused = this.overlayOpen || this.menuOpen;
  }

  /** Toggle this game's own menu (settings + records). Doesn't mute — you can hear
   *  the audio change as you adjust it. */
  private toggleGameMenu(): void {
    this.menuOpen = !this.menuOpen;
    this.audio.play("tick", { volume: 0.6 });
    this.syncPause();
  }

  private quitToHome(): void {
    this.source?.dispose();
    this.source = null;
    this.screen = "home";
    this.audio.playMusic("mMenu", true);
    // Back to "Open" placeholders on the overlay's P1-P4 strip.
    this.lastRosterJson = "";
    window.__arcadeHome?.clearPlayers?.();
  }

  /** Mirror the live session roster onto the arcade overlay's Wii P1-P4 strip.
   *  session() is shared by offline (you + CPU bot) and online, so this one wiring
   *  covers both. Called every frame from update(), but debounced against the
   *  last-pushed JSON so we only push when the roster actually changes. */
  private pushRoster(): void {
    if (!this.source) return;
    const sess = this.source.session();
    const players = sess.players.map((p) => ({
      slot: p.slot,
      name: p.name,
      you: p.slot === sess.slot,
      isBot: p.isBot,
      connected: p.connected
    }));
    const json = JSON.stringify(players);
    if (json === this.lastRosterJson) return;
    this.lastRosterJson = json;
    window.__arcadeHome?.setPlayers?.(players);
  }

  // --- main loop -----------------------------------------------------------

  update(_time: number, delta: number): void {
    const dt = Math.min(delta, 50);

    // M-menu audio slider drag (works while paused; cleared on pointer-up).
    if (this.menuOpen && this.draggingSlider >= 0) {
      const s = this.menuSliders[this.draggingSlider];
      if (s && this.input.activePointer.isDown) s.set(clamp01((this.input.activePointer.x - s.x) / s.w));
      else this.draggingSlider = -1;
    } else if (this.draggingSlider >= 0) {
      this.draggingSlider = -1;
    }

    if (!this.paused && this.source) {
      if (this.hitStopMs > 0) this.hitStopMs -= dt;
      else this.source.update(dt);
      this.handleContinuousInput();
      for (const ev of this.source.drainEvents()) this.onEvent(ev);
    }

    // Mirror the live roster onto the arcade overlay's P1-P4 strip (debounced).
    if (this.source) this.pushRoster();

    // Home channel keeps a fresh roster for the "who's in this game" panel.
    if (this.screen === "home" && !this.menuOpen) this.pollPresence();

    // accuracy meter sweep (slow triangle-ish wave)
    this.meterT = (Math.sin(this.time.now * 0.0052) + 1) / 2;

    this.swingAnim = Math.max(0, this.swingAnim - dt);
    this.releaseAnim = Math.max(0, this.releaseAnim - dt);
    if (this.resultFlashMs > 0) this.resultFlashMs -= dt;
    this.updateParticles(dt);

    this.render();
  }

  private handleContinuousInput(): void {
    if (!this.source) return;
    if (this.source.sport() === "tennis") {
      this.handleTennisInput();
      return;
    }
    const role = this.source.role();
    const p = this.input.activePointer;
    const px = clamp((p.x - ZX) / ZW, -1.7, 1.7);
    const py = clamp((p.y - ZY) / ZH, -1.7, 1.7);
    if (role === "bat") {
      this.pciX = px;
      this.pciY = py;
    } else if (role === "pitch") {
      this.source.sendInput({ g: "baseball", t: "pitchAim", targetX: px, targetY: py, pitchType: this.pitchType });
    }
    // The defending player steers the outfielder with WASD — chase the ball when
    // it's live, or pre-position your guy while you pitch.
    if (role === "field" || role === "pitch") {
      const kb = this.input.keyboard;
      let dx = 0;
      let dy = 0;
      if (kb) {
        if (kb.addKey("A").isDown) dx -= 1;
        if (kb.addKey("D").isDown) dx += 1;
        if (kb.addKey("W").isDown) dy += 1; // up the screen = deeper into the outfield (+y)
        if (kb.addKey("S").isDown) dy -= 1;
        // Space = a dive (burst lunge), but ONLY while actively fielding a live ball —
        // during the pitch role Space is the throw, so don't double-bind it.
        if (role === "field") {
          const space = kb.addKey(Phaser.Input.Keyboard.KeyCodes.SPACE);
          if (Phaser.Input.Keyboard.JustDown(space)) this.source.sendInput({ g: "baseball", t: "dive" });
        }
      }
      this.source.sendInput({ g: "baseball", t: "field", dirX: dx, dirY: dy });
    }
  }

  // --- events → sound + juice ----------------------------------------------

  private onEvent(ev: NetEvent): void {
    const d = ev.data ?? {};
    switch (ev.kind) {
      case "countdownTick":
        this.audio.play(d.n === 1 ? "countGo" : "count", { volume: 0.9 });
        break;
      case "playBall":
        this.audio.playMusic("mInning", true);
        break;
      case "pitchThrown":
        this.audio.play("bounce", { volume: 0.3, rate: 1.5 });
        this.releaseAnim = 260;
        break;
      case "swing":
        this.swingAnim = 280;
        break;
      case "contact": {
        const power = d.power ?? 0.5;
        const quality = (d.quality ?? "good") as SwingQuality;
        this.audio.playThock(power, quality);
        this.onContactJuice(power, quality);
        break;
      }
      case "whiff":
        this.audio.play("whiff", { volume: 0.8 });
        break;
      case "foul":
        this.audio.play("whiff", { volume: 0.5, rate: 1.2 });
        this.audio.playThock(0.3, "good");
        break;
      case "battedLanded":
        this.audio.play("bounce", { volume: 0.5 });
        break;
      case "secured":
        this.audio.play("secure", { volume: 0.8 });
        break;
      case "flyOut":
        this.audio.play("glove", { volume: 0.9 });
        this.audio.play("ooh", { volume: 0.5 });
        break;
      case "dive":
        this.audio.play("whiff", { volume: 0.4, rate: 1.5 }); // a quick lunge "fwip"
        break;
      case "hit":
        if ((d.runs ?? 0) > 0) this.audio.play("cheer", { volume: 0.6 });
        this.resultFlashMs = 1500;
        break;
      case "homeRun":
        this.audio.play("cheer", { volume: 0.95 });
        this.audio.play("ooh", { volume: 0.7 });
        this.bigCelebration();
        { const v = this.source?.view() as GameView | null; if (v && this.source?.session().slot === v.battingSeat) window.__arcadeHome?.unlockAchievement?.("sports-home-run"); }
        { const v = this.source?.view() as GameView | null; if (v && this.source?.session().slot === v.battingSeat && (d.runs ?? 0) >= 4) window.__arcadeHome?.unlockAchievement?.("sports-grand-slam"); }
        this.resultFlashMs = 1900;
        break;
      case "run":
        this.audio.play("cheer", { volume: 0.4, rate: 1.1 });
        break;
      case "calledStrike":
      case "ball":
        this.audio.play("tick", { volume: 0.5, rate: ev.kind === "ball" ? 0.8 : 1.1 });
        this.resultFlashMs = 950;
        break;
      case "strikeout":
        this.audio.play("whiff", { volume: 0.9, rate: 0.85 });
        this.resultFlashMs = 1300;
        break;
      case "walk":
        this.resultFlashMs = 1300;
        break;
      case "sideChange":
        this.resultFlashMs = 1500;
        break;
      // --- tennis ---
      case "serveHit":
        this.audio.play("bounce", { volume: 0.6, rate: 1.35 });
        break;
      case "ballHit":
        this.audio.play("bounce", { volume: 0.55, rate: 1.55 });
        break;
      case "ballBounce":
        this.audio.play("tick", { volume: 0.4, rate: 1.2 });
        break;
      case "faultCall":
        this.audio.play("whiff", { volume: 0.5, rate: 1.1 });
        this.resultFlashMs = 900;
        break;
      case "pointWon":
        this.audio.play("cheer", { volume: 0.5 });
        this.resultFlashMs = 1200;
        break;
      case "gameOver":
        this.audio.stopMusic();
        this.audio.play("flourish", { volume: 0.95 });
        this.time.delayedCall(400, () => this.audio.play("goodGame", { volume: 0.6 }));
        this.bigCelebration();
        this.recordResult(d.winner);
        if (this.source?.sport() === "baseball" && d.winner != null) { const s = this.source.session(); const opp = s.players.find((p) => p.slot !== s.slot); if (s.slot >= 0 && d.winner === s.slot && this.source.kind === "net" && opp && !opp.isBot) window.__arcadeHome?.unlockAchievement?.("sports-baseball-win"); }
        break;
    }
  }

  private onContactJuice(power: number, quality: SwingQuality): void {
    this.hitStopMs = lerp(HITSTOP_MIN_MS, HITSTOP_MAX_MS, power);
    this.cameras.main.shake(120, 0.002 + power * 0.007);
    const color = quality === "perfect" ? C.gold : quality === "good" ? C.flash : quality === "early" ? C.teams[1] : C.teams[0];
    this.burst(ZX - 150, ZY + 50, color, 10 + Math.floor(power * 12), 2 + power * 4);
  }

  private bigCelebration(): void {
    this.cameras.main.shake(300, 0.008);
    for (let i = 0; i < 80; i += 1) {
      this.particles.push({
        x: FIELD.W / 2 + (Math.random() - 0.5) * 460,
        y: -10,
        vx: (Math.random() - 0.5) * 0.12,
        vy: 0.05 + Math.random() * 0.12,
        life: 1700,
        maxLife: 1700,
        color: [C.teams[0], C.teams[1], C.teams[2], C.teams[3], C.grape, C.gold][i % 6],
        size: 4 + Math.random() * 5,
        gravity: 0.00018
      });
    }
  }

  private burst(x: number, y: number, color: number, n: number, speed: number): void {
    for (let i = 0; i < n; i += 1) {
      const a = (i / n) * Math.PI * 2 + Math.random();
      const s = speed * (0.5 + Math.random());
      this.particles.push({ x, y, vx: Math.cos(a) * s * 0.06, vy: Math.sin(a) * s * 0.06, life: 380, maxLife: 380, color, size: 3 + Math.random() * 3, gravity: 0.00025 });
    }
  }

  private updateParticles(dt: number): void {
    for (const p of this.particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += p.gravity * dt;
      p.life -= dt;
    }
    this.particles = this.particles.filter((p) => p.life > 0);
  }

  // --- render --------------------------------------------------------------

  private render(): void {
    this.bg.clear();
    this.g.clear();
    this.fx.clear();
    this.hud.clear();
    this.text.begin();
    this.sprites.begin();
    this.buttons = [];
    this.drawSky();

    // The blurred ballpark backdrop lives only on the home channel (above the sky,
    // below the HUD). Lazily created once its texture loads; hidden in a match.
    const onHome = this.screen === "home" || !this.source;
    this.ensureMenuBg();
    this.menuBg?.setVisible(onHome);

    if (this.menuOpen) {
      this.drawGameMenu(); // M menu — settings + records, drawn over a paused game
    } else if (this.screen === "home" || !this.source) {
      this.drawHome();
    } else if (this.source.sport() === "baseball") {
      // Render-by-sport seam: Baseball draws here; Tennis gets its own branch in M1.
      const sess = this.source.session();
      const view = this.source.view() as GameView | null;
      if (sess.mode === "playing" && view) {
        const fieldView = view.phase === "inPlay" || view.phase === "betweenPlays" || !!view.live;
        if (fieldView) this.drawFieldView(view);
        else this.drawDuelView(view, this.source.role());
        this.drawHud(view, sess.players);
        this.drawResultBanner(view);
      } else if (sess.mode === "countdown") {
        this.drawDuelBackdrop();
        this.drawMatchupIntro(sess);
      } else {
        this.drawDuelBackdrop();
        this.drawLobby();
      }
    } else if (this.source.sport() === "tennis") {
      // Tennis renders its own top-down court (the court itself is the backdrop for
      // the lobby + countdown, then the live match draws over it).
      const sess = this.source.session();
      const view = this.source.view() as TennisView | null;
      if (view) this.drawTennisView(view, sess);
      if (sess.mode === "playing" && view) this.drawTennisHud(view, sess);
      else if (sess.mode === "countdown") this.drawMatchupIntro(sess);
      else this.drawLobby();
    }

    this.drawParticles();
    this.text.end();
    this.sprites.end();
  }

  private drawSky(): void {
    this.bg.fillStyle(C.skyTop, 1).fillRect(0, 0, FIELD.W, FIELD.H * 0.5);
    this.bg.fillStyle(C.skyBot, 1).fillRect(0, FIELD.H * 0.36, FIELD.W, FIELD.H);
  }

  /** Create the home-channel backdrop once its texture is in (drop-in art pipeline):
   *  scale-to-cover with a little overscan. The PNG is authored already soft/
   *  defocused (+ a frost scrim in drawHome), so it needs no runtime blur FX —
   *  identical on the WebGL and Canvas renderers, and never a black FX frame. */
  private ensureMenuBg(): void {
    if (this.menuBg || !this.sprites.has("menu-bg")) return;
    const img = this.add.image(FIELD.W / 2, FIELD.H / 2, "menu-bg").setDepth(1).setVisible(false);
    const src = this.textures.get("menu-bg").source[0];
    const scale = Math.max(FIELD.W / src.width, FIELD.H / src.height) * 1.06; // cover + slight overscan
    img.setScale(scale);
    this.menuBg = img;
  }

  /** A soft drop shadow under a rounded panel — gives the menu cards depth over the
   *  photo backdrop. Draw BEFORE the panel fill. */
  private shadow(x: number, y: number, w: number, h: number, r: number): void {
    this.hud.fillStyle(C.ink, 0.13).fillRoundedRect(x + 2, y + 5, w, h, r);
  }

  // --- duel (behind-the-plate) view ----------------------------------------

  private drawDuelBackdrop(): void {
    // The behind-the-plate ballpark. A single painted hero scene (duel-bg) fills the
    // whole frame if loaded — the strike zone, pitcher, batter and ball draw on top,
    // so it reads as a real ballpark instead of flat turf/dirt shapes. The batter's
    // box (strike zone) stays a procedural overlay, untouched.
    if (this.sprites.has("duel-bg")) {
      this.sprites.draw("duel-bg", FIELD.W / 2, FIELD.H / 2, FIELD.W, undefined, 0, 1);
      return;
    }
    // Fallback (no art): the original flat fills — identical to before the drop-in.
    // far outfield + mound + dirt at the bottom, framing the zone. Sprite-if-loaded
    // else the current flat fills (so it's identical until the art is dropped in).
    if (this.sprites.has("stadium-backdrop")) this.sprites.draw("stadium-backdrop", FIELD.W / 2, 96, FIELD.W, undefined, 0, 1);
    // outfield turf (textured tile, else flat fill + light highlight).
    if (!this.sprites.fill("turf", 2, (m) => m.fillRect(0, 150, FIELD.W, 320))) {
      this.g.fillStyle(C.turf, 1).fillRect(0, 150, FIELD.W, 320);
      this.g.fillStyle(0x6fcf6f, 1).fillEllipse(ZX, 150, 520, 120);
    }
    // batter's dirt (textured ellipse, else flat).
    if (!this.sprites.fill("dirt", 3, (m) => m.fillEllipse(ZX, 470, 760, 160))) {
      this.g.fillStyle(C.clay, 1).fillEllipse(ZX, 470, 760, 160);
    }
    // mound (sprite, else clay ellipse).
    if (this.sprites.has("mound")) this.sprites.draw("mound", ZX, 150, 120, undefined, 0, 4);
    else this.g.fillStyle(0xcf9a63, 1).fillEllipse(ZX, 150, 120, 34);
  }

  private drawDuelView(view: GameView, role: Role): void {
    this.drawDuelBackdrop();

    // Pitcher ON the painted mound (windup + release lunge). MOUND_Y is the screen y
    // of the mound in duel-bg; the pitch also releases from near here.
    const lunge = this.releaseAnim > 0 ? (1 - this.releaseAnim / 260) * 18 : Math.sin(this.time.now * 0.004) * 3;
    this.drawByteAt(ZX, MOUND_Y + lunge * 0.3, 1.0, C.teams[0], 0, "pitch");

    // Strike zone frame.
    this.hud.lineStyle(3, 0xffffff, 0.85);
    this.hud.strokeRect(ZX - ZW, ZY - ZH, ZW * 2, ZH * 2);
    this.hud.lineStyle(1, 0xffffff, 0.25);
    this.hud.beginPath();
    this.hud.moveTo(ZX - ZW / 3, ZY - ZH).lineTo(ZX - ZW / 3, ZY + ZH);
    this.hud.moveTo(ZX + ZW / 3, ZY - ZH).lineTo(ZX + ZW / 3, ZY + ZH);
    this.hud.moveTo(ZX - ZW, ZY - ZH / 3).lineTo(ZX + ZW, ZY - ZH / 3);
    this.hud.moveTo(ZX - ZW, ZY + ZH / 3).lineTo(ZX + ZW, ZY + ZH / 3);
    this.hud.strokePath();
    // Home plate under the zone.
    if (this.sprites.has("home-plate")) this.sprites.draw("home-plate", ZX, ZY + ZH + 40, 70, undefined, 0, 6);
    else this.g.fillStyle(0xffffff, 1).fillEllipse(ZX, ZY + ZH + 40, 70, 22);

    // Batter — big in the FOREGROUND (lower-left), facing the mound. Scaled up so it
    // has presence against the full-ballpark backdrop (was a tiny 1.15 figure).
    this.drawBatter(ZX - 205, ZY + 96, 2.6, C.teams[1]);

    // PCI reticle (batter) or aim crosshair (pitcher). The bat surfaces are SMALL
    // (precision batting): with NO modifier you see ALL three color-coded rings (red
    // = power/smallest, white = normal, green = contact/widest) so you can read the
    // trade-off; holding a modifier (Shift = contact, RMB = power) collapses to JUST
    // that swing's surface, emphasized. The center dot = the calculated contact point.
    if (role === "bat") {
      const c = zs(this.pciX, this.pciY);
      const rmb = this.input.activePointer?.rightButtonDown() ?? false;
      const active = this.heldSwingType(rmb);
      const colOf = (ty: SwingType): number => (ty === "power" ? C.teams[0] : ty === "contact" ? C.teams[3] : 0xffffff);
      const ring = (ty: SwingType, on: boolean): void => {
        const r = PCI_RADIUS[ty];
        this.hud.lineStyle(on ? 3.5 : 2, colOf(ty), on ? 0.98 : 0.42).strokeEllipse(c.x, c.y, r * ZW * 2, r * ZH * 2);
      };
      if (active === "normal") {
        ring("contact", false);
        ring("power", false);
        ring("normal", true);
      } else {
        ring(active, true);
      }
      this.hud.lineStyle(1.6, 0xffffff, 0.9).strokeCircle(c.x, c.y, 3);
    } else if (role === "pitch") {
      const p = this.input.activePointer;
      const tx = clamp((p.x - ZX) / ZW, -1.6, 1.6);
      const tyy = clamp((p.y - ZY) / ZH, -1.6, 1.6);
      const c = zs(tx, tyy);
      this.hud.lineStyle(3, C.gold, 0.9);
      this.hud.beginPath();
      this.hud.moveTo(c.x - 12, c.y).lineTo(c.x + 12, c.y).moveTo(c.x, c.y - 12).lineTo(c.x, c.y + 12);
      this.hud.strokePath();
    }

    // The incoming pitch (grows steeply + curves toward the plate; biggest right
    // at the contact moment so the timing read is obvious).
    if (view.pitch) {
      const pt = view.pitch;
      const u = clamp01(pt.u);
      // Clamp on-screen — the breaks are huge now, so a ball can start well outside
      // the zone and whip in; keep it visible (it reads as a wild snap into the zone).
      const sx = clamp(ZX + pt.bx * ZW * (0.42 + 0.58 * u), 28, FIELD.W - 28);
      const sy = clamp(lerp(MOUND_Y - 18, ZY + pt.by * ZH, u), 36, FIELD.H - 30);
      const r = lerp(4.5, 22, Math.pow(u, 1.5));
      // contact-window ring collapses onto the ball as it reaches the plate.
      if (u > 0.55) {
        const ringA = clamp01((u - 0.55) / 0.45);
        this.hud.lineStyle(2 + ringA * 2, 0xffffff, ringA * 0.9).strokeCircle(sx, sy, r + lerp(20, 3, ringA));
      }
      this.g.fillStyle(0xffffff, 0.25).fillCircle(sx, sy + 4, r * 0.8); // tiny shadow (procedural)
      // spin drives the seams (primitive) or the sprite's rotation.
      const spin = this.time.now * 0.02 * (pt.type === "slider" ? 1.6 : pt.type === "curve" ? -1 : 1);
      if (this.sprites.has("baseball")) {
        this.sprites.draw("baseball", sx, sy, r * 2, undefined, spin);
      } else {
        this.g.fillStyle(C.ball, 1).fillCircle(sx, sy, r);
        this.g.lineStyle(1.6, 0xd23b3b, 0.8);
        this.g.beginPath();
        this.g.arc(sx, sy, r * 0.7, spin, spin + 1.4);
        this.g.arc(sx, sy, r * 0.7, spin + Math.PI, spin + Math.PI + 1.4);
        this.g.strokePath();
      }
    }

    // Radar gun — tracks the live pitch's INSTANTANEOUS speed (a changeup visibly
    // rises slow→fast instead of a flat number), then LINGERS on the peak it reached
    // through the post-call buffer so you can read it (feedback #21/#25). Both seats.
    const livePitch = view.pitch;
    const lingerMph = view.lastPitchMph;
    if (livePitch || lingerMph != null) {
      const shown = livePitch ? livePitch.mph : (lingerMph ?? 0);
      const atPeak = !livePitch || livePitch.t / livePitch.flightMs >= 0.4;
      const gw = 162;
      const gh = 70;
      const gx = FIELD.W - gw - 22;
      const gy = ZY - 52;
      this.hud.fillStyle(C.ink, 0.9).fillRoundedRect(gx, gy, gw, gh, 14);
      this.hud.lineStyle(3, atPeak ? C.gold : 0x4a5a6b, 1).strokeRoundedRect(gx, gy, gw, gh, 14);
      this.text.label(gx + gw / 2, gy + 16, livePitch ? "📡 RADAR" : "📡 TOP SPEED", 12, "#9fb3c6");
      this.text.label(gx + gw / 2, gy + 46, `${shown}`, 34, atPeak ? "#ffd24a" : "#ffffff");
      this.text.label(gx + gw / 2 + 40, gy + 50, "MPH", 13, "#9fb3c6");
    }

    // Pitcher's TIMING METER — graded zones so you can read that the CENTER sliver is
    // the fastest + nastiest pitch. Green = perfect (a true ripper), then yellow, then
    // red, and a dead/black band at the edges (slowest, barely-breaking). The white
    // marker is your live timing — click when it's in the green. (Pitcher-only.)
    if (role === "pitch" && view.phase === "windup") {
      const mx = ZX - 130;
      const mw = 260;
      const my = 500;
      const cx = mx + mw / 2;
      const band = (halfFrac: number, color: number): void => {
        this.hud.fillStyle(color, 1).fillRect(cx - halfFrac * mw, my - 4, halfFrac * mw * 2, 8);
      };
      this.hud.fillStyle(C.ink, 0.7).fillRoundedRect(mx - 6, my - 12, mw + 12, 24, 8);
      this.hud.fillStyle(0x16212c, 1).fillRect(mx, my - 4, mw, 8); // dead/black full track (slowest)
      band(0.38, 0xff6b5e); // red
      band(0.2, C.gold); // yellow
      band(0.06, C.teams[3]); // green — perfect center sliver (fastest + nastiest)
      this.hud.fillStyle(0xffffff, 1).fillRect(mx + this.meterT * mw - 2, my - 9, 4, 18); // live marker
      this.text.label(ZX, my + 24, `${PITCH_NAMES[this.pitchType]} — GREEN center = fastest + nastiest break`, 15, "#ffffff");
    }

    // Prompt.
    const prompt = this.duelPrompt(role, view);
    if (prompt) {
      this.hud.fillStyle(C.ink, 0.42).fillRoundedRect(FIELD.W / 2 - 300, 92, 600, 30, 10);
      this.text.label(FIELD.W / 2, 107, prompt, 17, "#ffffff");
    }

    // The pitcher's own panel — pitch select + break read, hidden from the batter.
    // The batter's cheat sheet shows the whole AT-BAT (windup + pitch), not just
    // mid-pitch — so gate on "am I the batting seat", not the transient bat role.
    if (role === "pitch") this.drawPitcherPanel();
    else if (this.source && this.source.session().slot === view.battingSeat) this.drawBatterPanel();

    this.drawMinimap(view);
  }

  /** Batter-only cheat sheet — the swing reference (mirrors the pitcher's panel).
   *  Only the batting seat reaches here. */
  private drawBatterPanel(): void {
    const x0 = 14;
    const y0 = 138;
    const w = 196;
    const h = 322;
    const cx = x0 + w / 2;
    this.hud.fillStyle(C.ink, 0.84).fillRoundedRect(x0, y0, w, h, 14);
    this.text.label(cx, y0 + 16, "AT BAT", 16, "#ffffff");
    this.text.label(cx, y0 + 35, "place · time · swing", 11, "#9fb3c6");

    // Contact-point → spray: a ball with arrows (meet LEFT → right field, etc.).
    const by = y0 + 78;
    this.hud.fillStyle(C.ball, 1).fillCircle(cx, by, 17);
    this.hud.lineStyle(1.6, 0xd23b3b, 0.8).strokeCircle(cx, by, 11);
    this.hud.lineStyle(3, C.teams[3], 1);
    this.hud.beginPath();
    this.hud.moveTo(cx + 22, by).lineTo(cx + 46, by); // meet LEFT side → ball to the RIGHT (RF)
    this.hud.moveTo(cx + 46, by).lineTo(cx + 40, by - 5).moveTo(cx + 46, by).lineTo(cx + 40, by + 5);
    this.hud.moveTo(cx - 22, by).lineTo(cx - 46, by); // meet RIGHT side → ball to the LEFT (LF)
    this.hud.moveTo(cx - 46, by).lineTo(cx - 40, by - 5).moveTo(cx - 46, by).lineTo(cx - 40, by + 5);
    this.hud.strokePath();
    this.hud.fillStyle(C.teams[0], 1).fillCircle(cx - 14, by, 3); // contact dot (left side of ball)

    this.text.label(cx, y0 + 116, "WHERE YOU MEET IT = AIM", 11, "#bfe9ff");
    let ty = y0 + 138;
    const line = (s: string, color = "#dfeaf5", size = 13) => {
      this.text.label(x0 + 14, ty, s, size, color, "left");
      ty += 19;
    };
    line("• LEFT → Right field");
    line("• RIGHT → Left field");
    line("• Center → middle");
    ty += 7;
    line("TIMING = POWER", "#ffd24a");
    line("early = weak + short", "#9fb3c6", 12);
    ty += 7;
    line("LMB   Normal");
    line("RMB   Power (big)");
    line("Shift   Contact (wide)");
  }

  /** Pitcher-only HUD: clickable pitch picker + a break diagram for the selected
   *  pitch. Only the pitching seat reaches here, so the batter never sees it. */
  private drawPitcherPanel(): void {
    const x0 = 14;
    const y0 = 138;
    const w = 190;
    const h = 394;
    this.hud.fillStyle(C.ink, 0.84).fillRoundedRect(x0, y0, w, h, 14);
    this.text.label(x0 + w / 2, y0 + 15, "YOUR PITCHES", 15, "#ffffff");
    this.text.label(x0 + w / 2, y0 + 33, "LMB slow · RMB fast · hidden", 11, "#bfe9ff");

    const bx = x0 + 10;
    const bw = w - 20;
    const bh = 44;
    let by = y0 + 46;
    PITCH_LIST.forEach((p, i) => {
      const selected = this.pitchType === p.type;
      this.hud.fillStyle(selected ? p.color : 0x2f3e4f, selected ? 1 : 0.7).fillRoundedRect(bx, by, bw, bh, 10);
      if (selected) this.hud.lineStyle(2.5, 0xffffff, 0.9).strokeRoundedRect(bx, by, bw, bh, 10);
      const chipX = bx + 24;
      const chipY = by + bh / 2;
      if (this.sprites.has(`pitch-${p.type}`)) {
        this.sprites.draw(`pitch-${p.type}`, chipX, chipY, 28, undefined, 0, 45);
      } else {
        this.hud.fillStyle(p.color, 1).fillCircle(chipX, chipY, 13);
        this.hud.lineStyle(2, 0xffffff, 0.6).strokeCircle(chipX, chipY, 13);
        this.text.label(chipX, chipY, p.abbr, 11, "#13241a");
      }
      const ink = selected ? "#13241a" : "#dfeaf5";
      const sub = selected ? "#274536" : "#9fb3c6";
      this.text.label(bx + 46, by + bh / 2 - 7, p.name, 16, ink, "left");
      const cfg = PITCH_CONFIG[p.type];
      const subLabel = cfg.slowMs === cfg.fastMs ? "off-speed" : `${(cfg.slowMs / 1000).toFixed(1)}–${(cfg.fastMs / 1000).toFixed(1)}s`;
      this.text.label(bx + 46, by + bh / 2 + 10, subLabel, 11, sub, "left");
      this.text.label(bx + bw - 12, by + bh / 2, `${i + 1}`, 13, sub, "right");
      this.buttons.push({ x: bx, y: by, w: bw, h: bh, label: p.name, enabled: true, onClick: () => (this.pitchType = p.type) });
      by += bh + 8;
    });

    this.drawBreakDiagram(x0 + w / 2, by + 2, w - 26);
  }

  /** A 3×3 strike-zone grid showing EXACTLY how the selected pitch moves to where
   *  you're aiming — an animated ball traces the (perfect-timing) break path from
   *  release (often outside the zone) into the plate. This is the pitcher's read. */
  private drawBreakDiagram(cx: number, top: number, w: number): void {
    const h = 132;
    const x0 = cx - w / 2;
    this.hud.fillStyle(0x14202b, 0.92).fillRoundedRect(x0, top, w, h, 10);
    this.text.label(cx, top + 12, "BALL PATH · 3×3 ZONE", 11, "#9fb3c6");

    const cfg = PITCH_CONFIG[this.pitchType];
    const col = PITCH_LIST.find((p) => p.type === this.pitchType)!.color;
    // Where you're aiming the PLATE crossing (the live crosshair).
    const ptr = this.input.activePointer;
    const aimX = clamp((ptr.x - ZX) / ZW, -1.4, 1.4);
    const aimY = clamp((ptr.y - ZY) / ZH, -1.4, 1.4);

    // The break path in PLATE space (perfect-timing break = the honest "max" read):
    // ball(u) = aim − break·(1 − u^breakLate), from release (aim − break) to plate (aim).
    const N = 26;
    const platePt = (u: number): { x: number; y: number } => {
      const f = 1 - Math.pow(u, cfg.breakLate);
      return { x: aimX - cfg.breakX * f, y: aimY - cfg.breakY * f };
    };

    // SCALE-TO-FIT: the cartoon breaks can start well OUTSIDE the zone, so fit the WHOLE
    // path AND the ±1 strike zone into the box with one uniform scale (no aspect skew) —
    // the curve is never clamped / "wrapped" at the wall anymore (player feedback #20).
    let minX = -1;
    let maxX = 1;
    let minY = -1;
    let maxY = 1;
    for (let i = 0; i <= N; i += 1) {
      const p = platePt(i / N);
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y);
      maxY = Math.max(maxY, p.y);
    }
    const margin = 12;
    const headerH = 22;
    const innerW = w - margin * 2;
    const innerH = h - headerH - margin;
    const s = Math.min(innerW / Math.max(maxX - minX, 0.001), innerH / Math.max(maxY - minY, 0.001));
    const midX = (minX + maxX) / 2;
    const midY = (minY + maxY) / 2;
    const dcx = x0 + w / 2;
    const dcy = top + headerH + innerH / 2;
    const map = (px: number, py: number): { x: number; y: number } => ({
      x: dcx + (px - midX) * s,
      y: dcy + (py - midY) * s
    });

    // The 3×3 zone grid (plate [-1,1]) at the fit scale.
    const tl = map(-1, -1);
    const gw = 2 * s;
    this.hud.fillStyle(0x0d161e, 0.6).fillRect(tl.x, tl.y, gw, gw);
    this.hud.lineStyle(1, 0xffffff, 0.16).beginPath();
    for (let i = 1; i < 3; i += 1) {
      const grid = map(-1 + (2 / 3) * i, -1 + (2 / 3) * i);
      this.hud.moveTo(grid.x, tl.y).lineTo(grid.x, tl.y + gw);
      this.hud.moveTo(tl.x, grid.y).lineTo(tl.x + gw, grid.y);
    }
    this.hud.strokePath();
    this.hud.lineStyle(2, 0xffffff, 0.32).strokeRect(tl.x, tl.y, gw, gw);

    const pathPt = (u: number): { x: number; y: number } => {
      const p = platePt(u);
      return map(p.x, p.y);
    };

    // Full path (faded), then an animated ball tracing it (loops ~1.6s).
    this.hud.lineStyle(3, col, 0.5).beginPath();
    for (let i = 0; i <= N; i += 1) {
      const p = pathPt(i / N);
      if (i === 0) this.hud.moveTo(p.x, p.y);
      else this.hud.lineTo(p.x, p.y);
    }
    this.hud.strokePath();

    const rel = pathPt(0);
    const plate = pathPt(1);
    this.hud.fillStyle(col, 0.9).fillCircle(rel.x, rel.y, 4); // release (start)
    this.hud.fillStyle(0xffffff, 0.95).fillCircle(plate.x, plate.y, 3); // plate (finish)
    const u = (this.time.now % 1600) / 1600;
    const b = pathPt(u);
    this.hud.fillStyle(0xffffff, 1).fillCircle(b.x, b.y, 5);
    this.hud.lineStyle(2, col, 1).strokeCircle(b.x, b.y, 5); // the moving ball
    this.text.label(rel.x, rel.y - 9, "start", 9, "#9fb3c6");
  }

  /** Small top-down outfield minimap — shows your fielder (steerable with WASD)
   *  and the ball, in BOTH views so you can see your guy even while pitching. */
  private drawMinimap(view: GameView): void {
    const x0 = FIELD.W - 150;
    const y0 = FIELD.H - 150;
    const w = 138;
    const h = 138;
    const cx = x0 + w / 2;
    const home = y0 + h - 18;
    const mp = (fx: number, fy: number) => ({
      x: clamp(cx + fx * 1.5, x0 + 6, x0 + w - 6),
      y: clamp(home - fy * 2.0, y0 + 6, y0 + h - 6)
    });
    this.hud.fillStyle(C.ink, 0.78).fillRoundedRect(x0, y0, w, h, 12);
    const tl = mp(-40, 56);
    const tr = mp(40, 56);
    const hp = mp(0, 0);
    this.hud.fillStyle(C.turf, 0.85).fillTriangle(hp.x, hp.y, tl.x, tl.y, tr.x, tr.y);
    for (let i = 0; i < 4; i += 1) {
      const b = mp(BASE_POS[i].x, BASE_POS[i].y);
      const occ = i > 0 && view.bases[i - 1];
      this.hud.fillStyle(occ ? C.teams[2] : 0xffffff, 0.95).fillCircle(b.x, b.y, 2.6);
    }
    const pm = mp(view.pitcherPos.x, view.pitcherPos.y);
    this.hud.fillStyle(C.teams[0], 1).fillCircle(pm.x, pm.y, 4);
    const f = mp(view.fielderPos.x, view.fielderPos.y);
    this.hud.fillStyle(C.teams[1], 1).fillCircle(f.x, f.y, 5);
    if (view.live) {
      const b = mp(view.live.bx, view.live.by);
      this.hud.fillStyle(0xffffff, 1).fillCircle(b.x, b.y, 3);
    }
    this.text.label(cx, y0 + 12, "Outfield", 11, "#cfe0ee");
  }

  private duelPrompt(role: Role, view: GameView): string {
    if (role === "pitch") return `Your pitch · 1-4 pick type · move to aim · click to throw (${PITCH_NAMES[this.pitchType]})`;
    if (role === "bat") return "Meet the ball's LEFT side → right field, RIGHT → left · time it for power · RMB power · Shift contact";
    return view.phase === "windup" ? "Pitcher is setting…" : "Here's the pitch…";
  }

  // --- field view (the 2.5D diorama) ---------------------------------------

  private drawFieldView(view: GameView): void {
    // The wall is drawn at exactly FENCE_DISTANCE — the SAME radius as the HR line
    // (physics.isHomeRun) — so a home run is always a ball that truly clears it.
    const fence = fencePoints(FENCE_DISTANCE);
    const pts: number[] = [project(0, 0).x, project(0, 0).y];
    for (const f of fence) pts.push(f.x, f.y);
    const turfPts = toPoints(pts);
    // outfield grass (textured tile, else flat fill).
    if (!this.sprites.fill("turf", 2, (m) => m.fillPoints(turfPts, true))) {
      this.g.fillStyle(C.turf, 1).fillPoints(turfPts, true);
    }
    // outfield fence (sprite chunks along the back arc, else a stroked line).
    if (this.sprites.has("fence")) {
      for (let i = 1; i < fence.length; i += 1) {
        const a = fence[i - 1];
        const b = fence[i];
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        this.sprites.draw("fence", (a.x + b.x) / 2, (a.y + b.y) / 2, len * 1.12, undefined, Math.atan2(b.y - a.y, b.x - a.x), 6);
      }
    } else {
      this.g.lineStyle(6, C.fence, 1);
      this.g.beginPath();
      fence.forEach((f, i) => (i === 0 ? this.g.moveTo(f.x, f.y) : this.g.lineTo(f.x, f.y)));
      this.g.strokePath();
    }

    const corners = BASE_POS.map((b) => project(b.x, b.y));
    const dia: number[] = [];
    corners.forEach((c) => dia.push(c.x, c.y));
    const diaPts = toPoints(dia);
    // infield clay (textured tile, else flat fill); the chalk outline always draws.
    if (!this.sprites.fill("dirt", 3, (m) => m.fillPoints(diaPts, true))) {
      this.g.fillStyle(C.clay, 1).fillPoints(diaPts, true);
    }
    this.g.lineStyle(3, C.clayLine, 0.9).strokePoints(diaPts, true);

    for (let i = 0; i < 4; i += 1) {
      const b = project(BASE_POS[i].x, BASE_POS[i].y);
      const occ = i > 0 && view.bases[i - 1];
      // base bag (sprite, tinted gold when occupied, else rounded square).
      if (this.sprites.has("base")) this.sprites.draw("base", b.x, b.y, 18 * b.scale, occ ? C.teams[2] : undefined, 0, 6);
      else this.g.fillStyle(occ ? C.teams[2] : 0xffffff, 1).fillRoundedRect(b.x - 7 * b.scale, b.y - 7 * b.scale, 14 * b.scale, 14 * b.scale, 3);
    }

    // The pitcher — the 2nd defender, near the mound (always shown in the field).
    const pp = project(view.pitcherPos.x, view.pitcherPos.y, 0);
    this.drawByteAt(pp.x, pp.y, pp.scale, C.teams[0], 0, "field");

    if (view.live) this.drawLive(view.live);
    this.drawMinimap(view);

    // Fielding controls hint (only while YOU are the one defending).
    if (this.source?.role() === "field") {
      this.hud.fillStyle(C.ink, 0.7).fillRoundedRect(FIELD.W / 2 - 170, FIELD.H - 38, 340, 28, 10);
      this.text.label(FIELD.W / 2, FIELD.H - 24, "WASD run  ·  Space dive  ·  M menu", 15, "#eaf4ff");
    }
  }

  private drawLive(live: NonNullable<GameView["live"]>): void {
    // Landing TARGET — a hollow reticle (where the ball will come down), kept
    // visually distinct from the ball's own filled shadow below so they don't read
    // as two shadows. Only meaningful while the ball is still airborne.
    if (!live.landed) {
      const land = project(live.lx, live.ly, 0);
      this.g.lineStyle(2, C.ink, 0.3).strokeEllipse(land.x, land.y, 26 * land.scale, 12 * land.scale);
    }

    // running runners (bobbing).
    for (const rn of live.runners) {
      const s = project(rn.x, rn.y, 0);
      const bob = Math.sin(this.time.now * 0.02 + rn.x) * 1.5;
      this.drawByteAt(s.x, s.y + bob, s.scale * 0.92, C.teams[2], 1, "run");
    }

    // fielder pursuing — with a dive motion-streak + a dive cooldown ring.
    const f = project(live.fx, live.fy, 0);
    if (live.diving && this.prevFieldScreen) {
      const pdx = f.x - this.prevFieldScreen.x;
      const pdy = f.y - this.prevFieldScreen.y;
      for (let i = 1; i <= 3; i += 1) {
        this.g.fillStyle(C.teams[1], 0.16 * (1 - i / 4)).fillCircle(f.x - pdx * i * 1.5, f.y - pdy * i * 1.5, 11 * f.scale);
      }
      this.g.fillStyle(0xffffff, 0.5).fillEllipse(f.x, f.y + 2, 30 * f.scale, 9 * f.scale); // dust
    }
    // While diving, blit the extended dive pose (if its PNG is loaded); else the
    // upright fielder + the streak above already read as the lunge.
    if (live.diving && this.sprites.has("byte-fielder-dive")) {
      this.sprites.draw("byte-fielder-dive", f.x, f.y - 8 * f.scale, 56 * f.scale, C.teams[1]);
    } else {
      this.drawByteAt(f.x, f.y, f.scale, C.teams[1], 3, "field");
    }
    // Dive-ready pip above the fielder: bright when a dive is available, dim while
    // it recharges (it now recharges over LIVE BALLS, not a timer).
    if (!live.secured && !live.diving) {
      const ry = f.y - 30 * f.scale;
      this.hud.fillStyle(live.diveReady ? C.teams[3] : 0x4a5a6b, live.diveReady ? 0.95 : 0.55).fillCircle(f.x, ry, 3.2);
    }
    this.prevFieldScreen = { x: f.x, y: f.y };

    // ball (lifted by its height) + a shadow that SHRINKS + FADES as it rises, so
    // the shadow reads the ball's height (high ball → tiny faint shadow far below).
    const gnow = project(live.bx, live.by, 0);
    const hf = 1 / (1 + live.bh * 0.06);
    this.g.fillStyle(C.shadow, 0.3 * hf).fillEllipse(gnow.x, gnow.y, 18 * gnow.scale * hf, 9 * gnow.scale * hf);
    const ball = project(live.bx, live.by, live.bh);
    const br = 7 * ball.scale * (1 + live.bh * 0.01);
    if (this.sprites.has("baseball")) {
      this.sprites.draw("baseball", ball.x, ball.y, br * 2, live.gone ? C.gold : undefined);
    } else {
      this.g.fillStyle(live.gone ? C.gold : C.ball, 1).fillCircle(ball.x, ball.y, br);
    }
  }

  // --- HUD -----------------------------------------------------------------

  private drawResultBanner(view: GameView): void {
    if (this.resultFlashMs <= 0 || !view.lastResult) return;
    const a = clamp01(this.resultFlashMs / 700);
    this.hud.fillStyle(C.ink, 0.55 * a).fillRoundedRect(FIELD.W / 2 - 170, 232, 340, 64, 16);
    this.text.label(FIELD.W / 2, 264, view.lastResult, 32, "#ffffff");
  }

  private drawHud(view: GameView, players: { slot: number; name: string }[]): void {
    this.hud.fillStyle(C.ink, 0.86).fillRoundedRect(FIELD.W / 2 - 200, 12, 400, 56, 14);
    const away = players.find((p) => p.slot === 0)?.name ?? "Away";
    const home = players.find((p) => p.slot === 1)?.name ?? "Home";
    const arrow = view.half === "top" ? "▲" : "▼";
    this.text.label(FIELD.W / 2 - 150, 32, trunc(away, 8), 18, "#ffffff");
    this.text.label(FIELD.W / 2 + 150, 32, trunc(home, 8), 18, "#ffffff");
    this.text.label(FIELD.W / 2, 30, `${view.scoreAway}  –  ${view.scoreHome}`, 26, "#ffd24a");
    this.text.label(FIELD.W / 2, 56, `${arrow} ${view.inning}`, 16, "#cfe0ee");

    this.hud.fillStyle(C.ink, 0.8).fillRoundedRect(12, 12, 150, 70, 12);
    this.text.label(22, 32, `Balls  ${view.balls}`, 16, "#bfe9ff", "left");
    this.text.label(22, 54, `Strikes  ${view.strikes}`, 16, "#bfe9ff", "left");
    for (let i = 0; i < 3; i += 1) this.hud.fillStyle(i < view.outs ? C.teams[0] : 0x4a5a6b, 1).fillCircle(120 + i * 16, 44, 6);
    this.text.label(150, 70, "outs", 12, "#9fb3c6", "right");

    const bx = FIELD.W - 70;
    const by = 46;
    const dia = [[bx, by + 18], [bx + 18, by], [bx, by - 18], [bx - 18, by]];
    this.hud.fillStyle(C.ink, 0.8).fillRoundedRect(FIELD.W - 110, 12, 98, 70, 12);
    for (let i = 1; i <= 3; i += 1) {
      const occ = view.bases[i - 1];
      this.hud.fillStyle(occ ? C.teams[2] : 0x4a5a6b, 1).fillRoundedRect(dia[i][0] - 7, dia[i][1] - 7, 14, 14, 3);
    }
    this.hud.fillStyle(0xffffff, 1).fillRoundedRect(dia[0][0] - 6, dia[0][1] - 6, 12, 12, 3);
  }

  // --- home / lobby / countdown --------------------------------------------

  /** The Wii-style game channel: a vertical game LIST on the right (live presence
   *  per game), a big DETAIL panel on the left for the hovered/selected game (its
   *  blurb + who's in it right now), and the play actions under the list. */
  // ===== Tennis (top-down Wii-Tennis) ======================================

  /** Court meters → screen px (near = bottom, far = top, mild perspective). */
  private tProj(x: number, y: number, z: number, court: TennisView["court"]): { x: number; y: number; s: number } {
    const tt = clamp01((y + court.halfLen) / (2 * court.halfLen));
    const s = lerp(1, T_FAR_SCALE, tt);
    return { x: FIELD.W / 2 + x * T_PXX * s, y: lerp(T_Y_NEAR, T_Y_FAR, tt) - z * T_ZLIFT * s, s };
  }

  /** The COURT point literally under the cursor = the AIM (where the ball will land).
   *  Inverse of `tProj` on the ground plane, with the per-client camera flip undone —
   *  so the reticle sits right under the mouse and the ball goes EXACTLY where you
   *  point, even out of bounds / the wrong way. That precision IS the skill. */
  private tennisAim(sx: number, sy: number, court: TennisView["court"], flip: boolean): { x: number; y: number } {
    const tt = clamp((sy - T_Y_NEAR) / (T_Y_FAR - T_Y_NEAR), -0.25, 1.25); // a bit past the baselines OK
    const s = lerp(1, T_FAR_SCALE, tt);
    const px = (sx - FIELD.W / 2) / (T_PXX * s);
    const py = tt * 2 * court.halfLen - court.halfLen;
    return flip ? { x: -px, y: -py } : { x: px, y: py };
  }

  private drawTennisView(view: TennisView, sess: SessionInfo): void {
    const court = view.court;
    const hw = court.halfWidth;
    const alley = hw + 0.95; // doubles alley (drawn for looks; singles is in-bounds in M1)
    const hl = court.halfLen;
    const sl = court.serviceLen;

    // PER-CLIENT CAMERA: the local player always sits at the BOTTOM, looking up at the
    // opponent. `flip` 180°-rotates the world for a side-1 client; the court is
    // symmetric so it looks identical — only the players/ball/reticles move to "your"
    // side. `P` is the world→screen projection with that rotation baked in.
    const mySeat = sess.slot < 0 ? 0 : sess.slot;
    const me = view.players.find((q) => q.seat === mySeat);
    const mySide = me?.side ?? 0;
    const flip = mySide === 1;
    const P = (x: number, y: number, z: number): { x: number; y: number; s: number } =>
      this.tProj(flip ? -x : x, flip ? -y : y, z, court);

    // arena backdrop (painted stadium + stands) if loaded, else the flat grass surround.
    if (this.sprites.has("tennis-bg")) {
      this.sprites.draw("tennis-bg", FIELD.W / 2, FIELD.H / 2, FIELD.W, undefined, 0, 1);
    } else {
      this.bg.fillStyle(0x6fae74, 1).fillRect(0, 0, FIELD.W, FIELD.H);
    }
    // Spectators watching from the stands — their Byte "pfp" flanking the scoreboard.
    if (sess.spectators.length) this.drawStandsSpectators(sess.spectators);

    // court surface (perspective quad)
    const quad = [P(-alley, -hl, 0), P(alley, -hl, 0), P(alley, hl, 0), P(-alley, hl, 0)];
    const quadPts = quad.map((c) => ({ x: c.x, y: c.y }));
    // Court surface: tileable sprite masked to the perspective quad if loaded, else flat
    // fill. The white lines (on this.g, depth 5) always draw OVER it; the tile sits at
    // depth 2, mirroring the baseball turf fan.
    if (!this.sprites.fill("tennis-court", 2, (m) => m.fillPoints(quadPts, true))) {
      this.g.fillStyle(C.turf, 1).fillPoints(quadPts, true);
    }

    const line = (x1: number, y1: number, x2: number, y2: number, w = 3) => {
      const a = P(x1, y1, 0);
      const b = P(x2, y2, 0);
      this.g.lineStyle(w, 0xffffff, 0.92).lineBetween(a.x, a.y, b.x, b.y);
    };
    line(-alley, -hl, alley, -hl); // baselines
    line(-alley, hl, alley, hl);
    line(-alley, -hl, -alley, hl); // doubles sidelines
    line(alley, -hl, alley, hl);
    line(-hw, -hl, -hw, hl); // singles sidelines
    line(hw, -hl, hw, hl);
    line(-hw, -sl, hw, -sl); // service lines
    line(-hw, sl, hw, sl);
    line(0, -sl, 0, sl); // center service line
    line(0, -hl, 0, -hl + 0.5); // center marks
    line(0, hl - 0.5, 0, hl);

    // net (translucent band + tape + posts)
    const netH = 0.95;
    const gl = P(-alley, 0, 0);
    const gr = P(alley, 0, 0);
    const tl = P(-alley, 0, netH);
    const tr = P(alley, 0, netH);
    this.g.fillStyle(0xffffff, 0.2).fillPoints([{ x: gl.x, y: gl.y }, { x: gr.x, y: gr.y }, { x: tr.x, y: tr.y }, { x: tl.x, y: tl.y }], true);
    this.g.lineStyle(3, 0xffffff, 0.9).lineBetween(tl.x, tl.y, tr.x, tr.y);
    this.g.lineStyle(4, 0x44525e, 1).lineBetween(gl.x, gl.y, tl.x, tl.y);
    this.g.lineStyle(4, 0x44525e, 1).lineBetween(gr.x, gr.y, tr.x, tr.y);

    // bounce-target read reticle
    if (view.bounceTarget) {
      const r = P(view.bounceTarget.x, view.bounceTarget.y, 0);
      this.fx.lineStyle(2.5, C.gold, 0.85).strokeCircle(r.x, r.y, 10 * r.s);
    }

    // players (+ a racket swing arc while swinging)
    for (const pl of view.players) {
      const proj = P(pl.x, pl.y, 0);
      const av = sess.players.find((q) => q.slot === pl.seat)?.avatar;
      const color = C.teams[(av?.color ?? pl.side) % C.teams.length];
      this.drawByteAt(proj.x, proj.y, proj.s * 1.05, color, av?.skin ?? 0, "tennis");
      if (pl.swing > 0) {
        const ang = lerp(-1.7, 1.1, 1 - pl.swing);
        const hx = proj.x;
        const hy = proj.y - 22 * proj.s;
        const ex = hx + Math.cos(ang) * 24 * proj.s;
        const ey = hy + Math.sin(ang) * 24 * proj.s;
        this.fx.lineStyle(4 * proj.s, 0xdde3e8, 1).lineBetween(hx, hy, ex, ey);
        this.fx.lineStyle(3 * proj.s, 0xb9c4cd, 1).strokeCircle(ex, ey, 6 * proj.s);
      }
    }

    // ball + ground shadow
    if (view.ball) {
      const g0 = P(view.ball.x, view.ball.y, 0);
      const ga = P(view.ball.x, view.ball.y, view.ball.z);
      this.fx.fillStyle(C.shadow, 0.2).fillEllipse(g0.x, g0.y, 11 * g0.s, 5 * g0.s);
      const r = Math.max(3.5, 5.5 * ga.s);
      // Felt-ball sprite (no tint, drawn above the fx layer) if loaded, else the circle.
      if (this.sprites.has("tennis-ball")) {
        this.sprites.draw("tennis-ball", ga.x, ga.y, r * 2.6, undefined, 0, 22);
      } else {
        this.fx.fillStyle(0xeef36a, 1).fillCircle(ga.x, ga.y, r);
        this.fx.lineStyle(1.4, 0xb6c43a, 1).strokeCircle(ga.x, ga.y, r);
      }
    }

    // Ball-HEIGHT bar (feedback #28): a side gauge of the live ball's height with the
    // NET line marked, tinted by whether the shot will CLEAR the net (green) or catch
    // it (red) — so a net-skimmer is readable before it ever reaches the net.
    if (view.ball) {
      const bx = 30;
      const byTop = FIELD.H / 2 - 120;
      const bh = 240;
      const maxZ = 4.5;
      const zToY = (z: number): number => byTop + bh * (1 - clamp01(z / maxZ));
      const clearCol = view.netClear === false ? 0xff6b5e : view.netClear === true ? 0x37d69e : C.gold;
      this.hud.fillStyle(C.ink, 0.72).fillRoundedRect(bx - 14, byTop - 24, 54, bh + 48, 10);
      this.hud.fillStyle(0x1b2733, 1).fillRect(bx, byTop, 12, bh);
      const lvlY = zToY(view.ball.z);
      this.hud.fillStyle(clearCol, 0.85).fillRect(bx, lvlY, 12, byTop + bh - lvlY);
      this.hud.fillStyle(0xffffff, 1).fillCircle(bx + 6, lvlY, 4);
      const netY = zToY(NET_HEIGHT);
      const netCol = view.netClear === false ? 0xff6b5e : view.netClear === true ? 0x37d69e : 0xcfe0ee;
      this.hud.lineStyle(2.5, netCol, 1).lineBetween(bx - 7, netY, bx + 19, netY);
      this.text.label(bx + 6, byTop - 14, "HT", 11, "#9fb3c6");
      this.text.label(bx + 30, netY, "net", 10, "#9fb3c6", "left");
    }

    // aim crosshair (placement+spin) + the TIMING read
    if (sess.mode === "playing") {
      // crosshair = where you're sending the ball (the whole screen maps to the
      // opponent court; no pinning). No shot line — the reticle alone reads cleanly.
      const a = this.tennisAim(this.input.activePointer.x, this.input.activePointer.y, court, flip);
      const r = P(a.x, a.y, 0);
      const cr = 11 * r.s;
      this.fx.lineStyle(3, C.teams[0], 0.95).strokeCircle(r.x, r.y, cr);
      this.fx.lineStyle(3, C.teams[0], 0.95).lineBetween(r.x - cr - 6, r.y, r.x - cr + 2, r.y);
      this.fx.lineStyle(3, C.teams[0], 0.95).lineBetween(r.x + cr - 2, r.y, r.x + cr + 6, r.y);
      this.fx.lineStyle(3, C.teams[0], 0.95).lineBetween(r.x, r.y - cr - 6, r.x, r.y - cr + 2);
      this.fx.lineStyle(3, C.teams[0], 0.95).lineBetween(r.x, r.y + cr - 2, r.x, r.y + cr + 6);

      // Directional PREP arrow (feedback #27): points to the side you're prepped to
      // swing (the way you last moved). Projecting a world-offset point keeps it on the
      // screen-correct side under the per-client camera flip.
      if (me && me.faceX !== 0) {
        const a = P(me.x, me.y, 0);
        const b = P(me.x + me.faceX * 1.6, me.y, 0);
        const ay = a.y - 30 * a.s;
        const dir = Math.sign(b.x - a.x) || 1;
        this.fx.lineStyle(3, C.gold, 0.85).lineBetween(a.x, ay, b.x, ay);
        this.fx.lineStyle(3, C.gold, 0.85).lineBetween(b.x, ay, b.x - dir * 7, ay - 5);
        this.fx.lineStyle(3, C.gold, 0.85).lineBetween(b.x, ay, b.x - dir * 7, ay + 5);
      }

      // TIMING ring around my Byte while a ball is incoming — a collapsing ring meets
      // the static "perfect" ring as the ball arrives. GREEN = in reach AND on your
      // prepped side, swing NOW; RED = the ball is on your WRONG side (move to it, the
      // reach there is tiny); GOLD = closing but not yet in reach.
      if (me && view.ball) {
        const incoming = (mySide === 0 && view.ball.vy < 0) || (mySide === 1 && view.ball.vy > 0);
        const gap = Math.hypot(me.x - view.ball.x, me.y - view.ball.y);
        if (incoming && view.ball.z < HIT_HEIGHT_MAX && gap < me.reach * 2.6) {
          const ballSide = Math.sign(view.ball.x - me.x);
          const prepped = me.faceX === 0 || ballSide === 0 || ballSide === me.faceX;
          const effReach = prepped ? me.reach : WRONG_SIDE_REACH;
          const mp = P(me.x, me.y, 0);
          const cy = mp.y - 16 * mp.s;
          const perfectR = 15 * mp.s;
          const tg = clamp01((gap - PERFECT_GAP) / (me.reach * 2.6 - PERFECT_GAP));
          const curR = lerp(perfectR, 70 * mp.s, tg);
          const hot = gap <= effReach; // within the (side-aware) reach → a swing connects
          const col = hot ? 0x37d69e : !prepped ? 0xff6b5e : C.gold;
          this.fx.lineStyle(2, 0xffffff, 0.5).strokeCircle(mp.x, cy, perfectR);
          this.fx.lineStyle(3.5, col, 0.95).strokeCircle(mp.x, cy, curR);
        }
      }
    }
  }

  private drawTennisHud(view: TennisView, sess: SessionInfo): void {
    const cx = FIELD.W / 2;
    const mySeat = sess.slot < 0 ? 0 : sess.slot;
    const mySide = view.players.find((q) => q.seat === mySeat)?.side ?? 0;
    // Local perspective: YOU on the left (you sit at the bottom of your own camera).
    const myScore = mySide === 0 ? view.scoreA : view.scoreB;
    const oppScore = mySide === 0 ? view.scoreB : view.scoreA;
    const myName = sess.players.find((q) => q.slot === mySeat)?.name || "You";
    const oppPl = view.players.find((q) => q.side !== mySide);
    const oppName = (oppPl ? sess.players.find((q) => q.slot === oppPl.seat)?.name : "") || "Opponent";

    this.hud.fillStyle(C.ink, 0.82).fillRoundedRect(cx - 150, 16, 300, 52, 14);
    this.text.label(cx, 33, `${trunc(myName, 9)}   vs   ${trunc(oppName, 9)}`, 14, "#cfe0ee");
    this.text.label(cx, 55, `${myScore}   –   ${oppScore}`, 26, "#ffffff");

    const myServe = view.serverSeat === mySeat;
    if (view.phase === "serve") {
      const t = myServe ? "▲ YOUR SERVE — click to serve" : "Opponent serving…";
      this.text.label(cx, 86, t + (view.serveAttempt === 2 ? "   (2nd serve)" : ""), 16, myServe ? "#37d69e" : "#dfeaf5");
      if (myServe) {
        const mw = 220;
        const mx = cx - mw / 2;
        const my = 102;
        this.hud.fillStyle(0x1b2733, 0.85).fillRoundedRect(mx, my, mw, 12, 6);
        this.hud.fillStyle(C.gold, 1).fillRect(mx + 2 + (mw - 8) * this.meterT, my + 2, 6, 8);
        this.hud.lineStyle(2, 0xffffff, 0.5).strokeRoundedRect(mx + mw / 2 - 14, my, 28, 12, 4);
      }
    }

    if ((view.phase === "pointBreak" || view.phase === "gameOver") && view.lastResult) {
      this.text.label(cx, FIELD.H / 2 - 28, view.lastResult, 40, "#ffffff");
      if (view.pointWinner != null) this.text.label(cx, FIELD.H / 2 + 14, view.pointWinner === mySide ? "Your point" : "Their point", 20, "#dfeaf5");
    }

    this.text.label(cx, FIELD.H - 16, "WASD move  ·  Mouse = aim where it lands  ·  swing when the ring turns GREEN  ·  LMB / RMB power / Shift slice", 12, "#e8eef4");
  }

  private handleTennisInput(): void {
    const src = this.source;
    if (!src) return;
    const sess = src.session();
    if (sess.mode !== "playing") return;
    const view = src.view() as TennisView | null;
    if (!view) return;
    // AIM: the whole screen maps to the opponent court (placement + spin; no pinning).
    const mySeat = sess.slot < 0 ? 0 : sess.slot;
    const mySide = view.players.find((q) => q.seat === mySeat)?.side ?? 0;
    const flip = mySide === 1;
    const p = this.input.activePointer;
    const a = this.tennisAim(p.x, p.y, view.court, flip);
    src.sendInput({ g: "tennis", t: "aim", targetX: a.x, targetY: a.y });
    // MOVE: WASD is screen-relative (W = up). The per-client camera puts YOU at the
    // bottom, so map screen→world: a flipped (side-1) client negates both axes.
    const kb = this.input.keyboard;
    let dx = 0;
    let dy = 0;
    if (kb) {
      if (kb.addKey("A").isDown) dx -= 1;
      if (kb.addKey("D").isDown) dx += 1;
      if (kb.addKey("W").isDown) dy += 1;
      if (kb.addKey("S").isDown) dy -= 1;
    }
    if (flip) {
      dx = -dx;
      dy = -dy;
    }
    src.sendInput({ g: "tennis", t: "move", dirX: dx, dirY: dy });
  }

  private tennisSwing(p: Phaser.Input.Pointer): void {
    const src = this.source;
    if (!src) return;
    const sess = src.session();
    if (sess.mode !== "playing") return;
    const view = src.view() as TennisView | null;
    if (!view) return;
    const shift = !!this.input.keyboard?.addKey("SHIFT")?.isDown;
    const swingType: TennisSwing = shift ? "slice" : p.rightButtonDown() ? "power" : "normal";
    const mySeat = sess.slot < 0 ? 0 : sess.slot;
    const myServe = view.phase === "serve" && view.serverSeat === mySeat;
    const accuracy = myServe ? clamp01(1 - Math.abs(this.meterT - 0.5) * 1.7) : undefined;
    src.sendInput({ g: "tennis", t: "swing", swingType, accuracy });
  }

  private drawHome(): void {
    // Frost the blurred ballpark backdrop so the dark UI reads crisply over it and
    // the channel feels like cohesive frosted glass.
    this.hud.fillStyle(0xeef4fb, 0.34).fillRect(0, 0, FIELD.W, FIELD.H);

    // Wordmark — condensed Oswald + a gold accent bar (scoreboard energy).
    this.text.label(FIELD.W / 2, 44, "TERRABYTE SPORTS", 46, "#283645");
    this.hud.fillStyle(C.gold, 1).fillRoundedRect(FIELD.W / 2 - 98, 73, 196, 5, 3);
    this.text.label(FIELD.W / 2, 92, "CHOOSE A GAME", 14, "#5b6b78");

    const p = this.input.activePointer;

    // --- right column: the game list ----------------------------------------
    const lx = 456;
    const ly = 104;
    const lw = 448;
    const rowH = 54;
    const gap = 8;
    // CLICK to select (drives the detail panel + Play actions); HOVER only HIGHLIGHTS —
    // a moving or parked cursor never changes which mode is committed.
    let hoverSel = -1;
    for (let i = 0; i < SPORTS.length; i += 1) {
      const ry = ly + i * (rowH + gap);
      if (p.x >= lx && p.x <= lx + lw && p.y >= ry && p.y <= ry + rowH) hoverSel = i;
    }
    for (let i = 0; i < SPORTS.length; i += 1) {
      const s = SPORTS[i];
      const ry = ly + i * (rowH + gap);
      const sel = i === this.homeSel;
      const hov = i === hoverSel && !sel;
      // Whole row is clickable (selects it; the Play buttons start the game).
      const idx = i;
      this.buttons.push({ x: lx, y: ry, w: lw, h: rowH, label: s.name, onClick: () => (this.homeSel = idx), enabled: true, primary: false });
      const fill = sel ? (s.live ? C.teams[1] : 0xb9c4cd) : hov ? (s.live ? 0xe1ebf4 : 0xe6ebef) : s.live ? C.panel : 0xdfe5ea;
      this.shadow(lx, ry, lw, rowH, 14);
      this.hud.fillStyle(fill, 1).fillRoundedRect(lx, ry, lw, rowH, 14);
      this.hud.lineStyle(sel ? 4 : hov ? 3 : 2, sel ? C.gold : hov ? 0x9fb3c6 : 0xc2ccd4, 1).strokeRoundedRect(lx, ry, lw, rowH, 14);
      const onSel = sel && s.live;
      if (sel) this.text.label(lx + 18, ry + rowH / 2, "▸", 22, s.live ? "#ffffff" : "#5b6b78");
      this.text.label(lx + 46, ry + rowH / 2, s.icon, 28, "#283645");
      this.text.label(lx + 74, ry + rowH / 2, s.name, 20, onSel ? "#ffffff" : s.live ? "#283645" : "#8a98a4", "left");
      if (s.live && s.online) {
        // Only the sport the room is CURRENTLY running shows its live head-count.
        const here = this.presence?.sport === s.sportId ? this.presence?.humans ?? 0 : 0;
        this.text.label(lx + lw - 18, ry + rowH / 2, here > 0 ? `● ${here}` : "Open", 16, onSel ? "#d8fff0" : "#37d69e", "right");
      } else if (s.live) {
        this.text.label(lx + lw - 18, ry + rowH / 2, "vs CPU", 14, onSel ? "#d8fff0" : "#37d69e", "right");
      } else {
        this.text.label(lx + lw - 18, ry + rowH / 2, "soon", 14, "#9aa7b2", "right");
      }
    }

    // Play actions under the list; a live sport plays vs CPU, an ONLINE one (shared
    // room — Baseball only until M2) also offers "Play a Friend".
    const sportSel = SPORTS[this.homeSel];
    const live = !!sportSel?.live;
    const online = live && !!sportSel?.online;
    const by = ly + SPORTS.length * (rowH + gap) + 8;
    const halfW = (lw - 16) / 2;
    if (live) {
      this.shadow(lx, by, halfW, 56, 12);
      if (online) this.shadow(lx + halfW + 16, by, halfW, 56, 12);
    }
    this.button(lx, by, halfW, 56, "Play vs CPU", () => this.startLocal(), live, true);
    this.button(lx + halfW + 16, by, halfW, 56, "Play a Friend", () => this.startOnline(), online, true);

    // --- left column: the selected game's detail panel ----------------------
    this.drawSportDetail(56, 104, 372, 436, sportSel);

    this.text.label(FIELD.W / 2, 556, "↑↓ / hover to browse  ·  M: your settings  ·  Esc: Wii menu", 14, "#6b7d90");
  }

  /** The left detail panel for the selected game: big icon + blurb, then the live
   *  roster (who's in it right now) for the playable one. */
  private drawSportDetail(x: number, y: number, w: number, h: number, s: Sport | undefined): void {
    this.shadow(x, y, w, h, 18);
    this.hud.fillStyle(C.panel, 1).fillRoundedRect(x, y, w, h, 18);
    this.hud.lineStyle(4, s?.live ? C.teams[1] : 0xc2ccd4, 1).strokeRoundedRect(x, y, w, h, 18);
    if (!s) return;
    const cx = x + w / 2;
    this.text.label(cx, y + 84, s.icon, 80, "#283645");
    this.text.label(cx, y + 148, s.name.toUpperCase(), 30, s.live ? "#283645" : "#8a98a4");
    let ty = y + 188;
    for (const line of s.blurb) {
      this.text.label(cx, ty, line, 16, "#3a516a");
      ty += 24;
    }
    ty += 8;
    this.hud.lineStyle(2, 0xd6dde4, 1).lineBetween(x + 24, ty, x + w - 24, ty);
    ty += 28;
    if (!s.live) {
      this.text.label(cx, ty + 6, "Not yet — stay tuned!", 15, "#9aa7b2");
      return;
    }
    if (!s.online) {
      this.text.label(cx, ty + 6, "Solo vs CPU — jump in!", 15, "#3a516a");
      return;
    }
    // The roster is the ONE shared room's — only show it under the sport it's running.
    const roomHere = this.presence?.sport === s.sportId;
    this.text.label(x + 26, ty, "IN THIS GAME NOW", 13, "#6b7d90", "left");
    ty += 28;
    const roster = roomHere ? this.presence?.roster ?? [] : [];
    if (roster.length === 0) {
      this.text.label(cx, ty + 6, "No one here yet —", 15, "#6b7d90");
      this.text.label(cx, ty + 28, "start a game!", 15, "#6b7d90");
      return;
    }
    for (const r of roster.slice(0, 4)) {
      const tag = r.isBot ? "🤖" : "🙂";
      const rec = !r.isBot && r.record ? `  ·  ${r.record.wins}-${r.record.losses}` : "";
      const rdy = r.ready ? "  ✓" : "";
      this.text.label(x + 30, ty, `${tag}  ${trunc(r.name, 11)}${rec}${rdy}`, 16, "#283645", "left");
      ty += 26;
    }
    const specs = roomHere ? this.presence?.spectators ?? 0 : 0;
    if (specs > 0) this.text.label(x + 30, ty + 2, `👁  ${specs} watching`, 14, "#6b7d90", "left");
  }

  /** The M menu — strictly PER-USER settings + your record (Esc stays the arcade
   *  overlay's). Match settings (innings, CPU difficulty) live in the lobby now,
   *  NOT here. Drawn full-screen over the paused game; only its buttons click. */
  private drawGameMenu(): void {
    this.buttons = [];
    this.menuSliders = [];
    const cx = FIELD.W / 2;
    this.hud.fillStyle(C.ink, 0.5).fillRect(0, 0, FIELD.W, FIELD.H);
    const pw = 440;
    const ph = 336;
    const px = cx - pw / 2;
    const py = (FIELD.H - ph) / 2;
    this.hud.fillStyle(C.panel, 1).fillRoundedRect(px, py, pw, ph, 20);
    this.hud.lineStyle(4, C.teams[1], 1).strokeRoundedRect(px, py, pw, ph, 20);

    this.text.label(cx, py + 30, "MY SETTINGS", 30, "#283645");
    this.text.label(cx, py + 60, `Record   ${this.record.wins} W  –  ${this.record.losses} L`, 16, "#3a516a");

    const bw = 380;
    const bx = cx - bw / 2;
    let y = py + 92;
    // Audio sliders (drag or click to set) + a mute toggle — all persist.
    this.drawSlider("Music", bx, y, bw, this.audio.musicVolume, (v) => this.audio.setMusicVolume(v));
    y += 40;
    this.drawSlider("SFX", bx, y, bw, this.audio.sfxVolume, (v) => this.audio.setSfxVolume(v));
    y += 44;
    this.button(bx, y, bw, 42, this.audio.muted ? "Sound: Muted 🔇" : "Sound: On 🔊", () => this.audio.setUserMuted(!this.audio.muted));
    y += 52;
    this.button(bx, y, bw, 42, "Quit to Channel", () => this.quitFromMenu());
    y += 52;
    this.button(bx, y, bw, 44, "Resume", () => this.toggleGameMenu(), true, true);
  }

  /** A draggable/clickable volume slider in the M menu (registers a drag region). */
  private drawSlider(label: string, x: number, y: number, w: number, value: number, onSet: (v: number) => void): void {
    const trackY = y + 16;
    this.text.label(x, y, label, 14, "#3a516a", "left");
    this.text.label(x + w, y, `${Math.round(value * 100)}%`, 14, "#3a516a", "right");
    this.hud.fillStyle(0xc7d0d8, 1).fillRoundedRect(x, trackY, w, 6, 3);
    this.hud.fillStyle(C.teams[3], 1).fillRoundedRect(x, trackY, Math.max(6, w * value), 6, 3);
    this.hud.fillStyle(0xffffff, 1).fillCircle(x + w * value, trackY + 3, 9);
    this.hud.lineStyle(2.5, C.teams[1], 1).strokeCircle(x + w * value, trackY + 3, 9);
    this.menuSliders.push({ x, y: y - 4, w, h: 30, set: onSet });
  }

  private quitFromMenu(): void {
    this.menuOpen = false;
    this.syncPause();
    this.quitToHome();
  }

  /** Lobby match-setting cyclers — cycle from the AUTHORITATIVE session value (so
   *  the shared online room stays in sync) and push the change to the source. */
  private lobbyCycleDifficulty(): void {
    const order: AiDifficulty[] = ["easy", "medium", "hard"];
    const cur = this.source?.session().difficulty ?? this.difficulty;
    this.difficulty = order[(order.indexOf(cur) + 1) % order.length];
    this.source?.setDifficulty(this.difficulty);
  }
  private lobbyCycleSetting(): void {
    const sess = this.source?.session();
    if (!sess) return;
    const opts = sportSim(sess.sport).meta.settingOptions;
    const i = opts.indexOf(sess.setting);
    this.source?.setSetting(opts[(i + 1) % opts.length] ?? opts[0]);
  }

  private startLocal(): void {
    const sportId = SPORTS[this.homeSel]?.sportId ?? "baseball";
    const setting = sportSim(sportId).meta.settingDefault;
    this.source = new LocalGame(this.name, this.avatar, { sport: sportId, setting, difficulty: this.difficulty });
    this.source.reportRecord(this.record.wins, this.record.losses);
    this.screen = "session";
  }
  private startOnline(): void {
    // Online uses the one shared room; the connecting client asks it to run the
    // selected sport ("current sport" model — honored only between matches). The
    // room's per-sport defaults apply; the lobby cycles innings/first-to + difficulty.
    const sportId = SPORTS[this.homeSel]?.sportId ?? "baseball";
    const net = new NetClient(this.name, this.avatar, undefined, sportId);
    net.connect();
    net.reportRecord(this.record.wins, this.record.losses);
    this.source = net;
    this.screen = "session";
  }

  private drawLobby(): void {
    const sess = this.source!.session();
    this.dim(0.4);
    const isOver = sess.mode === "matchOver";
    const view = this.source!.view();
    if (isOver && view) {
      const winner = view.gameOverWinner;
      const youWon = winner === sess.slot;
      this.text.label(FIELD.W / 2, 150, youWon ? "You Win! 🎉" : winner == null ? "Game Over" : "Good Game", 48, youWon ? "#37d69e" : "#ffffff");
      const fa = sess.sport === "tennis" ? (view as TennisView).scoreA : (view as GameView).scoreAway;
      const fb = sess.sport === "tennis" ? (view as TennisView).scoreB : (view as GameView).scoreHome;
      this.text.label(FIELD.W / 2, 200, `Final  ${fa} – ${fb}`, 28, "#ffffff");
    } else {
      this.text.label(FIELD.W / 2, 140, "Ready Up", 40, "#ffffff");
    }
    let y = 250;
    for (const pl of sess.players) {
      const me = pl.slot === sess.slot;
      const recTag = pl.isBot ? "" : pl.record ? `  ·  ${pl.record.wins}-${pl.record.losses}` : "";
      this.text.label(FIELD.W / 2, y, `${pl.isBot ? "🤖 " : me ? "★ " : ""}${pl.name}${recTag}${pl.ready ? "  ✓" : ""}`, 22, "#ffffff");
      y += 32;
    }
    if (sess.slot < 0) {
      this.text.label(FIELD.W / 2, y + 10, sess.joinPending ? "Joining next inning…" : "Spectating", 18, "#dfeaf5");
      if (!sess.joinPending) this.button(FIELD.W / 2 - 90, y + 30, 180, 50, "Jump In", () => this.source!.join(), true, true);
    } else {
      const meReady = sess.players.find((p) => p.slot === sess.slot)?.ready;
      // LOBBY SETTINGS live here now (out of the M menu): innings always; CPU
      // difficulty when a bot will play. Anyone in this shared room can set them.
      const showDifficulty = this.source!.kind === "local" || sess.botFill || sess.players.some((pl) => pl.isBot);
      const sy = y + 24;
      this.text.label(FIELD.W / 2, sy - 18, "Match settings", 14, "#cfe0ee");
      const settingMeta = sportSim(sess.sport).meta;
      this.button(FIELD.W / 2 - 200, sy, 180, 46, `${settingMeta.settingLabel}: ${sess.setting}`, () => this.lobbyCycleSetting(), true);
      if (showDifficulty) this.button(FIELD.W / 2 + 20, sy, 180, 46, `CPU: ${cap(sess.difficulty)}`, () => this.lobbyCycleDifficulty(), true);
      const ry = sy + 62;
      this.button(FIELD.W / 2 - 200, ry, 180, 56, meReady ? "Waiting…" : isOver ? "Rematch" : "Ready", () => this.source!.ready(!meReady), true, true);
      this.button(FIELD.W / 2 + 20, ry, 180, 56, "Quit to Channel", () => this.quitToHome(), true);
    }
    if (!sess.connected) this.text.label(FIELD.W / 2, FIELD.H - 30, "Connecting…", 16, "#ffd0d0");
  }

  /** The cinematic amp-up before first pitch: both Bytes, names, PvP records, VS,
   *  and the 3-2-1 → PLAY BALL. Shown during the countdown phase. */
  private drawMatchupIntro(sess: SessionInfo): void {
    this.dim(0.6);
    const cx = FIELD.W / 2;
    const pulse = 1 + Math.sin(this.time.now * 0.007) * 0.07;
    this.text.label(cx, 92, "MATCHUP", 38, "#ffd24a");
    this.drawMatchupCard(cx - 215, 296, sess.players.find((p) => p.slot === 0), C.teams[0], "Away");
    this.drawMatchupCard(cx + 215, 296, sess.players.find((p) => p.slot === 1), C.teams[1], "Home");
    this.hud.fillStyle(C.ink, 0.9).fillCircle(cx, 286, 38 * pulse);
    this.hud.lineStyle(3, C.gold, 0.95).strokeCircle(cx, 286, 38 * pulse);
    this.text.label(cx, 286, "VS", 32, "#ffd24a");
    const n = sess.countdown ?? 3;
    this.text.label(cx, 474, n > 0 ? `${n}` : "PLAY BALL!", n > 0 ? 96 * pulse : 54, "#ffffff");
  }

  private drawMatchupCard(x: number, y: number, p: PlayerView | undefined, color: number, fallback: string): void {
    const ready = !!p?.ready;
    this.hud.fillStyle(C.ink, 0.8).fillRoundedRect(x - 128, y - 112, 256, 224, 18);
    this.hud.lineStyle(4, ready ? C.teams[3] : 0x3a4d5e, 1).strokeRoundedRect(x - 128, y - 112, 256, 224, 18);
    // figure above the card panel (depth 45 > hud 40); team-tinted, disc fallback.
    this.hud.fillStyle(C.shadow, 0.22).fillEllipse(x, y + 12, 64, 16);
    if (this.sprites.has("byte-fielder")) this.sprites.draw("byte-fielder", x, y + 10, 104, color, 0, 45);
    else this.hud.fillStyle(color, 1).fillCircle(x, y - 24, 30);
    this.text.label(x, y + 40, trunc(p?.name ?? fallback, 10), 23, "#ffffff");
    const rec = p?.record;
    const recStr = p?.isBot ? "CPU" : `${rec?.wins ?? 0} W – ${rec?.losses ?? 0} L`;
    this.hud.fillStyle(color, 0.92).fillRoundedRect(x - 66, y + 60, 132, 26, 10);
    this.text.label(x, y + 73, recStr, 15, "#13241a");
    if (ready) this.text.label(x, y - 94, "READY ✓", 14, "#37d69e");
  }

  // --- avatars -------------------------------------------------------------

  private drawByteAt(x: number, y: number, scale: number, color: number, skinIdx: number, pose: string): void {
    const s = Math.max(0.5, scale);
    // Ground shadow stays procedural — grounds the sprite and primitive alike.
    this.g.fillStyle(C.shadow, 0.16).fillEllipse(x, y + 2, 18 * s * 1.3, 8 * s);
    // Sprite if the pose's PNG is loaded (tinted by team color); else primitive.
    const key = BYTE_POSE_KEY[pose];
    if (key && this.sprites.has(key)) {
      this.sprites.draw(key, x, y, 46 * s, color);
      return;
    }
    const bodyW = 18 * s;
    const bodyH = 26 * s;
    const headR = 10 * s;
    this.g.fillStyle(color, 1).fillRoundedRect(x - bodyW / 2, y - bodyH, bodyW, bodyH, bodyW / 2);
    this.g.fillStyle(SKIN[skinIdx % SKIN.length], 1).fillCircle(x, y - bodyH - headR * 0.5, headR);
    this.g.fillStyle(color, 1).fillRoundedRect(x - headR, y - bodyH - headR * 1.2, headR * 2, headR * 0.9, headR * 0.45);
    this.g.fillStyle(C.ink, 1).fillCircle(x - 3 * s, y - bodyH - headR * 0.5, 1.6 * s).fillCircle(x + 3 * s, y - bodyH - headR * 0.5, 1.6 * s);
    if (pose === "field") this.g.fillStyle(0x8a5a2b, 1).fillCircle(x + bodyW / 2, y - bodyH * 0.6, 5 * s);
  }

  /** Spectators (connected watchers) shown as Byte "pfp" chips in the stands,
   *  flanking the center scoreboard. Their identity comes from the room broadcast. */
  private drawStandsSpectators(specs: SessionInfo["spectators"]): void {
    const cx = FIELD.W / 2;
    const r = 12;
    const gap = 30;
    const y = 30;
    // Two seat bands either side of the score panel (which spans ~cx ± 150).
    const slots: number[] = [];
    for (let x = 50; x <= cx - 172; x += gap) slots.push(x);
    for (let x = cx + 172; x <= FIELD.W - 50; x += gap) slots.push(x);
    const shown = Math.min(specs.length, slots.length);
    for (let i = 0; i < shown; i += 1) this.drawAvatarChip(slots[i], y, r, specs[i].avatar);
    const extra = specs.length - shown;
    if (extra > 0 && shown > 0) this.text.label(slots[shown - 1] + 18, y, `+${extra}`, 12, "#ffffff");
  }

  /** A small circular Byte "pfp": team-tinted disc + skin face + ink eyes + a cap
   *  brim, ringed white like a seat in the stands. */
  private drawAvatarChip(x: number, y: number, r: number, av: AvatarConfig): void {
    const body = C.teams[av.color % C.teams.length];
    const skin = SKIN[av.skin % SKIN.length];
    this.fx.fillStyle(0xffffff, 0.95).fillCircle(x, y, r + 1.6); // seat ring
    this.fx.fillStyle(body, 1).fillCircle(x, y, r); // jersey/body disc
    this.fx.fillStyle(skin, 1).fillCircle(x, y + r * 0.06, r * 0.6); // face
    this.fx.fillStyle(body, 1).fillRect(x - r * 0.6, y - r * 0.5, r * 1.2, r * 0.36); // cap brim
    this.fx
      .fillStyle(C.ink, 1)
      .fillCircle(x - r * 0.2, y + r * 0.04, r * 0.1)
      .fillCircle(x + r * 0.2, y + r * 0.04, r * 0.1); // eyes
  }

  /** Batter with a swing arc driven by this.swingAnim. */
  private drawBatter(x: number, y: number, scale: number, color: number): void {
    const s = scale;
    const bodyW = 19 * s;
    const bodyH = 28 * s;
    const headR = 10.5 * s;
    this.g.fillStyle(C.shadow, 0.18).fillEllipse(x, y + 4, bodyW * 1.4, 9 * s);
    // Body: sprite if loaded (tinted by team color), else the primitive figure.
    // The bat swing-arc below is ALWAYS procedural — it's gameplay timing feedback.
    if (this.sprites.has("byte-batter")) {
      this.sprites.draw("byte-batter", x, y, 48 * s, color);
    } else {
      this.g.fillStyle(color, 1).fillRoundedRect(x - bodyW / 2, y - bodyH, bodyW, bodyH, bodyW / 2);
      this.g.fillStyle(SKIN[2], 1).fillCircle(x, y - bodyH - headR * 0.5, headR);
      this.g.fillStyle(color, 1).fillRoundedRect(x - headR, y - bodyH - headR * 1.2, headR * 2, headR * 0.9, headR * 0.45);
      this.g.fillStyle(C.ink, 1).fillCircle(x + 3 * s, y - bodyH - headR * 0.5, 1.6 * s);
    }
    // bat: loaded at -2.0 rad, follows through to +1.2 rad.
    const prog = this.swingAnim > 0 ? 1 - this.swingAnim / 280 : 0;
    const ang = lerp(-2.0, 1.2, prog) + (this.swingAnim > 0 ? 0 : Math.sin(this.time.now * 0.003) * 0.05);
    const handX = x + bodyW * 0.4;
    const handY = y - bodyH * 0.7;
    const len = 30 * s;
    this.g.lineStyle(5 * s, 0xcaa05a, 1);
    this.g.beginPath();
    this.g.moveTo(handX, handY).lineTo(handX + Math.cos(ang) * len, handY + Math.sin(ang) * len);
    this.g.strokePath();
  }

  // --- helpers -------------------------------------------------------------

  private drawParticles(): void {
    for (const p of this.particles) {
      const a = clamp01(p.life / p.maxLife);
      this.fx.fillStyle(p.color, a).fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    }
  }
  private dim(alpha: number): void {
    this.hud.fillStyle(C.ink, alpha).fillRect(0, 0, FIELD.W, FIELD.H);
  }
  private button(x: number, y: number, w: number, h: number, label: string, onClick: () => void, enabled = true, primary = false): void {
    this.buttons.push({ x, y, w, h, label, onClick, enabled, primary });
    // A disabled button must READ disabled — mute fill AND border AND label (not just
    // the fill), so a greyed Play button never looks like it's still clickable.
    const fill = !enabled ? 0xc2ccd4 : primary ? C.teams[3] : C.panel;
    const border = !enabled ? 0xa6b0b9 : primary ? 0x2bb88a : 0xc2ccd4;
    const labelColor = !enabled ? "#8a98a4" : primary ? "#0c2a20" : "#283645";
    this.hud.fillStyle(fill, 1).fillRoundedRect(x, y, w, h, 12);
    this.hud.lineStyle(3, border, 1).strokeRoundedRect(x, y, w, h, 12);
    this.text.label(x + w / 2, y + h / 2, label, Math.min(22, h * 0.4), labelColor);
  }
}

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const trunc = (s: string, n: number): string => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const toPoints = (flat: number[]): Phaser.Geom.Point[] => {
  const out: Phaser.Geom.Point[] = [];
  for (let i = 0; i < flat.length; i += 2) out.push(new Phaser.Geom.Point(flat[i], flat[i + 1]));
  return out;
};

new Phaser.Game({
  type: Phaser.AUTO,
  parent: "game-root",
  width: FIELD.W,
  height: FIELD.H,
  backgroundColor: "#8fd4f0",
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  audio: { disableWebAudio: false },
  scene: SportsScene
});

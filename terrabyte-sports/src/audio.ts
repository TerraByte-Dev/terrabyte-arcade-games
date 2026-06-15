/**
 * Audio bus — forks four-ponq's proven pattern: load.audio in preload, play with
 * { volume, rate, detune }, a music/sfx volume split, and instant mute on the
 * HOME overlay. The bat thock is picked by a power+timing BUCKET (sweet spot =
 * higher, cleaner) with detune jitter, so your ears tell you you nailed it.
 *
 * Keys here MUST match the files baked by tools/gen-audio.mjs.
 */

import type Phaser from "phaser";
import { clamp01 } from "./sim/math";
import type { SwingQuality } from "./sim/types";

const SFX: Record<string, string> = {
  thock1: "audio/bat/thock-1.wav",
  thock2: "audio/bat/thock-2.wav",
  thock3: "audio/bat/thock-3.wav",
  thock4: "audio/bat/thock-4.wav",
  thock5: "audio/bat/thock-5.wav",
  thock6: "audio/bat/thock-6.wav",
  whiff: "audio/whiff/whiff.wav",
  glove: "audio/field/glove.wav",
  secure: "audio/field/secure.wav",
  bounce: "audio/field/bounce.wav",
  cheer: "audio/crowd/cheer.wav",
  ooh: "audio/crowd/ooh.wav",
  tick: "audio/ui/tick.wav",
  count: "audio/ui/count.wav",
  countGo: "audio/ui/count-go.wav",
  flourish: "audio/win/flourish.wav",
  goodGame: "audio/win/good-game.wav"
};

const MUSIC: Record<string, string> = {
  mMenu: "audio/music/menu.wav",
  mInning: "audio/music/inning.wav",
  mFinale: "audio/music/finale.wav"
};

const THOCK_KEYS = ["thock1", "thock2", "thock3", "thock4", "thock5", "thock6"];

/** "20% is the new 100%" — a uniform output cut (user feedback). The volume
 *  sliders still scale within this reduced ceiling. */
const MASTER_VOLUME = 0.2;

const AUDIO_PREFS_KEY = "ts-audio";

export class AudioBus {
  musicVolume = 0.5;
  sfxVolume = 0.85;
  /** User mute preference (persisted) — distinct from the overlay's temporary
   *  pause-mute. */
  muted = false;
  private scene!: Phaser.Scene;
  private music: Phaser.Sound.BaseSound | null = null;
  private currentMusicKey = "";
  private seed = 0x51ce;

  /** Call inside Scene.preload(). */
  preload(scene: Phaser.Scene): void {
    for (const [key, path] of Object.entries(SFX)) scene.load.audio(key, path);
    for (const [key, path] of Object.entries(MUSIC)) scene.load.audio(key, path);
  }

  /** Call once in Scene.create(). */
  init(scene: Phaser.Scene): void {
    this.scene = scene;
  }

  private rng(): number {
    this.seed = (this.seed * 1103515245 + 12345) & 0x7fffffff;
    return this.seed / 0x7fffffff;
  }

  /** Low-level scene mute — used by the arcade overlay's TEMPORARY pause-mute.
   *  Does NOT change/persist the user's mute preference. */
  setMuted(muted: boolean): void {
    if (this.scene) this.scene.sound.mute = muted;
  }

  /** The user's mute toggle (M menu) — persists, and applies to the scene. */
  setUserMuted(muted: boolean): void {
    this.muted = muted;
    this.setMuted(muted);
    this.persist();
  }

  setMusicVolume(v: number): void {
    this.musicVolume = clamp01(v);
    if (this.music && "setVolume" in this.music) {
      (this.music as Phaser.Sound.WebAudioSound).setVolume(this.musicVolume * MASTER_VOLUME);
    }
    this.persist();
  }

  setSfxVolume(v: number): void {
    this.sfxVolume = clamp01(v);
    this.persist();
  }

  /** Load persisted audio prefs (music/sfx levels + mute). Call once after init. */
  loadPrefs(): void {
    try {
      const raw = localStorage.getItem(AUDIO_PREFS_KEY);
      if (!raw) return;
      const p = JSON.parse(raw) as { music?: number; sfx?: number; muted?: boolean };
      if (typeof p.music === "number") this.setMusicVolume(p.music);
      if (typeof p.sfx === "number") this.sfxVolume = clamp01(p.sfx);
      if (typeof p.muted === "boolean") this.setUserMuted(p.muted);
    } catch {
      /* corrupt/absent storage — keep defaults */
    }
  }

  private persist(): void {
    try {
      localStorage.setItem(AUDIO_PREFS_KEY, JSON.stringify({ music: this.musicVolume, sfx: this.sfxVolume, muted: this.muted }));
    } catch {
      /* storage unavailable — best-effort */
    }
  }

  play(key: string, opts: { volume?: number; rate?: number; detune?: number } = {}): void {
    if (!this.scene) return;
    this.scene.sound.play(key, {
      volume: (opts.volume ?? 1) * this.sfxVolume * MASTER_VOLUME,
      rate: opts.rate ?? 1,
      detune: opts.detune ?? 0
    });
  }

  /** The hero hit. powerBucket 0..1, quality picks brightness; sweet spot sounds higher. */
  playThock(power: number, quality: SwingQuality): void {
    const p = clamp01(power);
    // Pick a variant by power+timing bucket (not random): sweet spot = higher index.
    const qualityBoost = quality === "perfect" ? 2 : quality === "good" ? 1 : 0;
    const idx = Math.min(THOCK_KEYS.length - 1, Math.floor(p * 3) + qualityBoost);
    const rate = 0.92 + p * 0.22 + (quality === "perfect" ? 0.05 : 0);
    const detune = (this.rng() * 2 - 1) * 35;
    this.play(THOCK_KEYS[idx], { volume: 0.45 + p * 0.5, rate, detune });
  }

  playMusic(key: keyof typeof MUSIC | string, loop = true): void {
    if (!this.scene) return;
    if (this.currentMusicKey === key && this.music && (this.music as Phaser.Sound.BaseSound).isPlaying) return;
    this.stopMusic();
    this.currentMusicKey = key;
    this.music = this.scene.sound.add(key, { loop, volume: this.musicVolume * MASTER_VOLUME });
    this.music.play();
  }

  stopMusic(): void {
    if (this.music) {
      this.music.stop();
      this.music.destroy();
      this.music = null;
    }
    this.currentMusicKey = "";
  }
}

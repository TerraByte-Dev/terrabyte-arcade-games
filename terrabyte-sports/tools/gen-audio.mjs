/**
 * gen-audio.mjs — bakes every sound for Terrabyte Sports as a committed .wav,
 * with hand-rolled DSP and ZERO runtime audio deps (the runtime image stays
 * lean; the client just `load.audio`s the files). Cozy & warm only: soft woody
 * thocks, gentle chimes, marimba/pad beds, a quiet crowd murmur. No voice-over.
 *
 * Run: `npm run gen:audio`. Deterministic (seeded noise) so rebuilds are stable.
 *
 * Keys here MUST match the AUDIO table in src/audio.ts.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "public", "audio");
const SR = 44100;

// --- seeded noise (deterministic builds) -----------------------------------
let _seed = 0x1234abcd;
const rand = () => {
  _seed ^= _seed << 13;
  _seed ^= _seed >>> 17;
  _seed ^= _seed << 5;
  return ((_seed >>> 0) / 0xffffffff) * 2 - 1;
};
const reseed = (s) => {
  _seed = s >>> 0 || 1;
};

// --- tiny synth helpers ----------------------------------------------------
const TAU = Math.PI * 2;
const sine = (f, t) => Math.sin(TAU * f * t);
const tri = (f, t) => 2 * Math.abs(2 * (f * t - Math.floor(f * t + 0.5))) - 1;
/** ADSR-ish exponential pluck envelope. */
const pluck = (t, dur, decay = 8) => (t > dur ? 0 : Math.exp(-t * decay) * (1 - t / dur));
/** Soft attack/release window. */
const swell = (t, dur, atk = 0.15, rel = 0.4) => {
  if (t < 0 || t > dur) return 0;
  const a = Math.min(1, t / atk);
  const r = Math.min(1, (dur - t) / rel);
  return Math.min(a, r);
};

class OnePole {
  constructor(cut = 0.2) {
    this.a = cut;
    this.y = 0;
  }
  lp(x) {
    this.y += this.a * (x - this.y);
    return this.y;
  }
  hp(x) {
    return x - this.lp(x);
  }
}

function render(durSec, fn) {
  const n = Math.floor(durSec * SR);
  const buf = new Float32Array(n);
  for (let i = 0; i < n; i += 1) buf[i] = fn(i / SR, i, n) || 0;
  // soft-normalize to -1.5 dBFS
  let peak = 1e-6;
  for (let i = 0; i < n; i += 1) peak = Math.max(peak, Math.abs(buf[i]));
  const g = (peak > 0 ? 0.84 / peak : 1) * Math.min(1, 1); // headroom
  for (let i = 0; i < n; i += 1) buf[i] *= g;
  return buf;
}

function writeWav(relPath, samples) {
  const n = samples.length;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE((s < 0 ? s * 0x8000 : s * 0x7fff) | 0, 44 + i * 2);
  }
  const full = join(OUT, relPath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, buf);
  return relPath;
}

// --- the sound bank --------------------------------------------------------

/** A woody bat "thock": low body thump + a short filtered-noise tick. Pitch by index. */
function batThock(index) {
  reseed(1000 + index * 37);
  const base = 150 * Math.pow(1.06, index); // rising pitch ladder, like four-ponq's clonks
  const lp = new OnePole(0.18);
  return render(0.19, (t) => {
    const body = sine(base, t) * pluck(t, 0.19, 22) * 0.9;
    const harm = sine(base * 2.01, t) * pluck(t, 0.12, 30) * 0.25;
    const tick = lp.lp(rand()) * pluck(t, 0.05, 60) * 0.6;
    return body + harm + tick;
  });
}

function whiff() {
  reseed(77);
  const bp = new OnePole(0.06);
  const hp = new OnePole(0.5);
  return render(0.26, (t) => {
    const n = hp.hp(bp.lp(rand()));
    return n * swell(t, 0.26, 0.02, 0.18) * 0.8;
  });
}

function glovePop() {
  reseed(91);
  const lp = new OnePole(0.25);
  return render(0.12, (t) => lp.lp(rand()) * pluck(t, 0.12, 45) * 0.7 + sine(90, t) * pluck(t, 0.1, 40) * 0.3);
}

function secure() {
  reseed(92);
  const lp = new OnePole(0.2);
  return render(0.16, (t) => sine(120, t) * pluck(t, 0.16, 26) * 0.6 + lp.lp(rand()) * pluck(t, 0.04, 70) * 0.4);
}

function bounce() {
  return render(0.1, (t) => sine(160, t) * pluck(t, 0.1, 40) * 0.7);
}

function murmur() {
  // 2s loopable quiet crowd bed: filtered noise with slow amplitude wobble.
  reseed(303);
  const lp = new OnePole(0.04);
  const dur = 2.0;
  return render(dur, (t) => {
    const n = lp.lp(rand());
    const wob = 0.6 + 0.4 * sine(0.7, t) * sine(0.23, t);
    // taper the seam so the loop point is quiet
    const seam = Math.min(1, t / 0.15, (dur - t) / 0.15);
    return n * wob * seam * 0.5;
  });
}

function cheer() {
  reseed(404);
  const lp = new OnePole(0.05);
  const hp = new OnePole(0.4);
  return render(1.3, (t) => {
    const n = hp.hp(lp.lp(rand()));
    const env = swell(t, 1.3, 0.18, 0.5) * (0.7 + 0.3 * sine(6, t));
    return n * env * 0.9;
  });
}

function ooh() {
  // a warm vowel-ish "ooh" swell (two detuned sines through a formant-ish shape)
  return render(0.9, (t) => {
    const f = 240 + 30 * swell(t, 0.9, 0.3, 0.4);
    const v = sine(f, t) * 0.5 + sine(f * 1.5, t) * 0.25 + sine(f * 2.0, t) * 0.12;
    return v * swell(t, 0.9, 0.2, 0.4) * 0.7;
  });
}

function tick() {
  return render(0.07, (t) => sine(880, t) * pluck(t, 0.07, 40) * 0.5 + sine(1320, t) * pluck(t, 0.05, 55) * 0.2);
}

function countBeep(go = false) {
  const f = go ? 660 : 440;
  return render(0.22, (t) => (sine(f, t) * 0.6 + sine(f * 2, t) * 0.2) * swell(t, 0.22, 0.01, 0.12));
}

// --- music: warm marimba + pad in C major pentatonic -----------------------
const NOTE = { C3: 130.81, E3: 164.81, G3: 196.0, A3: 220.0, C4: 261.63, D4: 293.66, E4: 329.63, G4: 392.0, A4: 440.0, C5: 523.25, D5: 587.33, E5: 659.25, G5: 783.99, C6: 1046.5 };

const marimba = (f, t, dur) => (sine(f, t) + 0.3 * sine(f * 2.0, t) + 0.12 * sine(f * 3.01, t)) * pluck(t, dur, 9);
const pad = (f, t) => (sine(f, t) * 0.5 + sine(f * 2.002, t) * 0.18) ;

function arpTrack(notes, beat, padChord, dur, padGain = 0.12, lead = 0.5) {
  return render(dur, (t) => {
    const idx = Math.floor(t / beat) % notes.length;
    const local = t - Math.floor(t / beat) * beat;
    const f = NOTE[notes[idx]];
    const m = marimba(f, local, beat) * lead;
    // soft pad swell underneath
    let p = 0;
    for (const c of padChord) p += pad(NOTE[c], t);
    p = (p / padChord.length) * padGain * (0.7 + 0.3 * sine(0.2, t));
    const seam = Math.min(1, t / 0.2, (dur - t) / 0.2);
    return (m + p) * seam;
  });
}

function menuTheme() {
  return arpTrack(
    ["C4", "E4", "G4", "A4", "C5", "A4", "G4", "E4", "D4", "E4", "G4", "C5", "D5", "C5", "G4", "E4"],
    0.36,
    ["C3", "G3", "E4"],
    16 * 0.36,
    0.14,
    0.55
  );
}

function inningBed() {
  return arpTrack(
    ["C4", "G4", "E4", "G4", "A4", "G4", "E4", "D4"],
    0.5,
    ["C3", "G3", "E4"],
    16 * 0.5,
    0.16,
    0.38
  );
}

function finale() {
  const seq = ["C4", "E4", "G4", "C5", "D5", "E5", "G5", "C6"];
  const beat = 0.26;
  const dur = seq.length * beat + 0.8;
  return render(dur, (t) => {
    const idx = Math.min(seq.length - 1, Math.floor(t / beat));
    const local = t - idx * beat;
    const m = marimba(NOTE[seq[idx]], local, beat) * 0.6;
    let p = (pad(NOTE.C4, t) + pad(NOTE.G4, t) + pad(NOTE.E4, t)) / 3;
    p *= 0.2 * swell(t, dur, 0.3, 0.6);
    return (m + p) * Math.min(1, (dur - t) / 0.6);
  });
}

function winFlourish() {
  const seq = ["C5", "E5", "G5", "C6"];
  const beat = 0.16;
  const dur = seq.length * beat + 0.6;
  return render(dur, (t) => {
    const idx = Math.min(seq.length - 1, Math.floor(t / beat));
    const local = t - idx * beat;
    const shimmer = 1 + 0.01 * sine(7, t);
    return marimba(NOTE[seq[idx]] * shimmer, local, beat) * 0.7 * Math.min(1, (dur - t) / 0.5);
  });
}

function goodGame() {
  const seq = [NOTE.G4, NOTE.E4];
  const beat = 0.35;
  const dur = 0.9;
  return render(dur, (t) => {
    const idx = Math.min(1, Math.floor(t / beat));
    const local = t - idx * beat;
    const m = marimba(seq[idx], local, 0.5) * 0.5;
    const p = (pad(NOTE.C4, t) + pad(NOTE.G3, t)) / 2 * 0.16 * swell(t, dur, 0.2, 0.4);
    return m + p;
  });
}

// --- bake everything -------------------------------------------------------
const written = [];
for (let i = 1; i <= 6; i += 1) written.push(writeWav(`bat/thock-${i}.wav`, batThock(i)));
written.push(writeWav("whiff/whiff.wav", whiff()));
written.push(writeWav("field/glove.wav", glovePop()));
written.push(writeWav("field/secure.wav", secure()));
written.push(writeWav("field/bounce.wav", bounce()));
written.push(writeWav("crowd/murmur.wav", murmur()));
written.push(writeWav("crowd/cheer.wav", cheer()));
written.push(writeWav("crowd/ooh.wav", ooh()));
written.push(writeWav("ui/tick.wav", tick()));
written.push(writeWav("ui/count.wav", countBeep(false)));
written.push(writeWav("ui/count-go.wav", countBeep(true)));
written.push(writeWav("music/menu.wav", menuTheme()));
written.push(writeWav("music/inning.wav", inningBed()));
written.push(writeWav("music/finale.wav", finale()));
written.push(writeWav("win/flourish.wav", winFlourish()));
written.push(writeWav("win/good-game.wav", goodGame()));

// eslint-disable-next-line no-console
console.log(`[gen-audio] wrote ${written.length} wav files to public/audio/`);

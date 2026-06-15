/**
 * Pure math + gesture analysis. ZERO Phaser / DOM imports — every export here
 * runs headless on the Node server and inside vitest, which is exactly why the
 * make-or-break "does a flick feel like a swing" logic lives in plain functions
 * that can be unit-tested without a browser.
 */

export const TAU = Math.PI * 2;

export interface Vec2 {
  x: number;
  y: number;
}

export const vec = (x: number, y: number): Vec2 => ({ x, y });

export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
export const scale = (a: Vec2, k: number): Vec2 => ({ x: a.x * k, y: a.y * k });
export const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;
/** 2D scalar cross product (z of the 3D cross) — sign = turn direction. */
export const cross = (a: Vec2, b: Vec2): number => a.x * b.y - a.y * b.x;
export const len = (a: Vec2): number => Math.hypot(a.x, a.y);
export const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);
export const angleOf = (a: Vec2): number => Math.atan2(a.y, a.x);

export function normalizeVec(a: Vec2): Vec2 {
  const l = len(a);
  return l < 1e-9 ? { x: 0, y: 0 } : { x: a.x / l, y: a.y / l };
}

export const clamp = (v: number, lo: number, hi: number): number =>
  v < lo ? lo : v > hi ? hi : v;

export const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Smoothstep easing on [0,1]. */
export const smoothstep = (t: number): number => {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
};

/** Map v from [inLo,inHi] to [outLo,outHi] without clamping. */
export const mapRange = (
  v: number,
  inLo: number,
  inHi: number,
  outLo: number,
  outHi: number
): number => {
  const span = inHi - inLo;
  if (Math.abs(span) < 1e-12) return outLo;
  return outLo + ((v - inLo) / span) * (outHi - outLo);
};

/** Signed shortest angular delta from `from` to `to`, in (-PI, PI]. */
export function shortestAngle(from: number, to: number): number {
  let d = (to - from) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}

export const lerpAngle = (a: number, b: number, t: number): number =>
  a + shortestAngle(a, b) * t;

// ---------------------------------------------------------------------------
// Seeded RNG — deterministic so the server + every client render the SAME
// batted-ball arc from one shared seed (the netcode "determinism" guarantee).
// ---------------------------------------------------------------------------

export type Rng = () => number;

/** mulberry32 — tiny, fast, well-distributed 32-bit PRNG. Returns [0,1). */
export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Combine integers into a stable 32-bit seed (order-sensitive). */
export function hashSeed(...nums: number[]): number {
  let h = 2166136261 >>> 0;
  for (const n of nums) {
    h ^= Math.trunc(n) >>> 0;
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** A symmetric jitter in [-mag, mag] drawn from an rng. */
export const jitter = (rng: Rng, mag: number): number => (rng() * 2 - 1) * mag;

/** Box-Muller-ish bounded gaussian (clamped to ±3σ) — for the AI error cone. */
export function gaussian(rng: Rng, mean: number, sigma: number): number {
  const u1 = Math.max(rng(), 1e-9);
  const u2 = rng();
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(TAU * u2);
  return mean + clamp(z, -3, 3) * sigma;
}

// ---------------------------------------------------------------------------
// Flick analysis — the core of the mouse-swing feel.
//
// The client feeds raw pointer samples ({t,x,y}) into a FlickAnalyzer every
// pointermove while the swing is "armed". At the contact instant it calls
// analyze() to extract the kinetic signature of the gesture. Pure data in,
// pure numbers out — no DOM — so swing feel is unit-testable.
// ---------------------------------------------------------------------------

export interface PointerSample {
  /** Timestamp in ms (performance.now() on the client; arbitrary monotonic in tests). */
  t: number;
  x: number;
  y: number;
}

export interface FlickSignature {
  /** Peak instantaneous speed over the window, in px/ms. A flick is a SPIKE. */
  vPeak: number;
  /** Unit direction of travel across the high-velocity portion of the gesture. */
  dir: Vec2;
  /** Signed path curvature (−1..1-ish): >0 hooks one way, <0 the other, 0 straight. */
  curl: number;
  /** Time (ms) of the velocity peak — used as the contact timing reference. */
  peakT: number;
  /** Number of samples that contributed (analysis is unreliable below ~3). */
  sampleCount: number;
}

export class FlickAnalyzer {
  private samples: PointerSample[] = [];
  /** Keep only samples newer than this many ms before the latest. */
  constructor(private readonly windowMs = 150) {}

  reset(): void {
    this.samples.length = 0;
  }

  push(s: PointerSample): void {
    this.samples.push(s);
    const cutoff = s.t - this.windowMs;
    while (this.samples.length > 2 && this.samples[0].t < cutoff) {
      this.samples.shift();
    }
  }

  get count(): number {
    return this.samples.length;
  }

  /**
   * Extract the flick signature from the buffered samples. Smooths velocity over
   * adjacent samples so curl reads as skill, not noise (the controls spec's
   * "2-3 sample smoothing"). Returns a zeroed signature if too few samples.
   */
  analyze(): FlickSignature {
    const s = this.samples;
    if (s.length < 3) {
      return { vPeak: 0, dir: { x: 0, y: 0 }, curl: 0, peakT: s.length ? s[s.length - 1].t : 0, sampleCount: s.length };
    }

    // Per-segment velocities (px/ms).
    const vels: { v: Vec2; speed: number; t: number }[] = [];
    for (let i = 1; i < s.length; i += 1) {
      const dt = Math.max(s[i].t - s[i - 1].t, 1e-3);
      const v = { x: (s[i].x - s[i - 1].x) / dt, y: (s[i].y - s[i - 1].y) / dt };
      vels.push({ v, speed: len(v), t: s[i].t });
    }

    // Peak speed + its direction (3-sample smoothed around the peak).
    let peakIdx = 0;
    for (let i = 1; i < vels.length; i += 1) {
      if (vels[i].speed > vels[peakIdx].speed) peakIdx = i;
    }
    const around = [vels[peakIdx - 1], vels[peakIdx], vels[peakIdx + 1]].filter(Boolean) as typeof vels;
    const smoothed = around.reduce((acc, e) => add(acc, e.v), { x: 0, y: 0 });
    const dir = normalizeVec(smoothed);
    const vPeak = vels[peakIdx].speed;
    const peakT = vels[peakIdx].t;

    // Curl: average signed turn between consecutive velocity vectors over the
    // fast half of the gesture, normalized so a hard hook ~±1.
    let curlSum = 0;
    let curlN = 0;
    const speedGate = vPeak * 0.35;
    for (let i = 1; i < vels.length; i += 1) {
      const a = vels[i - 1];
      const b = vels[i];
      if (a.speed < speedGate || b.speed < speedGate) continue;
      const na = normalizeVec(a.v);
      const nb = normalizeVec(b.v);
      curlSum += cross(na, nb); // sin(turn angle), signed
      curlN += 1;
    }
    const curl = curlN > 0 ? clamp((curlSum / curlN) * 3, -1, 1) : 0;

    return { vPeak, dir, curl, peakT, sampleCount: s.length };
  }
}

/**
 * Map a peak flick speed (px/ms) to a 0..1 power value with a soft knee so a
 * relaxed wrist-flick already produces most of the power (anti-fatigue: there
 * is no reward for flailing). `exponent` < 1 makes the low-mid range generous.
 */
export function powerFromFlick(
  vPeak: number,
  vMin: number,
  vMax: number,
  exponent = 0.8
): number {
  const t = clamp01((vPeak - vMin) / Math.max(vMax - vMin, 1e-6));
  return Math.pow(t, exponent);
}

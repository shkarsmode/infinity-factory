// Tiny offline DSP toolkit. One-shots, machine loops and percussion are baked into
// plain Float32Arrays with these helpers at load time and then played by Web Audio
// buffer sources. Everything here is pure math (no Web Audio), so it runs and is
// tested in node, and every baked sound can be loudness-normalised numerically.

export const TAU = Math.PI * 2;

export type Rng = () => number;
export type Env = (t: number) => number;
/** [frequency ratio, amplitude] */
export type Partials = ReadonlyArray<readonly [number, number]>;
/** [frequency ratio, amplitude, decay time constant in seconds] */
export type BellPartials = ReadonlyArray<readonly [number, number, number]>;

/** What a sound recipe draws into: channels (1 or 2), sample rate, seeded rng, variant. */
export interface Canvas {
  sr: number;
  ch: Float32Array[];
  r: Rng;
  v: number;
}
export type Recipe = (c: Canvas) => void;

/** Seeded PRNG (mulberry32), uniform in [0, 1). */
export function rng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const midiHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
export const dbToGain = (db: number) => Math.pow(10, db / 20);

// ---------------------------------------------------------------- envelopes

/** Linear attack over `a` seconds, then exponential decay with time constant `tau`. */
export const adExp =
  (a: number, tau: number): Env =>
  (t) =>
    t < 0 ? 0 : t < a ? t / a : Math.exp(-(t - a) / tau);

/** Smooth rise (sin^2) over `a` seconds, smooth fall to zero at `len`. */
export const bump =
  (a: number, len: number): Env =>
  (t) => {
    if (t <= 0 || t >= len) return 0;
    if (t < a) {
      const s = sin1((t / a) * 0.25);
      return s * s;
    }
    const c = sin1(0.25 + ((t - a) / (len - a)) * 0.25);
    return c * c;
  };

/** Linear attack, hold, then a short exponential release that reaches silence at hold + rel. */
export const gate =
  (a: number, hold: number, rel: number): Env =>
  (t) => {
    if (t < 0) return 0;
    if (t < a) return t / a;
    if (t < hold) return 1;
    const x = (t - hold) / rel;
    return x >= 1 ? 0 : Math.exp(-4 * x) * (1 - x);
  };

// ---------------------------------------------------------------- filters

export type FilterKind = 'lp' | 'hp' | 'bp' | 'peak' | 'ls' | 'hs';

/** RBJ cookbook biquad, direct form I (safe under per-block coefficient changes). */
export class Biquad {
  private b0 = 1;
  private b1 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;

  constructor(
    private readonly sr: number,
    private readonly kind: FilterKind,
    f: number,
    q = 0.7071,
    db = 0,
  ) {
    this.set(f, q, db);
  }

  set(f: number, q = 0.7071, db = 0): void {
    const w = (TAU * clamp(f, 10, this.sr * 0.45)) / this.sr;
    const cw = Math.cos(w);
    const sw = Math.sin(w);
    const alpha = sw / (2 * Math.max(q, 0.05));
    const A = Math.pow(10, db / 40);
    let b0: number, b1: number, b2: number, a0: number, a1: number, a2: number;
    switch (this.kind) {
      case 'lp':
        b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = b0; a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
        break;
      case 'hp':
        b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = b0; a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
        break;
      case 'bp':
        b0 = alpha; b1 = 0; b2 = -alpha; a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
        break;
      case 'peak':
        b0 = 1 + alpha * A; b1 = -2 * cw; b2 = 1 - alpha * A; a0 = 1 + alpha / A; a1 = -2 * cw; a2 = 1 - alpha / A;
        break;
      case 'ls': {
        const s = 2 * Math.sqrt(A) * (sw / 2) * Math.SQRT2;
        b0 = A * (A + 1 - (A - 1) * cw + s); b1 = 2 * A * (A - 1 - (A + 1) * cw); b2 = A * (A + 1 - (A - 1) * cw - s);
        a0 = A + 1 + (A - 1) * cw + s; a1 = -2 * (A - 1 + (A + 1) * cw); a2 = A + 1 + (A - 1) * cw - s;
        break;
      }
      default: {
        const s = 2 * Math.sqrt(A) * (sw / 2) * Math.SQRT2;
        b0 = A * (A + 1 + (A - 1) * cw + s); b1 = -2 * A * (A - 1 + (A + 1) * cw); b2 = A * (A + 1 + (A - 1) * cw - s);
        a0 = A + 1 - (A - 1) * cw + s; a1 = 2 * (A - 1 - (A + 1) * cw); a2 = A + 1 - (A - 1) * cw - s;
      }
    }
    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = a1 / a0;
    this.a2 = a2 / a0;
  }

  run(x: number): number {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

/** Filters a buffer in place. */
export function filt(buf: Float32Array, ...fs: Biquad[]): void {
  for (const f of fs) for (let i = 0; i < buf.length; i++) buf[i] = f.run(buf[i]);
}

/** Filters a periodic buffer in place so the result is still seamless when looped:
 *  one warm-up pass brings each filter to its periodic steady state first. */
export function filtLoop(buf: Float32Array, ...fs: Biquad[]): void {
  for (const f of fs) {
    for (let i = 0; i < buf.length; i++) f.run(buf[i]);
    for (let i = 0; i < buf.length; i++) buf[i] = f.run(buf[i]);
  }
}

// ---------------------------------------------------------------- noise

export function white(n: number, r: Rng): Float32Array {
  const b = new Float32Array(n);
  for (let i = 0; i < n; i++) b[i] = r() * 2 - 1;
  return b;
}

/** White to pink in place (Paul Kellet's economy filter). `loop` keeps it seamless. */
export function pinkInPlace(buf: Float32Array, loop: boolean): void {
  let b0 = 0, b1 = 0, b2 = 0;
  for (let pass = loop ? 0 : 1; pass < 2; pass++)
    for (let i = 0; i < buf.length; i++) {
      const w = buf[i];
      b0 = 0.99765 * b0 + w * 0.099046;
      b1 = 0.963 * b1 + w * 0.2965164;
      b2 = 0.57 * b2 + w * 1.0526913;
      if (pass === 1) buf[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2;
    }
}

/** White to brown (leaky integrator) in place. */
export function brownInPlace(buf: Float32Array, loop: boolean): void {
  let b = 0;
  for (let pass = loop ? 0 : 1; pass < 2; pass++)
    for (let i = 0; i < buf.length; i++) {
      const w = buf[i];
      b = (b + 0.02 * w) / 1.02;
      if (pass === 1) buf[i] = b * 3.5;
    }
}

// ---------------------------------------------------------------- generators

const ONE: Partials = [[1, 1]];

function at(n: number, i0: number, i: number, wrap: boolean): number {
  let idx = i0 + i;
  if (idx >= n) {
    if (!wrap) return -1;
    idx %= n;
  }
  return idx;
}

const SIN = (() => {
  const t = new Float32Array(4097);
  for (let i = 0; i <= 4096; i++) t[i] = Math.sin((TAU * i) / 4096);
  return t;
})();

/** sin(2 pi x) by table lookup (error below -120 dB), x in cycles. */
export function sin1(x: number): number {
  x -= Math.floor(x);
  const y = x * 4096;
  const i = y | 0;
  return SIN[i] + (SIN[i + 1] - SIN[i]) * (y - i);
}

/** Adds an additive tone. `freq` may glide; partial phases follow the fundamental. */
export function tone(
  out: Float32Array, sr: number, t0: number, dur: number,
  freq: number | ((t: number) => number), amp: Env, parts: Partials = ONE, wrap = false,
): void {
  const n = out.length;
  const i0 = Math.round(t0 * sr);
  const len = Math.round(dur * sr);
  const nyq = sr * 0.45;
  let ph = 0;
  for (let i = 0; i < len; i++) {
    const idx = at(n, i0, i, wrap);
    if (idx < 0) break;
    const t = i / sr;
    const f = typeof freq === 'number' ? freq : freq(t);
    const a = amp(t);
    if (a !== 0) {
      let s = 0;
      for (let k = 0; k < parts.length; k++) {
        const p = parts[k];
        if (f * p[0] < nyq) s += p[1] * sin1(ph * p[0]);
      }
      out[idx] += a * s;
    }
    ph += f / sr;
  }
}

/** Adds a struck, bell-like sound: each partial is an exponentially decaying sine,
 *  computed with a two-pole resonator recursion (no trig in the loop). */
export function bell(out: Float32Array, sr: number, t0: number, f: number, gain: number, parts: BellPartials, wrap = false): void {
  const n = out.length;
  const i0 = Math.round(t0 * sr);
  const att = Math.max(1, Math.round(0.0015 * sr));
  for (const [ratio, a, tau] of parts) {
    const fr = f * ratio;
    if (fr >= sr * 0.45) continue;
    const w = (TAU * fr) / sr;
    const rr = Math.exp(-1 / (tau * sr));
    const c1 = 2 * rr * Math.cos(w);
    const c2 = rr * rr;
    const len = Math.min(Math.round(tau * sr * 9.3), n);
    const y1 = gain * a * rr * Math.sin(w);
    let ym1 = 0;
    let ym2 = 0;
    for (let i = 0; i < len; i++) {
      const idx = at(n, i0, i, wrap);
      if (idx < 0) break;
      const y = i === 0 ? 0 : i === 1 ? y1 : c1 * ym1 - c2 * ym2;
      ym2 = ym1;
      ym1 = y;
      out[idx] += i < att ? (y * i) / att : y;
    }
  }
}

/** Adds filtered noise. `mod(t)` is called every 16 samples to sweep the filters. */
export function burst(
  out: Float32Array, sr: number, t0: number, dur: number, r: Rng, amp: Env,
  fs: Biquad[] = [], mod?: (t: number) => void, wrap = false,
): void {
  const n = out.length;
  const i0 = Math.round(t0 * sr);
  const len = Math.round(dur * sr);
  for (let i = 0; i < len; i++) {
    const idx = at(n, i0, i, wrap);
    if (idx < 0) break;
    const t = i / sr;
    if (mod && (i & 15) === 0) mod(t);
    let x = r() * 2 - 1;
    for (let k = 0; k < fs.length; k++) x = fs[k].run(x);
    out[idx] += amp(t) * x;
  }
}

/** Single-cycle wavetable from harmonic amplitudes (sine phase), peak-normalised. */
export class Wavetable {
  readonly t = new Float32Array(2049);
  constructor(amps: ArrayLike<number>) {
    let peak = 1e-9;
    for (let i = 0; i < 2048; i++) {
      let s = 0;
      for (let k = 0; k < amps.length; k++) s += amps[k] * Math.sin((TAU * (k + 1) * i) / 2048);
      this.t[i] = s;
      peak = Math.max(peak, Math.abs(s));
    }
    for (let i = 0; i < 2048; i++) this.t[i] /= peak;
    this.t[2048] = this.t[0];
  }
  /** phase in cycles, any value */
  at(phase: number): number {
    const x = (phase - Math.floor(phase)) * 2048;
    const i = x | 0;
    return this.t[i] + (this.t[i + 1] - this.t[i]) * (x - i);
  }
}

// ---------------------------------------------------------------- utilities

export function mixInto(dst: Float32Array, src: Float32Array, gain = 1, offset = 0): void {
  const n = Math.min(src.length, dst.length - offset);
  for (let i = 0; i < n; i++) dst[i + offset] += src[i] * gain;
}

export function peakOf(chs: Float32Array[]): number {
  let p = 0;
  for (const c of chs) for (let i = 0; i < c.length; i++) p = Math.max(p, Math.abs(c[i]));
  return p;
}

export function rmsOf(chs: Float32Array[]): number {
  let s = 0;
  let n = 0;
  for (const c of chs) {
    for (let i = 0; i < c.length; i++) s += c[i] * c[i];
    n += c.length;
  }
  return Math.sqrt(s / Math.max(1, n));
}

/** Highest RMS over a sliding 30 ms window (power averaged across channels): a
 *  simple stand-in for perceived loudness of short sounds. */
export function shortTermRms(chs: Float32Array[], sr: number): number {
  const n = chs[0].length;
  const w = Math.max(1, Math.min(n, Math.round(0.03 * sr)));
  let acc = 0;
  let best = 0;
  for (let i = 0; i < n; i++) {
    let p = 0;
    for (const c of chs) p += c[i] * c[i];
    acc += p / chs.length;
    if (i >= w) {
      let q = 0;
      for (const c of chs) q += c[i - w] * c[i - w];
      acc -= q / chs.length;
    }
    if (acc > best) best = acc;
  }
  return Math.sqrt(Math.max(0, best) / w);
}

/** Soft saturation for weight on small speakers: normalises then applies tanh. */
export function saturate(buf: Float32Array, drive: number): void {
  const p = peakOf([buf]) || 1;
  const k = 1 / Math.tanh(drive);
  for (let i = 0; i < buf.length; i++) buf[i] = Math.tanh((buf[i] / p) * drive) * k;
}

export interface FinishOpts {
  /** target short-term loudness, dBFS */
  db: number;
  lp?: number;
  hp?: number;
  peak?: number;
}

/** Final polish of a baked one-shot: DC/rumble high-pass, gentle top roll-off,
 *  loudness normalisation with a peak ceiling, click-free tail. */
export function finish(chs: Float32Array[], sr: number, o: FinishOpts): Float32Array[] {
  for (const c of chs) {
    filt(c, new Biquad(sr, 'hp', o.hp ?? 24, 0.7071));
    filt(c, new Biquad(sr, 'lp', o.lp ?? 9500, 0.7071));
  }
  const st = shortTermRms(chs, sr);
  let g = dbToGain(o.db) / Math.max(st, 1e-9);
  const pk = peakOf(chs);
  const ceil = o.peak ?? 0.95;
  if (pk * g > ceil) g = ceil / pk;
  const len = chs[0].length;
  const fade = Math.max(1, Math.min(len >> 1, Math.round(clamp(0.15 * (len / sr), 0.003, 0.08) * sr)));
  for (const c of chs) {
    for (let i = 0; i < c.length; i++) c[i] *= g;
    for (let i = 0; i < fade; i++) c[c.length - 1 - i] *= i / fade;
  }
  return chs;
}

/** Final polish of a seamless loop: periodic filtering and RMS normalisation. */
export function finishLoop(buf: Float32Array, sr: number, db: number, lp = 7000, hp = 28): Float32Array {
  filtLoop(buf, new Biquad(sr, 'hp', hp, 0.7071), new Biquad(sr, 'lp', lp, 0.7071));
  const g = dbToGain(db) / Math.max(rmsOf([buf]), 1e-9);
  const pk = peakOf([buf]);
  const k = pk * g > 0.95 ? 0.95 / pk : g;
  for (let i = 0; i < buf.length; i++) buf[i] *= k;
  return buf;
}

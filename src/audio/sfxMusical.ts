// Recipes for chimes, fanfares and the big moments. Every pitched note here uses
// only D, E and A: the generative score only visits keys that contain those three
// pitch classes, so these stingers are always consonant with whatever is playing.
import type { Sfx } from './AudioEngine';
import {
  adExp, bell, Biquad, bump, burst, clamp, midiHz, mixInto, saturate, sin1, smoothstep, TAU, tone, Wavetable,
  type BellPartials, type Partials, type Recipe,
} from './dsp';

/** Draws `fn` into a mono canvas, or twice with equal-power pan gains into stereo. */
function pan2(ch: Float32Array[], pan: number, fn: (c: Float32Array, g: number) => void): void {
  if (ch.length === 1) {
    fn(ch[0], 1);
    return;
  }
  const a = ((clamp(pan, -1, 1) + 1) * Math.PI) / 4;
  fn(ch[0], Math.cos(a));
  fn(ch[1], Math.sin(a));
}

/** Renders a tone once and places it in the stereo field (cheaper than pan2 for tones). */
function ptone(
  ch: Float32Array[], sr: number, pan: number, t0: number, dur: number,
  freq: number | ((t: number) => number), amp: (t: number) => number, parts: Partials,
): void {
  if (ch.length === 1) {
    tone(ch[0], sr, t0, dur, freq, amp, parts);
    return;
  }
  const tmp = new Float32Array(Math.round(dur * sr));
  tone(tmp, sr, 0, dur, freq, amp, parts);
  const a = ((clamp(pan, -1, 1) + 1) * Math.PI) / 4;
  const off = Math.round(t0 * sr);
  mixInto(ch[0], tmp, Math.cos(a), off);
  mixInto(ch[1], tmp, Math.sin(a), off);
}

/** A scatter of tiny high glints. */
function sparkle(ch: Float32Array[], sr: number, r: () => number, count: number, t0: number, span: number, gain: number): void {
  for (let j = 0; j < count; j++) {
    const t = t0 + r() * span;
    const f = 2400 + r() * 2600;
    const fade = 1 - (t - t0) / (span * 1.1);
    pan2(ch, r() * 2 - 1, (c, g) => bell(c, sr, t, f, g * gain * fade, [[1, 1, 0.025]]));
  }
}

const SOFT_BELL: BellPartials = [[1, 1, 0.3], [2, 0.12, 0.12], [3.99, 0.09, 0.03]];

/** Warm saw-like wave (16 harmonics, gentle roll-off) for the big phase chord. */
let warm: Wavetable | null = null;
const warmWave = () => (warm ??= new Wavetable(Array.from({ length: 16 }, (_, k) => 1 / Math.pow(k + 1, 1.25))));

export const musicalRecipes = {
  // bright coin chime, two quick notes
  cash: ({ sr, ch: [L], r, v }) => {
    const pairs = [[88, 93], [86, 93], [81, 88]] as const;
    const [a, b] = pairs[v % 3];
    burst(L, sr, 0, 0.006, r, (t) => 0.15 * Math.exp(-t / 0.0012), [new Biquad(sr, 'bp', 4800, 1)]);
    bell(L, sr, 0, midiHz(a), 0.4, [[1, 1, 0.085], [2, 0.22, 0.045], [3.01, 0.08, 0.03]]);
    bell(L, sr, 0.055, midiHz(b), 0.5, [[1, 1, 0.2], [2, 0.18, 0.09], [3.01, 0.06, 0.04]]);
  },

  // rocket ignition: pop, crackling roar opening up, a whoosh climbing away, sub rumble
  launch: ({ sr, ch, r }) => {
    ch.forEach((c, k) => {
      burst(c, sr, 0, 0.09, r, (t) => 0.8 * Math.exp(-t / 0.016), [new Biquad(sr, 'lp', 1700, 0.7)]);
      const e0 = adExp(0.003, 0.14);
      tone(c, sr, 0, 0.45, (t) => 34 + 46 * Math.exp(-t / 0.09), (t) => 0.7 * e0(t));
      const lp1 = new Biquad(sr, 'lp', 250, 0.6);
      const lp2 = new Biquad(sr, 'lp', 350, 0.6);
      let crack = 1;
      let target = 1;
      let tick = 0;
      burst(
        c, sr, 0.02, 3.1, r,
        (t) => 0.9 * smoothstep(0, 0.5, t) * Math.pow(1 - smoothstep(1.3, 3.08, t), 1.4) * crack,
        [lp1, lp2],
        (t) => {
          const f = 240 + 1500 * smoothstep(0.05, 1.5, t) * (1 - 0.55 * smoothstep(1.7, 3.0, t));
          lp1.set(f, 0.6);
          lp2.set(f * 1.5, 0.6);
          if (++tick % 10 === 0) target = 0.6 + r() * 0.8;
          crack += (target - crack) * 0.3;
        },
      );
      const bp = new Biquad(sr, 'bp', 450, 0.9);
      const w = bump(0.9, 2.3);
      burst(c, sr, 0.8, 2.3, r, (t) => 0.5 * w(t), [bp], (t) =>
        bp.set(450 + 2800 * Math.sin(Math.min(t / 1.5, 1) * Math.PI * 0.5) * (1 - 0.4 * smoothstep(1.5, 2.3, t)), 0.9),
      );
      tone(c, sr, 0, 2.7, (t) => 36 + 9 * smoothstep(0, 2, t) + k * 0.4, (t) => 0.45 * smoothstep(0, 0.25, t) * (1 - smoothstep(0.8, 2.7, t)));
    });
  },

  // rising arpeggio A4 D5 E5 A5 D6 E6 with a high shimmer and glints
  research: ({ sr, ch, r }) => {
    const parts: BellPartials = [[1, 1, 0.5], [2, 0.28, 0.22], [3, 0.1, 0.1], [4.01, 0.04, 0.06]];
    [69, 74, 76, 81, 86, 88].forEach((m, j) =>
      pan2(ch, j % 2 ? 0.4 : -0.4, (c, g) => bell(c, sr, j * 0.085, midiHz(m), g * (0.32 - j * 0.025), parts)),
    );
    ([[93, -0.5], [98, 0.5]] as const).forEach(([m, p], j) => {
      const e = bump(0.6, 1.6);
      ptone(ch, sr, p, 0.35, 1.6, midiHz(m), (t) => 0.05 * e(t) * (0.6 + 0.4 * Math.sin(TAU * 6.5 * t + j * 2)), [[1, 1]]);
    });
    sparkle(ch, sr, r, 22, 0.25, 1.2, 0.035);
  },

  // the biggest moment: sub boom, then a D power chord with ninths over five octaves
  // that hits, breathes in and swells open, with shimmer voices and a falling cascade
  phase: ({ sr, ch, r }) => {
    const n = ch[0].length;
    const boom = new Float32Array(n);
    tone(boom, sr, 0, 2.4, (t) => 29 + 48 * Math.exp(-t / 0.11), adExp(0.004, 0.55), [[1, 1], [2, 0.12]]);
    burst(boom, sr, 0, 0.4, r, (t) => 0.5 * Math.exp(-t / 0.07), [new Biquad(sr, 'lp', 420, 0.7), new Biquad(sr, 'lp', 420, 0.7)]);
    saturate(boom, 1.6);
    for (const c of ch) mixInto(c, boom, 0.85);

    const notes = [38, 45, 50, 57, 62, 64, 69, 74, 76];
    const amps = [0.55, 0.45, 0.4, 0.34, 0.3, 0.22, 0.24, 0.2, 0.14];
    const V = notes.length * 2;
    const ph = new Float64Array(V);
    const inc = new Float64Array(V);
    const gl = new Float64Array(V);
    const gr = new Float64Array(V);
    for (let k = 0; k < V; k++) {
      const j = k >> 1;
      const s = k & 1 ? 1 : -1;
      const p = clamp((j % 2 ? 0.3 : -0.3) + s * 0.25, -1, 1);
      const a = ((p + 1) * Math.PI) / 4;
      const g = amps[j] * Math.SQRT1_2;
      ph[k] = r();
      inc[k] = (midiHz(notes[j]) * Math.pow(2, (s * (5 + (j % 3))) / 1200)) / sr;
      gl[k] = g * Math.cos(a);
      gr[k] = g * Math.sin(a);
    }
    const env = (t: number) => {
      if (t < 0.025) return 0.45 * (t / 0.025);
      if (t < 0.3) return 0.45 - 0.15 * smoothstep(0.025, 0.3, t);
      if (t < 1.6) return 0.3 + 0.7 * smoothstep(0.3, 1.6, t);
      if (t < 2.9) return 1;
      return Math.exp(-(t - 2.9) / 0.45) * (1 - smoothstep(4.2, 4.6, t));
    };
    const cutoff = (t: number) =>
      t < 0.3 ? 1800 - 1000 * (t / 0.3) : t < 1.6 ? 800 + 3400 * smoothstep(0.3, 1.6, t) : 4200 - 1600 * smoothstep(1.6, 4.2, t);
    const T = warmWave().t;
    const lpl = new Biquad(sr, 'lp', 1800, 0.8);
    const lpr = new Biquad(sr, 'lp', 1800, 0.8);
    const [L, R] = ch.length > 1 ? ch : [ch[0], ch[0]];
    let e = 0;
    for (let i = 0; i < n; i++) {
      if ((i & 31) === 0) {
        const t = i / sr;
        const fc = cutoff(t);
        lpl.set(fc, 0.8);
        lpr.set(fc, 0.8);
        e = env(t);
        if (t > 3 && e < 1e-5) break;
      }
      let sl = 0;
      let sr2 = 0;
      for (let k = 0; k < V; k++) {
        let x = ph[k] + inc[k];
        if (x >= 1) x -= 1;
        ph[k] = x;
        const y = x * 2048;
        const q = y | 0;
        const w = T[q] + (T[q + 1] - T[q]) * (y - q);
        sl += w * gl[k];
        sr2 += w * gr[k];
      }
      L[i] += lpl.run(sl * e);
      R[i] += lpr.run(sr2 * e);
    }

    ([[81, -0.6], [86, 0.6], [88, -0.3], [93, 0.3]] as const).forEach(([m, p], j) => {
      const e = bump(1.0, 3.6 - j * 0.1);
      const f0 = midiHz(m);
      ptone(ch, sr, p, 0.8 + j * 0.12, 3.6, (t) => f0 * (1 + 0.003 * sin1(5.2 * t + j / TAU)), (t) => 0.045 * e(t), [[1, 1], [2, 0.08]]);
    });
    [100, 98, 93, 88, 86, 81, 76].forEach((m, j) =>
      pan2(ch, j % 2 ? 0.45 : -0.45, (c, g) => bell(c, sr, 0.9 + j * 0.13, midiHz(m), g * 0.09, [[1, 1, 0.35], [2, 0.15, 0.12]])),
    );
    ch.forEach((c) => {
      const e = bump(1.3, 4.4);
      burst(c, sr, 0.2, 4.4, r, (t) => 0.07 * e(t), [new Biquad(sr, 'bp', 1800, 0.5)]);
    });
  },

  // short sparkle: quick A5 D6 E6 A6 run and glints
  unlock: ({ sr, ch, r }) => {
    [81, 86, 88, 93].forEach((m, j) =>
      pan2(ch, j % 2 ? 0.35 : -0.35, (c, g) => bell(c, sr, j * 0.042, midiHz(m), g * (0.32 - j * 0.04), [[1, 1, 0.26], [2, 0.18, 0.1], [3.01, 0.06, 0.05]])),
    );
    sparkle(ch, sr, r, 16, 0.05, 0.45, 0.03);
  },

  // two-note notification, a rising fourth
  order_new: ({ sr, ch: [L] }) => {
    bell(L, sr, 0, midiHz(81), 0.42, SOFT_BELL);
    bell(L, sr, 0.12, midiHz(86), 0.48, SOFT_BELL);
  },

  // short reward fanfare: D5 E5 A5 run, a ringing chord with a soft brass pad under it
  order_done: ({ sr, ch, r }) => {
    const run: BellPartials = [[1, 1, 0.35], [2, 0.2, 0.15], [3, 0.07, 0.06]];
    [74, 76, 81].forEach((m, j) => pan2(ch, (j - 1) * 0.3, (c, g) => bell(c, sr, j * 0.085, midiHz(m), g * 0.3, run)));
    const fin: BellPartials = [[1, 1, 0.6], [2, 0.2, 0.25], [3, 0.06, 0.1]];
    ([[86, 0], [81, -0.4], [88, 0.4], [74, 0]] as const).forEach(([m, p]) =>
      pan2(ch, p, (c, g) => bell(c, sr, 0.27, midiHz(m), g * 0.24, fin)),
    );
    const e = bump(0.12, 1.15);
    [62, 69, 74].forEach((m, j) =>
      ptone(ch, sr, (j - 1) * 0.4, 0.27, 1.15, midiHz(m), (t) => 0.09 * e(t), [[1, 1], [2, 0.5], [3, 0.3], [4, 0.18], [5, 0.1]]),
    );
    sparkle(ch, sr, r, 12, 0.3, 0.6, 0.025);
  },

  // gentle chime, E5 then A5
  tutorial: ({ sr, ch: [L] }) => {
    const parts: BellPartials = [[1, 1, 0.55], [2, 0.16, 0.2], [3.01, 0.04, 0.08]];
    bell(L, sr, 0, midiHz(76), 0.38, parts);
    bell(L, sr, 0.16, midiHz(81), 0.3, parts);
  },

  // land purchase: a deep rubber stamp, then a bright two-bell chime
  sector: ({ sr, ch, r }) => {
    const stamp = new Float32Array(ch[0].length);
    tone(stamp, sr, 0, 0.6, (t) => 46 + 44 * Math.exp(-t / 0.05), adExp(0.002, 0.11));
    burst(stamp, sr, 0, 0.06, r, (t) => 0.6 * Math.exp(-t / 0.018), [new Biquad(sr, 'bp', 700, 0.8)]);
    bell(stamp, sr, 0, 215, 0.35, [[1, 1, 0.05], [1.9, 0.5, 0.03]]);
    saturate(stamp, 1.4);
    for (const c of ch) mixInto(c, stamp, 0.75);
    const parts: BellPartials = [[1, 1, 0.6], [2, 0.18, 0.22], [3.01, 0.05, 0.08]];
    pan2(ch, -0.25, (c, g) => bell(c, sr, 0.14, midiHz(86), g * 0.26, parts));
    pan2(ch, 0.25, (c, g) => bell(c, sr, 0.15, midiHz(93), g * 0.18, parts));
    pan2(ch, 0, (c, g) => bell(c, sr, 0.27, midiHz(88), g * 0.14, parts));
  },

  // mystical shimmer: glass-harmonica voices with vibrato, a breathy rise, a low swell
  boon: ({ sr, ch, r }) => {
    ([[76, -0.5], [81, 0.5], [86, -0.2], [88, 0.3]] as const).forEach(([m, p], j) => {
      const t0 = j * 0.16;
      const len = 2.3 - t0;
      const e = bump(0.45, len);
      const f0 = midiHz(m);
      const trem = 3 + j * 0.7;
      ptone(
        ch, sr, p, t0, len,
        (t) => f0 * (1 + 0.004 * sin1(4.6 * t + j * 0.27)),
        (t) => 0.11 * e(t) * (0.75 + 0.25 * sin1(trem * t)),
        [[1, 1], [2, 0.12], [3, 0.04]],
      );
    });
    const el = bump(0.6, 2.2);
    ptone(ch, sr, 0, 0, 2.2, midiHz(50), (t) => 0.14 * el(t), [[1, 1], [1.5, 0.3]]);
    ch.forEach((c) => {
      const bp = new Biquad(sr, 'bp', 800, 1.2);
      const e = bump(1.0, 2.2);
      burst(c, sr, 0.1, 2.2, r, (t) => 0.12 * e(t), [bp], (t) => bp.set(800 + 1700 * smoothstep(0, 1.6, t), 1.2));
    });
    sparkle(ch, sr, r, 20, 0.2, 1.6, 0.028);
  },

  // neutral ping (A5)
  notify: ({ sr, ch: [L] }) => {
    bell(L, sr, 0, midiHz(81), 0.45, [[1, 1, 0.22], [2, 0.22, 0.08], [3.01, 0.05, 0.04]]);
  },
} satisfies Partial<Record<Sfx, Recipe>>;

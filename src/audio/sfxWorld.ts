// Recipes for UI ticks and mechanical world one-shots. Each recipe adds into the
// canvas channels; sfx.ts then normalises loudness and trims the tail.
import type { Sfx } from './AudioEngine';
import { adExp, bell, Biquad, bump, burst, gate, midiHz, mixInto, saturate, smoothstep, TAU, tone, type Partials, type Recipe } from './dsp';

const BUZZ: Partials = [[1, 1], [2, 0.5], [3, 0.33], [4, 0.2], [5, 0.12], [6, 0.06]];
const SERVO: Partials = [[1, 1], [2, 0.5], [3, 0.32], [4, 0.2], [5, 0.12]];

export const worldRecipes = {
  // crisp but soft tick: a short pitched click with a little bandpassed air
  ui_click: ({ sr, ch: [L], r }) => {
    const f = 1750 * (1 + (r() - 0.5) * 0.03);
    bell(L, sr, 0, f, 0.55, [[1, 1, 0.011], [2.03, 0.22, 0.006]]);
    bell(L, sr, 0, f * 0.5, 0.3, [[1, 1, 0.018]]);
    burst(L, sr, 0, 0.012, r, (t) => Math.exp(-t / 0.0022), [new Biquad(sr, 'bp', 3300, 1.1)]);
  },

  // barely there: a tiny rising sine blip
  ui_hover: ({ sr, ch: [L] }) => {
    tone(L, sr, 0, 0.045, (t) => 1500 + 4000 * t, adExp(0.004, 0.011), [[1, 1], [2, 0.1]]);
  },

  // soft swish up: bandpassed noise sweeping upwards with a faint tonal glide
  ui_open: ({ sr, ch: [L], r }) => {
    const bp = new Biquad(sr, 'bp', 480, 1.4);
    burst(L, sr, 0, 0.3, r, bump(0.12, 0.3), [bp], (t) => bp.set(480 * Math.pow(5.5, t / 0.3), 1.4));
    const e = bump(0.1, 0.26);
    tone(L, sr, 0, 0.26, (t) => 440 * Math.pow(2, t / 0.26), (t) => 0.09 * e(t), [[1, 1], [2, 0.25]]);
  },

  // soft swish down
  ui_close: ({ sr, ch: [L], r }) => {
    const bp = new Biquad(sr, 'bp', 2600, 1.4);
    burst(L, sr, 0, 0.28, r, bump(0.05, 0.28), [bp], (t) => bp.set(2600 * Math.pow(1 / 5.5, t / 0.28), 1.4));
    const e = bump(0.04, 0.24);
    tone(L, sr, 0, 0.24, (t) => 820 * Math.pow(0.5, t / 0.24), (t) => 0.08 * e(t), [[1, 1], [2, 0.25]]);
  },

  // gentle low double buzz (harmonics rolled off by the recipe low-pass)
  ui_error: ({ sr, ch: [L] }) => {
    tone(L, sr, 0, 0.13, 147, gate(0.006, 0.09, 0.04), BUZZ);
    tone(L, sr, 0.15, 0.13, 139, gate(0.006, 0.09, 0.04), BUZZ);
  },

  // holographic blip (A5 + E6 sliding into pitch) and a soft mechanical latch
  place: ({ sr, ch: [L], r }) => {
    const e1 = adExp(0.004, 0.075);
    tone(
      L, sr, 0, 0.32,
      (t) => 880 * Math.pow(2, ((Math.min(t / 0.03, 1) - 1) * 3) / 12) * (1 + 0.004 * Math.sin(TAU * 31 * t)),
      (t) => 0.42 * e1(t),
      [[1, 1], [1.4983, 0.55], [2, 0.15]],
    );
    const t0 = 0.05 + r() * 0.008;
    burst(L, sr, t0, 0.025, r, (t) => 0.55 * Math.exp(-t / 0.0035), [new Biquad(sr, 'bp', 2000, 1.3)]);
    const e2 = adExp(0.0015, 0.028);
    tone(L, sr, t0, 0.14, (t) => 120 + 90 * Math.exp(-t / 0.03), (t) => 0.75 * e2(t));
    bell(L, sr, t0 + 0.002, 1240 + r() * 80, 0.1, [[1, 1, 0.03], [2.32, 0.6, 0.018]]);
  },

  // a tiny tick per belt tile
  belt: ({ sr, ch: [L], r, v }) => {
    burst(L, sr, 0, 0.02, r, (t) => 0.6 * Math.exp(-t / 0.0028), [new Biquad(sr, 'bp', 1150 + v * 170, 1.2)]);
    const e = adExp(0.001, 0.009);
    tone(L, sr, 0, 0.045, 360 + v * 40 + r() * 20, (t) => 0.55 * e(t), [[1, 1], [2.71, 0.3]]);
  },

  // building lands: saturated low thud, metallic clank, then pebbles and dust settling
  land: ({ sr, ch, r, v }) => {
    const thud = new Float32Array(ch[0].length);
    const e = adExp(0.003, 0.2 + v * 0.03);
    tone(thud, sr, 0, 1.0, (t) => 42 + 58 * Math.exp(-t / 0.045), e, [[1, 1], [2, 0.15]]);
    burst(thud, sr, 0, 0.3, r, (t) => 0.35 * Math.exp(-t / 0.05), [new Biquad(sr, 'lp', 300, 0.8), new Biquad(sr, 'lp', 300, 0.8)]);
    saturate(thud, 1.8);
    const base = [300, 340, 275][v % 3] * (1 + (r() - 0.5) * 0.04);
    ch.forEach((c, k) => {
      mixInto(c, thud, 0.8);
      const d = 0.012 + k * 0.004 + r() * 0.003;
      bell(c, sr, d, base * (1 + k * 0.012), 0.22, [[1, 1, 0.32], [2.37, 0.7, 0.22], [4.13, 0.4, 0.14], [6.07, 0.2, 0.08]]);
      burst(c, sr, d, 0.04, r, (t) => 0.35 * Math.exp(-t / 0.006), [new Biquad(sr, 'bp', 2500, 1)]);
      for (let g = 0; g < 26; g++) {
        const t0 = 0.04 + Math.pow(r(), 1.7) * 0.8;
        const a = 0.3 * (1 - t0 / 0.95) * (0.4 + r() * 0.6);
        burst(c, sr, t0, 0.008, r, (t) => a * Math.exp(-t / 0.0016), [new Biquad(sr, 'bp', 1800 + r() * 2600, 1.6)]);
      }
      const dust = bump(0.12, 0.95);
      burst(c, sr, 0.03, 0.95, r, (t) => 0.12 * dust(t), [new Biquad(sr, 'bp', 1400, 0.6)]);
    });
  },

  // deconstruct: a reversed whoosh that dematerialises, then parts clatter down
  remove: ({ sr, ch, r, v }) => {
    const T = 0.42 + v * 0.04;
    ch.forEach((c, k) => {
      const bp = new Biquad(sr, 'bp', 280, 1.1);
      burst(
        c, sr, 0, T + 0.01, r,
        (t) => 0.9 * Math.pow(Math.min(t / T, 1), 2.6) * Math.min(1, (T + 0.01 - t) / 0.012),
        [bp],
        (t) => bp.set(280 * Math.pow(11, Math.min(t / T, 1)), 1.1),
      );
      tone(
        c, sr, 0, T,
        (t) => 200 * Math.pow(4.5, t / T) * (1 + k * 0.006),
        (t) => 0.16 * Math.pow(t / T, 2) * (0.75 + 0.25 * Math.sin(TAU * 26 * t)) * Math.min(1, (T - t) / 0.01),
        [[1, 1], [2, 0.3]],
      );
      let t0 = T + 0.005 + k * 0.012;
      for (let j = 0; j < 4; j++) {
        bell(c, sr, t0, 480 + r() * 820, 0.2 * (1 - j * 0.17), [[1, 1, 0.055], [2.41, 0.6, 0.04], [3.93, 0.3, 0.025]]);
        burst(c, sr, t0, 0.015, r, (t) => 0.3 * Math.exp(-t / 0.003), [new Biquad(sr, 'bp', 2300, 1.2)]);
        t0 += 0.028 + r() * 0.05;
      }
      const e = adExp(0.002, 0.07);
      tone(c, sr, T, 0.3, (t) => 52 + 70 * Math.exp(-t / 0.05), (t) => 0.55 * e(t));
    });
  },

  // short servo whirr with gear buzz and a stop click
  rotate: ({ sr, ch: [L], r }) => {
    const g = gate(0.02, 0.15, 0.05);
    const f0 = 290 + r() * 20;
    tone(L, sr, 0, 0.21, (t) => f0 + 150 * smoothstep(0, 0.17, t), (t) => 0.4 * g(t) * (0.78 + 0.22 * Math.sin(TAU * 52 * t)), SERVO);
    burst(L, sr, 0.19, 0.012, r, (t) => 0.18 * Math.exp(-t / 0.002), [new Biquad(sr, 'bp', 2100, 1.4)]);
  },

  // relay clunk, then an electrical whine winding down and the mains hum dropping out
  power_down: ({ sr, ch: [L], r }) => {
    const e0 = adExp(0.002, 0.04);
    tone(L, sr, 0, 0.14, (t) => 55 + 70 * Math.exp(-t / 0.035), (t) => 0.6 * e0(t));
    burst(L, sr, 0, 0.02, r, (t) => 0.35 * Math.exp(-t / 0.004), [new Biquad(sr, 'bp', 1500, 1.2)]);
    tone(L, sr, 0.02, 1.6, (t) => 70 + 820 * Math.exp(-t / 0.42), (t) => 0.3 * Math.min(1, t / 0.02) * Math.exp(-t / 0.55), [[1, 1], [2, 0.28], [3, 0.2], [5, 0.06]]);
    tone(L, sr, 0, 1.1, (t) => 110 * (1 - 0.4 * smoothstep(0, 1.1, t)), (t) => 0.22 * Math.exp(-t / 0.32), [[1, 1], [2, 0.5], [3, 0.3]]);
  },

  // hum spinning up, a rising whine, and a soft confirmation ding (A5)
  power_up: ({ sr, ch: [L] }) => {
    tone(L, sr, 0, 1.45, (t) => 55 + 110 * smoothstep(0, 0.9, t), (t) => 0.36 * smoothstep(0, 0.25, t) * (1 - smoothstep(1.0, 1.45, t)), [[1, 1], [2, 0.6], [3, 0.35], [4, 0.15]]);
    tone(L, sr, 0.05, 1.3, (t) => 300 * Math.pow(4, smoothstep(0, 1, t)), (t) => 0.12 * smoothstep(0, 0.4, t) * (1 - smoothstep(0.85, 1.3, t)), [[1, 1], [2, 0.2]]);
    bell(L, sr, 1.0, 880, 0.12, [[1, 1, 0.25], [2, 0.2, 0.1]]);
  },

  // soft resonant thrum in key with the Engine drone (D3, A2 or A3)
  deliver: ({ sr, ch: [L], r, v }) => {
    const f = midiHz([50, 45, 57][v % 3]);
    const e = adExp(0.008, 0.13);
    tone(L, sr, 0, 0.6, f, (t) => 0.5 * e(t) * (1 + 0.22 * Math.sin(TAU * 9 * t)), [[1, 1], [2, 0.45], [3, 0.15]]);
    const e2 = adExp(0.004, 0.06);
    burst(L, sr, 0, 0.35, r, (t) => 4 * e2(t), [new Biquad(sr, 'bp', f * 2, 6)]);
  },
} satisfies Partial<Record<Sfx, Recipe>>;

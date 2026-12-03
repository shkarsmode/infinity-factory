// Muted percussion for the score: soft, short and dark, baked once.
import { adExp, bell, Biquad, burst, finish, rng, saturate, tone } from './dsp';

export type Perc = 'kick' | 'rim' | 'shaker' | 'tick';
export const PERCS: Perc[] = ['kick', 'rim', 'shaker', 'tick'];

export function bakePerc(name: Perc, sr: number): Float32Array {
  const r = rng(0x9e5c + name.length * 101);
  switch (name) {
    case 'kick': {
      // felt-mallet kick: low sine drop with a little saturation, no click
      const out = new Float32Array(Math.round(0.45 * sr));
      tone(out, sr, 0, 0.45, (t) => 44 + 46 * Math.exp(-t / 0.03), adExp(0.003, 0.12), [[1, 1], [2, 0.1]]);
      burst(out, sr, 0, 0.02, r, (t) => 0.12 * Math.exp(-t / 0.004), [new Biquad(sr, 'lp', 900, 0.7)]);
      saturate(out, 1.3);
      return finish([out], sr, { db: -14, lp: 2500, hp: 28 })[0];
    }
    case 'rim': {
      // muted wood block
      const out = new Float32Array(Math.round(0.12 * sr));
      bell(out, sr, 0, 820, 0.5, [[1, 1, 0.018], [2.3, 0.4, 0.01]]);
      burst(out, sr, 0, 0.02, r, (t) => 0.4 * Math.exp(-t / 0.004), [new Biquad(sr, 'bp', 1600, 1.2)]);
      return finish([out], sr, { db: -20, lp: 5000 })[0];
    }
    case 'shaker': {
      const out = new Float32Array(Math.round(0.09 * sr));
      const e = (t: number) => (t < 0.012 ? t / 0.012 : Math.exp(-(t - 0.012) / 0.022));
      burst(out, sr, 0, 0.09, r, e, [new Biquad(sr, 'bp', 4800, 0.9), new Biquad(sr, 'lp', 7500, 0.7)]);
      return finish([out], sr, { db: -24, lp: 8000, hp: 1500 })[0];
    }
    default: {
      // tiny muted metal tick, the "mechanical" seasoning
      const out = new Float32Array(Math.round(0.08 * sr));
      bell(out, sr, 0, 2350, 0.4, [[1, 1, 0.012], [1.73, 0.5, 0.008]]);
      burst(out, sr, 0, 0.01, r, (t) => 0.3 * Math.exp(-t / 0.002), [new Biquad(sr, 'bp', 3500, 1.2)]);
      return finish([out], sr, { db: -24, lp: 7000, hp: 400 })[0];
    }
  }
}

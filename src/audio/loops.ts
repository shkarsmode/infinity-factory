// Baked, perfectly periodic loops for the machine beds and night crickets, plus the
// short accents that the bed controller sprinkles in at random. Periodicity: noise
// is filtered in its periodic steady state, tones use a whole number of cycles per
// loop, modulators a whole number of periods, and event tails wrap to the start.
import {
  adExp, bell, Biquad, bump, burst, filt, filtLoop, finish, finishLoop, rmsOf, rng, sin1, smoothstep, TAU, tone, white,
  type Partials, type Rng,
} from './dsp';

export type BedLoop = 'extractor' | 'smelter' | 'press' | 'foundry' | 'assembler' | 'generator' | 'refinery' | 'fusion' | 'port' | 'belts';
export type Accent = 'foundry_ring' | 'smelter_pop' | 'assembler_whir' | 'refinery_steam' | 'port_hiss';

/** Sample rate for beds: they are low-passed well below 12 kHz anyway. */
export const LOOP_SR = 24000;
/** All loops are normalised to this RMS; the bed controller sets relative levels. */
export const LOOP_DB = -20;

export const LOOP_LEN: Record<BedLoop, number> = {
  extractor: 4, smelter: 6, press: 3.2, foundry: 7, assembler: 4.8, generator: 4, refinery: 5, fusion: 8, port: 6, belts: 3,
};

export const ACCENT_VARIANTS: Record<Accent, number> = {
  foundry_ring: 3, smelter_pop: 3, assembler_whir: 2, refinery_steam: 2, port_hiss: 2,
};

const SERVO: Partials = [[1, 1], [2, 0.5], [3, 0.32], [4, 0.2], [5, 0.12]];

/** Periodic filtered noise scaled to unit RMS. */
function noiseLoop(n: number, r: Rng, ...fs: Biquad[]): Float32Array {
  const b = white(n, r);
  filtLoop(b, ...fs);
  const k = 1 / Math.max(rmsOf([b]), 1e-9);
  for (let i = 0; i < n; i++) b[i] *= k;
  return b;
}

/** Adds `src` at `t0`, wrapping past the end. */
function addWrap(out: Float32Array, src: Float32Array, sr: number, t0: number): void {
  const n = out.length;
  const i0 = Math.round(t0 * sr);
  for (let i = 0; i < src.length; i++) out[(i0 + i) % n] += src[i];
}

/** sin(TAU * c * t / L): a modulator with a whole number of periods per loop. */
const per = (c: number, t: number, L: number, ph = 0) => sin1((c * t) / L + ph);

type LoopRecipe = (out: Float32Array, sr: number, L: number, r: Rng) => number;

// Each recipe fills `out` and returns the low-pass cutoff used by finishLoop.
const LOOPS: Record<BedLoop, LoopRecipe> = {
  // low drill rumble breathing at the rotation rate, a drill tone, a slow thump every 1.33 s
  extractor(out, sr, L, r) {
    const n = out.length;
    const rum = noiseLoop(n, r, new Biquad(sr, 'lp', 150, 0.7), new Biquad(sr, 'lp', 150, 0.7));
    const grind = noiseLoop(n, r, new Biquad(sr, 'bp', 600, 1.2));
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const bite = 0.6 + 0.4 * per(30, t, L, 0.16);
      out[i] = 0.5 * rum[i] * (1 + 0.25 * per(30, t, L)) + 0.12 * grind[i] * bite * bite;
    }
    tone(out, sr, 0, L, 294 / L, (t) => 0.12 * (1 + 0.2 * per(4, t, L)), [[1, 1], [2, 0.4], [3, 0.2]], true);
    const e = adExp(0.004, 0.11);
    for (let k = 0; k < 3; k++) {
      const t0 = (k * L) / 3;
      tone(out, sr, t0, 0.6, (t) => 45 + 40 * Math.exp(-t / 0.035), (t) => 0.8 * e(t), [[1, 1], [2, 0.2]], true);
      burst(out, sr, t0, 0.12, r, (t) => 0.3 * Math.exp(-t / 0.03), [new Biquad(sr, 'lp', 500, 0.7)], undefined, true);
    }
    return 3000;
  },

  // furnace roar: low-passed noise with a gentle irregular flicker and a few crackles
  smelter(out, sr, L, r) {
    const n = out.length;
    const roar = noiseLoop(n, r, new Biquad(sr, 'lp', 420, 0.6), new Biquad(sr, 'lp', 700, 0.5));
    const body = noiseLoop(n, r, new Biquad(sr, 'bp', 110, 1.5));
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const fl = 1 + 0.18 * (0.5 * per(3, t, L, 0.16) + 0.3 * per(11, t, L, 0.32) + 0.2 * per(23, t, L, 0.64));
      out[i] = 0.55 * roar[i] * fl + 0.35 * body[i];
    }
    for (let k = 0; k < 12; k++) {
      const a = 0.15 + r() * 0.2;
      burst(out, sr, r() * L, 0.01, r, (t) => a * Math.exp(-t / 0.002), [new Biquad(sr, 'bp', 1800 + r() * 1400, 1)], undefined, true);
    }
    return 4000;
  },

  // press cycle: clank, hydraulic pressurising hiss, lighter clank, release hiss
  press(out, sr, L, r) {
    const clank = (t0: number, f: number, g: number) => {
      bell(out, sr, t0, f, g, [[1, 1, 0.12], [2.76, 0.5, 0.08], [5.4, 0.25, 0.05]], true);
      burst(out, sr, t0, 0.02, r, (t) => g * 1.2 * Math.exp(-t / 0.004), [new Biquad(sr, 'bp', 1800, 1)], undefined, true);
      const e = adExp(0.002, 0.04);
      tone(out, sr, t0, 0.2, (t) => 60 + 60 * Math.exp(-t / 0.03), (t) => g * 1.1 * e(t), [[1, 1]], true);
    };
    // hydraulic idle under everything
    const n = out.length;
    const idle = noiseLoop(n, r, new Biquad(sr, 'lp', 400, 0.7), new Biquad(sr, 'lp', 600, 0.7));
    for (let i = 0; i < n; i++) out[i] += 0.1 * idle[i] * (1 + 0.3 * per(2, i / sr, L));
    clank(0, 260, 0.13);
    clank(1.6, 205, 0.085);
    const bp1 = new Biquad(sr, 'bp', 2200, 1);
    const e1 = bump(0.5, 0.95);
    burst(out, sr, 0.15, 0.95, r, (t) => 0.3 * e1(t), [bp1], (t) => bp1.set(2200 + (1000 * t) / 0.95, 1), true);
    const bp2 = new Biquad(sr, 'bp', 3000, 1);
    const e2 = bump(0.08, 0.8);
    burst(out, sr, 1.7, 0.8, r, (t) => 0.24 * e2(t), [bp2], (t) => bp2.set(3000 - (1500 * t) / 0.8, 1), true);
    tone(out, sr, 0, L, 315 / L, (t) => 0.05 * (0.6 + 0.4 * per(1, t, L)), [[1, 1], [2, 0.3]], true);
    return 5000;
  },

  // deep roar with a slow surge and a hum (metal rings come as random accents)
  foundry(out, sr, L, r) {
    const n = out.length;
    const roar = noiseLoop(n, r, new Biquad(sr, 'lp', 220, 0.7), new Biquad(sr, 'lp', 300, 0.7));
    const mid = noiseLoop(n, r, new Biquad(sr, 'bp', 500, 0.7));
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      out[i] = 0.6 * roar[i] * (1 + 0.25 * per(2, t, L)) + 0.18 * mid[i] * (1 + 0.3 * per(9, t, L, 0.2) * per(5, t, L));
    }
    tone(out, sr, 0, L, 385 / L, () => 0.06, [[1, 1], [2, 0.5], [3, 0.2]], true);
    return 2500;
  },

  // motor hum, two servo whirs and a pattern of light ticks with a pneumatic puff
  assembler(out, sr, L, r) {
    const n = out.length;
    const air = noiseLoop(n, r, new Biquad(sr, 'bp', 1200, 0.5));
    for (let i = 0; i < n; i++) out[i] = 0.05 * air[i] * (1 + 0.2 * per(3, i / sr, L));
    tone(out, sr, 0, L, 528 / L, () => 0.08, [[1, 1], [2, 0.4], [3, 0.2]], true);
    const whir = (t0: number, f0: number, f1: number, dur: number, g: number) => {
      const tmp = new Float32Array(Math.round(dur * sr));
      const e = bump(0.06, dur);
      tone(tmp, sr, 0, dur, (t) => f0 + (f1 - f0) * smoothstep(0, dur, t), (t) => g * e(t), SERVO);
      filt(tmp, new Biquad(sr, 'bp', 1000, 0.8));
      addWrap(out, tmp, sr, t0);
    };
    whir(0.3, 260, 520, 0.45, 0.2);
    whir(2.6, 400, 260, 0.35, 0.17);
    for (const t0 of [1.0, 1.15, 1.3, 1.9, 3.3, 3.45, 4.1]) {
      bell(out, sr, t0, 2600 + r() * 300, 0.11, [[1, 1, 0.004], [1.6, 0.5, 0.003]], true);
      burst(out, sr, t0, 0.006, r, (t) => 0.08 * Math.exp(-t / 0.0015), [new Biquad(sr, 'bp', 3000, 1)], undefined, true);
    }
    const ep = bump(0.02, 0.14);
    burst(out, sr, 2.2, 0.14, r, (t) => 0.12 * ep(t), [new Biquad(sr, 'bp', 1500, 0.7)], undefined, true);
    return 6000;
  },

  // steady 55 Hz hum with harmonics, a slow beat, combustion chug and fan air
  generator(out, sr, L, r) {
    const n = out.length;
    tone(out, sr, 0, L, 220 / L, () => 0.3, [[1, 1], [2, 0.8], [3, 0.35], [4, 0.3], [6, 0.12], [8, 0.06]], true);
    tone(out, sr, 0, L, 441 / L, () => 0.08, [[1, 1]], true);
    const chug = noiseLoop(n, r, new Biquad(sr, 'lp', 300, 0.7));
    const fan = noiseLoop(n, r, new Biquad(sr, 'bp', 900, 0.6));
    for (let i = 0; i < n; i++) {
      const p = 0.5 + 0.5 * per(24, i / sr, L);
      out[i] += 0.25 * chug[i] * p * p * p + 0.05 * fan[i];
    }
    return 2500;
  },

  // bubbling with little rising bloops, hissing steam swells, a low boil
  refinery(out, sr, L, r) {
    const n = out.length;
    const e = adExp(0.002, 0.012);
    for (let k = 0; k < 90; k++) {
      const f0 = 250 + r() * 600;
      const a = 0.1 + r() * 0.15;
      tone(out, sr, r() * L, 0.04, (t) => f0 * (1 + (0.6 * t) / 0.04), (t) => a * e(t), [[1, 1]], true);
    }
    const steam = noiseLoop(n, r, new Biquad(sr, 'hp', 1400, 0.7), new Biquad(sr, 'lp', 5200, 0.7));
    const boil = noiseLoop(n, r, new Biquad(sr, 'lp', 180, 0.7));
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      out[i] += 0.1 * steam[i] * (1 + 0.4 * per(1, t, L)) * (1 + 0.15 * per(13, t, L)) + 0.3 * boil[i] * (1 + 0.3 * per(35, t, L));
    }
    return 5500;
  },

  // deep drone on D pulsing every 2 s, with a faint high shimmer
  fusion(out, sr, L) {
    const pulse = (t: number) => {
      const c = 0.5 + 0.5 * Math.cos((TAU * 4 * t) / L);
      return 0.55 + 0.45 * c * c;
    };
    tone(out, sr, 0, L, 294 / L, (t) => 0.4 * pulse(t), [[1, 1], [2, 0.7], [3, 0.35], [4, 0.25]], true);
    tone(out, sr, 0, L, 589 / L, (t) => 0.25 * pulse(t), [[1, 1]], true);
    tone(out, sr, 0, L, 9397 / L, (t) => 0.02 * (0.6 + 0.4 * per(33, t, L)), [[1, 1]], true);
    tone(out, sr, 0, L, 14080 / L, (t) => 0.015 * (0.6 + 0.4 * per(29, t, L, 0.16)), [[1, 1]], true);
    tone(out, sr, 0, L, 18794 / L, () => 0.008, [[1, 1]], true);
    return 6000;
  },

  // low idle rumble and a soft idling tone
  port(out, sr, L, r) {
    const n = out.length;
    const rum = noiseLoop(n, r, new Biquad(sr, 'lp', 120, 0.7), new Biquad(sr, 'lp', 160, 0.7));
    for (let i = 0; i < n; i++) out[i] = 0.6 * rum[i] * (1 + 0.2 * per(1, i / sr, L));
    tone(out, sr, 0, L, 249 / L, (t) => 0.15 * (1 + 0.1 * per(3, t, L)), [[1, 1], [2, 0.5], [3, 0.2]], true);
    return 1200;
  },

  // soft rolling rattle: rollers ticking at about 12 per second over a rolling hush
  belts(out, sr, L, r) {
    const n = out.length;
    const roll = noiseLoop(n, r, new Biquad(sr, 'bp', 700, 0.9));
    const low = noiseLoop(n, r, new Biquad(sr, 'lp', 110, 0.7));
    for (let i = 0; i < n; i++) out[i] = 0.3 * roll[i] * (1 + 0.2 * per(12, i / sr, L)) + 0.2 * low[i];
    for (let k = 0; k < 36; k++) {
      const t0 = ((k * L) / 36 + (r() - 0.5) * 0.016 + L) % L;
      const a = 0.25 + r() * 0.25;
      burst(out, sr, t0, 0.006, r, (t) => a * Math.exp(-t / 0.0018), [new Biquad(sr, 'bp', 1200 + r() * 600, 1.3)], undefined, true);
    }
    return 3000;
  },
};

export function bakeLoop(name: BedLoop): Float32Array {
  const sr = LOOP_SR;
  const L = LOOP_LEN[name];
  const out = new Float32Array(Math.round(L * sr));
  const lp = LOOPS[name](out, sr, L, rng(0x5eed + name.length * 977 + name.charCodeAt(0)));
  return finishLoop(out, sr, LOOP_DB, lp, name === 'fusion' || name === 'extractor' ? 20 : 28);
}

const ACCENTS: Record<Accent, { dur: number; db: number; draw: (out: Float32Array, sr: number, r: Rng, v: number) => void }> = {
  foundry_ring: {
    dur: 2.6, db: -20,
    draw(out, sr, r, v) {
      const f = [587.33, 659.26, 880][v % 3] * (1 + (r() - 0.5) * 0.01);
      bell(out, sr, 0, f, 0.3, [[1, 1, 1.1], [2.32, 0.5, 0.7], [4.25, 0.25, 0.45], [6.8, 0.1, 0.25]]);
      burst(out, sr, 0, 0.02, r, (t) => 0.3 * Math.exp(-t / 0.004), [new Biquad(sr, 'bp', 3000, 1)]);
    },
  },
  smelter_pop: {
    dur: 0.15, db: -22,
    draw(out, sr, r) {
      const count = 3 + Math.floor(r() * 4);
      for (let k = 0; k < count; k++) {
        const a = 0.3 + r() * 0.7;
        burst(out, sr, r() * 0.08, 0.01, r, (t) => a * Math.exp(-t / 0.0015), [new Biquad(sr, 'bp', 1800 + r() * 1500, 1)]);
      }
    },
  },
  assembler_whir: {
    dur: 0.5, db: -22,
    draw(out, sr, _r, v) {
      const [f0, f1] = v % 2 ? [480, 300] : [260, 520];
      const e = bump(0.06, 0.42);
      tone(out, sr, 0, 0.42, (t) => f0 + (f1 - f0) * smoothstep(0, 0.4, t), (t) => 0.3 * e(t), SERVO);
      filt(out, new Biquad(sr, 'bp', 1000, 0.8));
    },
  },
  refinery_steam: {
    dur: 1.4, db: -22,
    draw(out, sr, r, v) {
      const e = bump(0.05, 1.35);
      burst(out, sr, 0, 1.35, r, (t) => 0.5 * e(t), [new Biquad(sr, 'hp', 1200, 0.7), new Biquad(sr, 'lp', 5000, 0.7)]);
      const bp = new Biquad(sr, 'bp', 1900, 6);
      const f0 = 1900 + v * 250;
      burst(out, sr, 0, 1.35, r, (t) => 0.6 * e(t), [bp], (t) => bp.set(f0 - 300 * (t / 1.35), 6));
    },
  },
  port_hiss: {
    dur: 0.9, db: -22,
    draw(out, sr, r, v) {
      const e = adExp(0.002, 0.05);
      tone(out, sr, 0, 0.2, (t) => 55 + 35 * Math.exp(-t / 0.03), (t) => 0.5 * e(t), [[1, 1]]);
      bell(out, sr, 0, 400 + v * 60, 0.15, [[1, 1, 0.05], [2.3, 0.5, 0.03]]);
      const eh = bump(0.02, 0.5);
      burst(out, sr, 0.05, 0.5, r, (t) => 0.4 * eh(t), [new Biquad(sr, 'bp', 2200, 0.8)]);
    },
  },
};

export function bakeAccent(name: Accent, v: number): Float32Array {
  const a = ACCENTS[name];
  const out = new Float32Array(Math.round(a.dur * LOOP_SR));
  a.draw(out, LOOP_SR, rng(0xacc + name.length * 131 + v * 7919), v);
  return finish([out], LOOP_SR, { db: a.db, lp: 6000 })[0];
}

/** Night insects: two stereo loops of different lengths (6 s and 8.4 s) so the
 *  chorus does not repeat audibly. Soft sine chirps, three pulses each. */
export function bakeCrickets(which: number): Float32Array[] {
  const sr = LOOP_SR;
  const L = which ? 8.4 : 6;
  const n = Math.round(L * sr);
  const ch = [new Float32Array(n), new Float32Array(n)];
  const r = rng(0xc41c + which * 31);
  const voices = which
    ? [{ k: 13, f: 3900, pan: 0.2, a: 0.4 }]
    : [{ k: 9, f: 4200, pan: -0.6, a: 0.5 }, { k: 11, f: 4550, pan: 0.5, a: 0.35 }];
  const win = (t: number) => {
    const s = t <= 0 || t >= 0.013 ? 0 : sin1(t / 0.026);
    return s * s;
  };
  for (const vc of voices) {
    const P = L / vc.k;
    const start = r() * P;
    const ang = ((vc.pan + 1) * Math.PI) / 4;
    for (let c = 0; c < vc.k; c++) {
      const t0 = (start + c * P) % L;
      const amp = vc.a * (0.75 + 0.25 * r());
      const f = vc.f * (1 + (r() - 0.5) * 0.004);
      for (let p = 0; p < 3; p++)
        ch.forEach((buf, side) => {
          const g = amp * (side ? Math.sin(ang) : Math.cos(ang));
          tone(buf, sr, t0 + p * 0.021, 0.013, f, (t) => g * win(t), [[1, 1]], true);
        });
    }
  }
  if (which) {
    // a distant tree-cricket trill: 30 pulses per second, slowly breathing
    tone(ch[0], sr, 0, L, 30240 / L, (t) => {
      const p = 0.5 + 0.5 * per(252, t, L);
      return 0.07 * p * p * p * p * (0.7 + 0.3 * per(2, t, L));
    }, [[1, 1]], true);
  }
  for (const c of ch) filtLoop(c, new Biquad(sr, 'hp', 1200, 0.7), new Biquad(sr, 'lp', 6500, 0.7));
  const g = Math.pow(10, -24 / 20) / Math.max(rmsOf(ch), 1e-9);
  for (const c of ch) for (let i = 0; i < n; i++) c[i] *= g;
  return ch;
}

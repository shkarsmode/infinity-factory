// Pure harmony and melody logic for the generative score (no Web Audio, testable).
//
// Keys: a root plus a mode, ordered from dark (aeolian) to bright (lydian). Every key
// the score may visit must contain D, E and A: the Engine drone sits on D and A and
// all pitched one-shots use only D, E and A, so nothing ever clashes with the score.
import type { Rng } from './dsp';

export const MODES: ReadonlyArray<readonly number[]> = [
  [0, 2, 3, 5, 7, 8, 10], // aeolian
  [0, 2, 3, 5, 7, 9, 10], // dorian
  [0, 2, 4, 5, 7, 9, 10], // mixolydian
  [0, 2, 4, 5, 7, 9, 11], // ionian
  [0, 2, 4, 6, 7, 9, 11], // lydian
];

export interface Key {
  root: number;
  /** index into MODES, 0 darkest .. 4 brightest */
  mode: number;
}

export type Color = 'triad' | 'add9' | 'sus2' | 'seventh';

export interface Chord {
  degree: number;
  color: Color;
  /** pitch classes, root first */
  tones: number[];
}

const ANCHORS = [2, 4, 9];
export const HOME: Key = { root: 2, mode: 1 }; // D dorian

const pc = (m: number) => ((m % 12) + 12) % 12;

export function scaleOf(k: Key): number[] {
  return MODES[k.mode].map((s) => (k.root + s) % 12);
}

export const KEYS: Key[] = (() => {
  const out: Key[] = [];
  for (let root = 0; root < 12; root++)
    for (let mode = 0; mode < MODES.length; mode++) {
      const sc = scaleOf({ root, mode });
      if (ANCHORS.every((a) => sc.includes(a))) out.push({ root, mode });
    }
  return out;
})();

export function pick<T>(xs: readonly T[], r: Rng): T {
  return xs[Math.min(xs.length - 1, Math.floor(r() * xs.length))];
}

export function weighted(w: readonly number[], r: Rng): number {
  let sum = 0;
  for (const x of w) sum += x;
  let u = r() * sum;
  for (let i = 0; i < w.length; i++) {
    u -= w[i];
    if (u <= 0 && w[i] > 0) return i;
  }
  for (let i = w.length - 1; i >= 0; i--) if (w[i] > 0) return i;
  return 0;
}

/** Picks the next key: close in brightness to `bright` (0..4), preferring the same
 *  root or a fifth away, and scales that share many notes with the current one. */
export function nextKey(cur: Key, bright: number, r: Rng): Key {
  const curSet = scaleOf(cur);
  const w = KEYS.map((k) => {
    const same = k.root === cur.root && k.mode === cur.mode;
    const d = (k.root - cur.root + 12) % 12;
    const rootW = d === 0 ? 2.2 : d === 5 || d === 7 ? 1 : 0.3;
    const common = scaleOf(k).filter((p) => curSet.includes(p)).length;
    return Math.exp(-Math.abs(k.mode - bright) * 1.3) * rootW * Math.pow(common / 7, 3) * (same ? 0.35 : 1);
  });
  return KEYS[weighted(w, r)];
}

/** True when the degree's triad has a perfect fifth (skips the diminished one). */
export function stable(sc: readonly number[], d: number): boolean {
  return (sc[(d + 4) % 7] - sc[d] + 12) % 12 === 7;
}

export function chordOf(sc: readonly number[], degree: number, color: Color): Chord {
  const root = sc[degree];
  const third = sc[(degree + 2) % 7];
  const fifth = sc[(degree + 4) % 7];
  const seventh = sc[(degree + 6) % 7];
  const ninth = sc[(degree + 1) % 7];
  const ninthOk = (ninth - root + 12) % 12 === 2;
  let c = color;
  if ((c === 'add9' || c === 'sus2') && !ninthOk) c = 'seventh';
  const tones =
    c === 'sus2' ? [root, ninth, fifth] : c === 'add9' ? [root, third, fifth, ninth] : c === 'seventh' ? [root, third, fifth, seventh] : [root, third, fifth];
  return { degree, color: c, tones };
}

/** Random walk over stable diatonic chords; root motion by fourths and fifths is
 *  favoured, and the pull back home grows the longer we wander. */
export function nextDegree(sc: readonly number[], cur: number, away: number, r: Rng): number {
  const byStep = [0.15, 1.5, 1.4, 2.6, 2.2, 1.4, 1.5];
  const w: number[] = [];
  for (let d = 0; d < 7; d++) {
    if (!stable(sc, d)) {
      w.push(0);
      continue;
    }
    let x = byStep[(d - cur + 7) % 7];
    if (d === 0) x *= 1 + away * 0.45;
    w.push(x);
  }
  return weighted(w, r);
}

/** Pad voicing in [lo, hi] closest to the previous voicing (smooth voice leading). */
export function voice(tones: readonly number[], prev: readonly number[] | null, r: Rng, lo = 50, hi = 76): number[] {
  const cands: number[][] = [];
  for (let inv = 0; inv < tones.length; inv++)
    for (const open of [false, true]) {
      const order = tones.slice(inv).concat(tones.slice(0, inv));
      const v = [lo + pc(order[0] - lo)];
      for (let k = 1; k < order.length; k++) {
        let m = v[k - 1] + 1;
        while (pc(m) !== order[k]) m++;
        if (open && k === 1) m += 12;
        if (m - v[k - 1] < 3 && m < 64) m += 12;
        v.push(m);
      }
      if (v[v.length - 1] <= hi) cands.push(v);
    }
  if (!cands.length) return tones.map((t) => lo + pc(t - lo)).sort((a, b) => a - b);
  const cost = (v: number[]) => {
    if (!prev || !prev.length) return Math.abs(v.reduce((a, b) => a + b, 0) / v.length - 62);
    let c = 0;
    for (const n of v) c += Math.min(...prev.map((p) => Math.abs(p - n)));
    for (const p of prev) c += Math.min(...v.map((n) => Math.abs(p - n)));
    return c;
  };
  let best = cands[0];
  let bestC = Infinity;
  for (const v of cands) {
    const c = cost(v) + r() * 2.5;
    if (c < bestC) {
      bestC = c;
      best = v;
    }
  }
  return best;
}

/** The chord root as a bass note between D2 and C#3. */
export const bassOf = (root: number) => 38 + pc(root - 38);

/** Five-note pentatonic subset of a diatonic scale: drop the tritone pair. */
export function pentatonic(sc: readonly number[]): number[] {
  for (const a of sc)
    if (sc.includes((a + 6) % 12)) {
      const b = (a + 6) % 12;
      return sc.filter((p) => p !== a && p !== b);
    }
  return sc.slice(0, 5);
}

/** All MIDI notes in [lo, hi] whose pitch class is in `pcs`, ascending. */
export function notesIn(pcs: readonly number[], lo: number, hi: number): number[] {
  const out: number[] = [];
  for (let m = lo; m <= hi; m++) if (pcs.includes(pc(m))) out.push(m);
  return out;
}

export interface Note {
  /** offset from the phrase start, in 16th steps */
  step: number;
  midi: number;
  /** length in 16th steps */
  len: number;
  vel: number;
}

const RHYTHMS: ReadonlyArray<readonly number[]> = [
  [4, 4, 8], [2, 2, 4, 8], [6, 2, 8], [4, 2, 2, 8], [3, 3, 2, 8], [8, 8], [4, 4, 4, 4], [2, 2, 2, 2, 8], [6, 6, 4], [12, 4],
];
const MOVES = [-2, -1, -1, 1, 1, 2, 0, 3, -3];

function nearest(pool: readonly number[], m: number, filter?: (n: number) => boolean): number {
  let best = 0;
  let bd = Infinity;
  pool.forEach((n, i) => {
    if (filter && !filter(n)) return;
    const d = Math.abs(n - m);
    if (d < bd) {
      bd = d;
      best = i;
    }
  });
  return best;
}

/** A short melodic phrase over `pool` (a pentatonic range): starts and ends on chord
 *  tones, arches up then settles, ends long. Sometimes varies the last motif instead. */
export function phrase(pool: readonly number[], chord: readonly number[], from: number, r: Rng, motif: Note[] | null): Note[] {
  const isChord = (m: number) => chord.includes(pc(m));
  if (motif && motif.length && r() < 0.45) {
    const shift = pick([-2, -1, 1, 2], r);
    const out = motif.map((n) => {
      const i = nearest(pool, n.midi);
      return { ...n, midi: pool[Math.max(0, Math.min(pool.length - 1, i + shift))] };
    });
    const last = out[out.length - 1];
    last.midi = pool[nearest(pool, last.midi, isChord)];
    return out;
  }
  const rhythm = RHYTHMS[Math.floor(r() * RHYTHMS.length)].slice();
  if (r() < 0.3) rhythm.unshift(...pick(RHYTHMS, r).slice(0, -1));
  let idx = nearest(pool, from, isChord);
  const out: Note[] = [];
  let step = 0;
  rhythm.forEach((len, k) => {
    const lastNote = k === rhythm.length - 1;
    if (k > 0) {
      let mv = pick(MOVES, r);
      if (k < rhythm.length / 2 && mv < 0 && r() < 0.5) mv = -mv;
      if (k >= rhythm.length / 2 && mv > 0 && r() < 0.5) mv = -mv;
      idx = Math.max(0, Math.min(pool.length - 1, idx + mv));
      if (lastNote) idx = nearest(pool, pool[idx], isChord);
    }
    out.push({ step, midi: pool[idx], len, vel: 0.55 + r() * 0.25 + (k === 0 || lastNote ? 0.1 : 0) });
    step += len;
  });
  return out;
}

/** 16-step masks for the soft pulse layer. */
export const PULSE_MASKS: ReadonlyArray<readonly number[]> = [
  [1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0],
  [1, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0, 1, 0],
  [1, 0, 1, 0, 0, 0, 1, 0, 1, 0, 1, 0, 0, 0, 1, 0],
  [1, 0, 0, 0, 1, 0, 1, 0, 1, 0, 0, 0, 1, 0, 1, 0],
];
export const PULSE_DENSE: readonly number[] = [1, 0, 1, 1, 1, 0, 1, 1, 1, 0, 1, 1, 1, 0, 1, 1];

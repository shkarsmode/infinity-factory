// One-shot catalogue: how each sound is baked (length, channels, variants, loudness)
// and how it is played (throttle, voice cap, priority, reverb send, randomisation).
import type { Sfx } from './AudioEngine';
import { finish, hashStr, rng, type FinishOpts, type Recipe } from './dsp';
import { musicalRecipes } from './sfxMusical';
import { worldRecipes } from './sfxWorld';

export interface SfxMeta extends FinishOpts {
  /** baked length, seconds */
  dur: number;
  stereo?: boolean;
  /** number of baked variations picked at random */
  variants?: number;
  /** minimum seconds between two starts of this sound */
  gap: number;
  /** maximum simultaneous instances of this sound */
  max: number;
  /** voice stealing priority, higher wins */
  prio: number;
  /** reverb send level */
  wet: number;
  /** random playback-rate spread (fraction), tiny for musical sounds */
  jit: number;
  /** random start delay, seconds, so bursts of world events do not phase */
  lag: number;
  /** duck the music to [level] for [seconds] */
  duck?: readonly [number, number];
}

// `db` is the loudness target of the baked buffer (short-term RMS, dBFS).
export const SFX: Record<Sfx, SfxMeta> = {
  ui_click: { dur: 0.07, db: -21, lp: 9000, gap: 0.04, max: 3, prio: 3, wet: 0, jit: 0.025, lag: 0 },
  ui_hover: { dur: 0.05, db: -34, lp: 6000, gap: 0.06, max: 2, prio: 0, wet: 0, jit: 0.03, lag: 0 },
  ui_open: { dur: 0.32, db: -23, gap: 0.08, max: 2, prio: 3, wet: 0.08, jit: 0.02, lag: 0 },
  ui_close: { dur: 0.3, db: -24, gap: 0.08, max: 2, prio: 3, wet: 0.08, jit: 0.02, lag: 0 },
  ui_error: { dur: 0.32, db: -19, lp: 1500, gap: 0.15, max: 1, prio: 4, wet: 0.03, jit: 0.01, lag: 0 },
  place: { dur: 0.42, db: -16, gap: 0.04, max: 4, prio: 5, wet: 0.12, jit: 0.015, lag: 0 },
  belt: { dur: 0.05, variants: 4, db: -23, lp: 7000, gap: 0.05, max: 4, prio: 1, wet: 0.04, jit: 0.04, lag: 0.006 },
  land: { dur: 1.3, stereo: true, variants: 3, db: -11, lp: 8000, hp: 22, gap: 0.06, max: 4, prio: 6, wet: 0.18, jit: 0.04, lag: 0.01 },
  remove: { dur: 0.9, stereo: true, variants: 2, db: -15, gap: 0.05, max: 4, prio: 5, wet: 0.14, jit: 0.04, lag: 0.008 },
  rotate: { dur: 0.24, db: -21, lp: 2400, gap: 0.05, max: 2, prio: 3, wet: 0.04, jit: 0.03, lag: 0 },
  cash: { dur: 0.6, variants: 3, db: -19, lp: 8000, gap: 0.09, max: 3, prio: 2, wet: 0.15, jit: 0.004, lag: 0.012 },
  launch: { dur: 3.2, stereo: true, db: -12, lp: 7000, hp: 22, gap: 0.3, max: 2, prio: 8, wet: 0.2, jit: 0.03, lag: 0, duck: [0.7, 2.2] },
  research: { dur: 2.2, stereo: true, db: -16, gap: 0.3, max: 1, prio: 7, wet: 0.45, jit: 0, lag: 0 },
  phase: { dur: 4.7, stereo: true, db: -9, lp: 9000, hp: 20, gap: 1, max: 1, prio: 10, wet: 0.45, jit: 0, lag: 0, duck: [0.25, 4.5] },
  unlock: { dur: 1.0, stereo: true, db: -18, gap: 0.15, max: 2, prio: 6, wet: 0.35, jit: 0, lag: 0 },
  order_new: { dur: 1.1, db: -18, gap: 0.2, max: 1, prio: 6, wet: 0.25, jit: 0, lag: 0 },
  order_done: { dur: 1.8, stereo: true, db: -15, gap: 0.3, max: 1, prio: 7, wet: 0.35, jit: 0, lag: 0, duck: [0.6, 1.5] },
  tutorial: { dur: 2.0, db: -20, gap: 0.3, max: 1, prio: 6, wet: 0.4, jit: 0, lag: 0 },
  sector: { dur: 2.2, stereo: true, db: -14, hp: 22, gap: 0.3, max: 1, prio: 7, wet: 0.25, jit: 0, lag: 0 },
  boon: { dur: 2.4, stereo: true, db: -17, gap: 0.3, max: 1, prio: 7, wet: 0.5, jit: 0, lag: 0 },
  power_down: { dur: 1.7, db: -16, lp: 3500, gap: 0.5, max: 1, prio: 6, wet: 0.15, jit: 0.01, lag: 0 },
  power_up: { dur: 1.5, db: -16, lp: 4000, gap: 0.5, max: 1, prio: 6, wet: 0.15, jit: 0.01, lag: 0 },
  deliver: { dur: 0.6, variants: 3, db: -23, lp: 3000, gap: 0.12, max: 3, prio: 1, wet: 0.2, jit: 0.003, lag: 0.015 },
  notify: { dur: 1.0, db: -20, gap: 0.15, max: 2, prio: 5, wet: 0.2, jit: 0, lag: 0 },
};

export const SFX_NAMES = Object.keys(SFX) as Sfx[];

const RECIPES: Record<Sfx, Recipe> = { ...worldRecipes, ...musicalRecipes };

/** Renders one variation of a sound: 1 or 2 channels at `sr`, loudness-normalised. */
export function bakeSfx(name: Sfx, sr: number, variant = 0): Float32Array[] {
  const m = SFX[name];
  const n = Math.max(16, Math.round(m.dur * sr));
  const ch = m.stereo ? [new Float32Array(n), new Float32Array(n)] : [new Float32Array(n)];
  RECIPES[name]({ sr, ch, r: rng(hashStr(name) + variant * 7919), v: variant });
  return finish(ch, sr, m);
}

// Everything that gets baked, as plain serialisable jobs, so the same code runs in
// the bake worker or (as a fallback) on the main thread.
import type { Sfx } from './AudioEngine';
import { ACCENT_VARIANTS, bakeAccent, bakeCrickets, bakeLoop, LOOP_SR, type Accent, type BedLoop } from './loops';
import { bakePerc, PERCS, type Perc } from './perc';
import { bakeSfx, SFX, SFX_NAMES } from './sfx';

export type BakeJob =
  | { kind: 'sfx'; name: Sfx; v: number; sr: number }
  | { kind: 'loop'; name: BedLoop }
  | { kind: 'accent'; name: Accent; v: number }
  | { kind: 'crickets'; v: number }
  | { kind: 'perc'; name: Perc; sr: number };

export interface Baked {
  chs: Float32Array[];
  sr: number;
}

export function jobKey(j: BakeJob): string {
  switch (j.kind) {
    case 'sfx':
      return `sfx:${j.name}:${j.v}`;
    case 'loop':
      return `loop:${j.name}`;
    case 'accent':
      return `accent:${j.name}:${j.v}`;
    case 'crickets':
      return `crickets:${j.v}`;
    default:
      return `perc:${j.name}`;
  }
}

export function bake(j: BakeJob): Baked {
  switch (j.kind) {
    case 'sfx':
      return { chs: bakeSfx(j.name, j.sr, j.v), sr: j.sr };
    case 'loop':
      return { chs: [bakeLoop(j.name)], sr: LOOP_SR };
    case 'accent':
      return { chs: [bakeAccent(j.name, j.v)], sr: LOOP_SR };
    case 'crickets':
      return { chs: bakeCrickets(j.v), sr: LOOP_SR };
    default:
      return { chs: [bakePerc(j.name, j.sr)], sr: j.sr };
  }
}

const sfxJobs = (names: Sfx[], sr: number): BakeJob[] =>
  names.flatMap((name) => Array.from({ length: SFX[name].variants ?? 1 }, (_, v) => ({ kind: 'sfx', name, v, sr }) as BakeJob));

/** Every job, most urgent first: UI and common world sounds, machine loops, the
 *  score's percussion, then the rarer big moments, night and accents. */
export function allJobs(sr: number): BakeJob[] {
  const early: Sfx[] = ['ui_click', 'ui_hover', 'ui_open', 'ui_close', 'ui_error', 'place', 'belt', 'rotate', 'land', 'remove', 'notify', 'cash', 'deliver'];
  const loops: BedLoop[] = ['extractor', 'belts', 'smelter', 'press', 'generator', 'port', 'foundry', 'assembler', 'refinery', 'fusion'];
  return [
    ...sfxJobs(early, sr),
    ...loops.map((name): BakeJob => ({ kind: 'loop', name })),
    ...PERCS.map((name): BakeJob => ({ kind: 'perc', name, sr })),
    ...sfxJobs(SFX_NAMES.filter((n) => !early.includes(n)), sr),
    { kind: 'crickets', v: 0 },
    { kind: 'crickets', v: 1 },
    ...(Object.keys(ACCENT_VARIANTS) as Accent[]).flatMap((name) =>
      Array.from({ length: ACCENT_VARIANTS[name] }, (_, v): BakeJob => ({ kind: 'accent', name, v })),
    ),
  ];
}

// Machine beds: one baked loop per machine family whose gain follows the
// MachineMix, random accents on top, and the live Engine drone.
import type { AudioFrame, MachineMix } from './AudioEngine';
import { clamp } from './dsp';
import { LoopVoice, release, type Host } from './host';
import type { Accent, BedLoop } from './loops';

const LOOPS: BedLoop[] = ['extractor', 'smelter', 'press', 'foundry', 'assembler', 'generator', 'refinery', 'fusion', 'port', 'belts'];

/** Level of each family at full mix (loops are all baked at the same RMS). */
const TRIM: Record<keyof MachineMix, number> = {
  extractor: 0.5, smelter: 0.45, press: 0.4, foundry: 0.5, assembler: 0.35, generator: 0.32,
  refinery: 0.38, fusion: 0.4, port: 0.35, belts: 0.25, engine: 0.14,
};

/** Random one-shots layered over a family's loop: mean interval at full level. */
const ACCENTS: ReadonlyArray<{ name: Accent; fam: BedLoop; every: number; gain: number }> = [
  { name: 'foundry_ring', fam: 'foundry', every: 9, gain: 0.5 },
  { name: 'smelter_pop', fam: 'smelter', every: 2.5, gain: 0.6 },
  { name: 'assembler_whir', fam: 'assembler', every: 5, gain: 0.6 },
  { name: 'refinery_steam', fam: 'refinery', every: 12, gain: 0.5 },
  { name: 'port_hiss', fam: 'port', every: 15, gain: 0.55 },
];

const level = (x: number | undefined) => clamp(Number.isFinite(x) ? (x as number) : 0, 0, 1);

export class Beds {
  private readonly bus: GainNode;
  private readonly lp: BiquadFilterNode;
  private readonly voices = new Map<BedLoop, LoopVoice>();
  private readonly engine: EngineDrone;
  private clock = 0;
  private lastCut = -1;

  constructor(
    private readonly h: Host,
    dest: AudioNode,
    wet: AudioNode,
  ) {
    const ctx = h.ctx;
    this.bus = ctx.createGain();
    this.lp = ctx.createBiquadFilter();
    this.lp.type = 'lowpass';
    this.lp.frequency.value = 6000;
    this.lp.Q.value = 0.5;
    this.bus.connect(this.lp);
    this.lp.connect(dest);
    const send = ctx.createGain();
    send.gain.value = 0.12;
    this.lp.connect(send);
    send.connect(wet);
    for (const name of LOOPS) this.voices.set(name, new LoopVoice(h, this.bus, () => h.loop(name)));
    // the Engine is enormous and audible from afar: it skips the zoom muffle
    this.engine = new EngineDrone(ctx, dest, wet);
  }

  update(dt: number, f: AudioFrame): void {
    this.clock += dt;
    if (this.clock < 0.05) return;
    const step = Math.min(this.clock, 0.5);
    this.clock = 0;
    const now = this.h.ctx.currentTime;
    const zoom = level(f.zoom);
    // far away: less machine detail, more muffled
    const detail = (1 - 0.45 * zoom) * (f.paused ? 0 : 1);
    for (const name of LOOPS) this.voices.get(name)?.set(level(f.mix[name]) * TRIM[name] * detail, step, 0.1);
    const cut = 6500 * Math.pow(0.12, zoom);
    if (Math.abs(cut - this.lastCut) > 20) {
      this.lp.frequency.setTargetAtTime(cut, now, 0.25);
      this.lastCut = cut;
    }
    for (const a of ACCENTS) {
      const lvl = level(f.mix[a.fam]) * detail;
      if (lvl < 0.05 || this.h.rand() >= (step / a.every) * Math.min(1, lvl * 2.5)) continue;
      const buf = this.h.accent(a.name);
      if (buf) this.h.emit(buf, this.bus, a.gain * TRIM[a.fam] * lvl, (this.h.rand() - 0.5) * 0.9, 1 + (this.h.rand() - 0.5) * 0.08, 0);
    }
    const phase = clamp(Math.floor(Number.isFinite(f.phase) ? f.phase : 0), 0, 5);
    this.engine.update(step, level(f.mix.engine) * TRIM.engine * (f.paused ? 0.7 : 1), phase, this.h.rand);
  }
}

// Engine drone: harmonics of D1 restricted to octaves and fifths (so it fits every
// key of the score). Each completed phase unlocks more upper partials, so it grows
// richer; two slightly detuned oscillators split left/right make it wide and slowly
// beating, and a wandering low-pass keeps it evolving.
const H = [1, 2, 3, 4, 6, 8, 12, 16, 24];
const A = [1, 0.7, 0.45, 0.32, 0.24, 0.17, 0.12, 0.08, 0.05];
const FROM = [0, 0, 0, 1, 2, 3, 4, 5, 5];
const D1 = 36.708;

class EngineDrone {
  private readonly out: GainNode;
  private readonly lp: BiquadFilterNode;
  private layer: { nodes: AudioNode[]; gain: GainNode; osc: OscillatorNode } | null = null;
  private phase = -1;
  private target = -1;
  private wanderIn = 0;

  constructor(
    private readonly ctx: BaseAudioContext,
    dest: AudioNode,
    wet: AudioNode,
  ) {
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.lp = ctx.createBiquadFilter();
    this.lp.type = 'lowpass';
    this.lp.frequency.value = 400;
    this.lp.Q.value = 0.9;
    this.lp.connect(this.out);
    this.out.connect(dest);
    const send = ctx.createGain();
    send.gain.value = 0.25;
    this.out.connect(send);
    send.connect(wet);
  }

  update(step: number, lvl: number, phase: number, rand: () => number): void {
    const now = this.ctx.currentTime;
    if (lvl > 1e-3 && phase !== this.phase) this.build(phase, now);
    if (Math.abs(lvl - this.target) > 1e-4) {
      this.out.gain.setTargetAtTime(lvl, now, 0.4);
      this.target = lvl;
    }
    this.wanderIn -= step;
    if (this.wanderIn <= 0) {
      this.wanderIn = 8 + rand() * 14;
      const base = 260 + 150 * Math.max(0, this.phase);
      this.lp.frequency.setTargetAtTime(base * (1 + rand() * 1.6), now, 5);
    }
  }

  private wave(phase: number): PeriodicWave {
    const real = new Float32Array(25);
    const imag = new Float32Array(25);
    let sum = 0;
    H.forEach((h, i) => {
      const a = phase >= FROM[i] ? A[i] : i === 3 ? 0.12 : 0;
      imag[h] = a;
      sum += a;
    });
    for (let i = 0; i < 25; i++) imag[i] /= sum;
    return this.ctx.createPeriodicWave(real, imag, { disableNormalization: true });
  }

  /** Crossfades to a new oscillator pair carrying the partials of `phase`. */
  private build(phase: number, now: number): void {
    const ctx = this.ctx;
    const wave = this.wave(phase);
    const fade = this.layer ? 6 : 3;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(1, now + fade);
    const merger = ctx.createChannelMerger(2);
    const a = ctx.createOscillator();
    const b = ctx.createOscillator();
    a.setPeriodicWave(wave);
    b.setPeriodicWave(wave);
    a.frequency.value = D1;
    b.frequency.value = D1 * 1.0041;
    a.connect(merger, 0, 0);
    b.connect(merger, 0, 1);
    merger.connect(gain);
    gain.connect(this.lp);
    a.start(now);
    b.start(now);
    const old = this.layer;
    if (old) {
      old.gain.gain.cancelScheduledValues(now);
      old.gain.gain.setValueAtTime(old.gain.gain.value, now);
      old.gain.gain.linearRampToValueAtTime(0, now + fade);
      old.osc.onended = () => release(old.nodes);
      for (const n of old.nodes) if ('stop' in n) (n as AudioScheduledSourceNode).stop(now + fade + 0.1);
    }
    this.layer = { nodes: [a, b, merger, gain], gain, osc: a };
    this.phase = phase;
  }
}

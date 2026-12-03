// INFINITY FACTORY audio. Everything is synthesised at runtime (no sample files):
//  - one-shots and machine loops are baked from small DSP recipes (in a worker),
//  - the score, the Engine drone and the wind run live on Web Audio nodes.
//
// Signal flow:
//   sfx voices ----> sfx dry ------\
//   music layers --> music dry -----+--> master vol -> warm shelf -> compressor -> soft clip -> out
//   beds, wind ----> ambience dry --/        ^
//        \__ per-channel reverb sends ___> convolver (generated hall IR)
//
// Every public method is a safe no-op until unlock() has created the AudioContext,
// and nothing here throws, with or without Web Audio.
import { Ambience } from './ambience';
import { Baker } from './baker';
import { Beds } from './beds';
import { brownInPlace, clamp, pinkInPlace, rmsOf, rng, white } from './dsp';
import { release, type Host } from './host';
import { ACCENT_VARIANTS, LOOP_SR } from './loops';
import { Music } from './music';
import { SFX } from './sfx';

export type Sfx =
  | 'ui_click' | 'ui_hover' | 'ui_open' | 'ui_close' | 'ui_error' | 'place' | 'belt' | 'land' | 'remove' | 'rotate'
  | 'cash' | 'launch' | 'research' | 'phase' | 'unlock' | 'order_new' | 'order_done' | 'tutorial' | 'sector' | 'boon'
  | 'power_down' | 'power_up' | 'deliver' | 'notify';

/** Loudness 0..1 per family near the listener, already distance-weighted by the caller. */
export interface MachineMix {
  extractor: number;
  smelter: number;
  press: number;
  foundry: number;
  assembler: number;
  generator: number;
  refinery: number;
  fusion: number;
  port: number;
  belts: number;
  engine: number;
}

export interface AudioFrame {
  mix: MachineMix;
  /** 0 day .. 1 night */
  night: number;
  /** 0 close .. 1 far: far = more wind, less machine detail */
  zoom: number;
  /** 0..1 how busy the factory is */
  intensity: number;
  /** completed engine phases 0..5 */
  phase: number;
  paused: boolean;
}

type Channel = 'master' | 'sfx' | 'music' | 'ambience';
type Bus = Exclude<Channel, 'master'>;

const DEFAULTS: Record<Channel, number> = { master: 0.8, sfx: 0.8, music: 0.45, ambience: 0.6 };
/** Internal make-up per bus so that the default slider positions give a balanced
 *  mix (music sits under the effects, beds and wind under the music). */
const TRIM: Record<Bus, number> = { sfx: 1.8, music: 4.5, ambience: 2.6 };
const MAX_VOICES = 24;
const SMOOTH = 0.05;

/** Slider position to gain: a squared taper feels even across the range. */
const taper = (v: number) => v * v;

interface Voice {
  name: string;
  prio: number;
  end: number;
  src: AudioBufferSourceNode;
  gain: GainNode;
  nodes: AudioNode[];
}

interface Graph {
  master: GainNode;
  bus: Record<Bus, { dry: GainNode; wet: GainNode }>;
  music: Music;
  beds: Beds;
  amb: Ambience;
}

type Ctor = new (o?: AudioContextOptions) => AudioContext;

function contextCtor(): Ctor | null {
  const g = globalThis as { AudioContext?: Ctor; webkitAudioContext?: Ctor };
  return g.AudioContext ?? g.webkitAudioContext ?? null;
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private g: Graph | null = null;
  private suspended = false;
  private readonly vol: Record<Channel, number> = { ...DEFAULTS };
  private readonly baker = new Baker();
  private readonly buffers = new Map<string, AudioBuffer>();
  private voices: Voice[] = [];
  private dying: Voice[] = [];
  private readonly last = new Map<string, number>();
  private readonly lastVariant = new Map<string, number>();
  private warned = false;
  /** set if building the graph failed: audio then stays off instead of half-built twice */
  private broken = false;

  /** Call from a user gesture (click/keydown). Creates or resumes the AudioContext. Safe to call repeatedly. */
  unlock(): void {
    try {
      if (!this.ctx) {
        const C = contextCtor();
        if (!C) return;
        try {
          this.ctx = new C({ latencyHint: 'interactive' });
        } catch {
          this.ctx = new C();
        }
      }
      const ctx = this.ctx;
      if (this.broken) return;
      if (!this.g) {
        this.broken = true;
        this.build(ctx);
        this.broken = false;
      }
      if (!this.suspended && ctx.state !== 'running' && ctx.state !== 'closed') ctx.resume().catch(() => {});
    } catch (e) {
      this.fail(e);
    }
  }

  get ready(): boolean {
    return !!this.ctx && !!this.g && this.ctx.state === 'running';
  }

  /** 0..1, smoothed. */
  setVolume(channel: 'master' | 'sfx' | 'music' | 'ambience', v: number): void {
    if (!(channel in DEFAULTS)) return;
    const x = clamp(Number.isFinite(v) ? v : 0, 0, 1);
    this.vol[channel] = x;
    const ctx = this.ctx;
    const g = this.g;
    if (!ctx || !g) return;
    try {
      const now = ctx.currentTime;
      if (channel === 'master') g.master.gain.setTargetAtTime(taper(x), now, SMOOTH);
      else {
        const lv = taper(x) * TRIM[channel];
        g.bus[channel].dry.gain.setTargetAtTime(lv, now, SMOOTH);
        g.bus[channel].wet.gain.setTargetAtTime(lv, now, SMOOTH);
      }
    } catch (e) {
      this.fail(e);
    }
  }

  /** UI and world one-shots. pan -1..1, gain 0..1 (distance attenuation computed by the caller), pitch multiplier around 1. */
  play(name: Sfx, opts?: { pan?: number; gain?: number; pitch?: number }): void {
    const ctx = this.ctx;
    const g = this.g;
    if (!ctx || !g || ctx.state !== 'running') return;
    try {
      const m = SFX[name];
      if (!m) return;
      const now = ctx.currentTime;
      if (now - (this.last.get(name) ?? -1e9) < m.gap) return;
      const gain = clamp(Number.isFinite(opts?.gain) ? (opts?.gain as number) : 1, 0, 1);
      if (gain < 0.002) return;
      this.reap(now);
      if (this.count(name) >= m.max) return;
      if (this.voices.length >= MAX_VOICES && !this.steal(m.prio, now)) return;
      const n = m.variants ?? 1;
      let v = Math.floor(Math.random() * n);
      if (n > 1 && v === this.lastVariant.get(name)) v = (v + 1) % n;
      const buf = this.buffer(`sfx:${name}:${v}`, true);
      if (!buf) return;
      this.last.set(name, now);
      this.lastVariant.set(name, v);
      const pitch = clamp(Number.isFinite(opts?.pitch) ? (opts?.pitch as number) : 1, 0.25, 4);
      const rate = pitch * (1 + (Math.random() * 2 - 1) * m.jit);
      const pan = clamp(Number.isFinite(opts?.pan) ? (opts?.pan as number) : 0, -1, 1);
      const when = now + Math.random() * m.lag;
      this.start(name, buf, g.bus.sfx.dry, g.bus.sfx.wet, m.wet, gain, pan, rate, when, m.prio);
      if (m.duck) g.music.duck(m.duck[0], m.duck[1]);
    } catch (e) {
      this.fail(e);
    }
  }

  /** Called every frame with the current state. */
  update(dt: number, f: AudioFrame): void {
    const ctx = this.ctx;
    const g = this.g;
    if (!ctx || !g || !f || !f.mix || ctx.state !== 'running') return;
    try {
      const step = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.25);
      this.reap(ctx.currentTime);
      g.beds.update(step, f);
      g.amb.update(step, f);
      g.music.update(step, f);
    } catch (e) {
      this.fail(e);
    }
  }

  /** Page hidden or shown. */
  setSuspended(s: boolean): void {
    this.suspended = !!s;
    const ctx = this.ctx;
    if (!ctx) return;
    try {
      if (this.suspended) {
        if (ctx.state === 'running') ctx.suspend().catch(() => {});
      } else if (ctx.state !== 'running' && ctx.state !== 'closed') ctx.resume().catch(() => {});
    } catch (e) {
      this.fail(e);
    }
  }

  // ------------------------------------------------------------------ internals

  private build(ctx: AudioContext): void {
    const gain = (v: number) => {
      const n = ctx.createGain();
      n.gain.value = v;
      return n;
    };
    // master: volume, a gentle high shelf against fatigue, then a limiter-like
    // compressor. Its automatic make-up gain (about +6 dB with these settings) is
    // cancelled by `pre`, so quiet material passes at unity. The soft clipper is
    // linear below 0.7 and can never exceed 0.93.
    const master = gain(taper(this.vol.master));
    const shelf = ctx.createBiquadFilter();
    shelf.type = 'highshelf';
    shelf.frequency.value = 7500;
    shelf.gain.value = -3;
    const pre = gain(0.5);
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -12;
    comp.knee.value = 10;
    comp.ratio.value = 6;
    comp.attack.value = 0.004;
    comp.release.value = 0.3;
    const clip = ctx.createWaveShaper();
    clip.curve = softClip();
    master.connect(shelf);
    shelf.connect(pre);
    pre.connect(comp);
    comp.connect(clip);
    clip.connect(ctx.destination);

    // reverb gain is set by the IR itself (fixed energy), the same in every browser
    const verb = ctx.createConvolver();
    verb.normalize = false;
    verb.buffer = impulse(ctx, 2.8);
    verb.connect(master);

    const bus = (ch: Bus) => {
      const lv = taper(this.vol[ch]) * TRIM[ch];
      const dry = gain(lv);
      dry.connect(master);
      const wet = gain(lv);
      wet.connect(verb);
      return { dry, wet };
    };
    const buses = { sfx: bus('sfx'), music: bus('music'), ambience: bus('ambience') };

    this.baker.start(ctx.sampleRate);
    const host: Host = {
      ctx,
      rand: Math.random,
      loop: (n) => this.buffer(`loop:${n}`, false),
      accent: (n) => this.buffer(`accent:${n}:${Math.floor(Math.random() * ACCENT_VARIANTS[n])}`, false),
      crickets: (i) => this.buffer(`crickets:${i}`, false),
      perc: (n) => this.buffer(`perc:${n}`, false),
      pink: noise(ctx, 'pink'),
      brown: noise(ctx, 'brown'),
      emit: (buf, dest, gn, pan, rate, prio) => this.emit(buf, dest, gn, pan, rate, prio),
    };
    this.g = {
      master,
      bus: buses,
      music: new Music(host, buses.music.dry, buses.music.wet),
      beds: new Beds(host, buses.ambience.dry, buses.ambience.wet),
      amb: new Ambience(host, buses.ambience.dry, buses.ambience.wet),
    };

    // iOS: play one silent sample inside the unlocking gesture
    const s = ctx.createBufferSource();
    s.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
    s.connect(ctx.destination);
    s.onended = () => release([s]);
    s.start();
  }

  /** An AudioBuffer for a baked sound, or null if it is not available yet. */
  private buffer(key: string, urgent: boolean): AudioBuffer | null {
    const hit = this.buffers.get(key);
    if (hit) return hit;
    const ctx = this.ctx;
    if (!ctx) return null;
    const b = this.baker.take(key, urgent);
    if (!b || !b.chs.length || !b.chs[0].length) return null;
    const ab = ctx.createBuffer(b.chs.length, b.chs[0].length, b.sr);
    b.chs.forEach((c, i) => ab.getChannelData(i).set(c));
    this.buffers.set(key, ab);
    return ab;
  }

  private count(name: string): number {
    let n = 0;
    for (const v of this.voices) if (v.name === name) n++;
    return n;
  }

  /** Bed accents: same voice budget as one-shots, lowest priority. */
  private emit(buf: AudioBuffer, dest: AudioNode, gain: number, pan: number, rate: number, prio: number): boolean {
    const ctx = this.ctx;
    if (!ctx || gain < 0.002) return false;
    const now = ctx.currentTime;
    this.reap(now);
    const name = 'accent';
    if (this.count(name) >= 3) return false;
    if (this.voices.length >= MAX_VOICES && !this.steal(prio, now)) return false;
    this.start(name, buf, dest, null, 0, gain, pan, rate, now, prio);
    return true;
  }

  private start(
    name: string, buf: AudioBuffer, dry: AudioNode, wet: AudioNode | null, send: number,
    gain: number, pan: number, rate: number, when: number, prio: number,
  ): void {
    const ctx = this.ctx as AudioContext;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = ctx.createGain();
    g.gain.value = gain;
    src.connect(g);
    const nodes: AudioNode[] = [src, g];
    let out: AudioNode = g;
    if (Math.abs(pan) > 0.01 && typeof ctx.createStereoPanner === 'function') {
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      g.connect(p);
      nodes.push(p);
      out = p;
    }
    out.connect(dry);
    if (wet && send > 0) {
      const s = ctx.createGain();
      s.gain.value = send;
      out.connect(s);
      s.connect(wet);
      nodes.push(s);
    }
    src.start(when);
    this.voices.push({ name, prio, end: when + buf.duration / rate, src, gain: g, nodes });
  }

  /** Fades out the least important voice (then the one closest to its end). */
  private steal(prio: number, now: number): boolean {
    let victim: Voice | null = null;
    for (const v of this.voices)
      if (v.prio <= prio && (!victim || v.prio < victim.prio || (v.prio === victim.prio && v.end < victim.end))) victim = v;
    if (!victim) return false;
    const p = victim.gain.gain;
    p.cancelScheduledValues(now);
    p.setValueAtTime(p.value, now);
    p.linearRampToValueAtTime(0, now + 0.03);
    try {
      victim.src.stop(now + 0.04);
    } catch {
      /* already stopped */
    }
    victim.end = Math.min(victim.end, now + 0.04);
    this.voices = this.voices.filter((v) => v !== victim);
    this.dying.push(victim);
    return true;
  }

  /** Disconnects voices that have finished. */
  private reap(now: number): void {
    const done = (v: Voice) => now > v.end + 0.1;
    if (this.voices.some(done)) {
      for (const v of this.voices) if (done(v)) release(v.nodes);
      this.voices = this.voices.filter((v) => !done(v));
    }
    if (this.dying.length) {
      for (const v of this.dying) if (done(v)) release(v.nodes);
      this.dying = this.dying.filter((v) => !done(v));
    }
  }

  private fail(e: unknown): void {
    if (this.warned) return;
    this.warned = true;
    console.warn('[audio] disabled part of the mix after an error:', e);
  }
}

/** Soft clipper: linear up to 0.7, then a tanh knee that saturates at about 0.93. */
function softClip(): Float32Array<ArrayBuffer> {
  const n = 2048;
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    const a = Math.abs(x);
    c[i] = a < 0.7 ? x : Math.sign(x) * (0.7 + 0.3 * Math.tanh((a - 0.7) / 0.3));
  }
  return c;
}

/** Generated hall: 18 ms pre-delay, a few early reflections, then decorrelated
 *  noise per channel decaying over `seconds` with highs dying faster than lows.
 *  Each channel is scaled to an energy of 0.5 (about -3 dB), so a send of 1 returns
 *  a tail roughly 3 dB under the dry signal. */
function impulse(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const n = Math.round(seconds * sr);
  const buf = ctx.createBuffer(2, n, sr);
  const r = rng(0x1b5);
  const pre = Math.round(0.018 * sr);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    for (let k = 0; k < 6; k++) {
      const i = pre + Math.round((0.004 + r() * 0.07) * sr);
      if (i < n) d[i] += (r() < 0.5 ? -1 : 1) * (0.25 + r() * 0.35);
    }
    let lp = 0;
    let a = 0;
    for (let i = pre; i < n; i++) {
      const t = (i - pre) / sr;
      if (((i - pre) & 31) === 0) a = Math.exp((-2 * Math.PI * (6500 * Math.exp(-t / 0.7) + 500)) / sr);
      lp = lp * a + (r() * 2 - 1) * (1 - a);
      d[i] += lp * Math.exp((-6.9 * t) / seconds);
    }
    let e = 0;
    for (let i = 0; i < n; i++) e += d[i] * d[i];
    const k = Math.sqrt(0.5 / Math.max(e, 1e-9));
    for (let i = 0; i < n; i++) d[i] *= k;
  }
  return buf;
}

/** Shared looping noise (6 s, 24 kHz, unit-ish level) for wind and rumble. */
function noise(ctx: BaseAudioContext, kind: 'pink' | 'brown'): AudioBuffer {
  const n = 6 * LOOP_SR;
  const d = white(n, rng(kind === 'pink' ? 0x9147 : 0xb40e));
  if (kind === 'pink') pinkInPlace(d, true);
  else brownInPlace(d, true);
  const k = 0.25 / Math.max(rmsOf([d]), 1e-9);
  const buf = ctx.createBuffer(1, n, LOOP_SR);
  const out = buf.getChannelData(0);
  for (let i = 0; i < n; i++) out[i] = d[i] * k;
  return buf;
}

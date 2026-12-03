import { afterEach, describe, expect, it, vi } from 'vitest';
import { AudioEngine, type AudioFrame, type Sfx } from '../src/audio/AudioEngine';
import { peakOf, rmsOf, rng, shortTermRms } from '../src/audio/dsp';
import { ACCENT_VARIANTS, bakeAccent, bakeCrickets, bakeLoop, LOOP_DB, LOOP_LEN, LOOP_SR, type Accent, type BedLoop } from '../src/audio/loops';
import { bakePerc, PERCS } from '../src/audio/perc';
import { bakeSfx, SFX, SFX_NAMES } from '../src/audio/sfx';
import { chordOf, KEYS, nextDegree, nextKey, notesIn, pentatonic, phrase, scaleOf, stable, voice, HOME } from '../src/audio/theory';

const db = (x: number) => 20 * Math.log10(Math.max(x, 1e-12));
const finite = (chs: Float32Array[]) => chs.every((c) => c.every((x) => Number.isFinite(x)));

function frame(o: Partial<AudioFrame> = {}): AudioFrame {
  return {
    mix: { extractor: 0, smelter: 0, press: 0, foundry: 0, assembler: 0, generator: 0, refinery: 0, fusion: 0, port: 0, belts: 0, engine: 0 },
    night: 0, zoom: 0.3, intensity: 0.5, phase: 0, paused: false, ...o,
  };
}

describe('AudioEngine without Web Audio (node)', () => {
  it('never throws and stays a no-op', () => {
    const a = new AudioEngine();
    expect(a.ready).toBe(false);
    a.play('ui_click');
    a.update(0.016, frame());
    a.setVolume('music', 0.3);
    a.setSuspended(true);
    a.unlock();
    a.unlock();
    expect(a.ready).toBe(false);
    for (const n of SFX_NAMES) a.play(n, { pan: -1, gain: 0.5, pitch: 1.2 });
    a.update(0.016, frame({ night: 1, zoom: 1, phase: 5, paused: true }));
    a.update(NaN, undefined as unknown as AudioFrame);
    for (const ch of ['master', 'sfx', 'music', 'ambience'] as const) a.setVolume(ch, NaN);
    a.setSuspended(false);
    expect(a.ready).toBe(false);
  });
});

describe('baked one-shots', () => {
  for (const name of SFX_NAMES)
    it(`${name}: finite, on target loudness, no clipping, silent tail`, () => {
      const m = SFX[name];
      for (let v = 0; v < (m.variants ?? 1); v++) {
        const chs = bakeSfx(name, 48000, v);
        expect(chs.length).toBe(m.stereo ? 2 : 1);
        expect(chs[0].length).toBe(Math.round(m.dur * 48000));
        expect(finite(chs)).toBe(true);
        const pk = peakOf(chs);
        expect(pk).toBeLessThanOrEqual(0.951);
        const st = db(shortTermRms(chs, 48000));
        // either on target, or held back by the peak ceiling
        if (pk < 0.94) expect(Math.abs(st - m.db)).toBeLessThan(0.3);
        else expect(st).toBeLessThan(m.db + 0.3);
        for (const c of chs) for (let i = c.length - 96; i < c.length; i++) expect(Math.abs(c[i])).toBeLessThan(0.01);
      }
    });

  it('bakes at 44.1 kHz too, and variants differ', () => {
    expect(finite(bakeSfx('land', 44100, 1))).toBe(true);
    const a = bakeSfx('belt', 48000, 0)[0];
    const b = bakeSfx('belt', 48000, 1)[0];
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff += Math.abs(a[i] - b[i]);
    expect(diff).toBeGreaterThan(1);
  });
});

/** Jump across the loop point compared with the largest step inside the loop. */
function seam(c: Float32Array): { jump: number; maxStep: number } {
  let maxStep = 0;
  for (let i = 1; i < c.length; i++) maxStep = Math.max(maxStep, Math.abs(c[i] - c[i - 1]));
  return { jump: Math.abs(c[0] - c[c.length - 1]), maxStep };
}

describe('baked loops', () => {
  for (const name of Object.keys(LOOP_LEN) as BedLoop[])
    it(`${name} loop is seamless and level`, () => {
      const c = bakeLoop(name);
      expect(c.length).toBe(Math.round(LOOP_LEN[name] * LOOP_SR));
      expect(finite([c])).toBe(true);
      expect(peakOf([c])).toBeLessThanOrEqual(0.951);
      expect(Math.abs(db(rmsOf([c])) - LOOP_DB)).toBeLessThan(1);
      const s = seam(c);
      expect(s.jump).toBeLessThanOrEqual(s.maxStep);
    });

  it('crickets, accents and percussion are clean', () => {
    for (const w of [0, 1]) {
      const chs = bakeCrickets(w);
      expect(chs.length).toBe(2);
      expect(finite(chs)).toBe(true);
      for (const c of chs) {
        const s = seam(c);
        expect(s.jump).toBeLessThanOrEqual(s.maxStep);
      }
    }
    for (const a of Object.keys(ACCENT_VARIANTS) as Accent[])
      for (let v = 0; v < ACCENT_VARIANTS[a]; v++) {
        const c = bakeAccent(a, v);
        expect(finite([c])).toBe(true);
        expect(peakOf([c])).toBeLessThanOrEqual(0.951);
      }
    for (const p of PERCS) {
      const c = bakePerc(p, 48000);
      expect(finite([c])).toBe(true);
      expect(peakOf([c])).toBeGreaterThan(0.01);
    }
  });
});

describe('harmony', () => {
  it('every key keeps D, E and A so stingers and the drone always fit', () => {
    expect(KEYS.length).toBeGreaterThan(8);
    for (const k of KEYS) for (const p of [2, 4, 9]) expect(scaleOf(k)).toContain(p);
  });

  it('long random walks stay musical', () => {
    const r = rng(42);
    let key = HOME;
    let deg = 0;
    let prev: number[] | null = null;
    let motif = null;
    for (let i = 0; i < 2000; i++) {
      if (i % 9 === 0) key = nextKey(key, r() * 4, r);
      expect(KEYS).toContainEqual(key);
      const sc = scaleOf(key);
      deg = nextDegree(sc, deg, i % 5, r);
      expect(stable(sc, deg)).toBe(true);
      const ch = chordOf(sc, deg, (['triad', 'add9', 'sus2', 'seventh'] as const)[i % 4]);
      for (const t of ch.tones) expect(sc).toContain(t);
      const v = voice(ch.tones, prev, r);
      prev = v;
      expect(Math.min(...v)).toBeGreaterThanOrEqual(50);
      expect(Math.max(...v)).toBeLessThanOrEqual(76);
      const pool = notesIn(pentatonic(sc), 67, 86);
      expect(pentatonic(sc).length).toBe(5);
      const ph = phrase(pool, ch.tones, 72, r, motif);
      motif = ph;
      for (const n of ph) expect(pool).toContain(n.midi);
      expect(ph[ph.length - 1].len).toBeGreaterThanOrEqual(4);
    }
  });
});

// ---------------------------------------------------------------- strict mock

class E extends Error {
  constructor(name: string, msg: string) {
    super(`${name}: ${msg}`);
  }
}
const num = (x: unknown, what: string) => {
  if (typeof x !== 'number' || !Number.isFinite(x)) throw new TypeError(`${what} must be finite, got ${String(x)}`);
};
const time = (t: number, what: string) => {
  num(t, what);
  if (t < 0) throw new RangeError(`${what} is negative`);
};

class MParam {
  private v: number;
  last = 0;
  calls = 0;
  constructor(v: number) {
    this.v = v;
    this.last = v;
  }
  get value() {
    return this.v;
  }
  set value(x: number) {
    num(x, 'AudioParam.value');
    this.v = x;
    this.last = x;
  }
  private ev(v: number, t: number) {
    this.calls++;
    if (this.calls > 200000) throw new E('Perf', 'runaway automation on one param');
    this.last = v;
  }
  setValueAtTime(v: number, t: number) { num(v, 'value'); time(t, 'startTime'); this.ev(v, t); return this; }
  linearRampToValueAtTime(v: number, t: number) { num(v, 'value'); time(t, 'endTime'); this.ev(v, t); return this; }
  exponentialRampToValueAtTime(v: number, t: number) {
    num(v, 'value');
    time(t, 'endTime');
    if (v === 0) throw new RangeError('exponential ramp to 0');
    if (this.last === 0 || Math.sign(this.last) !== Math.sign(v)) throw new E('Mock', `exponential ramp from ${this.last} never moves`);
    this.ev(v, t);
    return this;
  }
  setTargetAtTime(v: number, t: number, tc: number) { num(v, 'target'); time(t, 'startTime'); num(tc, 'timeConstant'); if (tc < 0) throw new RangeError('timeConstant'); this.ev(v, t); return this; }
  cancelScheduledValues(t: number) { time(t, 'cancelTime'); return this; }
  setValueCurveAtTime() { throw new E('Mock', 'setValueCurveAtTime is not expected'); }
}

class MNode {
  out = new Set<unknown>();
  numberOfOutputs = 1;
  numberOfInputs = 1;
  constructor(readonly context: MCtx) {
    context.nodes.add(this);
  }
  connect(dest: unknown, output = 0, input = 0) {
    if (!(dest instanceof MNode) && !(dest instanceof MParam)) throw new E('InvalidAccessError', 'bad destination');
    if (dest instanceof MNode && dest.context !== this.context) throw new E('InvalidAccessError', 'other context');
    if (output >= this.numberOfOutputs) throw new E('IndexSizeError', 'output');
    if (dest instanceof MNode && input >= dest.numberOfInputs) throw new E('IndexSizeError', `input ${input}`);
    this.out.add(dest);
    return dest;
  }
  disconnect() {
    this.out.clear();
  }
}

class MBuffer {
  private data: Float32Array[];
  constructor(readonly numberOfChannels: number, readonly length: number, readonly sampleRate: number) {
    if (numberOfChannels < 1 || numberOfChannels > 32) throw new E('NotSupportedError', 'channels');
    if (!(length >= 1)) throw new E('NotSupportedError', 'length');
    if (sampleRate < 3000 || sampleRate > 768000) throw new E('NotSupportedError', 'sampleRate');
    this.data = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
  }
  get duration() {
    return this.length / this.sampleRate;
  }
  getChannelData(i: number) {
    if (i < 0 || i >= this.numberOfChannels) throw new E('IndexSizeError', 'channel');
    return this.data[i];
  }
  copyToChannel(src: Float32Array, i: number) {
    this.getChannelData(i).set(src.subarray(0, this.length));
  }
}

class MSource extends MNode {
  numberOfInputs = 0;
  onended: (() => void) | null = null;
  startAt = -1;
  stopAt = Infinity;
  ended = false;
  start(when = 0, offset = 0) {
    time(when, 'when');
    time(offset, 'offset');
    if (this.startAt >= 0) throw new E('InvalidStateError', 'start called twice');
    this.startAt = when;
    this.context.sources.add(this);
    const k = this instanceof MOsc ? `osc:${this.type}` : 'buffer';
    this.context.starts.set(k, (this.context.starts.get(k) ?? 0) + 1);
  }
  stop(when = 0) {
    time(when, 'when');
    if (this.startAt < 0) throw new E('InvalidStateError', 'stop before start');
    this.stopAt = Math.min(this.stopAt, Math.max(when, this.context.currentTime));
  }
  naturalEnd() {
    return Infinity;
  }
}

class MOsc extends MSource {
  frequency = new MParam(440);
  detune = new MParam(0);
  private t: OscillatorType = 'sine';
  get type() {
    return this.t;
  }
  set type(v: OscillatorType) {
    if (v === 'custom') throw new E('InvalidStateError', 'type custom');
    if (!['sine', 'square', 'sawtooth', 'triangle'].includes(v)) throw new TypeError('type');
    this.t = v;
  }
  setPeriodicWave(w: unknown) {
    if (!(w instanceof MWave)) throw new TypeError('wave');
    this.t = 'custom';
  }
}

class MBufSrc extends MSource {
  playbackRate = new MParam(1);
  detune = new MParam(0);
  loop = false;
  private b: MBuffer | null = null;
  get buffer() {
    return this.b;
  }
  set buffer(v: MBuffer | null) {
    if (this.b && v) throw new E('InvalidStateError', 'buffer set twice');
    this.b = v;
  }
  naturalEnd() {
    if (this.loop || !this.b) return Infinity;
    return this.startAt + this.b.duration / Math.max(1e-3, this.playbackRate.value);
  }
}

class MWave {}

class MCtx {
  nodes = new Set<MNode>();
  sources = new Set<MSource>();
  currentTime = 0;
  sampleRate = 48000;
  state: AudioContextState = 'suspended';
  destination: MNode;
  ended = 0;
  starts = new Map<string, number>();
  constructor() {
    this.destination = new MNode(this);
    this.destination.numberOfOutputs = 0;
    MCtx.last = this;
  }
  static last: MCtx | null = null;
  resume() { this.state = 'running'; return Promise.resolve(); }
  suspend() { this.state = 'suspended'; return Promise.resolve(); }
  advance(dt: number) {
    if (this.state !== 'running') return;
    this.currentTime += dt;
    for (const s of this.sources) {
      const end = Math.min(s.stopAt, s.naturalEnd());
      if (end <= this.currentTime) {
        this.sources.delete(s);
        s.ended = true;
        this.ended++;
        s.onended?.();
      }
    }
  }
  live() {
    let n = 0;
    for (const x of this.nodes) if (x.out.size) n++;
    return n;
  }
  createGain() { const n = new MNode(this) as MNode & { gain: MParam }; n.gain = new MParam(1); return n; }
  createBiquadFilter() {
    const n = new MNode(this) as MNode & Record<string, unknown>;
    let type = 'lowpass';
    Object.defineProperty(n, 'type', {
      get: () => type,
      set: (v: string) => {
        if (!['lowpass', 'highpass', 'bandpass', 'lowshelf', 'highshelf', 'peaking', 'notch', 'allpass'].includes(v)) throw new TypeError('filter type');
        type = v;
      },
    });
    Object.assign(n, { frequency: new MParam(350), Q: new MParam(1), gain: new MParam(0), detune: new MParam(0) });
    return n;
  }
  createDynamicsCompressor() {
    return Object.assign(new MNode(this), { threshold: new MParam(-24), knee: new MParam(30), ratio: new MParam(12), attack: new MParam(0.003), release: new MParam(0.25) });
  }
  createWaveShaper() {
    const n = new MNode(this) as MNode & Record<string, unknown>;
    let curve: Float32Array | null = null;
    Object.defineProperty(n, 'curve', {
      get: () => curve,
      set: (c: Float32Array | null) => {
        if (c && c.length < 2) throw new E('InvalidStateError', 'curve');
        curve = c;
      },
    });
    n.oversample = 'none';
    return n;
  }
  createConvolver() {
    const n = new MNode(this) as MNode & Record<string, unknown>;
    let buf: MBuffer | null = null;
    Object.defineProperty(n, 'buffer', {
      get: () => buf,
      set: (b: MBuffer | null) => {
        if (b && b.sampleRate !== this.sampleRate) throw new E('NotSupportedError', 'convolver rate');
        if (b && ![1, 2, 4].includes(b.numberOfChannels)) throw new E('NotSupportedError', 'convolver channels');
        buf = b;
      },
    });
    n.normalize = true;
    return n;
  }
  createStereoPanner() { return Object.assign(new MNode(this), { pan: new MParam(0) }); }
  createChannelMerger(k = 6) {
    if (k < 1 || k > 32) throw new E('IndexSizeError', 'merger');
    const n = new MNode(this);
    n.numberOfInputs = k;
    return n;
  }
  createDelay(max = 1) {
    if (!(max > 0 && max < 180)) throw new E('NotSupportedError', 'delay');
    return Object.assign(new MNode(this), { delayTime: new MParam(0) });
  }
  createOscillator() { return new MOsc(this); }
  createBufferSource() { return new MBufSrc(this); }
  createBuffer(c: number, l: number, sr: number) { return new MBuffer(c, l, sr); }
  createPeriodicWave(real: Float32Array, imag: Float32Array) {
    if (real.length !== imag.length || real.length < 2) throw new E('IndexSizeError', 'periodic wave');
    for (const x of imag) num(x, 'harmonic');
    return new MWave();
  }
}

describe('AudioEngine on a strict mock AudioContext', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('runs 12 minutes of play with a bounded graph and no errors', async () => {
    vi.stubGlobal('AudioContext', MCtx);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const a = new AudioEngine();
    a.setVolume('music', 0.6);
    a.unlock();
    await Promise.resolve();
    const ctx = MCtx.last as MCtx;
    expect(a.ready).toBe(true);
    const r = rng(7);
    const fps = 30;
    let maxLive = 0;
    let maxVoices = 0;
    const internals = a as unknown as { voices: unknown[] };
    for (let i = 0; i < 12 * 60 * fps; i++) {
      const t = i / fps;
      ctx.advance(1 / fps);
      const busy = 0.5 + 0.5 * Math.sin(t / 40);
      a.update(1 / fps, frame({
        mix: {
          extractor: busy, smelter: busy * 0.8, press: 0.6, foundry: t > 120 ? 0.7 : 0, assembler: t > 200 ? 0.5 : 0, generator: 0.4,
          refinery: t > 300 ? 0.6 : 0, fusion: t > 400 ? 0.5 : 0, port: 0.3, belts: 0.7, engine: 0.6,
        },
        night: 0.5 + 0.5 * Math.sin(t / 90),
        zoom: 0.5 + 0.5 * Math.sin(t / 33),
        intensity: busy,
        phase: Math.min(5, Math.floor(t / 130)),
        paused: t > 500 && t < 520,
      }));
      if (r() < 0.25) {
        const name = SFX_NAMES[Math.floor(r() * SFX_NAMES.length)] as Sfx;
        a.play(name, { pan: r() * 2 - 1, gain: r(), pitch: 0.8 + r() * 0.4 });
      }
      if (i % 600 === 0) for (let k = 0; k < 40; k++) a.play(k % 2 ? 'belt' : 'cash');
      if (i === 4000) {
        a.setSuspended(true);
        a.update(1 / fps, frame());
        a.setSuspended(false);
      }
      if (i % 900 === 0) a.setVolume('sfx', r());
      maxLive = Math.max(maxLive, ctx.live());
      maxVoices = Math.max(maxVoices, internals.voices.length);
    }
    expect(warn).not.toHaveBeenCalled();
    expect(maxVoices).toBeLessThanOrEqual(24);
    expect(maxLive).toBeLessThan(450);
    expect(ctx.ended).toBeGreaterThan(1000);
    // the score really plays: pads and bass (custom waves), pulses, mallet pings, percussion
    expect(ctx.starts.get('osc:custom') ?? 0).toBeGreaterThan(300);
    expect(ctx.starts.get('osc:triangle') ?? 0).toBeGreaterThan(100);
    expect(ctx.starts.get('osc:sine') ?? 0).toBeGreaterThan(20);
    console.log(`max live nodes ${maxLive}, max voices ${maxVoices}, finished sources ${ctx.ended}, nodes created ${ctx.nodes.size}`, Object.fromEntries(ctx.starts));
  }, 120000);
});

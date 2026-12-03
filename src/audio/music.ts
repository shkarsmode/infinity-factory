// Generative ambient-industrial score. A lookahead scheduler on the AudioContext
// clock places every note ahead of time (16th-note grid at 72 BPM). Layers:
//  - pads: detuned warm oscillators, long swells, voice-led chords, shared low-pass
//  - bass: soft sub on the chord root
//  - melody: occasional pentatonic phrases on a glassy mallet with a dotted echo
//  - pulse: muted plucked arpeggios that come and go with the energy
//  - percussion: very sparse, muted, only when the factory is busy
// Harmony random-walks through diatonic chords and drifts between keys that all
// contain D, E and A. Energy follows intensity and a slow random "macro" swell; phase
// brightens the modes and opens the filters, night darkens and calms everything.
import type { AudioFrame } from './AudioEngine';
import { clamp, midiHz } from './dsp';
import { release, type Host } from './host';
import type { Perc } from './perc';
import {
  bassOf, chordOf, HOME, nextDegree, nextKey, notesIn, pentatonic, phrase, pick, PULSE_DENSE, PULSE_MASKS, scaleOf, voice,
  type Chord, type Color, type Key, type Note,
} from './theory';

const BPM = 72;
const STEP = 60 / BPM / 4;
const AHEAD = 0.35;
const FADE_IN = 16;

export class Music {
  private readonly ctx: BaseAudioContext;
  private readonly dry: GainNode;
  private readonly wet: GainNode;
  private readonly padLp: BiquadFilterNode;
  private readonly padPan: AudioNode[];
  private readonly melIn: AudioNode;
  private readonly pulseLp: BiquadFilterNode;
  private readonly pulsePan: AudioNode[];
  private readonly percLp: BiquadFilterNode;
  private readonly bassBus: GainNode;
  private readonly padWave: PeriodicWave;
  private readonly glassWave: PeriodicWave;
  private readonly bassWave: PeriodicWave;

  private next = -1;
  private gstep = 0;
  private bar = 0;
  private ctl = 0;
  private key: Key = HOME;
  private keyChanged = true;
  private sectionBars = 28;
  private chordBars = 0;
  private chord: Chord | null = null;
  private degree = 0;
  private away = 0;
  private voicing: number[] | null = null;
  private density = 0;
  private macro = 0.4;
  private macroTo = 0.4;
  private macroBars = 8;
  private pulseOn = false;
  private pulseMask: readonly number[] = PULSE_MASKS[0];
  private pulseNotes: number[] = [];
  private pulseIdx = 0;
  private melody: Array<Note & { at: number }> = [];
  private motif: Note[] | null = null;
  private lastMel = 74;
  private melRest = 3;
  private intensity = 0;
  private night = 0;
  private phase = 0;

  constructor(
    private readonly h: Host,
    dryDest: AudioNode,
    wetDest: AudioNode,
  ) {
    const ctx = (this.ctx = h.ctx);
    const gain = (v: number) => {
      const g = ctx.createGain();
      g.gain.value = v;
      return g;
    };
    const lowpass = (f: number, q: number) => {
      const b = ctx.createBiquadFilter();
      b.type = 'lowpass';
      b.frequency.value = f;
      b.Q.value = q;
      return b;
    };
    const pan = (p: number, to: AudioNode): AudioNode => {
      const n = typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;
      if (n) n.pan.value = p;
      const node = n ?? gain(1);
      node.connect(to);
      return node;
    };
    const wave = (amps: number[]) => {
      const real = new Float32Array(amps.length + 1);
      const imag = new Float32Array(amps.length + 1);
      amps.forEach((a, i) => (imag[i + 1] = a));
      return ctx.createPeriodicWave(real, imag);
    };
    // master pair: identical fade/duck automation on the dry path and on the sends
    this.dry = gain(0);
    this.dry.connect(dryDest);
    this.wet = gain(0);
    this.wet.connect(wetDest);
    const out = (from: AudioNode, dry: number, send: number) => {
      const d = gain(dry);
      from.connect(d);
      d.connect(this.dry);
      const s = gain(send);
      from.connect(s);
      s.connect(this.wet);
    };

    this.padLp = lowpass(900, 0.6);
    out(this.padLp, 1, 0.6);
    this.padPan = [pan(-0.35, this.padLp), pan(0.35, this.padLp)];

    // melody with a dotted-eighth echo, darkened on every repeat
    const mel = gain(1);
    out(mel, 1, 0.5);
    const delay = ctx.createDelay(2);
    delay.delayTime.value = STEP * 3;
    const fb = gain(0.32);
    const fbLp = lowpass(2200, 0.5);
    mel.connect(delay);
    delay.connect(fbLp);
    fbLp.connect(fb);
    fb.connect(delay);
    out(fbLp, 0.55, 0.6);
    this.melIn = pan(0.1, mel);

    this.pulseLp = lowpass(1400, 1.2);
    out(this.pulseLp, 1, 0.25);
    this.pulsePan = [pan(-0.4, this.pulseLp), pan(0.4, this.pulseLp)];

    this.percLp = lowpass(4000, 0.5);
    out(this.percLp, 1, 0.18);

    this.bassBus = gain(1);
    this.bassBus.connect(this.dry);

    this.padWave = wave(Array.from({ length: 20 }, (_, k) => (k === 1 ? 0.6 : 1) / Math.pow(k + 1, 1.5)));
    this.glassWave = wave([1, 0.25, 0.08, 0.03]);
    this.bassWave = wave([1, 0.25, 0.06]);
  }

  /** Temporarily lowers the score under a big stinger, then lets it back in. */
  duck(level: number, hold: number): void {
    const now = this.ctx.currentTime;
    for (const p of [this.dry.gain, this.wet.gain]) {
      const cur = p.value;
      p.cancelScheduledValues(now);
      p.setValueAtTime(cur, now);
      p.linearRampToValueAtTime(Math.min(cur, level), now + 0.25);
      p.setValueAtTime(Math.min(cur, level), now + hold);
      p.linearRampToValueAtTime(1, now + hold + 3.5);
    }
  }

  update(dt: number, f: AudioFrame): void {
    const k = (tau: number) => 1 - Math.exp(-dt / tau);
    const inten = clamp(Number.isFinite(f.intensity) ? f.intensity : 0, 0, 1) * (f.paused ? 0.5 : 1);
    this.intensity += (inten - this.intensity) * k(6);
    this.night += (clamp(Number.isFinite(f.night) ? f.night : 0, 0, 1) - this.night) * k(8);
    const ph = clamp(Math.floor(Number.isFinite(f.phase) ? f.phase : 0), 0, 5);
    if (ph > this.phase) this.sectionBars = Math.min(this.sectionBars, 1);
    this.phase = ph;

    const now = this.ctx.currentTime;
    if (this.next < 0) {
      this.next = now + 0.15;
      for (const p of [this.dry.gain, this.wet.gain]) {
        p.setValueAtTime(0, now);
        p.linearRampToValueAtTime(1, now + FADE_IN);
      }
    }
    // after a stall, resume on time instead of firing a burst of late notes
    if (this.next < now) this.next = now + 0.05;
    while (this.next < now + AHEAD) {
      this.tick(this.next);
      this.next += STEP;
      this.gstep++;
    }

    this.ctl -= dt;
    if (this.ctl <= 0) {
      this.ctl = 0.25;
      const bright = clamp(0.3 + 0.1 * this.phase + 0.2 * this.density - 0.45 * this.night, 0, 1);
      const breathe = 1 + 0.15 * Math.sin((now / 23) * Math.PI * 2);
      this.padLp.frequency.setTargetAtTime((450 + 2400 * bright * bright) * breathe, now, 2);
      this.pulseLp.frequency.setTargetAtTime(700 + 1700 * bright, now, 1);
      this.percLp.frequency.setTargetAtTime(2200 + 4500 * bright, now, 1);
    }
  }

  private tick(t: number): void {
    const s = this.gstep % 16;
    if (s === 0) this.onBar(t);
    const r = this.h.rand;
    if (this.pulseOn && this.pulseNotes.length) {
      const mask = this.density > 0.78 ? PULSE_DENSE : this.pulseMask;
      if (mask[s]) {
        const m = this.pulseNotes[this.pulseIdx % this.pulseNotes.length];
        this.pulseIdx++;
        const accent = s % 8 === 0 ? 1 : 0.72;
        this.pluck(t + (r() - 0.5) * 0.008, m, 0.05 * accent * (0.85 + r() * 0.3));
      }
    }
    this.percStep(t, s);
    while (this.melody.length && this.melody[0].at <= this.gstep) {
      const n = this.melody.shift();
      if (n && n.at === this.gstep) this.melNote(t, n.midi, n.len * STEP, n.vel);
    }
  }

  private onBar(t: number): void {
    const r = this.h.rand;
    this.bar++;
    if (--this.macroBars <= 0) {
      this.macroTo = r();
      this.macroBars = 8 + Math.floor(r() * 16);
    }
    this.macro += (this.macroTo - this.macro) * 0.12;
    const warm = Math.min(1, this.bar / 10);
    this.density = warm * clamp(0.12 + 0.55 * this.intensity + 0.35 * (this.macro - 0.5) + 0.04 * this.phase - 0.22 * this.night, 0, 1);

    if (--this.sectionBars <= 0) {
      const bright = clamp(1.2 + 0.5 * this.phase + 0.8 * (this.macro - 0.5) - 1.6 * this.night, 0, 4);
      const k = nextKey(this.key, bright, r);
      if (k.root !== this.key.root || k.mode !== this.key.mode) {
        this.key = k;
        this.keyChanged = true;
        this.chordBars = 0;
        this.melody = []; // a half-finished phrase would belong to the old key
      }
      this.sectionBars = 24 + Math.floor(r() * 20);
    }
    if (--this.chordBars <= 0) this.newChord(t);

    if (this.bar % 4 === 1) {
      if (this.density > 0.42 && (this.macro > 0.35 || this.intensity > 0.6)) this.pulseOn = true;
      else if (this.density < 0.32) this.pulseOn = false;
      this.pulseMask = pick(PULSE_MASKS, r);
    }
    if (!this.melody.length && --this.melRest <= 0 && r() < 0.18 + 0.4 * this.density) {
      this.startPhrase();
      this.melRest = 2 + Math.floor(r() * 4) + (this.night > 0.5 ? 2 : 0);
    }
  }

  private newChord(t: number): void {
    const r = this.h.rand;
    const sc = scaleOf(this.key);
    if (this.keyChanged) {
      this.degree = 0;
      this.away = 0;
      this.keyChanged = false;
    } else {
      this.degree = nextDegree(sc, this.degree, this.away, r);
      this.away = this.degree === 0 ? 0 : this.away + 1;
    }
    const colors: Color[] = this.night > 0.6 ? ['sus2', 'add9', 'triad'] : ['add9', 'add9', 'seventh', 'sus2', 'triad'];
    const chord = (this.chord = chordOf(sc, this.degree, pick(colors, r)));
    const v = (this.voicing = voice(chord.tones, this.voicing, r));
    const bars = this.night > 0.6 || this.density < 0.3 ? 4 : r() < 0.65 ? 2 : 4;
    this.chordBars = bars;
    const dur = bars * 16 * STEP;
    const vel = 0.05 * (0.9 + 0.2 * r());
    v.forEach((m, i) => this.padNote(t + i * 0.06 * r(), m, dur, vel * (i === 0 ? 1.1 : 1), i));
    if (this.density > 0.1) this.bassNote(t, bassOf(chord.tones[0]), dur);
    if (this.phase >= 3 && this.density > 0.5 && r() < 0.5) this.airNote(t + 1.5, v[v.length - 1] + 12, dur);
    const up = notesIn(chord.tones, 62, 81);
    this.pulseNotes = r() < 0.3 && up.length > 2 ? up.concat(up.slice(1, -1).reverse()) : r() < 0.5 ? up.reverse() : up;
    this.pulseIdx = 0;
  }

  private startPhrase(): void {
    if (!this.chord) return;
    const r = this.h.rand;
    const lo = this.night > 0.5 ? 62 : 67;
    const pool = notesIn(pentatonic(scaleOf(this.key)), lo, lo + 19);
    if (pool.length < 3) return;
    const notes = phrase(pool, this.chord.tones, this.lastMel, r, this.motif);
    this.motif = notes;
    const base = this.gstep + pick([0, 0, 2, 4], r);
    this.melody = notes.map((n) => ({ ...n, at: base + n.step }));
    this.lastMel = notes[notes.length - 1].midi;
  }

  // ------------------------------------------------------------- voices

  /** `wave` is a PeriodicWave, or null for the built-in `type`. */
  private osc(wave: PeriodicWave | null, f: number, detune: number, to: AudioNode, t: number, end: number, type: OscillatorType = 'sine'): OscillatorNode {
    const o = this.ctx.createOscillator();
    if (wave) o.setPeriodicWave(wave);
    else o.type = type;
    o.frequency.value = f;
    o.detune.value = detune;
    o.connect(to);
    o.start(t);
    o.stop(end);
    return o;
  }

  private padNote(t: number, midi: number, dur: number, vel: number, i: number): void {
    const r = this.h.rand;
    const g = this.ctx.createGain();
    const att = 2.2 + r() * 1.5;
    const rel = 3.5 + r() * 1.5;
    const hold = Math.max(att + 0.1, dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vel, t + att);
    g.gain.setValueAtTime(vel, t + hold);
    g.gain.exponentialRampToValueAtTime(0.0001, t + hold + rel);
    g.connect(this.padPan[i % 2]);
    const end = t + hold + rel + 0.05;
    const f = midiHz(midi);
    const a = this.osc(this.padWave, f, -(4 + r() * 5), g, t, end);
    const b = this.osc(this.padWave, f, 4 + r() * 5, g, t, end);
    a.onended = () => release([a, b, g]);
  }

  private bassNote(t: number, midi: number, dur: number): void {
    const g = this.ctx.createGain();
    const v = 0.08 * (1 - 0.3 * this.night);
    const hold = Math.max(1.3, dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(v, t + 1.2);
    g.gain.setValueAtTime(v, t + hold);
    g.gain.exponentialRampToValueAtTime(0.0001, t + hold + 2.5);
    g.connect(this.bassBus);
    const o = this.osc(this.bassWave, midiHz(midi), 0, g, t, t + hold + 2.55);
    o.onended = () => release([o, g]);
  }

  private airNote(t: number, midi: number, dur: number): void {
    const g = this.ctx.createGain();
    const hold = Math.max(3.1, dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.018, t + 3);
    g.gain.setValueAtTime(0.018, t + hold);
    g.gain.exponentialRampToValueAtTime(0.0001, t + hold + 4);
    g.connect(this.melIn);
    const o = this.osc(null, midiHz(midi), 0, g, t, t + hold + 4.05);
    o.onended = () => release([o, g]);
  }

  private melNote(t: number, midi: number, len: number, vel: number): void {
    const soft = this.night > 0.5;
    const v = vel * 0.085;
    const end = t + len + 1.6;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(v, t + (soft ? 0.03 : 0.006));
    g.gain.exponentialRampToValueAtTime(v * 0.35, t + 0.4);
    g.gain.exponentialRampToValueAtTime(0.0001, end);
    g.connect(this.melIn);
    const f = midiHz(midi);
    const o = this.osc(this.glassWave, f, 0, g, t, end + 0.02);
    // short inharmonic "ping" on the attack gives the mallet its glassy edge
    const pg = this.ctx.createGain();
    pg.gain.setValueAtTime(0, t);
    pg.gain.linearRampToValueAtTime(v * (soft ? 0.08 : 0.25), t + 0.003);
    pg.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
    pg.connect(this.melIn);
    const p = this.osc(null, f * 2.76, 0, pg, t, t + 0.27);
    o.onended = () => release([o, g, p, pg]);
  }

  private pluck(t: number, midi: number, vel: number): void {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vel, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    g.connect(this.pulsePan[this.pulseIdx % 2]);
    const o = this.osc(null, midiHz(midi), 0, g, t, t + 0.37, 'triangle');
    o.onended = () => release([o, g]);
  }

  private percStep(t: number, s: number): void {
    const d = this.density * (1 - 0.75 * this.night);
    if (d < 0.4) return;
    const r = this.h.rand;
    const hit = (name: Perc, vel: number) => {
      const buf = this.h.perc(name);
      if (!buf) return;
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = 1 + (r() - 0.5) * 0.04;
      const g = this.ctx.createGain();
      g.gain.value = vel;
      src.connect(g);
      g.connect(this.percLp);
      src.onended = () => release([src, g]);
      src.start(t + r() * 0.006);
    };
    if (s === 0 && d > 0.5 && r() < 0.8) hit('kick', 0.28 + 0.12 * d);
    if (s === 8 && d > 0.7 && r() < 0.3) hit('kick', 0.2);
    if (s === 12 && d > 0.62 && r() < 0.35) hit('rim', 0.3);
    if (s % 4 === 2 && d > 0.66 && r() < 0.55) hit('shaker', 0.22 + 0.15 * r());
    if (r() < 0.04 + 0.08 * d) hit('tick', 0.2 + 0.15 * r());
  }
}

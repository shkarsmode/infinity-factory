// Desert ambience: wide gusting wind with a faint canyon whistle and ground rumble,
// and at night a thinner, cooler wind plus two cricket loops of different lengths.
import type { AudioFrame } from './AudioEngine';
import { clamp, smoothstep } from './dsp';
import { LoopVoice, type Host } from './host';

/** Overall wind level; pink noise through a broad band-pass sits near -19 dBFS. */
const WIND = 1.25;

export class Ambience {
  private readonly out: GainNode;
  private readonly bpL: BiquadFilterNode;
  private readonly bpR: BiquadFilterNode;
  private readonly gL: GainNode;
  private readonly gR: GainNode;
  private readonly whistle: BiquadFilterNode;
  private readonly whistleG: GainNode;
  private readonly rumbleG: GainNode;
  private readonly crickets: LoopVoice[];
  private clock = 0;
  private gust = 0.4;
  private gustTo = 0.4;
  private gustIn = 0;
  private weather = 0.7;
  private weatherTo = 0.7;
  private weatherIn = 30;
  private sway = 0;

  constructor(
    private readonly h: Host,
    dest: AudioNode,
    wet: AudioNode,
  ) {
    const ctx = h.ctx;
    const gain = (v: number) => {
      const g = ctx.createGain();
      g.gain.value = v;
      return g;
    };
    const filter = (type: BiquadFilterType, f: number, q: number) => {
      const b = ctx.createBiquadFilter();
      b.type = type;
      b.frequency.value = f;
      b.Q.value = q;
      return b;
    };
    const loop = (buf: AudioBuffer, offset: number) => {
      const s = ctx.createBufferSource();
      s.buffer = buf;
      s.loop = true;
      s.start(ctx.currentTime, offset % buf.duration);
      return s;
    };
    this.out = gain(1);
    this.out.connect(dest);
    const send = gain(0.15);
    this.out.connect(send);
    send.connect(wet);

    // two decorrelated noise streams, one per side, for a wide wind
    const a = loop(h.pink, 0);
    const b = loop(h.pink, h.pink.duration * 0.5);
    this.bpL = filter('bandpass', 420, 0.6);
    this.bpR = filter('bandpass', 470, 0.6);
    this.gL = gain(0);
    this.gR = gain(0);
    const merger = ctx.createChannelMerger(2);
    a.connect(this.bpL);
    this.bpL.connect(this.gL);
    this.gL.connect(merger, 0, 0);
    b.connect(this.bpR);
    this.bpR.connect(this.gR);
    this.gR.connect(merger, 0, 1);
    merger.connect(this.out);

    // a narrow resonance that sings faintly in strong gusts
    this.whistle = filter('bandpass', 900, 9);
    this.whistleG = gain(0);
    a.connect(this.whistle);
    this.whistle.connect(this.whistleG);
    this.whistleG.connect(this.out);

    // ground rumble
    const c = loop(h.brown, h.brown.duration * h.rand());
    const lp = filter('lowpass', 140, 0.7);
    this.rumbleG = gain(0);
    c.connect(lp);
    lp.connect(this.rumbleG);
    this.rumbleG.connect(this.out);

    this.crickets = [0, 1].map((i) => new LoopVoice(h, this.out, () => h.crickets(i)));
  }

  update(dt: number, f: AudioFrame): void {
    this.clock += dt;
    if (this.clock < 0.1) return;
    const step = Math.min(this.clock, 0.5);
    this.clock = 0;
    const r = this.h.rand;
    const now = this.h.ctx.currentTime;
    const night = clamp(Number.isFinite(f.night) ? f.night : 0, 0, 1);
    const zoom = clamp(Number.isFinite(f.zoom) ? f.zoom : 0, 0, 1);

    // gusts come and go every few seconds; the weather drifts over minutes
    this.gustIn -= step;
    if (this.gustIn <= 0) {
      this.gustTo = Math.pow(r(), 1.4);
      this.gustIn = 2 + r() * 6;
    }
    this.gust += (this.gustTo - this.gust) * (1 - Math.exp(-step / 1.6));
    this.weatherIn -= step;
    if (this.weatherIn <= 0) {
      this.weatherTo = 0.35 + r() * 0.65;
      this.weatherIn = 40 + r() * 80;
    }
    this.weather += (this.weatherTo - this.weather) * (1 - Math.exp(-step / 20));
    this.sway += step * 0.09;

    const g = this.gust;
    const lvl = WIND * (0.3 + 0.7 * zoom) * (0.55 + 0.45 * this.weather) * (0.55 + 0.6 * g) * (1 - 0.2 * night);
    const side = 0.15 * Math.sin(this.sway * Math.PI * 2);
    // night wind is thinner and cooler: band moves up and narrows
    const centre = 330 + 520 * g + 300 * night;
    const q = 0.55 + 0.5 * night;
    const tau = 0.3;
    this.gL.gain.setTargetAtTime(lvl * (1 + side), now, tau);
    this.gR.gain.setTargetAtTime(lvl * (1 - side), now, tau);
    this.bpL.frequency.setTargetAtTime(centre * 0.92, now, tau);
    this.bpR.frequency.setTargetAtTime(centre * 1.08, now, tau);
    this.bpL.Q.setTargetAtTime(q, now, 1);
    this.bpR.Q.setTargetAtTime(q, now, 1);
    this.whistle.frequency.setTargetAtTime(650 + 650 * g + 200 * night, now, 0.6);
    this.whistleG.gain.setTargetAtTime(2 * g * g * (0.4 + 0.6 * zoom) * this.weather, now, tau);
    this.rumbleG.gain.setTargetAtTime(0.25 * (0.4 + 0.6 * g) * (1 - 0.5 * night) * (0.5 + 0.5 * zoom), now, tau);

    const near = 1 - 0.55 * zoom;
    this.crickets[0].set(0.4 * smoothstep(0.3, 0.75, night) * near, step, 1.5);
    this.crickets[1].set(0.35 * smoothstep(0.45, 0.9, night) * near, step, 1.5);
  }
}

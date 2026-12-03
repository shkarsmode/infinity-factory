// What the AudioEngine offers to its live layers (beds, ambience, music).
import type { Accent, BedLoop } from './loops';
import type { Perc } from './perc';

export interface Host {
  readonly ctx: BaseAudioContext;
  /** uniform random in [0, 1) */
  readonly rand: () => number;
  /** Baked buffers; null while still baking (callers simply try again later). */
  loop(name: BedLoop): AudioBuffer | null;
  accent(name: Accent): AudioBuffer | null;
  crickets(which: number): AudioBuffer | null;
  perc(name: Perc): AudioBuffer | null;
  /** Shared looping noise buffers, created once. */
  readonly pink: AudioBuffer;
  readonly brown: AudioBuffer;
  /** Plays a buffer once through the shared voice budget. */
  emit(buf: AudioBuffer, dest: AudioNode, gain: number, pan: number, rate: number, prio: number): boolean;
}

/** Stops and disconnects nodes, ignoring nodes that were never started. */
export function release(nodes: readonly AudioNode[]): void {
  for (const n of nodes) {
    try {
      if ('stop' in n) (n as AudioScheduledSourceNode).stop();
    } catch {
      /* not started or already stopped */
    }
    try {
      n.disconnect();
    } catch {
      /* already disconnected */
    }
  }
}

/** A looping buffer behind a gain. The source is created when the level rises and
 *  torn down after a few quiet seconds, so silent layers cost nothing. */
export class LoopVoice {
  readonly gain: GainNode;
  private src: AudioBufferSourceNode | null = null;
  private quiet = 0;
  private target = -1;

  constructor(
    private readonly h: Host,
    dest: AudioNode,
    private readonly get: () => AudioBuffer | null,
    private readonly rate = 1,
  ) {
    this.gain = h.ctx.createGain();
    this.gain.gain.value = 0;
    this.gain.connect(dest);
  }

  get running(): boolean {
    return this.src !== null;
  }

  /** Called at the control rate with the elapsed seconds. */
  set(level: number, elapsed: number, tau = 0.1): void {
    const ctx = this.h.ctx;
    const now = ctx.currentTime;
    if (level > 1e-3) {
      this.quiet = 0;
      if (!this.src) {
        const buf = this.get();
        if (buf) {
          const s = ctx.createBufferSource();
          s.buffer = buf;
          s.loop = true;
          s.playbackRate.value = this.rate * (1 + (this.h.rand() - 0.5) * 0.02);
          s.connect(this.gain);
          s.start(now, this.h.rand() * buf.duration * 0.99);
          this.src = s;
          this.gain.gain.cancelScheduledValues(now);
          this.gain.gain.setValueAtTime(0, now);
          this.target = 0;
        }
      }
    } else this.quiet += elapsed;
    // skip tiny changes so a jittery mix does not flood the param with events
    if (Math.abs(level - this.target) > Math.max(1e-4, 0.01 * Math.max(level, this.target))) {
      this.gain.gain.setTargetAtTime(level, now, tau);
      this.target = level;
    }
    if (this.src && this.quiet > 3) {
      release([this.src]);
      this.src = null;
    }
  }
}

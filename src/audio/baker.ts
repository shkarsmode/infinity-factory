// Gets baked sample data to the engine without stalling the game: everything is
// baked in a Web Worker right after unlock, most urgent first. If something is needed
// before the worker has delivered it (or there is no worker), it is baked on the spot.
import { allJobs, bake, jobKey, type BakeJob, type Baked } from './bakeJobs';

interface Reply {
  key: string;
  chs: Float32Array[] | null;
  sr: number;
}

export class Baker {
  private readonly jobs = new Map<string, BakeJob>();
  private readonly ready = new Map<string, Baked>();
  private readonly taken = new Set<string>();
  private readonly failed = new Set<string>();
  private queue: string[] = [];
  private worker: Worker | null = null;
  private idling = false;

  /** True while sounds are still arriving in the background: optional layers then
   *  wait for them instead of baking on the main thread. */
  get background(): boolean {
    return this.worker !== null || this.idling;
  }

  start(sr: number): void {
    const jobs = allJobs(sr);
    for (const j of jobs) {
      const k = jobKey(j);
      this.jobs.set(k, j);
      this.queue.push(k);
    }
    try {
      if (typeof Worker === 'function') {
        const w = new Worker(new URL('./bake.worker.ts', import.meta.url), { type: 'module' });
        w.onmessage = (e: MessageEvent<Reply>) => this.receive(e.data);
        w.onerror = () => {
          w.terminate();
          this.worker = null;
          this.idle();
        };
        w.postMessage(jobs);
        this.worker = w;
        return;
      }
    } catch {
      this.worker = null;
    }
    this.idle();
  }

  /** Hands over the samples for `key` (once). With `urgent`, or when nothing is baking
   *  in the background, missing data is baked synchronously right now. */
  take(key: string, urgent: boolean): Baked | null {
    if (this.taken.has(key) || this.failed.has(key)) return null;
    let b = this.ready.get(key) ?? null;
    if (!b && (urgent || !this.background)) {
      const job = this.jobs.get(key);
      if (!job) return null;
      try {
        b = bake(job);
      } catch {
        this.failed.add(key);
        return null;
      }
    }
    if (b) {
      this.ready.delete(key);
      this.taken.add(key);
    }
    return b;
  }

  private receive(m: Reply): void {
    this.queue = this.queue.filter((k) => k !== m.key);
    // a failed job is simply left to be baked on demand later
    if (!this.taken.has(m.key) && m.chs) this.ready.set(m.key, { chs: m.chs, sr: m.sr });
    if (!this.queue.length) this.finish();
  }

  private finish(): void {
    this.worker?.terminate();
    this.worker = null;
    this.idling = false;
  }

  /** Main-thread fallback: one job per idle slice, where the browser offers them. */
  private idle(): void {
    const ric = (globalThis as { requestIdleCallback?: (cb: (d: IdleDeadline) => void, o?: { timeout: number }) => number }).requestIdleCallback;
    if (typeof ric !== 'function') return;
    this.idling = true;
    const run = (d: IdleDeadline) => {
      while (this.queue.length && d.timeRemaining() > 8) {
        const k = this.queue.shift() as string;
        const job = this.jobs.get(k);
        if (!job || this.taken.has(k) || this.ready.has(k)) continue;
        try {
          this.ready.set(k, bake(job));
        } catch {
          this.failed.add(k);
        }
      }
      if (this.queue.length) ric(run, { timeout: 1000 });
      else this.idling = false;
    };
    ric(run, { timeout: 1000 });
  }
}

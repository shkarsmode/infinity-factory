// Bakes sounds off the main thread. Receives a list of jobs, answers one message per
// job (most urgent first) and transfers the sample buffers without copying.
import { bake, jobKey, type BakeJob } from './bakeJobs';

addEventListener('message', (e: MessageEvent<BakeJob[]>) => {
  for (const job of e.data) {
    const key = jobKey(job);
    try {
      const { chs, sr } = bake(job);
      postMessage({ key, chs, sr }, { transfer: chs.map((c) => c.buffer) });
    } catch {
      postMessage({ key, chs: null, sr: 0 });
    }
  }
});

/** Reference analysis off the UI thread. Cancellation = the service terminates this worker. `throttleMs` sleeps at checkpoints so live decks keep priority. */
import { analyseReference } from "./analyse";
import type { AnalysisGrid } from "./features";

self.onmessage = async (e: MessageEvent<{ id: number; data: Float32Array; rate: number; grid: AnalysisGrid; throttleMs: number }>) => {
  const { id, data, rate, grid, throttleMs } = e.data; const post = (m: unknown) => (self as unknown as Worker).postMessage(m);
  let last = 0;
  try {
    const result = await analyseReference(data, rate, grid, {
      onProgress: (stage, fraction) => { const now = Date.now(); if (now - last > 80 || fraction >= 1) { last = now; post({ id, stage, progress: fraction }); } },
      yieldControl: throttleMs > 0 ? () => new Promise((r) => setTimeout(r, throttleMs)) : undefined,
    });
    post({ id, result });
  } catch (err) { post({ id, error: err instanceof Error ? err.message : String(err) }); }
};

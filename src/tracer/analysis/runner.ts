/** Runs the analysis in a worker (abort = terminate it), or inline with yielding where workers are unavailable. */
import { analyseReference, type AnalyseFn, type AnalysisResult } from "./analyse";

export function workerAnalyse(): AnalyseFn {
  return (mono, rate, grid, hooks, options) => {
    let worker: Worker | null = null;
    try { worker = new Worker(new URL("./analysis.worker.ts", import.meta.url), { type: "module" }); } catch { worker = null; }
    if (!worker) return analyseReference(mono, rate, grid, { signal: hooks.signal, onProgress: hooks.onProgress, yieldControl: () => new Promise((r) => setTimeout(r, Math.max(0, options.throttleMs))) });
    const w = worker;
    return new Promise<AnalysisResult>((resolve, reject) => {
      const abort = () => { w.terminate(); const e = new Error("Analysis cancelled"); e.name = "AbortError"; reject(e); };
      if (hooks.signal.aborted) { abort(); return; }
      hooks.signal.addEventListener("abort", abort, { once: true });
      w.onmessage = (e: MessageEvent<{ stage?: string; progress?: number; result?: AnalysisResult; error?: string }>) => {
        if (e.data.stage !== undefined) hooks.onProgress(e.data.stage, e.data.progress ?? 0);
        if (e.data.result || e.data.error) { hooks.signal.removeEventListener("abort", abort); w.terminate(); if (e.data.result) resolve(e.data.result); else reject(new Error(e.data.error)); }
      };
      w.onerror = (e) => { hooks.signal.removeEventListener("abort", abort); w.terminate(); reject(new Error(e.message || "The analysis worker failed")); };
      // A copy: the decoded buffer's own channel data must stay usable for playback.
      const copy = mono.slice(); w.postMessage({ id: 1, data: copy, rate, grid, throttleMs: options.throttleMs }, [copy.buffer]);
    });
  };
}

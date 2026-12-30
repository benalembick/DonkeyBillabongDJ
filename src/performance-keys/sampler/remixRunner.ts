/** Runs variant DSP in a Worker so a long sample never stalls the thread that schedules notes. Falls back to the calling thread. */
import type { StretchQuality } from "./stretch";
import type { RemixRun } from "./variants";

export function workerRemixRunner(): { run: RemixRun; dispose(): void } | null {
  if (typeof Worker === "undefined") return null;
  let worker: Worker;
  try { worker = new Worker(new URL("./remix.worker.ts", import.meta.url), { type: "module" }); } catch { return null; }
  let seq = 0; const waiting = new Map<number, { ok: (c: Float32Array[]) => void; fail: (e: Error) => void }>();
  worker.onmessage = (e: MessageEvent<{ jobId: number; channels?: Float32Array[]; error?: string }>) => { const w = waiting.get(e.data.jobId); if (!w) return; waiting.delete(e.data.jobId); if (e.data.channels) w.ok(e.data.channels); else w.fail(new Error(e.data.error ?? "worker failed")); };
  worker.onerror = () => { for (const w of waiting.values()) w.fail(new Error("worker crashed")); waiting.clear(); };
  const run: RemixRun = (channels, rate, o: { semis: number; stretch: number; formant: boolean; quality: StretchQuality }) => new Promise((ok, fail) => {
    const jobId = ++seq; waiting.set(jobId, { ok, fail });
    const copy = channels.map((c) => c.slice()); // the original sample stays intact
    worker.postMessage({ jobId, channels: copy, rate, ...o }, copy.map((c) => c.buffer));
  });
  return { run, dispose: () => { try { worker.terminate(); } catch { /* ok */ } for (const w of waiting.values()) w.fail(new Error("disposed")); waiting.clear(); } };
}

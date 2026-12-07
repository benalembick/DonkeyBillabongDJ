import type { RenderPcm } from "./wav";

/** encodeMp3 in a worker (mp3.worker.ts): the only way it can run in the app window. The PCM is copied. */
export function encodeMp3InWorker(pcm: RenderPcm): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./mp3.worker.ts", import.meta.url), { type: "module" });
    const done = () => worker.terminate();
    worker.onmessage = (e: MessageEvent<{ mp3?: ArrayBuffer; error?: string }>) => { done(); if (e.data.mp3) resolve(e.data.mp3); else reject(new Error(`MP3 encoding failed: ${e.data.error ?? "unknown error"}`)); };
    worker.onerror = (e) => { done(); reject(new Error(`MP3 encoder could not start: ${e.message || "worker error"}`)); };
    worker.postMessage({ sampleRate: pcm.sampleRate, left: pcm.left.slice(), right: pcm.right?.slice() });
  });
}

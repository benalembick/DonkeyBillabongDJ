/** Records one live stream at a time by fetching its HLS segments through the guarded network path. */
import { createWriteStream, promises as fs } from "node:fs";
import path from "node:path";
import { once } from "node:events";
import { parseHls } from "../../src/media-studio/live";
import { guardedBuffer } from "./net";

export interface CaptureLimits { maxSeconds: number; maxBytes: number }
export interface CaptureProgress { seconds: number; bytes: number }

export interface Capture {
  /** Finishes with what was recorded. */
  stop(): void;
  done: Promise<CaptureProgress & { file: string; reason: string }>;
}

type Fetch = typeof guardedBuffer;

export function captureStream(url: string, dir: string, limits: CaptureLimits, onProgress: (p: CaptureProgress) => void, fetch: Fetch = guardedBuffer): Capture {
  const stopping = new AbortController();
  const wait = (ms: number) => new Promise<void>((resolve) => {
    if (stopping.signal.aborted) return resolve();
    const t = setTimeout(resolve, ms);
    stopping.signal.addEventListener("abort", () => { clearTimeout(t); resolve(); }, { once: true });
  });

  const run = async () => {
    await fs.mkdir(dir, { recursive: true });
    const file = path.join(dir, "capture.bin");
    const out = createWriteStream(file);
    let playlistUrl = url, last = -1, seconds = 0, bytes = 0, failures = 0, wroteInit = false, idle = 0;
    let reason = "Stopped";
    const write = async (data: Buffer) => { bytes += data.length; if (!out.write(data)) await once(out, "drain"); };
    try {
      while (!stopping.signal.aborted) {
        let list;
        try {
          const r = await fetch(playlistUrl, 5 * 1024 * 1024, { signal: stopping.signal, timeoutMs: 15_000 });
          list = parseHls(r.data.toString("utf8"), playlistUrl);
          failures = 0;
        } catch (e) {
          if (stopping.signal.aborted) break;
          if (/encrypted|can't be recorded|private address/i.test(String(e))) throw e;
          if (++failures >= 5) { reason = "The stream stopped responding"; break; }
          await wait(2000);
          continue;
        }
        if (list.variant) { playlistUrl = list.variant; continue; }
        // Join at the live edge, not at the start of the server's window.
        const fresh = last < 0 ? list.segments.slice(-3) : list.segments.filter((s) => s.sequence > last);
        if (list.init && !wroteInit) { await write((await fetch(list.init, 10 * 1024 * 1024, { signal: stopping.signal })).data); wroteInit = true; }
        for (const s of fresh) {
          if (stopping.signal.aborted) break;
          try { await write((await fetch(s.url, 64 * 1024 * 1024, { signal: stopping.signal, timeoutMs: 30_000 })).data); seconds += s.seconds; }
          catch { if (stopping.signal.aborted) break; /* a missed segment leaves a short skip */ }
          last = s.sequence;
          onProgress({ seconds, bytes });
          if (seconds >= limits.maxSeconds) { reason = "Reached the time limit"; stopping.abort(); }
          if (bytes >= limits.maxBytes) { reason = "Reached the size limit"; stopping.abort(); }
        }
        if (list.ended && !stopping.signal.aborted) { reason = "The stream ended"; break; }
        idle = fresh.length ? 0 : idle + 1;
        if (idle > 30) { reason = "The stream stopped sending"; break; }
        await wait(Math.max(1000, (list.targetSeconds * 1000) / 2));
      }
    } finally {
      await new Promise<void>((resolve) => out.end(resolve));
    }
    if (!seconds) throw new Error("Nothing was recorded from the stream.");
    return { file, seconds, bytes, reason };
  };

  return { stop: () => stopping.abort(), done: run() };
}

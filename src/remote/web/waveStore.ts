/**
 * Phone-side waveform cache and loader (R3A).
 *
 * Keyed by opaque track id + the host's payload revision (and the wire format version), so a re-analysis on the host
 * (new revision) is a different entry and old ones simply age out. Memory is bounded (count and bytes); a track loaded on
 * several decks is fetched once (in-flight de-duplication); requests for a track that is no longer on any shown deck are
 * aborted. The browser's own HTTP cache additionally keeps the immutable, revisioned response between visits.
 */
import { WAVE_FORMAT, decodeWaveform, type DecodedWave } from "../waveform";
import { useEffect, useState } from "react";
import type { RemoteDeck } from "../protocol";

const MAX_ENTRIES = 8;
const MAX_BYTES = 24 * 1024 * 1024;

export interface WaveStats { hits: number; misses: number; loads: number; failures: number; bytes: number; loadMsLast: number | null; loadMsMax: number; entries: number; cachedBytes: number; aborted: number }
type Fetcher = (url: string, init: { signal: AbortSignal }) => Promise<{ ok: boolean; status: number; arrayBuffer(): Promise<ArrayBuffer> }>;

export class WaveStore {
  private cache = new Map<string, DecodedWave>();
  private inflight = new Map<string, { promise: Promise<DecodedWave | null>; ac: AbortController; users: number }>();
  private bad = new Map<string, number>();
  private stats: WaveStats = { hits: 0, misses: 0, loads: 0, failures: 0, bytes: 0, loadMsLast: null, loadMsMax: 0, entries: 0, cachedBytes: 0, aborted: 0 };
  constructor(private fetcher: Fetcher = (u, i) => fetch(u, i), private now: () => number = () => performance.now()) {}

  static key(trackId: string, rev: string): string { return `${WAVE_FORMAT}:${trackId}:${rev}`; }
  get(trackId: string, rev: string): DecodedWave | null {
    const k = WaveStore.key(trackId, rev);
    const w = this.cache.get(k);
    if (w) { this.cache.delete(k); this.cache.set(k, w); }
    return w ?? null;
  }
  getStats(): WaveStats { return { ...this.stats, entries: this.cache.size, cachedBytes: this.total() }; }
  private total(): number { let n = 0; for (const w of this.cache.values()) n += w.bytes * 2; return n; }
  private remember(k: string, w: DecodedWave): void {
    this.cache.set(k, w);
    while ((this.cache.size > MAX_ENTRIES || this.total() > MAX_BYTES) && this.cache.size > 1) this.cache.delete(this.cache.keys().next().value as string);
  }

  /** Load (or return the cached) waveform. Several callers for one track share one request. Resolves null when unavailable or corrupt. */
  load(trackId: string, rev: string): Promise<DecodedWave | null> {
    const k = WaveStore.key(trackId, rev);
    const cached = this.get(trackId, rev);
    if (cached) { this.stats.hits++; return Promise.resolve(cached); }
    const failedAt = this.bad.get(k);
    if (failedAt !== undefined && this.now() - failedAt < 15_000) return Promise.resolve(null);
    const running = this.inflight.get(k);
    if (running) { running.users++; this.stats.hits++; return running.promise; }
    this.stats.misses++;
    const ac = new AbortController();
    const t0 = this.now();
    const promise = (async () => {
      try {
        const r = await this.fetcher(`/api/waveform/${encodeURIComponent(trackId)}?rev=${encodeURIComponent(rev)}`, { signal: ac.signal });
        if (!r.ok) throw new Error(`waveform ${r.status}`);
        const buf = await r.arrayBuffer();
        const w = decodeWaveform(buf);
        if (!w) throw new Error("corrupt waveform");
        this.stats.loads++; this.stats.bytes += buf.byteLength;
        const ms = this.now() - t0; this.stats.loadMsLast = ms; if (ms > this.stats.loadMsMax) this.stats.loadMsMax = ms;
        this.remember(k, w);
        return w;
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError") this.stats.aborted++; else { this.stats.failures++; this.bad.set(k, this.now()); }
        return null;
      } finally { this.inflight.delete(k); }
    })();
    this.inflight.set(k, { promise, ac, users: 1 });
    return promise;
  }

  /** One user of an in-flight load went away (track replaced, deck collapsed); the request is aborted when nobody is left. */
  release(trackId: string, rev: string): void {
    const k = WaveStore.key(trackId, rev), v = this.inflight.get(k);
    if (!v) return;
    if (--v.users <= 0) { v.ac.abort(); this.inflight.delete(k); }
  }
  /** Abort loads whose key is not in `keep` (the track left every deck that shows it). */
  cancelExcept(keep: Set<string>): void {
    for (const [k, v] of this.inflight) if (!keep.has(k)) { v.ac.abort(); this.inflight.delete(k); }
  }
  clear(): void { for (const v of this.inflight.values()) v.ac.abort(); this.inflight.clear(); this.cache.clear(); this.bad.clear(); }
}

export const waves = new WaveStore();

export type WaveState = { state: "none" | "loading" | "ready" | "error"; wave: DecodedWave | null };

/** The waveform for what is on a deck: "none" until the host has analysed the track (the progress bar is the fallback). */
export function useWave(d: RemoteDeck, enabled = true): WaveState {
  const id = d.track?.id ?? null;
  const rev = d.wave ?? null;
  const [st, setSt] = useState<WaveState>(() => (id && rev ? { state: waves.get(id, rev) ? "ready" : "loading", wave: waves.get(id, rev) } : { state: "none", wave: null }));
  useEffect(() => {
    if (!enabled || !id || !rev) { setSt({ state: "none", wave: null }); return; }
    const hit = waves.get(id, rev);
    if (hit) { setSt({ state: "ready", wave: hit }); return; }
    let live = true;
    setSt({ state: "loading", wave: null });
    void waves.load(id, rev).then((w) => { if (live) setSt(w ? { state: "ready", wave: w } : { state: "error", wave: null }); });
    return () => { live = false; waves.release(id, rev); };
  }, [id, rev, enabled]);
  return st;
}

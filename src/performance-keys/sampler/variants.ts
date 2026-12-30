/**
 * Prepared variants (WP10): time-stretched and/or pitch-shifted copies of a sample, made in the background so a key press
 * never waits for DSP. A request that is not ready yet is queued and the instrument plays the classic resampled sound for
 * that one note; once the variant exists every later note uses it. Bounded by VariantCache (bytes).
 */
import { Emitter } from "../../core/events";
import type { SampleData, RemixSettings, SamplerSetup } from "./types";
import { VariantCache, processChannels, processFormant, type StretchQuality } from "./stretch";

export interface VariantRequest { id: string; semis: number; stretch: number; formant: boolean; quality: StretchQuality }
export interface Variant { channels: Float32Array[]; rate: number }
const keyOf = (r: VariantRequest) => VariantCache.key(r.id, r.semis, r.stretch, r.formant, r.quality);
const MAX_QUEUE = 96;
export type RemixRun = (channels: Float32Array[], rate: number, o: { semis: number; stretch: number; formant: boolean; quality: StretchQuality }) => Promise<Float32Array[]>;
/** Same thread; used in tests and when no Worker exists. */
export const inlineRun: RemixRun = async (channels, rate, o) => (o.formant && Math.abs(o.semis) > 1e-6 ? (await processFormant(channels, rate, { semis: o.semis, stretch: o.stretch, quality: o.quality })).channels : processChannels(channels, rate, { semis: o.semis, stretch: o.stretch, quality: o.quality }));

export class RemixPrep extends Emitter<{ ready: string }> {
  private cache: VariantCache;
  private queue: VariantRequest[] = [];
  private queued = new Set<string>();
  private running = false;
  private disposed = false;
  readonly stats = { prepared: 0, hits: 0, misses: 0, failed: 0, totalMs: 0, maxMs: 0 };
  constructor(private readonly sample: (id: string, rate: number) => SampleData | null, maxBytes = 96 * 1024 * 1024, private readonly sleep: (fn: () => void) => void = (fn) => { setTimeout(fn, 0); }, private run: RemixRun = inlineRun) { super(); this.cache = new VariantCache(maxBytes); }

  static semisFor(r: RemixSettings | undefined, base: number): number { return Math.round((base + (r?.fineCents ?? 0) / 100) * 100) / 100; }
  /** Duration multiplier from tempo settings: sampleBpm / targetBpm, times the extra stretch. `deckBpm` resolves "deck". */
  static stretchFor(r: RemixSettings, deckBpm: number | null): number {
    let s = r.stretch;
    const target = r.targetBpm === "deck" ? deckBpm : r.targetBpm;
    if (r.sampleBpm && r.sampleBpm > 20 && target && target > 20) s *= r.sampleBpm / target;
    return Math.round(Math.max(0.25, Math.min(4, s)) * 1000) / 1000;
  }

  /** The prepared variant, or null (and the request is queued). A request with nothing to change returns the sample itself. */
  get(req: VariantRequest): Variant | null {
    const k = keyOf(req);
    const hit = this.cache.get(k);
    if (hit) { this.stats.hits++; return { channels: hit, rate: this.rateOf(req.id) }; }
    this.stats.misses++; this.request(req); return null;
  }
  private rateOf(id: string): number { return this.sample(id, 48000)?.rate ?? 48000; }
  has(req: VariantRequest): boolean { return this.cache.has(keyOf(req)); }
  request(req: VariantRequest, front = false): void {
    if (this.disposed) return;
    const k = keyOf(req); if (this.cache.has(k) || this.queued.has(k)) return;
    if (this.queue.length >= MAX_QUEUE) { const dropped = this.queue.shift()!; this.queued.delete(keyOf(dropped)); }
    this.queued.add(k); if (front) this.queue.unshift(req); else this.queue.push(req);
    this.pump();
  }
  /** Queue the variants a Pitch Play keyboard needs, nearest the root first. */
  prepareFor(setup: SamplerSetup, notes: number[], deckBpm: number | null): number {
    const r = setup.remix; if (!r || r.mode !== "independent" || !setup.sampleId) return 0;
    const stretch = RemixPrep.stretchFor(r, deckBpm); let n = 0;
    const order = [...notes].sort((a, b) => Math.abs(a - setup.rootNote) - Math.abs(b - setup.rootNote));
    for (const note of order) { this.request({ id: setup.sampleId, semis: RemixPrep.semisFor(r, note - setup.rootNote), stretch, formant: r.formant, quality: r.quality }); n++; }
    return n;
  }
  pending(): number { return this.queue.length + (this.running ? 1 : 0); }
  usedBytes(): number { return this.cache.usedBytes; }
  count(): number { return this.cache.size; }
  invalidate(id: string): void { this.cache.drop(id); this.queue = this.queue.filter((q) => q.id !== id); this.queued = new Set(this.queue.map(keyOf)); }

  private pump(): void {
    if (this.running || this.disposed || !this.queue.length) return;
    this.running = true;
    this.sleep(() => { void this.step(); });
  }
  private async step(): Promise<void> {
    const req = this.queue.shift(); if (!req) { this.running = false; return; }
    const k = keyOf(req); this.queued.delete(k);
    const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
    try {
      const s = this.sample(req.id, 48000);
      if (!s) throw new Error("missing sample");
      const plain = Math.abs(req.semis) < 1e-6 && Math.abs(req.stretch - 1) < 1e-4;
      const out = plain ? s.channels : await this.run(s.channels, s.rate, { semis: req.semis, stretch: req.stretch, formant: req.formant, quality: req.quality });
      if (!this.disposed) { this.cache.set(k, out); this.stats.prepared++; this.emit("ready", k); }
    } catch { this.stats.failed++; }
    const ms = (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0; this.stats.totalMs += ms; this.stats.maxMs = Math.max(this.stats.maxMs, ms);
    this.running = false;
    if (this.queue.length) this.pump();
  }
  /** Swap in a different runner (the Worker), e.g. once the app is ready. */
  setRunner(run: RemixRun): void { this.run = run; }
  dispose(): void { this.disposed = true; this.queue = []; this.queued.clear(); this.cache.clear(); }
}

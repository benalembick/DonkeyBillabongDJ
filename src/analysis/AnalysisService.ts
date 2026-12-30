import { Emitter } from "../core/events";
import { cueSourceFor, type DJEngine } from "../core/engine/DJEngine";
import type { AudioEngine, TrackInfo } from "../core/engine/types";
import type { TrackAnalysis } from "./analyzeTrack";
import { GRID_FIT_VERSION } from "./gridFit";
import type { PreparationStore } from "../preparation/PreparationStore";
import { GRID_CONFIDENT } from "../preparation/beatGrid";

export type Overview = TrackAnalysis;
export interface AnalysisProgress { busy: boolean; done: number; total: number; current: string; errors: string[]; skipped: string[]; cacheHits: number; runs: number; /** Background batch waiting (e.g. "3 decks playing"), null when not deferred. */ deferred?: string | null }
interface Options {
  preparation: PreparationStore; audio: AudioEngine; readAudio: (ref: string) => Promise<ArrayBuffer>;
  /** Problems the user should see (shown as a notification). */
  onError: (e: unknown) => void;
  /** Per-track details for Diagnostics (no notification). */
  onInfo?: (message: string) => void;
  /** The key in the file's own tags (null: none), so re-analysis can replace an earlier estimate but not a tag. */
  readTagKey?: (ref: string) => Promise<string | null | undefined>;
  /** Duration in seconds from the file header (tags), for tracks whose tags weren't read yet. */
  probeDuration?: (ref: string) => Promise<number | null>;
  /** Where the crash guard is kept (localStorage by default; absent in tests). */
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
  /**
   * Background (library) batches wait between tracks while this returns a reason — live playback first.
   * Deck loads are never deferred.
   */
  deferWhile?: () => string | null;
}

/**
 * Background analysis decodes a whole file into memory (≈ 23 MB per stereo minute at 48 kHz).
 * Longer files — DJ mixes, radio shows — are left for when they're loaded onto a deck.
 */
export const MAX_BATCH_SECONDS = 20 * 60;
export const MAX_BATCH_BYTES = 300 * 1024 * 1024;
const GUARD_KEY = "dbdj.analysis.current";
const SKIP_KEY = "dbdj.analysis.skip";

class SkipTrack extends Error {}

const minutes = (s: number) => `${Math.round(s / 60)} min`;
/** A cached analysis made before the current whole-track grid fit (re-fitted from the cache, no decoding). */
const gridFitOutdated = (a: Overview) => (a.gridFitVersion ?? 0) < GRID_FIT_VERSION;

/** Shared worker and persistent cache for deck loads and sequential off-deck library preparation. */
export class AnalysisService extends Emitter<{ overview: { deck: number; overview: Overview | null }; change: AnalysisProgress }> {
  private worker: Worker | null = null;
  private overviews: (Overview | null)[] = [];
  private generations: number[] = [];
  private pending = new Map<number, { resolve: (a: never) => void; reject: (e: unknown) => void }>();
  private refitting = new Map<string, Promise<Overview>>();
  private refittingLibrary = false;
  private inflight = new Map<string, Promise<Overview>>();
  private nextId = 1;
  private cancelled = false;
  private queued = new Map<string, TrackInfo>();
  private state: AnalysisProgress = { busy: false, done: 0, total: 0, current: "", errors: [], skipped: [], cacheHits: 0, runs: 0 };
  /** Tracks that were being analysed when the app last closed unexpectedly. */
  private crashed = new Set<string>();
  private storage: Options["storage"];
  constructor(private engine: DJEngine, private options?: Options, private buckets = 1200) {
    super();
    this.storage = options?.storage !== undefined ? options.storage : (() => { try { return globalThis.localStorage ?? null; } catch { return null; } })();
    this.restoreCrashGuard();
    engine.on("event", (e) => {
      if (e.type !== "trackLoaded" && e.type !== "trackUnloaded") return;
      const generation = (this.generations[e.deck] ?? 0) + 1;
      this.generations[e.deck] = generation;
      this.show(e.deck, null);
      if (e.type === "trackUnloaded") return;
      const buf = e.audioHandle as AudioBuffer | null;
      if (!buf || typeof buf.getChannelData !== "function") return;
      void this.analyseBuffer(e.track, buf).then((a) => {
        if (generation !== this.generations[e.deck] || engine.getState().decks[e.deck].track?.ref !== e.track.ref) return;
        this.apply(e.deck, a);
      }).catch((err) => options?.onError(err));
    });
  }
  get(deck: number): Overview | null { return this.overviews[deck] ?? null; }
  getState() { return this.state; }
  private set(patch: Partial<AnalysisProgress>) { this.state = { ...this.state, ...patch }; this.emit("change", this.state); }
  private show(deck: number, overview: Overview | null) { this.overviews[deck] = overview; this.emit("overview", { deck, overview }); }
  private apply(deck: number, analysis: Overview) {
    const d = this.engine.getState().decks[deck];
    if (d.status !== "ready") return;
    const prepared = d.track?.trackId ? this.options?.preparation.get(d.track.trackId) : undefined;
    if (prepared) {
      const fields = this.options!.preparation.fields(prepared, d.duration);
      // Hot cues currently shown from the track's own embedded tag must not be replaced by fresh suggestions.
      if (cueSourceFor(this.engine.getSettings(), deck) === "embedded") { delete fields.hotcues; delete fields.cueDetails; }
      this.engine.refreshPreparation(prepared.trackId, fields);
    }
    else if (analysis.bpm && analysis.firstBeat !== null) this.engine.setBeatGrid(deck, { bpm: analysis.bpm, firstBeat: analysis.firstBeat, confidence: analysis.confidence, source: analysis.bpmSource });
    this.show(deck, analysis);
  }
  /**
   * `transfer`: hand the decoded samples to the worker instead of copying them (library analysis,
   * where the buffer isn't used afterwards). Deck loads copy, since the deck plays that buffer.
   */
  private async analyseBuffer(track: TrackInfo, buffer: AudioBuffer, force = false, transfer = false, resuggest = false): Promise<Overview> {
    const trackId = track.trackId;
    if (!force && trackId && this.options) {
      let cached = await this.options.preparation.waveform(trackId);
      if (cached) {
        this.set({ cacheHits: this.state.cacheHits + 1 });
        // Re-fit first, so a display upgrade (which re-saves the cache) carries the fitted grid.
        if (gridFitOutdated(cached)) cached = await this.refitCached(trackId, cached, false);
        if (!cached.bands) this.upgradeDisplay(track, trackId, buffer, cached);
        return cached;
      }
    }
    const key = trackId ?? track.ref, current = this.inflight.get(key);
    if (current) return current;
    const work = (async () => {
      const channels: Float32Array[] = [];
      for (let c = 0; c < Math.min(2, buffer.numberOfChannels); c++) channels.push(buffer.getChannelData(c));
      const id = this.nextId++;
      const duration = buffer.duration;
      const result = new Promise<Overview>((resolve, reject) => {
        this.pending.set(id, { resolve, reject });
        const message = { id, channels, sampleRate: buffer.sampleRate, buckets: this.buckets, metaBpm: force ? null : track.bpm ?? null };
        try {
          this.getWorker().postMessage(message, transfer ? [...new Set(channels.map((c) => c.buffer as ArrayBuffer))] : []);
        } catch (e) {
          this.pending.delete(id);
          reject(e);
        }
      });
      this.set({ runs: this.state.runs + 1 });
      const analysis = await result;
      if (trackId && this.options) {
        const tagKey = await this.options.readTagKey?.(track.ref).catch(() => undefined);
        await this.options.preparation.saveAnalysis(trackId, analysis, duration, track, resuggest, tagKey);
      }
      return analysis;
    })();
    this.inflight.set(key, work);
    try { return await work; } finally { this.inflight.delete(key); }
  }
  /**
   * Caches from before waveform styles lack per-channel display bands. Add them once in the
   * background from the already-decoded deck buffer, keeping every cached result (grid, cues,
   * sections, key) exactly as it was — only the display data is new.
   */
  private upgrading = new Set<string>();
  private upgradeDisplay(track: TrackInfo, trackId: string, buffer: AudioBuffer, cached: Overview): void {
    if (this.upgrading.has(trackId) || !this.options) return;
    this.upgrading.add(trackId);
    void (async () => {
      const channels: Float32Array[] = [];
      for (let c = 0; c < Math.min(2, buffer.numberOfChannels); c++) channels.push(buffer.getChannelData(c));
      const id = this.nextId++;
      const fresh = await new Promise<Overview>((resolve, reject) => {
        this.pending.set(id, { resolve, reject });
        this.getWorker().postMessage({ id, channels, sampleRate: buffer.sampleRate, buckets: this.buckets, metaBpm: track.bpm ?? null });
      });
      if (!fresh.bands) return;
      const merged: Overview = { ...cached, bands: fresh.bands };
      await this.options!.preparation.saveAnalysis(trackId, merged, buffer.duration, track);
      this.engine.getState().decks.forEach((d, deck) => {
        if (d.status === "ready" && d.track?.trackId === trackId && this.overviews[deck] === cached) this.show(deck, merged);
      });
    })()
      .catch((err) => this.options?.onError(err))
      .finally(() => this.upgrading.delete(trackId));
  }

  /**
   * Bring a cached analysis's beat grid up to the current whole-track grid fit (gridFit.ts) in the worker,
   * from the cached bands — no decoding. Saves it (a hand-set grid is kept) and, with `applyToDecks`, pushes
   * it to any deck that has the track. On failure the cached analysis is returned unchanged.
   */
  private refitCached(trackId: string, cached: Overview, applyToDecks: boolean): Promise<Overview> {
    const running = this.refitting.get(trackId);
    if (running) return running;
    const work = (async () => {
      if (!this.options) return cached;
      const id = this.nextId++;
      const grid = await new Promise<Pick<Overview, "bpm" | "firstBeat" | "confidence" | "bpmSource" | "gridFitVersion">>((resolve, reject) => {
        this.pending.set(id, { resolve, reject });
        const { bpm, firstBeat, confidence, bpmSource, fps } = cached;
        this.getWorker().postMessage({ id, refit: { low: cached.low.slice(), mid: cached.mid.slice(), fps, bpm, firstBeat, confidence, bpmSource } });
      });
      const upgraded: Overview = { ...cached, ...grid };
      await this.options.preparation.saveGridFit(trackId, upgraded);
      if (applyToDecks) this.engine.getState().decks.forEach((d, deck) => { if (d.status === "ready" && d.track?.trackId === trackId) this.apply(deck, upgraded); });
      return upgraded;
    })()
      .catch((err) => { this.options?.onInfo?.(`Couldn't re-fit the beat grid of ${trackId}: ${String(err)}`); return cached; })
      .finally(() => this.refitting.delete(trackId));
    this.refitting.set(trackId, work);
    return work;
  }

  /**
   * One pass over the library: re-fit every analysed track whose grid predates the current grid fit, from
   * its cached analysis. Runs in the background (yielding to library analysis); reports once when done.
   */
  async refitLibrary(): Promise<{ refitted: number; trusted: number }> {
    const result = { refitted: 0, trusted: 0 };
    if (!this.options || this.refittingLibrary) return result;
    this.refittingLibrary = true;
    try {
      await this.options.preparation.ready;
      for (const id of this.options.preparation.needingGridFit(GRID_FIT_VERSION)) {
        while (this.state.busy) await new Promise((r) => setTimeout(r, 2000));
        const cached = await this.options.preparation.waveform(id);
        if (!cached || !gridFitOutdated(cached)) continue;
        const a = await this.refitCached(id, cached, true);
        if (a.gridFitVersion === GRID_FIT_VERSION) result.refitted++;
        const g = this.options.preparation.get(id)?.beatGrid;
        if (g && (g.manuallyAdjusted || g.confidence >= GRID_CONFIDENT)) result.trusted++;
        await new Promise((r) => setTimeout(r, 0));
      }
      if (result.refitted) this.options.onInfo?.(`Beat grids re-fitted across the whole track for ${result.refitted} analysed track(s); ${result.trusted} of them can be used for Beat Mix.`);
    } finally { this.refittingLibrary = false; }
    return result;
  }

  cancelBatch(): void { this.cancelled = true; }

  /**
   * Analyse one track now, even while a library batch is running (e.g. the Transitions page
   * needs it). Reports its stage; resolves when the analysis is saved.
   */
  async analyseOne(track: TrackInfo, onStage: (stage: "reading" | "decoding" | "analysing" | "done") => void = () => undefined, force = false, resuggest = false): Promise<void> {
    if (!this.options) throw new Error("Analysis isn't available");
    if (track.source !== "local") throw new Error("Only local files can be analysed");
    if (track.unavailableReason) throw new Error(track.unavailableReason);
    onStage("reading");
    const bytes = await this.options.readAudio(track.ref);
    const prep = await this.options.preparation.identify(track, bytes);
    const cached = !force && prep.analysisVersion !== null ? await this.options.preparation.waveform(prep.trackId) : null;
    if (cached) {
      if (gridFitOutdated(cached)) await this.refitCached(prep.trackId, cached, true);
      return onStage("done");
    }
    onStage("decoding");
    const decoded = await this.options.audio.decode(bytes);
    const buffer = decoded.handle as AudioBuffer;
    if (!buffer || typeof buffer.getChannelData !== "function") throw new Error("Audio decoder did not provide analysis samples");
    onStage("analysing");
    const result = await this.analyseBuffer({ ...track, trackId: prep.trackId }, buffer, force, true, resuggest);
    this.engine.getState().decks.forEach((d, deck) => { if (d.status === "ready" && d.track?.trackId === prep.trackId) this.apply(deck, result); });
    onStage("done");
  }
  /** Add import work without blocking the caller; one sequential batch protects playback responsiveness. */
  /** Holds a background batch between tracks while live playback needs the machine (see Options.deferWhile). */
  private async waitWhileDeferred(): Promise<void> {
    let reason = this.options?.deferWhile?.() ?? null;
    if (!reason) return;
    this.options?.onInfo?.(`Background analysis paused: ${reason}`);
    while (reason && !this.cancelled) {
      if (this.state.deferred !== reason) this.set({ deferred: reason });
      await new Promise((r) => setTimeout(r, 1000));
      reason = this.options?.deferWhile?.() ?? null;
    }
    this.set({ deferred: null });
    this.options?.onInfo?.("Background analysis resumed");
  }

  queueTracks(tracks: TrackInfo[]): void {
    for (const track of tracks) if (track.source === "local" && !track.unavailableReason) this.queued.set(track.ref, track);
    if (!this.state.busy) queueMicrotask(() => void this.drainQueue());
  }
  private async drainQueue(): Promise<void> {
    if (this.state.busy || !this.queued.size) return;
    const tracks = [...this.queued.values()]; this.queued.clear();
    await this.analyseTracks(tracks, false, false, true);
    if (this.queued.size) void this.drainQueue();
  }
  /**
   * `background`: the automatic queue and bulk library jobs — these wait while enough decks play
   * (Options.deferWhile). An explicit "Analyse/Reanalyse selected" runs straight away.
   */
  async analyseTracks(tracks: TrackInfo[], force = false, resuggest = false, background = false): Promise<void> {
    if (!this.options || this.state.busy) return;
    const list = [...new Map(tracks.filter((t) => t.source === "local").map((t) => [t.ref, t])).values()];
    this.cancelled = false;
    this.set({ busy: true, done: 0, total: list.length, current: "", errors: [], skipped: [] });
    const name = (t: TrackInfo) => (t.artist ? `${t.artist} – ${t.title}` : t.title);
    try {
      for (const track of list) {
        if (this.cancelled) break;
        if (background) await this.waitWhileDeferred();
        if (this.cancelled) break;
        this.set({ current: track.title });
        // Explicit "Analyse"/"Reanalyse" (force) retries a track that crashed the app before.
        const guarded = !force && this.crashed.has(track.ref);
        try {
          if (track.unavailableReason) throw new Error(track.unavailableReason);
          if (guarded) throw new SkipTrack("the app closed unexpectedly while analysing it last time");
          if (!force && !track.prepared) {
            // Before reading or decoding anything: long files would need gigabytes once decoded.
            const seconds = track.durationMs ? track.durationMs / 1000 : await this.options.probeDuration?.(track.ref).catch(() => null);
            if (seconds && seconds > MAX_BATCH_SECONDS) throw new SkipTrack(`too long for background analysis (${minutes(seconds)})`);
          }
          const bytes = await this.options.readAudio(track.ref);
          if (!force && bytes.byteLength > MAX_BATCH_BYTES) throw new SkipTrack(`file too large for background analysis (${Math.round(bytes.byteLength / 1048576)} MB)`);
          const prep = await this.options.preparation.identify(track, bytes);
          const cached = !force && await this.options.preparation.waveform(prep.trackId);
          if (cached) {
            this.set({ cacheHits: this.state.cacheHits + 1 });
            if (gridFitOutdated(cached)) await this.refitCached(prep.trackId, cached, true);
          } else {
            this.guard(track.ref);
            const decoded = await this.options.audio.decode(bytes), buffer = decoded.handle as AudioBuffer;
            if (!buffer || typeof buffer.getChannelData !== "function") throw new Error("Audio decoder did not provide analysis samples");
            if (!force && decoded.duration > MAX_BATCH_SECONDS) throw new SkipTrack(`too long for background analysis (${minutes(decoded.duration)})`);
            const result = await this.analyseBuffer({ ...track, trackId: prep.trackId }, buffer, force, true, resuggest);
            this.engine.getState().decks.forEach((d, deck) => { if (d.status === "ready" && d.track?.trackId === prep.trackId) this.apply(deck, result); });
          }
          if (this.crashed.delete(track.ref)) this.saveSkipList();
        } catch (e) {
          if (e instanceof SkipTrack) {
            this.set({ skipped: [...this.state.skipped, `${name(track)}: ${e.message}`] });
            this.options.onInfo?.(`Skipped ${name(track)}: ${e.message}. It's analysed when loaded onto a deck.`);
          } else {
            const reason = e instanceof Error ? `${e.name === "Error" ? "" : `${e.name}: `}${e.message}` : String(e);
            this.set({ errors: [...this.state.errors, `${name(track)}: ${reason || "no reason given"}`] });
            this.options.onInfo?.(`Couldn't analyse ${name(track)} (${track.ref}): ${reason || "no reason given"}`);
          }
        } finally {
          this.unguard();
        }
        this.set({ done: this.state.done + 1 });
        // Let the UI, audio callbacks and garbage collector run between tracks.
        await new Promise((r) => setTimeout(r, 0));
      }
    } finally {
      const { errors, skipped } = this.state;
      if (errors.length || skipped.length) {
        const parts = [errors.length && `${errors.length} couldn't be analysed`, skipped.length && `${skipped.length} skipped`].filter(Boolean).join(", ");
        this.options.onError(new Error(`Library analysis: ${parts} — see Diagnostics for the list`));
      }
      this.set({ busy: false, current: this.cancelled ? "Cancelled after current track" : "" });
      if (this.queued.size) queueMicrotask(() => void this.drainQueue());
    }
  }

  // Crash guard: the track being decoded is recorded first, so if it takes the app down
  // (e.g. out of memory) it's skipped on the next start instead of crashing it again.
  private guard(ref: string): void {
    try { this.storage?.setItem(GUARD_KEY, ref); } catch { /* storage unavailable */ }
  }
  private unguard(): void {
    try { this.storage?.removeItem(GUARD_KEY); } catch { /* storage unavailable */ }
  }
  private restoreCrashGuard(): void {
    try {
      const saved = JSON.parse(this.storage?.getItem(SKIP_KEY) ?? "[]");
      if (Array.isArray(saved)) for (const r of saved) this.crashed.add(String(r));
      const last = this.storage?.getItem(GUARD_KEY);
      if (last) {
        this.crashed.add(last);
        this.saveSkipList();
        this.unguard();
        queueMicrotask(() => this.options?.onError(new Error(`The app closed while analysing ${last.split(/[\\/]/).pop()}. That file will be skipped by background analysis (Reanalyse it from the library to try again).`)));
      }
    } catch { /* storage unavailable or corrupt: start clean */ }
  }
  private saveSkipList(): void {
    try { this.storage?.setItem(SKIP_KEY, JSON.stringify([...this.crashed])); } catch { /* storage unavailable */ }
  }
  private getWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL("./overview.worker.ts", import.meta.url), { type: "module" });
      this.worker.onmessage = (e: MessageEvent<Overview & { id: number; error?: string; grid?: unknown }>) => {
        const job = this.pending.get(e.data.id); this.pending.delete(e.data.id);
        if (!job) return;
        if (e.data.error) { job.reject(new Error(e.data.error)); return; }
        if (e.data.grid) { job.resolve(e.data.grid as never); return; } // a refit answer
        const { id: _id, error: _error, ...overview } = e.data;
        job.resolve(overview as never);
      };
      this.worker.onerror = (e) => {
        // A worker that never loads reports no message at all, typically because the app was rebuilt while open.
        for (const p of this.pending.values()) p.reject(new Error(e.message || "The analysis engine couldn't start. Restart the app and try again."));
        this.pending.clear(); this.worker?.terminate(); this.worker = null;
      };
    }
    return this.worker;
  }
}

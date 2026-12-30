/**
 * Rehearsal playback + musical timing for Laser Studio (LS2C / LS3A).
 *
 * ONE clock: the playback position of the rehearsal track on the app's speakers-only REFERENCE channel (the same isolated
 * output Track Tracer uses). It never touches the DJ decks, the master recorder or any loaded track. A synthetic mode (no audio,
 * just a tempo and a length) provides the simulated beat clock used for tests and for working without a track.
 *
 * Musical timing is constant-tempo and 4/4, exactly like the rest of the app: the library's beat grid (or Track Tracer's, or a manual BPM)
 * gives beat = (position − firstBeat) × bpm / 60. This module does not analyse audio and does not invent a variable-tempo model.
 * Rehearsal is NOT live DJ playback: nothing here follows or controls a deck.
 */
import { Emitter } from "../core/events";
import type { DocStore } from "../setstudio/DocStore";
import { peaksOf, PEAK_RATE } from "../tracer/TrackTracer";
import { docIdFor, type ReferenceDoc } from "../tracer/types";

export interface RehearsalTrack { ref: string; trackId?: string; title: string; artist: string; bpm?: number | null; durationMs?: number }
export type GridSource = "library" | "library-manual" | "tracer" | "tracer-manual" | "manual-bpm" | "none";
export interface RehearsalGrid { bpm: number; firstBeat: number; beatsPerBar: number; source: GridSource; confidence: number }
export type MarkerOrigin = "user" | "analysed-tracer" | "confirmed-tracer";
export interface TrackMarker { id: string; name: string; type: string; start: number; end: number | null; origin: MarkerOrigin }
export interface RehearsalIdentity { hash: string | null; ref: string; title: string; artist: string; durationSec: number; gridBpm: number | null; gridSource: GridSource; analysisVersion: string }

export interface RehearsalDeps {
  readBytes(ref: string): Promise<ArrayBuffer>;
  decode(bytes: ArrayBuffer): Promise<{ buffer: AudioBuffer; duration: number }>;
  hash(bytes: ArrayBuffer): Promise<string>;
  /** The isolated reference channel. */
  output(): Promise<{ context: AudioContext; input: AudioNode }>;
  libraryGrid(hash: string, ref: string): { bpm: number; firstBeat: number; confidence: number; manual: boolean } | null;
  /** Read-only: Track Tracer's saved reference documents (sections and grid), when available. */
  tracer?: DocStore<ReferenceDoc>;
  /** Injectable clock for the synthetic mode (seconds). */
  now?(): number;
}

export interface RehearsalState {
  status: "none" | "loading" | "ready" | "missing";
  mode: "none" | "audio" | "synthetic";
  playing: boolean;
  track: RehearsalTrack | null;
  identity: RehearsalIdentity | null;
  duration: number;
  grid: RehearsalGrid | null;
  manualBpm: number | null;
  loop: { enabled: boolean; start: number; end: number };
  markers: TrackMarker[];
  error: string | null;
  message: string;
}
export interface MusicalTime { seconds: number; beat: number; bar: number; beatInBar: number; bpm: number | null; /** false when the tempo is a manual / assumed value */ reliable: boolean; gridSource: GridSource }

const EMPTY: RehearsalState = { status: "none", mode: "none", playing: false, track: null, identity: null, duration: 0, grid: null, manualBpm: null, loop: { enabled: false, start: 0, end: 0 }, markers: [], error: null, message: "No rehearsal track" };
export const ANALYSIS_VERSION = "laser-rehearsal-1";

export class LaserRehearsal extends Emitter<{ change: void }> {
  private state: RehearsalState = { ...EMPTY };
  private buffer: AudioBuffer | null = null;
  private peaks: Float32Array | null = null;
  private out: { context: AudioContext; input: AudioNode } | null = null;
  private src: AudioBufferSourceNode | null = null;
  private t0 = 0;
  private pos0 = 0;
  private token = 0;
  private userMarkers: TrackMarker[] = [];
  constructor(private readonly deps: RehearsalDeps) { super(); }

  getState(): RehearsalState { return this.state; }
  waveform(): { peaks: Float32Array; rate: number } | null { return this.peaks ? { peaks: this.peaks, rate: PEAK_RATE } : null; }
  private set(p: Partial<RehearsalState>): void { this.state = { ...this.state, ...p }; this.emit("change", undefined); }
  private clock(): number { return this.state.mode === "audio" ? (this.out?.context.currentTime ?? 0) : (this.deps.now?.() ?? performance.now() / 1000); }

  /** Authoritative rehearsal position (track seconds). */
  position(): number {
    if (!this.state.playing) return this.pos0;
    const raw = this.pos0 + (this.clock() - this.t0);
    const { loop, duration } = this.state;
    if (loop.enabled && loop.end > loop.start && raw >= loop.start) { const len = loop.end - loop.start; return raw < loop.end ? raw : loop.start + ((raw - loop.start) % len); }
    return duration > 0 ? Math.min(raw, duration) : raw;
  }
  timing(position = this.position()): MusicalTime {
    const g = this.state.grid;
    if (!g || !(g.bpm > 0)) return { seconds: position, beat: 0, bar: 0, beatInBar: 0, bpm: null, reliable: false, gridSource: "none" };
    const beat = (position - g.firstBeat) * g.bpm / 60;
    const whole = Math.floor(beat + 1e-9);
    return { seconds: position, beat, bar: beat / g.beatsPerBar, beatInBar: ((whole % g.beatsPerBar) + g.beatsPerBar) % g.beatsPerBar, bpm: g.bpm, reliable: g.source !== "manual-bpm" && g.source !== "none", gridSource: g.source };
  }

  /** Open a track from the library for rehearsal on the reference channel. Does not touch any deck. */
  async load(track: RehearsalTrack): Promise<void> {
    const token = ++this.token;
    this.stopNodes(); this.buffer = null; this.peaks = null; this.pos0 = 0;
    this.set({ ...EMPTY, status: "loading", track, message: `Opening ${track.title}…` });
    let bytes: ArrayBuffer | null = null; let readError: string | null = null;
    try { bytes = await this.deps.readBytes(track.ref); } catch (e) { readError = e instanceof Error ? e.message : String(e); }
    if (token !== this.token) return;
    if (!bytes) { this.set({ status: "missing", error: readError ?? "The track file could not be read", message: "Track unavailable — pick another track or use the simulated clock" }); return; }
    let hash: string | null = track.trackId ?? null;
    try { if (!hash) hash = await this.deps.hash(bytes); } catch { hash = null; }
    if (token !== this.token) return;
    let decoded: { buffer: AudioBuffer; duration: number };
    try { decoded = await this.deps.decode(bytes); } catch (e) { if (token !== this.token) return; this.set({ status: "missing", error: `Could not decode the track: ${e instanceof Error ? e.message : String(e)}`, message: "Track could not be decoded" }); return; }
    if (token !== this.token) return;
    this.buffer = decoded.buffer; this.peaks = peaksOf(decoded.buffer);
    const lib = hash ? this.deps.libraryGrid(hash, track.ref) : null;
    const tdoc = hash ? this.deps.tracer?.get(docIdFor(hash)) : undefined;
    let grid: RehearsalGrid | null = null;
    if (lib && lib.bpm > 0) grid = { bpm: lib.bpm, firstBeat: lib.firstBeat, beatsPerBar: 4, source: lib.manual ? "library-manual" : "library", confidence: lib.confidence };
    else if (tdoc && tdoc.grid.bpm > 0) grid = { bpm: tdoc.grid.bpm, firstBeat: tdoc.grid.firstBeat, beatsPerBar: tdoc.grid.beatsPerBar || 4, source: String(tdoc.grid.source).includes("manual") ? "tracer-manual" : "tracer", confidence: tdoc.grid.confidence };
    else if (track.bpm && track.bpm > 0) grid = { bpm: track.bpm, firstBeat: 0, beatsPerBar: 4, source: "manual-bpm", confidence: 0 }; // library BPM without a grid: not beat-exact
    const markers: TrackMarker[] = (tdoc?.sections ?? []).filter((s) => s.review !== "rejected").map((s) => ({ id: `tr-${s.id}`, name: s.name, type: s.type, start: s.start, end: s.end, origin: s.origin === "user" || s.review === "confirmed" ? "confirmed-tracer" : "analysed-tracer" }));
    this.userMarkers = [];
    this.set({ status: "ready", mode: "audio", track, duration: decoded.duration, grid, markers, error: null, identity: { hash, ref: track.ref, title: track.title, artist: track.artist, durationSec: decoded.duration, gridBpm: grid?.bpm ?? null, gridSource: grid?.source ?? "none", analysisVersion: ANALYSIS_VERSION }, message: `Rehearsal track: ${track.title}` });
  }

  /** The simulated beat clock: no audio, just a tempo and a length (rehearsing without a track; tests). */
  useSynthetic(bpm: number, duration: number): void {
    this.token++; this.stopNodes(); this.buffer = null; this.peaks = null; this.pos0 = 0; this.userMarkers = [];
    const b = Math.max(40, Math.min(240, bpm));
    this.set({ ...EMPTY, status: "ready", mode: "synthetic", duration: Math.max(1, duration), grid: { bpm: b, firstBeat: 0, beatsPerBar: 4, source: "manual-bpm", confidence: 0 }, identity: { hash: null, ref: "synthetic", title: "Simulated beat clock", artist: "", durationSec: Math.max(1, duration), gridBpm: b, gridSource: "manual-bpm", analysisVersion: ANALYSIS_VERSION }, message: "Simulated beat clock (no audio)" });
  }
  setManualBpm(bpm: number | null): void {
    if (bpm === null || !(bpm > 0)) { this.set({ manualBpm: null }); return; }
    const b = Math.max(40, Math.min(240, bpm));
    this.set({ manualBpm: b, grid: { bpm: b, firstBeat: this.state.grid?.firstBeat ?? 0, beatsPerBar: 4, source: "manual-bpm", confidence: 0 } });
  }
  setLoop(l: { enabled: boolean; start?: number; end?: number }): void {
    const start = Math.max(0, l.start ?? this.state.loop.start); const end = Math.min(this.state.duration || Infinity, l.end ?? this.state.loop.end);
    const wasPlaying = this.state.playing; const at = this.position();
    this.set({ loop: { enabled: l.enabled && end > start + 0.05, start, end } });
    if (wasPlaying) void this.play(at);
  }
  addMarker(m: { name: string; type: string; start: number; end?: number | null }): TrackMarker {
    const mk: TrackMarker = { id: `um-${this.userMarkers.length + 1}-${Math.round(m.start * 1000)}`, name: m.name.slice(0, 60), type: m.type.slice(0, 30), start: Math.max(0, m.start), end: m.end ?? null, origin: "user" };
    this.userMarkers.push(mk);
    this.set({ markers: [...this.state.markers.filter((x) => x.origin !== "user"), ...this.userMarkers] });
    return mk;
  }

  async play(from?: number): Promise<void> {
    if (this.state.status !== "ready") return;
    if (from !== undefined) this.pos0 = Math.max(0, Math.min(this.state.duration, from)); else if (this.state.playing) return;
    this.stopNodes();
    if (this.state.mode === "audio" && this.buffer) {
      try { this.out = this.out ?? (await this.deps.output()); } catch (e) { this.set({ error: `Audio output unavailable: ${e instanceof Error ? e.message : String(e)}` }); return; }
      const ctx = this.out.context; if (ctx.state === "suspended") await ctx.resume().catch(() => undefined);
      const s = ctx.createBufferSource(); s.buffer = this.buffer; s.connect(this.out.input);
      const l = this.state.loop; if (l.enabled) { s.loop = true; s.loopStart = l.start; s.loopEnd = l.end; }
      const at = l.enabled && (this.pos0 < l.start || this.pos0 >= l.end) ? l.start : this.pos0; this.pos0 = at;
      this.t0 = ctx.currentTime + 0.03; s.start(this.t0, at); this.src = s;
      s.onended = () => { if (this.src === s && !this.state.loop.enabled) { this.pos0 = this.state.duration; this.src = null; this.set({ playing: false }); } };
    } else { this.t0 = this.clock(); }
    this.set({ playing: true });
  }
  pause(): void { if (!this.state.playing) return; const p = this.position(); this.stopNodes(); this.pos0 = p; this.set({ playing: false }); }
  stop(): void { this.stopNodes(); this.pos0 = 0; this.set({ playing: false }); }
  seek(seconds: number): void {
    const t = Math.max(0, Math.min(this.state.duration || Infinity, seconds));
    if (this.state.playing) void this.play(t); else { this.pos0 = t; this.emit("change", undefined); }
  }
  close(): void { this.token++; this.stopNodes(); this.buffer = null; this.peaks = null; this.pos0 = 0; this.userMarkers = []; this.set({ ...EMPTY }); }
  private stopNodes(): void { const s = this.src; this.src = null; if (s) { s.onended = null; try { s.stop(); } catch { /* already stopped */ } try { s.disconnect(); } catch { /* ignore */ } } }
}

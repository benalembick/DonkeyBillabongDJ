/**
 * Track Tracer service. See docs/architecture/TRACK_TRACER_DISCOVERY.md.
 *
 * Owns the open reference (a library track), its sections / grid / alignment document, its own undo history, and the
 * reference audio channel. The reference is deliberately NOT a Production Studio track or clip: it is played on its
 * own output (`createReferenceOutput`: speakers only, after the master recorder tap), so the arrangement scheduler,
 * the mixer, the offline mix export and the master recorder never see it. The library is only ever read.
 */
import type { DocStore } from "../setstudio/DocStore";
import { alignmentWarnings, barLength, dbToGain, hasGrid, jumpTarget, REFERENCE_DEFAULT_DB, REFERENCE_MAX_DB, REFERENCE_MIN_DB, addSection, mergeWithNext, moveBoundary, removeSection, splitSection, updateSection, tempoMatch } from "./timing";
import { mixToMono } from "../production/slicing";
import { gridKey } from "./analysis/status";
import type { AnalyseFn } from "./analysis/analyse";
import { barGrid } from "./analysis/features";
import { grooveGrid, type GrooveResult } from "./analysis/groove";
import { stemBarLevels } from "./analysis/layers";
import { reconcileSections, type ReconcileReport } from "./analysis/reconcile";
import { applyGenerated, type ApplyOptions, type ApplyReport } from "./arrangement/apply";
import { compareWithProduction, type CompareRow } from "./arrangement/compare";
import { generate } from "./arrangement/generate";
import { adaptPlan, planFromReference, planFromTemplate, type AdaptResult } from "./arrangement/plan";
import { STARTER_TEMPLATES, duplicateTemplate, exportTemplate, exportTemplates, importTemplate, importTemplates, templateFromPlan, type TemplateMeta } from "./arrangement/templates";
import { noAdapt, type AdaptOptions, type ArrangementPlan, type ArrangementTemplate, type GenerateMode, type Generated } from "./arrangement/types";
import type { ProductionProject } from "../production/types";
import { TRACER_SCHEMA, docIdFor, makeTracerId, type ReferenceDoc, type ReferenceGrid, type ReferenceSection, type TracerLink } from "./types";

export interface StudioPort {
  getState(): { playing: boolean; position: number; project: { bpm: number; name: string; tracer?: TracerLink; markers?: ProductionProject["markers"]; tracks?: ProductionProject["tracks"]; timeSignature?: ProductionProject["timeSignature"]; plan?: ProductionProject["plan"] } };
  /** One undoable change to the project (or a silent one for ticking a task). */
  editProject(change: (project: ProductionProject) => ProductionProject, message: string, undoable?: boolean): void;
  subscribe(listener: () => void): () => void;
  getPlayClock(): { contextTime: number; position: number; context: BaseAudioContext } | null;
  play(): Promise<void>; pause(): void; seek(seconds: number): void;
  /** Monitoring-only level of the arrangement (never part of an export). */
  setMonitorGain(gain: number): void;
  /** Lets the transport run to the end of the reference (monitoring only; exports are unaffected). */
  setMonitorMinimum(seconds: number): void;
  updateProject(patch: { name?: string; bpm?: number; loop?: { enabled: boolean; start: number; end: number } }): void;
  setTracerLink(link: TracerLink | null): void;
  newProject(): void;
}
export interface LibraryGrid { bpm: number; firstBeat: number; confidence: number; manual: boolean }
export interface TracerTrack { ref: string; trackId?: string; title: string; artist: string; genre?: string | null; bpm?: number | null; key?: string | null }
export interface DecodedReference { buffer: AudioBuffer; duration: number }
export interface TracerDeps {
  readBytes(ref: string): Promise<ArrayBuffer>;
  decode(bytes: ArrayBuffer): Promise<DecodedReference>;
  hash(bytes: ArrayBuffer): Promise<string>;
  store: DocStore<ReferenceDoc>;
  /** The reference channel: speakers only, never the master recorder or the production bus. */
  output(): Promise<{ context: AudioContext; input: AudioNode }>;
  libraryGrid(hash: string, ref: string): LibraryGrid | null;
  /** Background analysis (a worker in the app, inline in tests). Absent = analysis unavailable. */
  analyse?: AnalyseFn;
  /** Milliseconds to sleep at analysis checkpoints (live decks playing → keep the audio thread fed). */
  throttleMs?(): number;
  /** Separated STEMS from the library cache (Int16 interleaved [vL vR dL dR bL bR]); absent when stems are unavailable. */
  /** Saved arrangement templates (structure only). Absent = templates unavailable. */
  templates?: DocStore<ArrangementTemplate>;
  stems?: { status(ref: string): "complete" | "partial" | undefined; data(ref: string): Promise<{ rate: number; total: number; pcm: ArrayBuffer }> };
  studio: StudioPort;
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
}

export interface AnalysisJob { stage: string; progress: number; throttled: boolean }
export interface GrooveState { key: string; source: "mix" | "drums"; startBar: number; bars: number; result: GrooveResult }
export type ListenMode = "both" | "reference" | "production";
/** How the reference is drawn over the Production Studio arrangement (display only — it is never audio, export or recording). */
export interface GhostPrefs { show: boolean; opacity: number; lock: boolean; view: "both" | "reference" | "production"; energy: boolean; lanes: boolean; phrases: boolean }
export const defaultGhost = (): GhostPrefs => ({ show: true, opacity: .45, lock: false, view: "both", energy: true, lanes: true, phrases: true });
export interface TracerLoop { mode: "off" | "section" | "bars"; start: number; end: number }
export interface RecentReference { ref: string; trackId?: string; title: string; artist: string; at: number }
export interface TracerState {
  doc: ReferenceDoc | null;
  source: "none" | "loading" | "ready" | "missing";
  sourceError: string | null;
  playing: boolean;
  /** Follow the Production Studio transport (the reference starts, stops and loops with the arrangement). */
  synced: boolean;
  listen: ListenMode;
  gainDb: number;
  muted: boolean;
  loop: TracerLoop;
  selectedSectionId: string | null;
  undoAvailable: boolean; redoAvailable: boolean;
  recents: RecentReference[]; favourites: string[];
  message: string; error: string | null;
  /** Bumped by "Open in Track Tracer" so the workspace can switch to its tab. */
  openRequest: number;
  /** Running background analysis, or null. */
  analysis: AnalysisJob | null;
  analysisError: string | null;
  /** What the last analysis did to the existing sections (kept / replaced / added / skipped). */
  reconcile: ReconcileReport | null;
  /** Stem-level measurement / groove reading in progress, their errors and the last groove. */
  layersBusy: boolean; grooveBusy: boolean; layersError: string | null; groove: GrooveState | null;
  /** Saved arrangement templates (the built-in starters are in STARTER_TEMPLATES). */
  templates: ArrangementTemplate[];
  ghost: GhostPrefs;
}

const PREFS = "dbdj.tracer.prefs", RECENT = "dbdj.tracer.recent", FAV = "dbdj.tracer.fav";
export const PEAK_RATE = 100;
const clone = <T>(x: T): T => structuredClone(x);
const clampDb = (db: number) => Math.max(REFERENCE_MIN_DB, Math.min(REFERENCE_MAX_DB, db));
const FADE = 0.012;

interface Playback { context: BaseAudioContext; source: AudioBufferSourceNode; fade: GainNode; T0: number; pos0: number; loop: { start: number; end: number } | null; synced: boolean; clockKey: number }

export class TrackTracer {
  private state: TracerState = { doc: null, source: "none", sourceError: null, playing: false, synced: true, listen: "both", gainDb: REFERENCE_DEFAULT_DB, muted: false, loop: { mode: "off", start: 0, end: 0 }, selectedSectionId: null, undoAvailable: false, redoAvailable: false, recents: [], favourites: [], message: "Choose a reference track from your library", error: null, openRequest: 0, analysis: null, analysisError: null, reconcile: null, layersBusy: false, grooveBusy: false, layersError: null, groove: null, templates: [], ghost: defaultGhost() };
  private listeners = new Set<(s: TracerState) => void>();
  private undoStack: ReferenceDoc[] = []; private redoStack: ReferenceDoc[] = []; private gestureBase: ReferenceDoc | null = null;
  private buffer: AudioBuffer | null = null; private peaks: Float32Array | null = null;
  private out: { context: AudioContext; input: AudioNode; gain: GainNode } | null = null;
  private play_: Playback | null = null; private stoppedAt = 0;
  private token = 0; private seenLink: string | null = null; private suspendSync = false;
  private unsubscribe: (() => void) | null = null;
  private pendingCreate = false;
  private job: AbortController | null = null;
  private mono: Float32Array | null = null;

  constructor(private deps: TracerDeps) {
    this.restorePrefs();
    this.unsubscribe = deps.studio.subscribe(() => this.onStudio());
  }

  subscribe = (l: (s: TracerState) => void): (() => void) => { this.listeners.add(l); return () => this.listeners.delete(l); };
  getState = (): TracerState => this.state;
  private set(patch: Partial<TracerState>): void { this.state = { ...this.state, ...patch, undoAvailable: this.undoStack.length > 0, redoAvailable: this.redoStack.length > 0 }; if ("doc" in patch) { const d = this.state.doc; this.deps.studio.setMonitorMinimum(d ? Math.max(0, d.duration + d.offset) : 0); }
    for (const l of this.listeners) l(this.state); }
  private fail(e: unknown): void { this.set({ error: e instanceof Error ? e.message : String(e) }); }
  clearError(): void { this.set({ error: null }); }
  reportError(e: unknown): void { this.fail(e); }

  // ───────────── preferences, recents, favourites (this device only) ─────────────
  private restorePrefs(): void {
    const s = this.deps.storage; if (!s) return;
    try {
      const p = JSON.parse(s.getItem(PREFS) ?? "{}") as Partial<Pick<TracerState, "gainDb" | "muted" | "synced" | "listen" | "ghost">>;
      if (typeof p.gainDb === "number") this.state.gainDb = clampDb(p.gainDb);
      if (typeof p.synced === "boolean") this.state.synced = p.synced;
      if (p.listen === "both" || p.listen === "reference" || p.listen === "production") this.state.listen = p.listen;
      if (p.ghost && typeof p.ghost === "object") this.state.ghost = { ...defaultGhost(), ...p.ghost, opacity: Math.max(.1, Math.min(1, Number(p.ghost.opacity) || .45)) };
      const recents = JSON.parse(s.getItem(RECENT) ?? "[]"); if (Array.isArray(recents)) this.state.recents = recents.filter((r): r is RecentReference => !!r && typeof r.ref === "string").slice(0, 12);
      const fav = JSON.parse(s.getItem(FAV) ?? "[]"); if (Array.isArray(fav)) this.state.favourites = fav.filter((x): x is string => typeof x === "string");
    } catch { /* unreadable preferences are ignored */ }
  }
  private savePrefs(): void { try { this.deps.storage?.setItem(PREFS, JSON.stringify({ gainDb: this.state.gainDb, synced: this.state.synced, listen: this.state.listen, ghost: this.state.ghost })); } catch { /* storage unavailable */ } }
  toggleFavourite(ref: string): void {
    const fav = this.state.favourites.includes(ref) ? this.state.favourites.filter((r) => r !== ref) : [...this.state.favourites, ref];
    try { this.deps.storage?.setItem(FAV, JSON.stringify(fav)); } catch { /* storage unavailable */ }
    this.set({ favourites: fav });
  }
  private remember(t: TracerTrack): void {
    const recents = [{ ref: t.ref, trackId: t.trackId, title: t.title, artist: t.artist, at: Date.now() }, ...this.state.recents.filter((r) => r.ref !== t.ref)].slice(0, 12);
    try { this.deps.storage?.setItem(RECENT, JSON.stringify(recents)); } catch { /* storage unavailable */ }
    this.set({ recents });
  }

  async init(): Promise<void> { await this.deps.store.load(); await this.deps.templates?.load(); this.refreshTemplates(); this.onStudio(); }
  dispose(): void { this.unsubscribe?.(); this.unsubscribe = null; this.stopNodes(); void this.deps.store.flush(); }

  // ───────────── opening a reference ─────────────
  /** Asks the workspace to show itself (library right-click → Open in Track Tracer). `create`: also offer a new production. */
  requestOpen(track: TracerTrack, options: { create?: boolean } = {}): void {
    this.pendingCreate = !!options.create; this.set({ openRequest: this.state.openRequest + 1 });
    void this.open(track).catch((e) => this.fail(e));
  }
  consumeCreateRequest(): boolean { const c = this.pendingCreate; this.pendingCreate = false; return c; }

  /** Opens a library track as the reference. Never writes to the library, and never decodes into the arrangement. */
  async open(track: TracerTrack, options: { link?: boolean } = {}): Promise<void> {
    const token = ++this.token; this.cancelAnalysis(); this.stopNodes(); this.buffer = null; this.mono = null; this.peaks = null; this.undoStack = []; this.redoStack = []; this.gestureBase = null;
    this.set({ source: "loading", sourceError: null, error: null, doc: null, playing: false, selectedSectionId: null, analysisError: null, reconcile: null, layersBusy: false, grooveBusy: false, layersError: null, groove: null, loop: { mode: "off", start: 0, end: 0 }, message: `Opening ${track.title}…` });
    let bytes: ArrayBuffer | null = null, readError: string | null = null;
    try { bytes = await this.deps.readBytes(track.ref); } catch (e) { readError = e instanceof Error ? e.message : String(e); }
    if (token !== this.token) return;
    let hash = track.trackId ?? null; if (!hash && bytes) hash = await this.deps.hash(bytes);
    if (token !== this.token) return;
    const saved = hash ? this.deps.store.get(docIdFor(hash)) : this.deps.store.all().find((d) => d.ref === track.ref);
    if (!bytes || !hash) {
      // The file is missing or unreadable: the saved sections still open (read-only audio), and the project stays usable.
      if (saved) { this.set({ doc: clone(saved), source: "missing", sourceError: readError ?? "The reference file could not be read", message: "Reference audio unavailable — showing the saved map" }); this.updateLink(saved); return; }
      this.set({ source: "missing", sourceError: readError ?? "The reference file could not be read", message: "Reference audio unavailable" }); return;
    }
    let decoded: DecodedReference;
    try { decoded = await this.deps.decode(bytes); } catch (e) { if (token !== this.token) return; if (saved) this.set({ doc: clone(saved), source: "missing", sourceError: `Could not decode the reference: ${e instanceof Error ? e.message : String(e)}` }); else this.set({ source: "missing", sourceError: `Could not decode the reference: ${e instanceof Error ? e.message : String(e)}` }); return; }
    if (token !== this.token) return;
    const now = Date.now();
    let doc: ReferenceDoc = saved ? clone(saved) : { schemaVersion: TRACER_SCHEMA, id: docIdFor(hash), hash, ref: track.ref, title: track.title, artist: track.artist, genre: track.genre ?? "", libraryBpm: track.bpm ?? null, libraryKey: track.key ?? null, duration: decoded.duration, grid: { bpm: 0, firstBeat: 0, beatsPerBar: 4, source: "none", confidence: 0 }, sections: [], analysis: null, offset: 0, createdAt: now, updatedAt: now };
    // Library metadata is display-only and refreshed; a grid set by hand in Track Tracer is kept, otherwise the library's grid is used (hand-edited library grids win over detected ones).
    doc = { ...doc, ref: track.ref, title: track.title, artist: track.artist, genre: track.genre ?? doc.genre, libraryBpm: track.bpm ?? null, libraryKey: track.key ?? null, duration: decoded.duration };
    if (doc.grid.source !== "manual") {
      const g = this.deps.libraryGrid(hash, track.ref);
      doc.grid = g && g.bpm > 0 ? { bpm: g.bpm, firstBeat: g.firstBeat, beatsPerBar: doc.grid.beatsPerBar || 4, source: g.manual ? "library-manual" : "library", confidence: g.confidence } : { ...doc.grid, source: "none", bpm: doc.grid.source === "none" ? 0 : doc.grid.bpm };
    }
    this.buffer = decoded.buffer; this.peaks = peaksOf(decoded.buffer);
    this.deps.store.save(doc); this.remember(track);
    this.set({ doc, source: "ready", sourceError: null, message: `Reference: ${doc.title}` });
    if (options.link !== false) this.updateLink(doc);
    this.applyGains();
  }

  /** Closes the reference (the saved map stays in the store). */
  close(): void { this.token++; this.cancelAnalysis(); this.stopNodes(); this.buffer = null; this.peaks = null; this.undoStack = []; this.redoStack = []; this.deps.studio.setMonitorGain(1); this.set({ doc: null, source: "none", sourceError: null, playing: false, selectedSectionId: null, analysisError: null, reconcile: null, layersBusy: false, grooveBusy: false, layersError: null, groove: null, message: "Choose a reference track from your library" }); }
  /** Detaches the reference from the current production project (the reference's saved map is kept). */
  unlink(): void { this.seenLink = null; this.deps.studio.setTracerLink(null); this.close(); }

  private updateLink(doc: ReferenceDoc): void {
    const link: TracerLink = { docId: doc.id, hash: doc.hash, ref: doc.ref, title: doc.title, artist: doc.artist, offset: doc.offset, linkedAt: Date.now() };
    this.seenLink = doc.id; this.deps.studio.setTracerLink(link);
  }
  /** Reopens the reference a production project is linked to (project load / import), or closes it for a project with none. */
  private onStudio(): void {
    const s = this.deps.studio.getState();
    this.syncPlayback(s);
    if (this.suspendSync) return;
    const link = s.project.tracer ?? null; const id = link?.docId ?? null;
    if (id === this.seenLink) return;
    this.seenLink = id;
    if (!link) { if (this.state.doc) this.close(); return; }
    if (this.state.doc?.id === link.docId) return;
    void this.open({ ref: link.ref, trackId: link.hash, title: link.title, artist: link.artist }, { link: false }).catch((e) => this.fail(e));
  }

  // ───────────── document access ─────────────
  waveform(): { peaks: Float32Array; rate: number } | null { return this.peaks ? { peaks: this.peaks, rate: PEAK_RATE } : null; }
  duration(): number { return this.state.doc?.duration ?? 0; }
  warnings(): string[] {
    const d = this.state.doc; if (!d) return [];
    const w = alignmentWarnings(d.grid);
    if (d.offset !== 0) w.push(`The reference is shifted ${d.offset > 0 ? "later" : "earlier"} by ${Math.abs(d.offset).toFixed(3)} s against the production timeline.`);
    if (this.state.source === "missing") w.unshift("The reference audio is not available, so it cannot be played or aligned by ear.");
    return w;
  }
  tempoState(): "match" | "different" | "unknown" { const d = this.state.doc; return d ? tempoMatch(this.deps.studio.getState().project.bpm, d.grid) : "unknown"; }

  // ───────────── edits (own undo history) ─────────────
  private touch(doc: ReferenceDoc): ReferenceDoc { return { ...doc, updatedAt: Date.now() }; }
  private commitDoc(next: ReferenceDoc, message: string): void {
    if (!this.state.doc) return;
    this.undoStack.push(clone(this.state.doc)); if (this.undoStack.length > 100) this.undoStack.shift(); this.redoStack = [];
    const doc = this.touch(next); this.deps.store.save(doc); this.set({ doc, message });
  }
  /** Applies one undoable change. */
  edit(change: (doc: ReferenceDoc) => void, message: string): void { const d = this.state.doc; if (!d) return; const next = clone(d); change(next); this.commitDoc(next, message); }
  /** Live update during a drag: not in the undo history until `endGesture`. */
  preview(change: (doc: ReferenceDoc) => void): void { const d = this.state.doc; if (!d) return; if (!this.gestureBase) this.gestureBase = clone(d); const next = clone(d); change(next); this.set({ doc: next }); }
  endGesture(message: string): void {
    const base = this.gestureBase; this.gestureBase = null; const d = this.state.doc; if (!base || !d) return;
    this.undoStack.push(base); if (this.undoStack.length > 100) this.undoStack.shift(); this.redoStack = [];
    const doc = this.touch(d); this.deps.store.save(doc); this.set({ doc, message });
  }
  cancelGesture(): void { const base = this.gestureBase; this.gestureBase = null; if (base) this.set({ doc: base }); }
  undo(): void { const p = this.undoStack.pop(); const d = this.state.doc; if (!p || !d) return; this.redoStack.push(clone(d)); this.deps.store.save(p); this.set({ doc: p, message: "Undo" }); }
  redo(): void { const p = this.redoStack.pop(); const d = this.state.doc; if (!p || !d) return; this.undoStack.push(clone(d)); this.deps.store.save(p); this.set({ doc: p, message: "Redo" }); }

  select(id: string | null): void { this.set({ selectedSectionId: id }); }
  addSection(s: ReferenceSection): void { this.edit((d) => { d.sections = addSection(d.sections, s, d.duration); }, `Added ${s.name}`); this.set({ selectedSectionId: s.id }); }
  removeSection(id: string): void { this.edit((d) => { d.sections = removeSection(d.sections, id); }, "Section removed"); if (this.state.selectedSectionId === id) this.set({ selectedSectionId: null }); }
  updateSection(id: string, patch: Partial<ReferenceSection>, message = "Section edited"): void { this.edit((d) => { d.sections = updateSection(d.sections, id, patch); }, message); }
  splitSection(id: string, t: number): void { this.edit((d) => { d.sections = splitSection(d.sections, id, t); }, "Section split"); }
  mergeSection(id: string): void { this.edit((d) => { d.sections = mergeWithNext(d.sections, id); }, "Sections merged"); }
  /** Boundary drag: call with `final=false` while dragging, then `true` once. */
  moveBoundary(id: string, edge: "start" | "end", to: number, final: boolean): void {
    const apply = (d: ReferenceDoc) => { d.sections = moveBoundary(d.sections, id, edge, to, d.duration); };
    if (final) { this.preview(apply); this.endGesture("Boundary moved"); } else this.preview(apply);
  }
  confirmSection(id: string, review: "confirmed" | "rejected"): void { this.updateSection(id, { review }, review === "confirmed" ? "Section confirmed" : "Section rejected"); }

  // ───────────── background analysis (T2) ─────────────
  canAnalyse(): boolean { return !!this.deps.analyse && !!this.buffer && this.state.source === "ready"; }
  /** Analyses the open reference on its beat grid. Suggestions are applied as ONE undoable edit; manual work is never overwritten. */
  async analyse(): Promise<void> {
    const d = this.state.doc, buffer = this.buffer, run = this.deps.analyse;
    if (!d || !buffer || !run || this.state.analysis) return;
    if (!(d.grid.bpm > 0)) { this.set({ analysisError: "Set the reference's BPM and downbeat first (Overview → Beat grid): the analysis counts bars on the grid." }); return; }
    const ctl = new AbortController(); this.job = ctl; const token = this.token; const id = d.id;
    const grid = { bpm: d.grid.bpm, firstBeat: d.grid.firstBeat, beatsPerBar: d.grid.beatsPerBar || 4 };
    this.set({ analysis: { stage: "preparing", progress: 0, throttled: false }, analysisError: null });
    try {
      const channels: Float32Array[] = []; for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c));
      const mono = mixToMono(channels);
      const throttle = Math.max(0, this.deps.throttleMs?.() ?? 0);
      const result = await run(mono, buffer.sampleRate, grid, { signal: ctl.signal, onProgress: (stage, progress) => { if (this.job === ctl) this.set({ analysis: { stage, progress, throttled: throttle > 0 } }); } }, { throttleMs: throttle });
      if (ctl.signal.aborted || token !== this.token || this.state.doc?.id !== id) return;
      const cur = this.state.doc!; const { sections, report } = reconcileSections(cur.sections, result.sections);
      this.edit((x) => { x.analysis = result.analysis; x.sections = sections; }, `Analysis: ${report.added + report.trimmed} suggestions${report.kept ? `, ${report.kept} of yours kept` : ""}`);
      this.set({ reconcile: report, analysis: null });
    } catch (e) {
      if (ctl.signal.aborted || (e instanceof Error && e.name === "AbortError")) { this.set({ analysis: null, message: "Analysis cancelled" }); }
      else this.set({ analysis: null, analysisError: e instanceof Error ? e.message : String(e) });
    } finally { if (this.job === ctl) this.job = null; }
  }
  // ───────────── layers and groove (T3) ─────────────
  private monoOf(): Float32Array { if (this.mono) return this.mono; const b = this.buffer!; const ch: Float32Array[] = []; for (let c = 0; c < b.numberOfChannels; c++) ch.push(b.getChannelData(c)); return (this.mono = mixToMono(ch)); }
  stemsAvailable(): boolean { const d = this.state.doc; return !!(d && this.deps.stems && this.buffer && this.deps.stems.status(d.ref) === "complete"); }
  /** Measures drums / bass / vocals / instruments level per bar from the library's separated stems (read-only) and caches it. */
  async measureStemLayers(): Promise<void> {
    const d = this.state.doc, stems = this.deps.stems, buffer = this.buffer; if (!d || !stems || !buffer || this.state.layersBusy) return;
    if (!(d.grid.bpm > 0)) { this.set({ layersError: "Set the beat grid first: levels are measured bar by bar." }); return; }
    if (stems.status(d.ref) !== "complete") { this.set({ layersError: "This track has no complete STEMS render in the library. Separate it first (Library → STEMS)." }); return; }
    const token = this.token, id = d.id; const grid = { bpm: d.grid.bpm, firstBeat: d.grid.firstBeat, beatsPerBar: d.grid.beatsPerBar || 4 };
    this.set({ layersBusy: true, layersError: null });
    try {
      const data = await stems.data(d.ref); if (token !== this.token) return;
      const raw = new Int16Array(data.pcm); const frames = Math.min(data.total, Math.floor(raw.length / 6)); const { t0, bar } = barGrid(grid); const bars = Math.max(0, Math.floor((frames / data.rate - t0) / bar));
      const original = { left: buffer.getChannelData(0), right: buffer.getChannelData(Math.min(1, buffer.numberOfChannels - 1)), rate: buffer.sampleRate };
      const levels = await stemBarLevels(raw, frames, data.rate, t0, bar, bars, original); if (token !== this.token || this.state.doc?.id !== id) return;
      this.edit((x) => { x.layers = { schemaVersion: 1, gridKey: gridKey(grid), computedAt: Date.now(), stems: levels }; }, "Stem levels measured");
      this.set({ layersBusy: false });
    } catch (e) { if (token === this.token) this.set({ layersBusy: false, layersError: e instanceof Error ? e.message : String(e) }); }
  }
  /** Reads the groove of `bars` bars starting at bar index `startBar` (0 = the grid's first bar), from the mix or the drums stem. Not stored. */
  async readGroove(startBar: number, bars: number, source: "mix" | "drums"): Promise<void> {
    const d = this.state.doc, buffer = this.buffer; if (!d || !buffer || this.state.grooveBusy) return;
    if (!(d.grid.bpm > 0)) { this.set({ layersError: "Set the beat grid first: the groove is read on 16th-note steps." }); return; }
    const token = this.token, id = d.id; const grid = { bpm: d.grid.bpm, firstBeat: d.grid.firstBeat, beatsPerBar: d.grid.beatsPerBar || 4 };
    this.set({ grooveBusy: true, layersError: null });
    try {
      let mono: Float32Array, rate: number;
      if (source === "drums") {
        const stems = this.deps.stems; if (!stems || stems.status(d.ref) !== "complete") throw new Error("This track has no complete STEMS render in the library, so the drums stem is not available.");
        const data = await stems.data(d.ref); if (token !== this.token) return; const raw = new Int16Array(data.pcm); const frames = Math.min(data.total, Math.floor(raw.length / 6));
        mono = new Float32Array(frames); for (let i = 0; i < frames; i++) mono[i] = (raw[i * 6 + 2] + raw[i * 6 + 3]) / 65536; rate = data.rate;
      } else { mono = this.monoOf(); rate = buffer.sampleRate; }
      const result = await grooveGrid(mono, rate, grid, startBar, bars); if (token !== this.token || this.state.doc?.id !== id) return;
      this.set({ grooveBusy: false, groove: { key: gridKey(grid), source, startBar: result.startBar, bars: result.bars, result } });
    } catch (e) { if (token === this.token) this.set({ grooveBusy: false, layersError: e instanceof Error ? e.message : String(e) }); }
  }
  clearLayersError(): void { this.set({ layersError: null }); }

  cancelAnalysis(): void { const j = this.job; this.job = null; if (j) { j.abort(); if (this.state.analysis) this.set({ analysis: null, message: "Analysis cancelled" }); } }
  /** Grid key of the current grid (compare with `doc.analysis.gridKey`). */
  analysisGridKey(): string | null { const d = this.state.doc; return d && d.grid.bpm > 0 ? gridKey({ bpm: d.grid.bpm, firstBeat: d.grid.firstBeat, beatsPerBar: d.grid.beatsPerBar || 4 }) : null; }
  private bulkReview(to: "confirmed" | "rejected" | "remove", message: string): void {
    const d = this.state.doc; if (!d || !d.sections.some((s) => s.origin === "detected" && s.review === "suggested")) return;
    this.edit((x) => { x.sections = to === "remove" ? x.sections.filter((s) => !(s.origin === "detected" && s.review === "suggested")) : x.sections.map((s) => s.origin === "detected" && s.review === "suggested" ? { ...s, review: to } : s); }, message);
    this.set({ reconcile: null });
  }
  dismissReconcile(): void { this.set({ reconcile: null }); }
  confirmAllSuggested(): void { this.bulkReview("confirmed", "All suggestions confirmed"); }
  rejectAllSuggested(): void { this.bulkReview("rejected", "All suggestions rejected"); }
  /** Removes suggestions you have not reviewed (confirmed and rejected sections stay). */
  clearSuggestions(): void { this.bulkReview("remove", "Suggestions cleared"); }

  /** Grid by hand (this reference only; the library's grid is not changed). */
  setGrid(patch: Partial<Pick<ReferenceGrid, "bpm" | "firstBeat" | "beatsPerBar">>): void {
    this.edit((d) => { d.grid = { ...d.grid, ...patch, source: "manual", confidence: 1 }; if (!(d.grid.bpm > 0)) d.grid.bpm = d.libraryBpm ?? 120; d.grid.firstBeat = Math.max(0, d.grid.firstBeat); }, "Beat grid set by hand");
  }
  scaleBpm(factor: 0.5 | 2): void { const d = this.state.doc; if (d && hasGrid(d.grid)) this.setGrid({ bpm: Math.max(20, Math.min(400, d.grid.bpm * factor)) }); }
  resetGrid(): void {
    const d = this.state.doc; if (!d) return; const g = this.deps.libraryGrid(d.hash, d.ref);
    this.edit((x) => { x.grid = g && g.bpm > 0 ? { bpm: g.bpm, firstBeat: g.firstBeat, beatsPerBar: x.grid.beatsPerBar || 4, source: g.manual ? "library-manual" : "library", confidence: g.confidence } : { bpm: 0, firstBeat: 0, beatsPerBar: 4, source: "none", confidence: 0 }; }, "Beat grid reset to the library's");
  }
  setOffset(seconds: number): void {
    if (this.state.ghost.lock) { this.set({ message: "The reference alignment is locked — unlock it in the ghost settings to move it" }); return; }
    const v = Math.round(Math.max(-600, Math.min(600, seconds)) * 1000) / 1000; this.edit((d) => { d.offset = v; }, "Alignment changed");
    const link = this.deps.studio.getState().project.tracer; if (link && this.state.doc) this.deps.studio.setTracerLink({ ...link, offset: v });
    this.syncPlayback(this.deps.studio.getState(), true);
  }

  // ───────────── ghost arrangement display (T4) ─────────────
  setGhost(patch: Partial<GhostPrefs>): void { const g = { ...this.state.ghost, ...patch }; g.opacity = Math.max(.1, Math.min(1, g.opacity)); this.set({ ghost: g }); this.savePrefs(); }

  // ───────────── arrangement builder (T4) ─────────────
  /** The plan for the open reference: its confirmed sections (and, if asked, unreviewed suggestions), adapted. */
  referencePlan(includeSuggested: boolean, adapt: AdaptOptions = noAdapt()): AdaptResult | null { const d = this.state.doc; return d ? adaptPlan(planFromReference(d, { includeSuggested }), adapt) : null; }
  templatePlan(id: string, adapt: AdaptOptions = noAdapt(), bpm?: number): AdaptResult | null { const t = this.findTemplate(id); return t ? adaptPlan(planFromTemplate(t, bpm ?? this.deps.studio.getState().project.bpm), adapt) : null; }
  private projectOf(): ProductionProject { const p = this.deps.studio.getState().project; if (!p.markers || !p.tracks || !p.timeSignature) throw new Error("The production project is not available"); return p as ProductionProject; }
  /** What creating the arrangement would do, without changing anything. */
  previewArrangement(plan: ArrangementPlan, mode: GenerateMode, options: ApplyOptions): { generated: Generated; report: ApplyReport } {
    const generated = generate(plan, mode); return { generated, report: applyGenerated(this.projectOf(), generated, options).report };
  }
  /** Creates the arrangement as ONE undoable step in the Production Studio. Existing clips and tracks are never changed. */
  createArrangement(plan: ArrangementPlan, mode: GenerateMode, options: ApplyOptions): ApplyReport {
    if (!plan.sections.length) throw new Error("There are no sections to create — confirm some sections first");
    const generated = generate(plan, mode); const { report } = applyGenerated(this.projectOf(), generated, options);
    this.deps.studio.editProject((p) => applyGenerated(p, generated, options).project, `Arrangement created: ${report.markers} section${report.markers === 1 ? "" : "s"}${report.tracksCreated ? `, ${report.tracksCreated} track${report.tracksCreated === 1 ? "" : "s"}` : ""}${report.clips ? `, ${report.clips} clip${report.clips === 1 ? "" : "s"}` : ""} — Undo removes it`);
    this.set({ message: `Arrangement created in the Arrangement tab (${Math.round(report.seconds)} s). Use Undo there to remove it.` });
    return report;
  }
  /** Ticks a task of the generated plan (not an undo step, so it does not clutter your edit history). */
  setTaskDone(markerId: string, taskId: string, done: boolean): void {
    this.deps.studio.editProject((p) => { const s = p.plan?.sections.find((x) => x.markerId === markerId); const t = s?.tasks.find((x) => x.id === taskId); if (t) t.done = done; return p; }, done ? "Task done" : "Task reopened", false);
  }
  clearPlan(): void { this.deps.studio.editProject((p) => { delete p.plan; return p; }, "Arrangement plan removed"); }
  compare(plan: ArrangementPlan): CompareRow[] { return compareWithProduction(plan, this.projectOf()); }

  // ───────────── templates (T4) ─────────────
  private refreshTemplates(): void { this.set({ templates: [...(this.deps.templates?.all() ?? [])] }); }
  findTemplate(id: string): ArrangementTemplate | undefined { return STARTER_TEMPLATES.find((t) => t.id === id) ?? this.state.templates.find((t) => t.id === id); }
  private templateStore(): DocStore<ArrangementTemplate> { if (!this.deps.templates) throw new Error("Templates are not available"); return this.deps.templates; }
  saveTemplate(plan: ArrangementPlan, meta: TemplateMeta): ArrangementTemplate {
    const d = this.state.doc; const t = templateFromPlan(plan, { ...meta, provenance: meta.provenance ?? (d ? { title: d.title, artist: d.artist } : undefined) });
    this.templateStore().save(t); this.refreshTemplates(); this.set({ message: `Template “${t.name}” saved` }); return t;
  }
  private editTemplate(id: string, change: (t: ArrangementTemplate) => void, message: string): void {
    const store = this.templateStore(); const t = store.get(id); if (!t) throw new Error(this.findTemplate(id)?.builtin ? "Built-in starters are read-only — duplicate it first" : "Template not found");
    const next = structuredClone(t); change(next); next.updatedAt = Date.now(); next.version = t.version + 1; store.save(next); this.refreshTemplates(); this.set({ message });
  }
  renameTemplate(id: string, name: string): void { const n = name.trim(); if (!n) throw new Error("A template needs a name"); this.editTemplate(id, (t) => { t.name = n.slice(0, 80); }, "Template renamed"); }
  updateTemplate(id: string, patch: Partial<Pick<ArrangementTemplate, "genre" | "subgenre" | "tags" | "notes" | "sections" | "bpmMin" | "bpmMax">>): void { this.editTemplate(id, (t) => { Object.assign(t, patch); }, "Template updated"); }
  toggleTemplateFavourite(id: string): void { const store = this.templateStore(); const t = store.get(id); if (!t) return; store.save({ ...t, favourite: !t.favourite }); this.refreshTemplates(); }
  archiveTemplate(id: string, archived: boolean): void { this.editTemplate(id, (t) => { t.archived = archived; }, archived ? "Template archived" : "Template restored"); }
  duplicateTemplate(id: string): ArrangementTemplate { const src = this.findTemplate(id); if (!src) throw new Error("Template not found"); const t = duplicateTemplate(src); this.templateStore().save(t); this.refreshTemplates(); this.set({ message: `Duplicated as “${t.name}”` }); return t; }
  async deleteTemplate(id: string): Promise<void> { await this.templateStore().remove(id); this.refreshTemplates(); this.set({ message: "Template deleted" }); }
  exportTemplateJson(id: string): string { const t = this.findTemplate(id); if (!t) throw new Error("Template not found"); return exportTemplate(t); }
  /** Imports one template or a bundle; returns what was imported and how many entries were unusable. */
  importTemplatesJson(json: string): { templates: ArrangementTemplate[]; skipped: number } { const r = importTemplates(json); for (const t of r.templates) this.templateStore().save(t); this.refreshTemplates(); this.set({ message: `Imported ${r.templates.length} template${r.templates.length === 1 ? "" : "s"}${r.skipped ? ` (${r.skipped} skipped)` : ""}` }); return r; }
  exportTemplatesJson(ids: string[]): string { const list = ids.map((id) => this.findTemplate(id)).filter((t): t is ArrangementTemplate => !!t); if (!list.length) throw new Error("Choose at least one template"); return exportTemplates(list); }
  /** A reference's saved map (sections, grid, analysis) from the document store, without opening its audio. */
  savedReference(docId: string): ReferenceDoc | undefined { return this.deps.store.get(docId); }
  importTemplateJson(json: string): ArrangementTemplate { const t = importTemplate(json); this.templateStore().save(t); this.refreshTemplates(); this.set({ message: `Imported “${t.name}”` }); return t; }

  // ───────────── project actions (always explicit) ─────────────
  /** Sets the project tempo to the reference's. The UI asks first; out-of-range tempos are refused rather than clamped. */
  matchProjectTempo(): void {
    const d = this.state.doc; if (!d || !hasGrid(d.grid)) throw new Error("The reference has no beat grid to take a tempo from");
    const bpm = Math.round(d.grid.bpm * 100) / 100; if (bpm < 40 || bpm > 240) throw new Error(`${bpm} BPM is outside the project's 40–240 range — halve or double the reference's BPM first`);
    this.deps.studio.updateProject({ bpm }); this.set({ message: `Project tempo set to ${bpm} BPM` });
  }
  /** Replaces the open production with a new one named after the reference (the old project is one Undo away in the arrangement). */
  createProduction(options: { matchTempo: boolean }): void {
    const d = this.state.doc; if (!d) throw new Error("Open a reference first");
    this.suspendSync = true;
    try {
      this.deps.studio.newProject(); this.deps.studio.updateProject({ name: `${d.title} — Production` });
      if (options.matchTempo && hasGrid(d.grid)) { const bpm = Math.round(d.grid.bpm * 100) / 100; if (bpm >= 40 && bpm <= 240) this.deps.studio.updateProject({ bpm }); }
      this.updateLink(d);
    } finally { this.suspendSync = false; }
    this.set({ message: "New production created from the reference" });
  }

  // ───────────── reference channel ─────────────
  setGainDb(db: number): void { this.set({ gainDb: clampDb(db) }); this.savePrefs(); this.applyGains(); }
  setMuted(muted: boolean): void { this.set({ muted }); this.applyGains(); }
  setListen(listen: ListenMode): void { this.set({ listen }); this.savePrefs(); this.applyGains(); }
  /** Instant A/B: flips between reference only and production only (from "both", goes to the reference). */
  toggleAB(): void { this.setListen(this.state.listen === "reference" ? "production" : "reference"); }
  setSynced(synced: boolean): void { if (synced === this.state.synced) return; this.stopNodes(); this.set({ synced, playing: false }); this.savePrefs(); this.syncPlayback(this.deps.studio.getState(), true); }

  private applyGains(): void {
    const { listen, muted, gainDb } = this.state; const ref = muted || listen === "production" ? 0 : dbToGain(gainDb);
    if (this.out) this.out.gain.gain.setTargetAtTime(ref, this.out.context.currentTime, FADE);
    this.deps.studio.setMonitorGain(listen === "reference" && this.state.doc ? 0 : 1);
  }
  private async ensureOut(): Promise<NonNullable<TrackTracer["out"]>> {
    if (this.out && this.out.context.state !== "closed") return this.out;
    const o = await this.deps.output();
    const gain = o.context.createGain(); gain.gain.value = this.state.muted || this.state.listen === "production" ? 0 : dbToGain(this.state.gainDb); gain.connect(o.input);
    this.out = { context: o.context, input: o.input, gain }; return this.out;
  }
  /** Current reference position (seconds), from the audio clock while playing. */
  position(): number {
    const p = this.play_; const d = this.state.doc; if (!d) return 0;
    if (!p) return this.state.synced ? Math.max(0, this.deps.studio.getState().position - d.offset) : this.stoppedAt;
    let t = p.pos0 + (p.context.currentTime - p.T0);
    if (p.loop && t >= p.loop.end) t = p.loop.start + ((t - p.loop.start) % Math.max(0.01, p.loop.end - p.loop.start));
    return Math.max(0, Math.min(d.duration, t));
  }
  private stopNodes(): void {
    const p = this.play_; if (!p) return; this.stoppedAt = this.position(); this.play_ = null;
    try { p.fade.gain.cancelScheduledValues(p.context.currentTime); p.fade.gain.setTargetAtTime(0, p.context.currentTime, FADE / 3); p.source.stop(p.context.currentTime + FADE * 1.5); } catch { /* already stopped */ }
  }
  private async startAt(refTime: number, context: BaseAudioContext, when: number, synced: boolean, clockKey: number, loop: { start: number; end: number } | null): Promise<void> {
    const buffer = this.buffer; if (!buffer || !this.out) return;
    this.stopNodes();
    const source = context.createBufferSource(); source.buffer = buffer; const fade = context.createGain(); fade.gain.setValueAtTime(0, when); fade.gain.setTargetAtTime(1, when, FADE / 3);
    source.connect(fade).connect(this.out.gain);
    let pos = Math.max(0, Math.min(buffer.duration - 0.001, refTime));
    if (loop) { source.loop = true; source.loopStart = loop.start; source.loopEnd = loop.end; if (pos >= loop.end || pos < loop.start) pos = loop.start; }
    source.start(when, pos);
    source.onended = () => { if (this.play_?.source !== source) return; this.play_ = null; this.stoppedAt = 0; if (!synced) this.set({ playing: false }); };
    this.play_ = { context, source, fade, T0: when, pos0: pos, loop, synced, clockKey };
  }

  /** Play/pause for whichever transport applies: the production's when synced, otherwise the reference's own. */
  async toggle(): Promise<void> {
    if (!this.state.doc) return;
    if (this.state.synced) { const s = this.deps.studio.getState(); if (s.playing) this.deps.studio.pause(); else await this.deps.studio.play(); return; }
    if (this.state.playing) { this.pause(); return; }
    await this.play();
  }
  async play(from?: number): Promise<void> {
    if (!this.buffer || !this.state.doc) throw new Error("The reference audio is not available");
    if (this.state.synced) { if (from !== undefined) this.seek(from); await this.deps.studio.play(); return; }
    const out = await this.ensureOut(); this.applyGains();
    const l = this.state.loop; const loop = l.mode !== "off" && l.end > l.start ? { start: l.start, end: l.end } : null;
    await this.startAt(from ?? this.stoppedAt, out.context, out.context.currentTime + 0.02, false, 0, loop);
    this.set({ playing: true });
  }
  pause(): void {
    if (this.state.synced) { this.deps.studio.pause(); return; }
    this.stopNodes(); this.set({ playing: false });
  }
  stop(): void { this.stopNodes(); this.stoppedAt = 0; if (this.state.synced) this.deps.studio.pause(); this.set({ playing: false }); }
  seek(t: number): void {
    const d = this.state.doc; if (!d) return; const at = Math.max(0, Math.min(d.duration, t));
    if (this.state.synced) { this.deps.studio.seek(Math.max(0, at + d.offset)); return; }
    this.stoppedAt = at; if (this.state.playing) void this.play(at).catch((e) => this.fail(e)); else this.set({});
  }
  jump(dir: 1 | -1, unit: "section" | "phrase", phraseBars = 8): void {
    const d = this.state.doc; if (!d) return; const target = jumpTarget(d.sections, d.grid, this.position(), dir, unit, phraseBars); if (target !== null) this.seek(target);
  }

  // ───────────── looping ─────────────
  loopSection(id: string | null): void {
    const d = this.state.doc; const s = d?.sections.find((x) => x.id === id); if (!d || !s) return;
    this.setLoop({ mode: "section", start: s.start, end: Math.min(d.duration, s.end) });
  }
  /** Loops `bars` bars from the bar the position is in. */
  loopBars(bars: number): void {
    const d = this.state.doc; if (!d || !hasGrid(d.grid)) throw new Error("Looping bars needs a beat grid");
    const len = barLength(d.grid); const t = this.position(); const start = Math.max(0, d.grid.firstBeat + Math.floor((t - d.grid.firstBeat) / len + 1e-6) * len);
    this.setLoop({ mode: "bars", start, end: Math.min(d.duration, start + bars * len) });
  }
  /** Loops an exact time range (used by the Rhythm view to loop the bars being read). */
  loopRange(start: number, end: number): void { const d = this.state.doc; if (!d || end - start < .05) return; this.setLoop({ mode: "bars", start: Math.max(0, start), end: Math.min(d.duration, end) }); }
  clearLoop(): void { this.setLoop({ mode: "off", start: 0, end: 0 }); }
  private setLoop(loop: TracerLoop): void {
    const d = this.state.doc; if (!d) return; this.set({ loop });
    if (this.state.synced) {
      // Synced: the loop is the production's loop region (on the project timeline), so it loops the arrangement too.
      this.deps.studio.updateProject({ loop: loop.mode === "off" ? { enabled: false, start: 0, end: 8 } : { enabled: true, start: Math.max(0, loop.start + d.offset), end: Math.max(0.1, loop.end + d.offset) } });
      return;
    }
    if (this.state.playing) void this.play(this.position()).catch((e) => this.fail(e));
  }

  /** Starts, stops and re-anchors the reference when the production transport changes. */
  private syncPlayback(s: ReturnType<StudioPort["getState"]>, force = false): void {
    if (!this.state.synced || !this.state.doc || !this.buffer) return;
    const clock = s.playing ? this.deps.studio.getPlayClock() : null;
    if (!clock) { if (this.play_ || this.state.playing) { this.stopNodes(); this.set({ playing: false }); } return; }
    const key = clock.contextTime * 1000 + clock.position; if (!force && this.play_?.synced && this.play_.clockKey === key) return;
    const d = this.state.doc; const refAtOrigin = clock.position - d.offset;
    const ctx = clock.context;
    void (async () => {
      try {
        const out = await this.ensureOut(); if (out.context !== ctx) return; this.applyGains();
        const latest = this.deps.studio.getPlayClock(); if (!latest || latest.contextTime !== clock.contextTime) return;
        if (refAtOrigin < 0) await this.startAt(0, ctx, clock.contextTime + -refAtOrigin, true, key, null);
        else await this.startAt(refAtOrigin, ctx, Math.max(ctx.currentTime, clock.contextTime), true, key, null);
        if (!this.state.playing) this.set({ playing: true });
      } catch (e) { this.fail(e); }
    })();
  }
}

/** Peak per 1/PEAK_RATE s (max over channels), normalised to 0–1, for the display waveform. */
export function peaksOf(buffer: AudioBuffer): Float32Array {
  const per = Math.max(1, Math.round(buffer.sampleRate / PEAK_RATE)); const bins = Math.ceil(buffer.length / per); const out = new Float32Array(bins); let max = 0;
  for (let c = 0; c < Math.min(2, buffer.numberOfChannels); c++) { const data = buffer.getChannelData(c); for (let b = 0; b < bins; b++) { let p = out[b]; for (let i = b * per, e = Math.min(data.length, i + per); i < e; i++) { const v = data[i] < 0 ? -data[i] : data[i]; if (v > p) p = v; } out[b] = p; if (p > max) max = p; } }
  if (max > 0) for (let b = 0; b < bins; b++) out[b] /= max;
  return out;
}
export { makeTracerId };

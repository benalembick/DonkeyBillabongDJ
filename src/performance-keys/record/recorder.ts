/**
 * Performance recording (WP7). A take records what the player did (raw key presses) and what actually sounded (resolved notes,
 * marked played / generated / virtual), plus controller moves and context markers, on a beat timeline. Recording starts only when the
 * user asks. A draft is saved while recording so a crash loses at most a couple of seconds. Takes edit as notes (piano roll) with
 * undo, export and import as Standard MIDI Files, and turn into rhythm patterns for use live.
 */
import { MAX_STEPS, type Pattern, type PatternStep } from "../rhythm/patterns";
import { readSmf, writeSmf, type MidiNote } from "./midifile";

export type NoteSource = "played" | "generated" | "virtual";
export interface TakeNote { id: number; start: number; len: number; pitch: number; vel: number; src: NoteSource }
export interface TakeEvent { ms: number; kind: "cc" | "marker"; text: string; target?: string; value?: number }
export interface Take {
  id: string; name: string; createdAt: number; durationMs: number;
  /** Beats per minute the timeline was captured at (the followed deck's tempo, or 120). Notes are in beats from the start of the take. */
  bpm: number;
  /** Where the take began inside the deck's bar (0..3.99), so bar lines in the editor match the DJ grid. */
  barOffset: number;
  key: string | null; instrument: string; deck: number | null;
  /** What sounded. */
  notes: TakeNote[];
  /** What the player pressed (physical keys, before Smart Play and rhythm). */
  input: TakeNote[];
  events: TakeEvent[];
  recovered?: boolean;
  /** Audio recorded with this take, if any. */
  audio?: AudioSession;
}

/**
 * Audio recorded alongside a take (WP11). Every file is one tap of the Keys graph and says what it contains. All taps of a
 * session started in the same JS task and carry the audio-clock frame of their first sample, so they share one timebase;
 * `takeLeadSec` is how far into the audio the take's beat 0 falls (negative: the take began before the audio).
 */
export interface AudioFileRef { tap: string; label: string; includes: string; wet: "dry" | "wet" | "mixed"; fader: "pre" | "post"; recordingId: string; path: string; startFrame: number | null; frames: number; durationMs: number; peak: number; droppedSamples: number }
export interface AudioSession { id: string; sampleRate: number; startedAt: number; takeLeadSec: number; files: AudioFileRef[]; warnings: string[] }

export interface RecClock { beat(): number | null; bpm(): number | null; key(): string | null; deck(): number | null; instrument(): string }
export interface RecSource { on(ev: "note", l: (e: { kind: "on" | "off"; voice: number; pitch: number; velocity: number; delayMs?: number; origin: string; target?: string }) => void): () => void; on(ev: "raw", l: (e: { deviceId: string; t: string; note?: number; vel?: number }) => void): () => void; on(ev: "param", l: (e: { target: string; value: number }) => void): () => void; on(ev: "panic", l: () => void): () => void }
export interface RecStore { get(): string | null; set(v: string): boolean }

const num = (v: unknown, d: number, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);

export class PerformanceRecorder {
  private rec: { take: Take; t0: number; open: Map<string, TakeNote>; openIn: Map<number, TakeNote>; offs: (() => void)[]; seq: number; lastParam: Map<string, number> } | null = null;
  private takes: Take[] = [];
  private listeners = new Set<() => void>();
  private draftTimer: ReturnType<typeof setInterval> | null = null;
  issues: string[] = [];

  constructor(private readonly src: RecSource, private readonly clock: RecClock, private readonly takesStore: RecStore, private readonly draftStore: RecStore, private readonly now: () => number = () => Date.now()) { this.load(); }

  on(l: () => void): () => void { this.listeners.add(l); return () => this.listeners.delete(l); }
  private touch(): void { for (const l of this.listeners) l(); }
  isRecording(): boolean { return !!this.rec; }
  elapsedMs(): number { return this.rec ? this.now() - this.rec.t0 : 0; }
  noteCount(): number { return this.rec ? this.rec.take.notes.length + this.rec.open.size : 0; }
  list(): Take[] { return this.takes; }
  get(id: string): Take | undefined { return this.takes.find((t) => t.id === id); }

  /** Begin a take. Never starts by itself. */
  start(name?: string): boolean {
    if (this.rec) return false;
    const bpm = this.clock.bpm() ?? 120, beat = this.clock.beat();
    const take: Take = { id: `take.${this.now().toString(36)}`, name: name?.trim() || `Take ${new Date(this.now()).toLocaleTimeString()}`, createdAt: this.now(), durationMs: 0, bpm: Math.max(20, Math.min(400, bpm)), barOffset: beat === null ? 0 : ((beat % 4) + 4) % 4, key: this.clock.key(), instrument: this.clock.instrument(), deck: this.clock.deck(), notes: [], input: [], events: [] };
    const r = { take, t0: this.now(), open: new Map<string, TakeNote>(), openIn: new Map<number, TakeNote>(), offs: [] as (() => void)[], seq: 0, lastParam: new Map<string, number>() };
    this.rec = r;
    const beatsAt = (ms: number) => (ms * take.bpm) / 60000;
    r.offs.push(this.src.on("note", (e) => {
      const at = this.now() - r.t0 + (e.delayMs ?? 0), srcKind: NoteSource = e.origin === "generated" ? "generated" : e.origin === "virtual" ? "virtual" : "played";
      const key = `${e.voice}|${e.pitch}|${e.target ?? ""}`;
      if (e.kind === "on") { const n: TakeNote = { id: ++r.seq, start: beatsAt(at), len: 0, pitch: e.pitch, vel: e.velocity, src: srcKind }; r.open.set(key, n); }
      else { const n = r.open.get(key); if (n) { r.open.delete(key); n.len = Math.max(0.02, beatsAt(at) - n.start); take.notes.push(n); } }
    }));
    r.offs.push(this.src.on("raw", (e) => {
      if ((e.t !== "noteOn" && e.t !== "noteOff") || e.note === undefined) return;
      const at = beatsAt(this.now() - r.t0);
      if (e.t === "noteOn" && (e.vel ?? 0) > 0) r.openIn.set(e.note, { id: ++r.seq, start: at, len: 0, pitch: e.note, vel: e.vel ?? 100, src: "played" });
      else { const n = r.openIn.get(e.note); if (n) { r.openIn.delete(e.note); n.len = Math.max(0.02, at - n.start); take.input.push(n); } }
    }));
    r.offs.push(this.src.on("param", (e) => {
      if (e.target === "pk.volume") return;
      const ms = this.now() - r.t0, last = r.lastParam.get(e.target);
      if (last !== undefined && Math.abs(last - e.value) < 0.01) return;
      r.lastParam.set(e.target, e.value); if (take.events.length < 20_000) take.events.push({ ms, kind: "cc", text: e.target, target: e.target, value: e.value });
    }));
    r.offs.push(this.src.on("panic", () => { this.closeOpen(r); this.mark("Panic"); }));
    this.draftTimer = setInterval(() => this.saveDraft(), 2000);
    this.mark("Recording started");
    this.touch(); return true;
  }
  /** A context marker (profile / instrument / key / tempo change, drop, scene...). Ignored when not recording. */
  mark(text: string): void { const r = this.rec; if (r && r.take.events.length < 20_000) { r.take.events.push({ ms: this.now() - r.t0, kind: "marker", text: text.slice(0, 120) }); } }

  private closeOpen(r: NonNullable<PerformanceRecorder["rec"]>): void {
    const end = ((this.now() - r.t0) * r.take.bpm) / 60000;
    for (const [, n] of r.open) { n.len = Math.max(0.02, end - n.start); r.take.notes.push(n); } r.open.clear();
    for (const [, n] of r.openIn) { n.len = Math.max(0.02, end - n.start); r.take.input.push(n); } r.openIn.clear();
  }
  stop(): Take | null {
    const r = this.rec; if (!r) return null;
    this.closeOpen(r); for (const o of r.offs) o(); if (this.draftTimer) { clearInterval(this.draftTimer); this.draftTimer = null; }
    r.take.durationMs = this.now() - r.t0; this.mark("Recording stopped");
    r.take.notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch); r.take.input.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
    this.rec = null; this.takes.unshift(r.take); this.takes = this.takes.slice(0, 30); this.persist(); try { this.draftStore.set(""); } catch { /* ok */ } this.touch(); return r.take;
  }
  /** A take in progress, saved every couple of seconds. */
  private saveDraft(): void {
    const r = this.rec; if (!r) return;
    try { const t: Take = { ...r.take, durationMs: this.now() - r.t0, notes: [...r.take.notes, ...[...r.open.values()].map((n) => ({ ...n, len: Math.max(0.02, (((this.now() - r.t0) * r.take.bpm) / 60000) - n.start) }))] }; this.draftStore.set(JSON.stringify(t)); } catch { /* best effort */ }
  }
  /** After a crash or reload: bring back the unfinished take (once). */
  recoverDraft(): Take | null {
    try {
      const raw = this.draftStore.get(); if (!raw) return null; const t = sanitiseTake(JSON.parse(raw));
      this.draftStore.set(""); if (!t || (!t.notes.length && !t.events.length)) return null;
      t.recovered = true; t.name = `${t.name} (recovered)`; this.takes.unshift(t); this.persist(); this.touch(); return t;
    } catch { return null; }
  }
  discard(): void { const r = this.rec; if (!r) return; for (const o of r.offs) o(); if (this.draftTimer) { clearInterval(this.draftTimer); this.draftTimer = null; } this.rec = null; try { this.draftStore.set(""); } catch { /* ok */ } this.touch(); }

  // ───────────── takes ─────────────
  rename(id: string, name: string): void { const t = this.get(id); if (t) { t.name = name.trim().slice(0, 80) || t.name; this.persist(); this.touch(); } }
  remove(id: string): void { this.takes = this.takes.filter((t) => t.id !== id); this.persist(); this.touch(); }
  /** Add a finished take (published resources, imports). */
  importTake(t: Take): void { this.takes.unshift(t); this.takes = this.takes.slice(0, 30); this.persist(); this.touch(); }
  /** Attach (or replace) the audio recorded with a take. */
  attachAudio(id: string, audio: AudioSession | undefined): boolean { const t = this.get(id); if (!t) return false; if (audio) t.audio = audio; else delete t.audio; this.persist(); this.touch(); return true; }
  /** Replace a take's notes (after editing). */
  update(id: string, notes: TakeNote[]): void { const t = this.get(id); if (t) { t.notes = notes.map((n) => ({ ...n })); this.persist(); this.touch(); } }
  /** Import a MIDI file as a new take (never overwrites). */
  importMidi(bytes: Uint8Array, name: string): { ok: true; take: Take } | { ok: false; error: string } {
    const r = readSmf(bytes); if (!r.ok) return r;
    let id = 0; const notes = r.song.notes.map((n): TakeNote => ({ id: ++id, start: n.start, len: n.len, pitch: n.pitch, vel: n.vel, src: "played" }));
    const end = notes.reduce((m, n) => Math.max(m, n.start + n.len), 0);
    const take: Take = { id: `take.${this.now().toString(36)}i`, name: (r.song.name ?? name).slice(0, 80) || "Imported MIDI", createdAt: this.now(), durationMs: (end * 60000) / r.song.bpm, bpm: r.song.bpm, barOffset: 0, key: null, instrument: "", deck: null, notes, input: [], events: [] };
    this.takes.unshift(take); this.takes = this.takes.slice(0, 30); this.persist(); this.touch(); return { ok: true, take };
  }
  /** Standard MIDI File of a take. `generated`: keep them as individual notes (true) or leave them out so only what was played remains. */
  exportMidi(id: string, opts: { generated: boolean; source?: "output" | "input" } = { generated: true }): Uint8Array | null {
    const t = this.get(id); if (!t) return null;
    const list = opts.source === "input" ? t.input : t.notes;
    const notes: MidiNote[] = list.filter((n) => opts.generated || n.src !== "generated").map((n) => ({ start: n.start, len: n.len, pitch: n.pitch, vel: n.vel, ch: n.src === "generated" ? 1 : 0 }));
    return writeSmf({ bpm: t.bpm, notes, ppq: 480, name: t.name });
  }

  private persist(): void { try { this.takesStore.set(JSON.stringify(this.takes)); } catch (e) { this.issues.push(`Could not save takes: ${String(e)}`); } }
  private load(): void {
    try { const raw = this.takesStore.get(); if (!raw) return; const a = JSON.parse(raw) as unknown[]; this.takes = (Array.isArray(a) ? a : []).map(sanitiseTake).filter((t): t is Take => t !== null).slice(0, 30); } catch { this.issues.push("Saved takes could not be read and were skipped."); }
  }
}

function sanitiseNotes(a: unknown): TakeNote[] {
  if (!Array.isArray(a)) return [];
  let id = 0;
  return a.slice(0, 50_000).flatMap((n): TakeNote[] => {
    if (!n || typeof n !== "object") return []; const o = n as Record<string, unknown>;
    return [{ id: ++id, start: num(o.start, 0, 0, 100_000), len: num(o.len, 0.25, 0.01, 10_000), pitch: Math.round(num(o.pitch, 60, 0, 127)), vel: Math.round(num(o.vel, 100, 1, 127)), src: o.src === "generated" || o.src === "virtual" ? o.src : "played" }];
  });
}
export function sanitiseTake(x: unknown): Take | null {
  if (!x || typeof x !== "object") return null; const o = x as Record<string, unknown>;
  if (typeof o.id !== "string" || !o.id) return null;
  const events = (Array.isArray(o.events) ? o.events : []).slice(0, 20_000).flatMap((e): TakeEvent[] => { if (!e || typeof e !== "object") return []; const r = e as Record<string, unknown>; return typeof r.text === "string" ? [{ ms: num(r.ms, 0, 0, 1e9), kind: r.kind === "cc" ? "cc" : "marker", text: r.text.slice(0, 120), ...(typeof r.target === "string" ? { target: r.target.slice(0, 60) } : {}), ...(typeof r.value === "number" ? { value: r.value } : {}) }] : []; });
  return { id: o.id.slice(0, 60), name: typeof o.name === "string" && o.name.trim() ? o.name.trim().slice(0, 80) : "Take", createdAt: num(o.createdAt, 0, 0, 1e15), durationMs: num(o.durationMs, 0, 0, 1e9), bpm: num(o.bpm, 120, 20, 400), barOffset: num(o.barOffset, 0, 0, 4), key: typeof o.key === "string" ? o.key.slice(0, 20) : null, instrument: typeof o.instrument === "string" ? o.instrument.slice(0, 60) : "", deck: typeof o.deck === "number" ? Math.round(num(o.deck, 0, 0, 3)) : null, notes: sanitiseNotes(o.notes), input: sanitiseNotes(o.input), events, ...(o.recovered === true ? { recovered: true } : {}), ...(sanitiseAudio(o.audio) ? { audio: sanitiseAudio(o.audio)! } : {}) };
}
function sanitiseAudio(a: unknown): AudioSession | null {
  if (!a || typeof a !== "object") return null; const o = a as Record<string, unknown>; if (typeof o.id !== "string" || !Array.isArray(o.files)) return null;
  const files = o.files.slice(0, 12).flatMap((f): AudioFileRef[] => { if (!f || typeof f !== "object") return []; const r = f as Record<string, unknown>; if (typeof r.recordingId !== "string" || typeof r.tap !== "string") return []; return [{ tap: r.tap.slice(0, 40), label: String(r.label ?? r.tap).slice(0, 80), includes: String(r.includes ?? "").slice(0, 300), wet: r.wet === "dry" || r.wet === "wet" ? r.wet : "mixed", fader: r.fader === "pre" ? "pre" : "post", recordingId: r.recordingId.slice(0, 80), path: typeof r.path === "string" ? r.path.slice(0, 500) : "", startFrame: typeof r.startFrame === "number" && Number.isFinite(r.startFrame) ? r.startFrame : null, frames: num(r.frames, 0, 0, 1e12), durationMs: num(r.durationMs, 0, 0, 1e10), peak: num(r.peak, 0, 0, 1), droppedSamples: num(r.droppedSamples, 0, 0, 1e12) }]; });
  return { id: o.id.slice(0, 60), sampleRate: num(o.sampleRate, 48000, 8000, 192000), startedAt: num(o.startedAt, 0, 0, 1e15), takeLeadSec: num(o.takeLeadSec, 0, -3600, 3600), files, warnings: Array.isArray(o.warnings) ? o.warnings.filter((w): w is string => typeof w === "string").slice(0, 20).map((w) => w.slice(0, 200)) : [] };
}

// ───────────── piano-roll editing (pure; each returns new notes) ─────────────
export const GRID_BEATS: Record<string, number> = { "1/4": 1, "1/8": 0.5, "1/16": 0.25, "1/32": 0.125, "1/8T": 1 / 3, "1/16T": 1 / 6 };
export const quantiseNotes = (notes: TakeNote[], grid: number, strength = 1, ids?: Set<number>): TakeNote[] => notes.map((n) => (!ids || ids.has(n.id) ? { ...n, start: Math.max(0, n.start + (Math.round(n.start / grid) * grid - n.start) * Math.max(0, Math.min(1, strength))) } : n));
export const quantiseLengths = (notes: TakeNote[], grid: number, ids?: Set<number>): TakeNote[] => notes.map((n) => (!ids || ids.has(n.id) ? { ...n, len: Math.max(grid, Math.round(n.len / grid) * grid) } : n));
export const transposeNotes = (notes: TakeNote[], semis: number, ids?: Set<number>): TakeNote[] => notes.map((n) => (!ids || ids.has(n.id) ? { ...n, pitch: Math.max(0, Math.min(127, n.pitch + semis)) } : n));
export const setVelocity = (notes: TakeNote[], v: number, ids: Set<number>): TakeNote[] => notes.map((n) => (ids.has(n.id) ? { ...n, vel: Math.max(1, Math.min(127, Math.round(v))) } : n));
export const scaleVelocity = (notes: TakeNote[], f: number, ids?: Set<number>): TakeNote[] => notes.map((n) => (!ids || ids.has(n.id) ? { ...n, vel: Math.max(1, Math.min(127, Math.round(n.vel * f))) } : n));
export const moveNotes = (notes: TakeNote[], beats: number, ids: Set<number>): TakeNote[] => notes.map((n) => (ids.has(n.id) ? { ...n, start: Math.max(0, n.start + beats) } : n));
export const resizeNotes = (notes: TakeNote[], len: number, ids: Set<number>): TakeNote[] => notes.map((n) => (ids.has(n.id) ? { ...n, len: Math.max(0.01, len) } : n));
export const deleteNotes = (notes: TakeNote[], ids: Set<number>): TakeNote[] => notes.filter((n) => !ids.has(n.id));
export const addNote = (notes: TakeNote[], start: number, pitch: number, len = 0.25, vel = 100): TakeNote[] => [...notes, { id: notes.reduce((m, n) => Math.max(m, n.id), 0) + 1, start: Math.max(0, start), len, pitch: Math.max(0, Math.min(127, pitch)), vel, src: "played" }];
/** Generated notes become ordinary played notes (the pattern that made them is not kept). */
export const bakeGenerated = (notes: TakeNote[]): TakeNote[] => notes.map((n) => (n.src === "generated" ? { ...n, src: "played" as const } : n));
/** Overdub: add the new take's notes on top of an existing take's, aligned to its start, with fresh ids. */
export const overdub = (base: TakeNote[], extra: TakeNote[]): TakeNote[] => { let id = base.reduce((m, n) => Math.max(m, n.id), 0); return [...base, ...extra.map((n) => ({ ...n, id: ++id }))].sort((a, b) => a.start - b.start || a.pitch - b.pitch); };
/** Loop recording: the notes repeated `times` over a loop of `beats`. */
export const loopNotes = (notes: TakeNote[], beats: number, times: number): TakeNote[] => { let id = 0; const out: TakeNote[] = []; for (let k = 0; k < Math.max(1, Math.min(32, times)); k++) for (const n of notes) if (n.start < beats) out.push({ ...n, id: ++id, start: n.start + k * beats }); return out; };

/** Undo/redo around a note list (the piano roll's edit history). */
export class NoteHistory {
  private past: TakeNote[][] = []; private future: TakeNote[][] = [];
  constructor(private cur: TakeNote[]) {}
  get notes(): TakeNote[] { return this.cur; }
  apply(next: TakeNote[]): void { this.past.push(this.cur); if (this.past.length > 100) this.past.shift(); this.cur = next; this.future = []; }
  undo(): boolean { const p = this.past.pop(); if (!p) return false; this.future.push(this.cur); this.cur = p; return true; }
  redo(): boolean { const f = this.future.pop(); if (!f) return false; this.past.push(this.cur); this.cur = f; return true; }
  canUndo(): boolean { return this.past.length > 0; }
  canRedo(): boolean { return this.future.length > 0; }
}

/**
 * Studio-to-Live: turn a clip into a pattern the rhythm engine plays on whatever chord is held. The clip's own pitches (lowest first)
 * become chord positions, so its rhythm and shape follow the key. One note per step (the lowest where several overlap). Clips longer than
 * the pattern limit are cut and the result says so.
 */
export function notesToPattern(notes: TakeNote[], name: string, opts: { division?: "1/8" | "1/16"; bars?: number } = {}): { pattern: Pattern; truncated: boolean; dropped: number } | null {
  if (!notes.length) return null;
  const step = opts.division === "1/8" ? 0.5 : 0.25;
  const origin = Math.floor(Math.min(...notes.map((n) => n.start)) / 4) * 4;
  const pitches = [...new Set(notes.map((n) => n.pitch))].sort((a, b) => a - b);
  const base = pitches[0]!;
  const total = Math.min(MAX_STEPS, Math.max(1, Math.ceil(((opts.bars ?? 0) > 0 ? origin + opts.bars! * 4 : Math.max(...notes.map((n) => n.start + n.len))) / step) - Math.round(origin / step)));
  const steps: PatternStep[] = Array.from({ length: total }, () => ({ rest: true, tones: [0], oct: 0, vel: 0.7, gate: 0.5, prob: 1 }));
  let dropped = 0, truncated = false;
  for (const n of [...notes].sort((a, b) => a.start - b.start || a.pitch - b.pitch)) {
    const i = Math.round((n.start - origin) / step);
    if (i >= MAX_STEPS) { truncated = true; continue; } if (i >= total || i < 0) { dropped++; continue; }
    if (!steps[i]!.rest) { dropped++; continue; }
    const idx = pitches.indexOf(n.pitch);
    steps[i] = { tones: [idx], oct: Math.floor((n.pitch - base) / 12) - Math.floor((pitches[idx]! - base) / 12), vel: n.vel / 127, gate: Math.max(0.1, Math.min(4, n.len / step)), prob: 1 };
  }
  return { pattern: { id: "clip", name: name.slice(0, 40) || "Studio clip", role: "custom", division: opts.division ?? "1/16", swing: 0, steps }, truncated, dropped };
}

/**
 * Live ⇄ Studio (WP11). "Open in Production Studio" turns a take (and any audio recorded with it) into project content with no
 * MIDI-file round trip. "Publish to Performance Keys" turns Studio material into resources the keys can load. Both go through
 * small ports so nothing here depends on the UI, and every piece of information that can't be carried is reported, not dropped.
 */
import type { Pattern, PatternStep } from "../rhythm/patterns";
import { notesToPattern, type AudioSession, type Take, type TakeNote } from "./recorder";
import { fileOffsetsSec } from "./audioRecorder";
import { parseKey as parseMusicalKey } from "../music/theory";

// ───────────────────────── Open in Production Studio ─────────────────────────

export interface StudioNote { pitch: number; start: number; duration: number; velocity: number; channel: number }
/** The slice of ProductionStudio this needs (the real class satisfies it structurally). */
export interface ProductionPort {
  getState(): { project: { bpm: number; name: string; tracks: { id: string; name: string; kind: string; clips: { start: number; duration: number }[] }[]; markers: unknown[]; key?: unknown }; selectedClipId: string | null };
  newProject(): void;
  updateProject(patch: { name?: string; bpm?: number; key?: { root: number; scale: "major" | "minor" } }): void;
  addInstrumentTrack(type: "synth" | "drums" | "sampler", options?: { name?: string }): string;
  addMidiClip(trackId: string, clip: { name: string; start: number; duration: number; notes: StudioNote[] }): string | null;
  addTrack(name?: string): string;
  storeAudio(ref: string, wav: ArrayBuffer): Promise<void>;
  addAudio(trackId: string, item: { ref: string; title: string }, start: number): Promise<void>;
  editClip(id: string, patch: { start?: number; offset?: number; duration?: number; muted?: boolean }, message?: string): void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  editProject(change: (p: any) => any, message: string, undoable?: boolean): void;
}
export interface OpenOptions {
  mode: "new" | "add";
  /** Which MIDI: what sounded (editable, with generated notes as notes), what the player pressed, or both (pressed is muted). */
  midi: "sounded" | "pressed" | "both" | "none";
  /** Recorded audio tap ids to bring in ("all" = every file). */
  audio: "all" | "none" | string[];
  readAudio?: (recordingId: string) => Promise<ArrayBuffer>;
}
export interface OpenResult { ok: boolean; created: string[]; notTransferred: string[]; warnings: string[] }

/** "8A", "C major", "F#m" … → project key, via the shared key parser (never guesses; unknown formats return null and are reported). */
export function parseKey(k: string | null): { root: number; scale: "major" | "minor" } | null {
  const m = parseMusicalKey(k); return m ? { root: m.root, scale: m.mode } : null;
}
const toStudio = (notes: TakeNote[], channelOf: (n: TakeNote) => number): StudioNote[] => notes.map((n) => ({ pitch: n.pitch, start: n.start, duration: Math.max(0.03, n.len), velocity: Math.max(1, Math.min(127, n.vel)), channel: channelOf(n) }));
const endBeat = (notes: TakeNote[]) => notes.reduce((m, n) => Math.max(m, n.start + n.len), 0);
const beatsToSec = (b: number, bpm: number) => (b * 60) / Math.max(20, bpm);

export async function openTakeInProduction(port: ProductionPort, take: Take, opts: OpenOptions): Promise<OpenResult> {
  const created: string[] = [], notTransferred: string[] = [], warnings: string[] = [];
  if (opts.mode === "new") port.newProject();
  const before = port.getState().project; const empty = before.tracks.every((t) => !t.clips.length);
  if (opts.mode === "new" || empty) {
    const key = parseKey(take.key);
    port.updateProject({ name: take.name, bpm: Math.round(take.bpm * 100) / 100, ...(key ? { key } : {}) });
    if (take.key && !key) notTransferred.push(`The key “${take.key}” could not be read, so the project key was left unset.`);
  } else if (Math.abs(port.getState().project.bpm - take.bpm) > 0.5) {
    warnings.push(`This project is at ${Math.round(port.getState().project.bpm)} BPM; the take was played at ${Math.round(take.bpm)}. The MIDI follows the project tempo; recorded audio keeps its original speed and will drift against it.`);
  }
  const bpm = port.getState().project.bpm;
  const startSec = opts.mode === "add" && !empty ? Math.max(0, ...port.getState().project.tracks.flatMap((t) => t.clips.map((c) => c.start + c.duration))) : 0;

  const sounded = take.notes.length ? take.notes : [], pressed = take.input;
  const addMidi = (notes: TakeNote[], name: string, muted: boolean, track: string): void => {
    if (!notes.length) return;
    const id = port.addMidiClip(track, { name, start: startSec, duration: beatsToSec(Math.max(0.25, endBeat(notes)), bpm), notes: toStudio(notes, (n) => (n.src === "generated" ? 1 : 0)) });
    if (id && muted) port.editClip(id, { muted: true }, "Muted: what was pressed");
    if (id) created.push(`${name}: ${notes.length} notes`);
  };
  if (opts.midi !== "none") {
    if ((opts.midi === "sounded" || opts.midi === "both") && sounded.length) {
      const t = port.addInstrumentTrack("synth", { name: `Keys: ${take.name}` }); addMidi(sounded, `${take.name} (what sounded)`, false, t);
      if (take.notes.some((n) => n.src === "generated")) warnings.push("Notes made by the arpeggiator, rhythm or drum engine came across as ordinary editable notes; the patterns that made them are not kept.");
    } else if ((opts.midi === "sounded" || opts.midi === "both") && !sounded.length) warnings.push("The take has no sounded notes to bring across.");
    if ((opts.midi === "pressed" || opts.midi === "both") && pressed.length) { const t = port.addInstrumentTrack("synth", { name: `Keys pressed: ${take.name}` }); addMidi(pressed, `${take.name} (keys pressed)`, opts.midi === "both", t); }
    else if (opts.midi === "pressed" && !pressed.length) warnings.push("No key presses were recorded with this take.");
  }

  // Audio
  const session = take.audio;
  const wanted = (s: AudioSession) => (opts.audio === "all" ? s.files : opts.audio === "none" ? [] : s.files.filter((f) => (opts.audio as string[]).includes(f.tap)));
  if (session && opts.audio !== "none") {
    const files = wanted(session);
    if (!opts.readAudio) warnings.push("Audio files can't be read in this environment, so only the MIDI was brought across.");
    else {
      const offsets = fileOffsetsSec(session);
      for (const f of files) {
        try {
          const wav = await opts.readAudio(f.recordingId);
          const ref = `production-recording://pk-${session.id}-${f.tap}`; await port.storeAudio(ref, wav);
          const track = port.addTrack(`Keys audio: ${f.label}`);
          await port.addAudio(track, { ref, title: `${take.name} · ${f.label}` }, 0);
          const clipId = port.getState().selectedClipId;
          // Line the audio up with the MIDI: the take's beat 0 falls `lead` seconds into this file.
          const lead = session.takeLeadSec - (offsets.get(f.recordingId) ?? 0);
          if (clipId && Math.abs(lead) > 0.0005) { if (lead >= 0) port.editClip(clipId, { start: startSec, offset: lead }, "Aligned to the MIDI"); else port.editClip(clipId, { start: startSec - lead }, "Aligned to the MIDI"); }
          else if (clipId && startSec > 0) port.editClip(clipId, { start: startSec }, "Placed after the existing material");
          created.push(`${f.label}: audio (${f.wet === "dry" ? "dry" : f.wet === "wet" ? "with effects" : "mixed"}, ${f.fader === "pre" ? "before" : "after"} the Keys fader)`);
          if (f.droppedSamples > 0) warnings.push(`${f.label}: ${f.droppedSamples} samples were dropped while recording.`);
        } catch (e) { warnings.push(`${f.label}: the audio file could not be opened (${String(e instanceof Error ? e.message : e)}).`); }
      }
    }
    for (const w of session.warnings) warnings.push(w);
  } else if (!session && opts.audio !== "none" && opts.audio !== "all") warnings.push("This take has no recorded audio.");

  // Provenance: a project marker, plus context markers from the take.
  const markers = take.events.filter((e) => e.kind === "marker").slice(0, 50);
  const stamp = `Performance Keys: ${take.name} · ${new Date(take.createdAt).toISOString().slice(0, 16).replace("T", " ")} · ${Math.round(take.bpm)} BPM${take.instrument ? ` · ${take.instrument}` : ""}`;
  port.editProject((p: { markers: { id: string; time: number; label: string }[] }) => ({ ...p, markers: [...p.markers, { id: `pk-${take.id}`, time: startSec, label: stamp.slice(0, 120) }, ...markers.filter((m) => m.text !== "Recording started" && m.text !== "Recording stopped").map((m, i) => ({ id: `pk-${take.id}-${i}`, time: startSec + m.ms / 1000, label: m.text.slice(0, 80) }))] }), "Performance Keys provenance added");
  created.push("Provenance marker and context markers");

  // What Production Studio can't hold.
  const cc = take.events.filter((e) => e.kind === "cc").length;
  if (cc) notTransferred.push(`${cc} knob / macro / wheel movements: Production Studio has no matching automation for Keys parameters. They remain stored with the take.`);
  if (take.instrument) notTransferred.push(`The Keys instrument “${take.instrument}” does not exist in Production Studio; the MIDI plays on a Studio synth. Publish an instrument or use the audio recording to keep the sound.`);
  if (take.deck !== null) notTransferred.push(`Deck ${String.fromCharCode(65 + take.deck)} was the followed tempo/key source; only the resulting tempo and key came across.`);
  return { ok: created.length > 0, created, notTransferred, warnings };
}

// ───────────────────────── Publish to Performance Keys ─────────────────────────

export type PublishKind = "midi-clip" | "chord-progression" | "melody" | "drum-pattern" | "arpeggio" | "accompaniment" | "audio-loop" | "instrument-preset" | "sample-kit";
export const PUBLISH_KINDS: { id: PublishKind; label: string; from: "midi" | "audio" | "synth" }[] = [
  { id: "midi-clip", label: "MIDI clip", from: "midi" }, { id: "chord-progression", label: "Chord progression", from: "midi" }, { id: "melody", label: "Melody", from: "midi" },
  { id: "drum-pattern", label: "Drum pattern", from: "midi" }, { id: "arpeggio", label: "Arpeggio", from: "midi" }, { id: "accompaniment", label: "Accompaniment pattern", from: "midi" },
  { id: "audio-loop", label: "Audio sample or loop", from: "audio" }, { id: "instrument-preset", label: "Instrument (from a synth track)", from: "synth" }, { id: "sample-kit", label: "Sample kit (from slices)", from: "audio" },
];
export interface ChordSpan { start: number; len: number; pitches: number[] }
export interface PublishedResource {
  id: string; kind: PublishKind; name: string; createdAt: number; bpm: number | null; key: string | null; beats: number | null;
  /** Notes in beats (MIDI kinds). */ notes?: { start: number; len: number; pitch: number; vel: number }[];
  chords?: ChordSpan[]; pattern?: Pattern;
  /** Resources this one needs (sample ids, preset ids); checked before loading. */
  deps: string[];
  /** Set when audio/instrument resources were stored in their own libraries. */
  sampleId?: string; setupId?: string; presetId?: string;
  provenance: { source: "production-studio"; project: string; item: string; at: number };
}
export interface PublishStore { get(): string | null; set(v: string): boolean }
const KEY_FORMAT = "dbdj.pk-published";

/** Group simultaneous onsets (within 1/16 beat) into chords of at least two notes, in time order. */
export function notesToChords(notes: { start: number; len: number; pitch: number }[]): ChordSpan[] {
  const sorted = [...notes].sort((a, b) => a.start - b.start); const out: ChordSpan[] = [];
  for (const n of sorted) { const last = out[out.length - 1]; if (last && Math.abs(n.start - last.start) < 0.0625) { if (!last.pitches.includes(n.pitch)) last.pitches.push(n.pitch); last.len = Math.max(last.len, n.len); } else out.push({ start: n.start, len: n.len, pitches: [n.pitch] }); }
  return out.filter((c) => c.pitches.length >= 2).map((c) => ({ ...c, pitches: [...c.pitches].sort((a, b) => a - b) }));
}
/** A drum pattern: each hit becomes a step playing its own absolute note (so it plays whatever chord is held). */
export function notesToDrumPattern(notes: { start: number; len: number; pitch: number; vel: number }[], name: string, division: "1/8" | "1/16" = "1/16"): Pattern | null {
  if (!notes.length) return null; const step = division === "1/8" ? 0.5 : 0.25, total = Math.min(64, Math.max(1, Math.ceil(Math.max(...notes.map((n) => n.start)) / step + 1)));
  const steps: PatternStep[] = Array.from({ length: total }, () => ({ rest: true, tones: [0], oct: 0, vel: 0.8, gate: 0.5, prob: 1 }));
  const slots = new Map<number, typeof notes[number]>();
  for (const n of notes) { const i = Math.round(n.start / step); if (i < 0 || i >= total) continue; const prev = slots.get(i); if (!prev || n.vel > prev.vel) slots.set(i, n); }
  for (const [i, n] of slots) steps[i] = { tones: [0], oct: 0, vel: n.vel / 127, gate: Math.max(0.1, Math.min(2, n.len / step)), prob: 1, pitch: n.pitch };
  return { id: "published", name: name.slice(0, 40), role: "drum", division, swing: 0, steps };
}
const isMono = (notes: { start: number; len: number }[]) => { const s = [...notes].sort((a, b) => a.start - b.start); return s.every((n, i) => i === 0 || n.start >= s[i - 1]!.start + Math.min(s[i - 1]!.len, 0.05) - 1e-6); };
const sid = () => `pub.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

export class PublishedLibrary {
  private items: PublishedResource[] = [];
  private listeners = new Set<() => void>();
  issues: string[] = [];
  constructor(private readonly store: PublishStore) {
    try { const raw = store.get(); if (raw) { const j = JSON.parse(raw) as { format?: string; items?: unknown[] }; this.items = (Array.isArray(j.items) ? j.items : []).filter((x): x is PublishedResource => !!x && typeof (x as PublishedResource).id === "string" && typeof (x as PublishedResource).kind === "string" && PUBLISH_KINDS.some((k) => k.id === (x as PublishedResource).kind)).slice(0, 500); } } catch { this.issues.push("Saved published resources could not be read."); }
  }
  on(l: () => void): () => void { this.listeners.add(l); return () => this.listeners.delete(l); }
  list(kind?: PublishKind): PublishedResource[] { return kind ? this.items.filter((i) => i.kind === kind) : [...this.items]; }
  get(id: string): PublishedResource | undefined { return this.items.find((i) => i.id === id); }
  remove(id: string): void { this.items = this.items.filter((i) => i.id !== id); this.save(); }
  /** Install a resource under its own id (package import). */
  put(r: PublishedResource): boolean { if (!r || typeof r.id !== "string" || !PUBLISH_KINDS.some((k) => k.id === r.kind)) return false; const i = this.items.findIndex((x) => x.id === r.id); if (i >= 0) this.items[i] = r; else this.items.unshift(r); this.save(); return true; }
  rename(id: string, name: string): void { const r = this.get(id); if (r) { r.name = name.trim().slice(0, 60) || r.name; this.save(); } }
  add(r: Omit<PublishedResource, "id" | "createdAt">): PublishedResource { const full: PublishedResource = { ...r, id: sid(), createdAt: Date.now() }; this.items.unshift(full); this.items = this.items.slice(0, 500); this.save(); return full; }
  private save(): void { try { this.store.set(JSON.stringify({ format: KEY_FORMAT, version: 1, items: this.items })); } catch { this.issues.push("Could not save published resources."); } for (const l of this.listeners) l(); }

  /** Publish MIDI material from a Studio clip (notes in beats, relative to the clip). */
  publishMidi(kind: PublishKind, name: string, notes: { start: number; duration: number; pitch: number; velocity: number }[], info: { bpm: number; key: string | null; project: string; clipId: string }): { ok: true; resource: PublishedResource } | { ok: false; error: string } {
    if (!PUBLISH_KINDS.some((k) => k.id === kind && k.from === "midi")) return { ok: false, error: "That kind needs MIDI notes." };
    if (!notes.length) return { ok: false, error: "That clip has no notes." };
    const ns = notes.map((n) => ({ start: n.start, len: n.duration, pitch: n.pitch, vel: n.velocity })).sort((a, b) => a.start - b.start || a.pitch - b.pitch);
    const beats = Math.ceil(endBeat(ns.map((n, i) => ({ id: i, ...n, src: "played" as const }))) / 4) * 4;
    const base: Omit<PublishedResource, "id" | "createdAt"> = { kind, name: name.slice(0, 60) || "Studio clip", bpm: info.bpm, key: info.key, beats, notes: ns, deps: [], provenance: { source: "production-studio", project: info.project, item: info.clipId, at: Date.now() } };
    if (kind === "chord-progression") { const chords = notesToChords(ns); if (!chords.length) return { ok: false, error: "No chords found: a chord needs at least two notes that start together." }; base.chords = chords; }
    if (kind === "melody" && !isMono(ns)) base.name = `${base.name}`; // polyphonic melodies are kept; loading plays the lowest note of each step
    if (kind === "drum-pattern") { const p = notesToDrumPattern(ns, base.name); if (!p) return { ok: false, error: "Nothing to make a pattern from." }; base.pattern = p; }
    else if (kind !== "midi-clip") {
      const r = notesToPattern(ns.map((n, i) => ({ id: i + 1, start: n.start, len: n.len, pitch: n.pitch, vel: n.vel, src: "played" as const })), base.name, { division: "1/16" });
      if (r) { r.pattern.role = kind === "arpeggio" ? "arp" : kind === "accompaniment" ? "chord" : kind === "chord-progression" ? "chord" : "custom"; base.pattern = r.pattern; }
    }
    return { ok: true, resource: this.add(base) };
  }
}

/** Load MIDI-kind resources: patterns go to the Rhythm library; the notes always become an editable take. */
export interface LoadPorts {
  savePattern(p: Pattern): Pattern | null;
  addTake(t: Take): void;
  hasSample(id: string): boolean;
  hasPreset(id: string): boolean;
  selectSource?(id: string): void;
  selectPreset?(id: string): void;
}
export function loadPublished(r: PublishedResource, ports: LoadPorts): { ok: boolean; message: string } {
  const missing = r.deps.filter((d) => !(ports.hasSample(d) || ports.hasPreset(d)));
  if (missing.length) return { ok: false, message: `This resource needs ${missing.join(", ")}, which isn't installed any more.` };
  const parts: string[] = [];
  if (r.pattern) { const saved = ports.savePattern({ ...r.pattern }); if (saved) parts.push(`pattern “${saved.name}” added to Rhythm`); }
  if (r.notes?.length) { ports.addTake({ id: `take.pub.${Date.now().toString(36)}`, name: r.name, createdAt: Date.now(), durationMs: ((r.beats ?? 4) * 60000) / (r.bpm ?? 120), bpm: r.bpm ?? 120, barOffset: 0, key: r.key, instrument: "", deck: null, notes: r.notes.map((n, i) => ({ id: i + 1, start: n.start, len: n.len, pitch: n.pitch, vel: n.vel, src: "played" as const })), input: [], events: [{ ms: 0, kind: "marker", text: `Published from Production Studio: ${r.provenance.project}` }] }); parts.push("notes added as a take in the Recorder"); }
  if (r.chords?.length) parts.push(`${r.chords.length} chords kept (${r.chords.map((c) => c.pitches.length).join("/")} notes each); the rhythm loads as a chord pattern`);
  if (r.setupId) { ports.selectSource?.(r.setupId); parts.push("sampler set selected"); }
  if (r.presetId) { ports.selectPreset?.(r.presetId); parts.push("instrument selected"); }
  return parts.length ? { ok: true, message: `Loaded: ${parts.join("; ")}.` } : { ok: false, message: "Nothing in this resource could be loaded." };
}

// ───────── audio and instruments from the Studio ─────────
import type { SamplerLibrary } from "../sampler/library";
import { transientSlices, slicesToKit, normalised } from "../sampler/slicing";
import { DEFAULT_REMIX, type SampleData } from "../sampler/types";
import type { PresetLibrary } from "../audio/library";
import { DEFAULT_PRESET_ID } from "../audio/presets";

/** Publish a Studio audio clip as a loop (Pitch Play set that follows the deck tempo) or as a pad kit cut at its hits. */
export async function publishAudio(kind: "audio-loop" | "sample-kit", lib: SamplerLibrary, library: PublishedLibrary, pcm: { sampleRate: number; channels: Float32Array[] }, info: { name: string; bpm: number | null; key: string | null; project: string; clipId: string; beats?: number | null }): Promise<{ ok: true; resource: PublishedResource } | { ok: false; error: string }> {
  if (!pcm.channels.length || !pcm.channels[0]!.length) return { ok: false, error: "That clip has no audio." };
  const data: SampleData = normalised({ id: "u.new", name: info.name.slice(0, 80) || "Studio audio", rate: pcm.sampleRate, channels: pcm.channels.slice(0, 2).map((c) => c.slice()), source: "imported", origin: `Production Studio · ${info.project}`, bpm: info.bpm, info: { captureKind: "file", key: info.key, beats: info.beats ?? null, srcRef: null, tap: null } }, 0.9);
  const stored = await lib.addSample(data);
  let setupId: string;
  if (kind === "audio-loop") {
    const s = lib.create("pitch", `${stored.name} (loop)`, stored.id); setupId = s.id;
    lib.edit(s.id, (x) => { x.loop = true; x.hold = true; x.remix = { ...DEFAULT_REMIX, mode: info.bpm ? "independent" : "classic", sampleBpm: info.bpm, targetBpm: info.bpm ? "deck" : null }; });
  } else {
    const sl = lib.create("slicer", `${stored.name} (slices)`, stored.id); lib.edit(sl.id, (x) => { x.slices = transientSlices(stored.channels[0]!, stored.rate, 16); });
    const kit = slicesToKit(lib.setup(sl.id)!, "tmp", `${stored.name} (kit)`); if (!kit) { lib.delete(sl.id); return { ok: false, error: "No distinct hits were found to make pads from." }; }
    const made = lib.create("kit", kit.name, stored.id); lib.edit(made.id, (x) => { x.pads = kit.pads; x.fold = false; }); lib.delete(sl.id); setupId = made.id;
  }
  const resource = library.add({ kind, name: info.name.slice(0, 60) || "Studio audio", bpm: info.bpm, key: info.key, beats: info.beats ?? null, deps: [stored.id], sampleId: stored.id, setupId, provenance: { source: "production-studio", project: info.project, item: info.clipId, at: Date.now() } });
  return { ok: true, resource };
}

export interface SynthLike { oscillator: "sine" | "square" | "sawtooth" | "triangle"; attack: number; decay: number; sustain: number; release: number; cutoff: number; resonance: number; detune: number; glide: number; volume: number }
/** A Studio synth track becomes a Keys instrument preset (one layer: oscillator, envelope, filter, detune and glide carry across). */
export function publishSynth(presets: PresetLibrary, library: PublishedLibrary, synth: SynthLike, name: string, info: { project: string; trackId: string }): { ok: true; resource: PublishedResource } | { ok: false; error: string } {
  const base = presets.duplicate(DEFAULT_PRESET_ID, name.slice(0, 60) || "Studio synth"); if (!base) return { ok: false, error: "Could not create the instrument." };
  const p = presets.edit(base.id, (x) => {
    const l = x.layers[0]!; l.wave = synth.oscillator; l.env = { a: Math.max(0.001, synth.attack), d: Math.max(0.01, synth.decay), s: Math.max(0, Math.min(1, synth.sustain)), r: Math.max(0.01, synth.release) };
    l.filter = { ...l.filter, cutoff: Math.max(60, Math.min(18000, synth.cutoff)), q: Math.max(0.1, Math.min(18, synth.resonance)) };
    l.wave2 = synth.detune ? synth.oscillator : "none"; l.detune2 = Math.max(-100, Math.min(100, synth.detune)); l.mix2 = synth.detune ? 0.5 : 0;
    x.gain = Math.max(0.1, Math.min(1, synth.volume || 0.7)); x.glide = Math.max(0, Math.min(2, synth.glide)); x.mono = synth.glide > 0; x.name = name.slice(0, 60) || "Studio synth";
  });
  if (!p) return { ok: false, error: "The converted instrument was rejected as invalid." };
  return { ok: true, resource: library.add({ kind: "instrument-preset", name: p.name, bpm: null, key: null, beats: null, deps: [p.id], presetId: p.id, provenance: { source: "production-studio", project: info.project, item: info.trackId, at: Date.now() } }) };
}

/**
 * Smart Play: turns the key the performer physically presses into the note(s) that sound, using the musical context.
 * The mapping happens ONCE, at key-down, and the result is stored with the note (see ownership.ts). Changing key, mode or
 * reference afterwards therefore never changes a note that is already sounding.
 *
 * When the context is unknown or low confidence, assistance that depends on a key falls back to plain chromatic play and
 * says so. It never invents a key.
 */
import { Emitter } from "../../core/events";
import type { MusicalContext } from "./context";
import {
  chordName, chordPitchClasses, diatonicChord, FACTORY_PROGRESSIONS, identifyChord, inScale, noteLabel, pc, pitchAtOrAbove, resolveProgression, scaleStep, simpleBank, snapToScale,
  voiceChord, CHORD_QUALITIES,
  type Chord, type ChordQuality, type MusicalKey, type Progression, type ProgressionStep, type SnapMode, type Voicing,
} from "./theory";

export type PlayMode = "traditional" | "scale-lock" | "easy-play" | "pentatonic" | "root" | "chord-tone" | "one-finger" | "progression";
export const PLAY_MODES: { id: PlayMode; label: string; help: string; needsKey: boolean }[] = [
  { id: "traditional", label: "Traditional", help: "Every key plays its own note, exactly like a piano.", needsKey: false },
  { id: "scale-lock", label: "Scale Lock", help: "Notes that are out of key are moved onto the nearest note that fits the track.", needsKey: true },
  { id: "easy-play", label: "Easy Play", help: "The white keys play the notes of the track's scale in order, so every key you press fits.", needsKey: true },
  { id: "pentatonic", label: "Pentatonic", help: "A five-note scale that is very hard to get wrong. Good for first improvisations.", needsKey: true },
  { id: "root", label: "Root Note", help: "Simple bass: the keys play the track's root note, with the fifth and octave for variety.", needsKey: true },
  { id: "chord-tone", label: "Chord Tone", help: "Notes snap to the notes of the current chord (or the key's main chord).", needsKey: true },
  { id: "one-finger", label: "One-Finger Chords", help: "Each white key plays a whole chord that fits the track's key.", needsKey: false },
  { id: "progression", label: "Progression", help: "Any key plays the current chord of a chord progression in the track's key.", needsKey: true },
];
export type ChordBank = "diatonic" | "simple" | "by-key";
export type BlackKeys = "octave" | "chord" | "silent";
export type BlackChord = "seventh" | "sus4" | "silent";
export type Advance = "manual" | "press" | "beat" | "bar" | "bars";

export interface SmartConfig {
  mode: PlayMode;
  /** Scale Lock: how an out-of-key note is handled. "block" plays nothing. */
  snap: SnapMode | "block";
  /** Easy Play and Pentatonic: what the black keys do. */
  blackKeys: BlackKeys;
  /** Lowest key that is the scale's first note in Easy Play / Pentatonic (default C3 = 48). */
  anchor: number;
  /** Note the first scale degree sits near in Easy Play / Pentatonic (default middle C = 60). */
  easyBase: number;
  chordBank: ChordBank;
  /** "by-key" bank: the chord quality every key plays. */
  quality: ChordQuality;
  /** Diatonic chords as sevenths. */
  sevenths: boolean;
  blackChord: BlackChord;
  voicing: Voicing;
  /** Add the chord root an octave below. */
  bass: boolean;
  voiceLeading: boolean;
  /** Middle of the chord range (MIDI). */
  centre: number;
  low: number;
  high: number;
  progressionId: string | null;
  advance: Advance;
  advanceBars: number;
  /** Behaviour when the key is unknown: keep playing chromatically (default) or stay silent. */
  fallback: "chromatic" | "silent";
  custom: Progression[];
}

export const DEFAULT_SMART: SmartConfig = {
  mode: "traditional", snap: "nearest", blackKeys: "octave", anchor: 48, easyBase: 60, chordBank: "diatonic", quality: "maj", sevenths: false, blackChord: "seventh", voicing: "close", bass: true,
  voiceLeading: true, centre: 60, low: 48, high: 76, progressionId: null, advance: "manual", advanceBars: 2, fallback: "chromatic", custom: [],
};

export interface MapResult {
  pitches: number[];
  /** What to show: "C major · C4 E4 G4", "A (scale degree 1)" … */
  label: string;
  chord: Chord | null;
  /** True when assistance did not apply and the note was passed through (or silenced), with the reason. */
  assist: boolean;
  reason: string;
}

export interface SmartState {
  config: SmartConfig;
  context: MusicalContext;
  assistActive: boolean;
  reason: string;
  last: { label: string; pitches: number[]; chord: string | null } | null;
  progression: { name: string; chords: string[]; index: number; current: string; upcoming: string; paused: boolean } | null;
  progressions: { id: string; name: string; style: string }[];
  /** What each key will do right now, for the on-screen keyboard. */
  preview: Record<number, string>;
}

export interface SmartStore { get(): string | null; set(v: string): boolean }

const WHITE_INDEX = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];
const BLACK = new Set([1, 3, 6, 8, 10]);
export const whiteIndex = (note: number): number => Math.floor(note / 12) * 7 + WHITE_INDEX[pc(note)]!;
export const isBlack = (note: number): boolean => BLACK.has(pc(note));

const clampNote = (n: number) => Math.max(0, Math.min(127, Math.round(n)));
const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : d);

/** Defensive config loader: unknown or out-of-range values fall back to defaults, never throw. */
export function sanitiseConfig(raw: unknown): SmartConfig {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const pick = <T extends string>(v: unknown, ok: readonly T[], d: T): T => (typeof v === "string" && (ok as readonly string[]).includes(v) ? (v as T) : d);
  const d = DEFAULT_SMART;
  const custom: Progression[] = [];
  if (Array.isArray(r.custom)) for (const p of r.custom.slice(0, 50)) { const c = sanitiseProgression(p); if (c) custom.push(c); }
  return {
    mode: pick(r.mode, PLAY_MODES.map((m) => m.id), d.mode), snap: pick(r.snap, ["nearest", "down", "up", "block"] as const, d.snap),
    blackKeys: pick(r.blackKeys, ["octave", "chord", "silent"] as const, d.blackKeys), anchor: num(r.anchor, 0, 120, d.anchor), easyBase: num(r.easyBase, 24, 96, d.easyBase),
    chordBank: pick(r.chordBank, ["diatonic", "simple", "by-key"] as const, d.chordBank), quality: pick(r.quality, CHORD_QUALITIES, d.quality), sevenths: r.sevenths === true,
    blackChord: pick(r.blackChord, ["seventh", "sus4", "silent"] as const, d.blackChord), voicing: pick(r.voicing, ["close", "open", "spread", "bass"] as const, d.voicing),
    bass: r.bass !== false, voiceLeading: r.voiceLeading !== false, centre: num(r.centre, 36, 84, d.centre), low: num(r.low, 12, 100, d.low), high: num(r.high, 24, 120, d.high),
    progressionId: typeof r.progressionId === "string" ? r.progressionId.slice(0, 80) : null, advance: pick(r.advance, ["manual", "press", "beat", "bar", "bars"] as const, d.advance),
    advanceBars: num(r.advanceBars, 1, 16, d.advanceBars), fallback: pick(r.fallback, ["chromatic", "silent"] as const, d.fallback), custom,
  };
}
function sanitiseProgression(p: unknown): Progression | null {
  if (!p || typeof p !== "object") return null;
  const o = p as Record<string, unknown>;
  if (typeof o.id !== "string" || typeof o.name !== "string" || !Array.isArray(o.steps) || !o.steps.length) return null;
  const steps: ProgressionStep[] = [];
  for (const s of o.steps.slice(0, 32)) {
    const so = (s ?? {}) as Record<string, unknown>;
    if (typeof so.degree !== "number" || so.degree < 0 || so.degree > 6) continue;
    steps.push({ degree: Math.round(so.degree), sevenths: so.sevenths === true, quality: typeof so.quality === "string" && (CHORD_QUALITIES as string[]).includes(so.quality) ? (so.quality as ChordQuality) : undefined });
  }
  return steps.length ? { id: o.id.slice(0, 60), name: o.name.slice(0, 60), style: "custom", mode: "both", steps } : null;
}

/** "1 5 6 4" or "i v vi iv" (degrees, 1–7) → steps. Returns null when nothing in the text is a degree. */
export function parseDegrees(text: string): ProgressionStep[] | null {
  const roman: Record<string, number> = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7 };
  const steps: ProgressionStep[] = [];
  for (const tok of text.toLowerCase().split(/[\s,\-–]+/).filter(Boolean)) {
    const seventh = tok.endsWith("7");
    const t = tok.replace(/7$/, "");
    const n = /^[1-7]$/.test(t) ? Number(t) : roman[t];
    if (n) steps.push({ degree: n - 1, sevenths: seventh });
  }
  return steps.length ? steps : null;
}

export class SmartPlay extends Emitter<{ change: SmartState }> {
  private cfg: SmartConfig;
  private prev: number[] | null = null;
  private lastOut: SmartState["last"] = null;
  private progIndex = 0;
  private paused = false;
  private startBeat: number | null = null;
  private lastReason = "";
  private assist = true;
  private quiet = false;

  constructor(private readonly getContext: () => MusicalContext, private readonly store?: SmartStore) {
    super();
    this.cfg = { ...DEFAULT_SMART };
    this.load();
  }

  // ───────────── config ─────────────
  config(): SmartConfig { return this.cfg; }
  update(patch: Partial<SmartConfig>): void {
    this.cfg = sanitiseConfig({ ...this.cfg, ...patch });
    if (patch.progressionId !== undefined || patch.mode !== undefined) { this.progIndex = 0; this.startBeat = null; }
    this.save(); this.touch();
  }
  allProgressions(): Progression[] { return [...FACTORY_PROGRESSIONS, ...this.cfg.custom]; }
  addCustomProgression(name: string, degrees: string): Progression | null {
    const steps = parseDegrees(degrees);
    if (!steps) return null;
    const p: Progression = { id: `custom.${Date.now().toString(36)}`, name: name.trim().slice(0, 60) || "My progression", style: "custom", mode: "both", steps };
    this.update({ custom: [...this.cfg.custom, p], progressionId: p.id });
    return p;
  }
  deleteCustomProgression(id: string): void { this.update({ custom: this.cfg.custom.filter((p) => p.id !== id), progressionId: this.cfg.progressionId === id ? null : this.cfg.progressionId }); }

  // ───────────── progression ─────────────
  private chords(k: MusicalKey | null): Chord[] {
    const p = this.allProgressions().find((x) => x.id === this.cfg.progressionId);
    return p && k ? resolveProgression(p, k) : [];
  }
  currentChord(): Chord | null {
    const k = this.getContext().key; if (!k) return null;
    const list = this.chords(k);
    return list.length ? list[((this.progIndex % list.length) + list.length) % list.length]! : null;
  }
  advance(by = 1): void { this.progIndex += by; this.touch(); }
  restart(): void { this.progIndex = 0; this.startBeat = null; this.touch(); }
  setPaused(p: boolean): void { this.paused = p; if (!p) this.startBeat = null; this.touch(); }
  isPaused(): boolean { return this.paused; }
  setIndex(i: number): void { this.progIndex = Math.max(0, Math.floor(i)); this.touch(); }
  /** Beat-driven advance: call with the followed deck's position in beats (or null when unknown). */
  tick(beats: number | null): void {
    const a = this.cfg.advance;
    if (this.paused || beats === null || !(a === "beat" || a === "bar" || a === "bars")) return;
    const unit = a === "beat" ? 1 : a === "bar" ? 4 : 4 * this.cfg.advanceBars;
    if (this.startBeat === null) this.startBeat = Math.floor(beats / unit) * unit - this.progIndex * unit;
    const idx = Math.max(0, Math.floor((beats - this.startBeat) / unit));
    if (idx !== this.progIndex) { this.progIndex = idx; this.touch(); }
  }

  // ───────────── the mapping ─────────────
  /** Map one key press to the note(s) that will sound. Pure with respect to the audio; may advance a progression. */
  map(note: number, _velocity = 100): MapResult {
    const ctx = this.getContext();
    const c = this.cfg;
    const pass = (reason: string, silent = false): MapResult => {
      this.assist = false; this.lastReason = reason;
      return { pitches: silent ? [] : [note], label: silent ? "Silent" : noteLabel(note), chord: null, assist: false, reason };
    };
    const done = (pitches: number[], label: string, chord: Chord | null): MapResult => {
      const ps = [...new Set(pitches.map(clampNote))].sort((a, b) => a - b);
      this.assist = true; this.lastReason = "";
      const ch = chord ?? (ps.length > 1 ? identifyChord(ps) : null);
      this.lastOut = { label, pitches: ps, chord: ch ? chordName(ch) : null };
      if (!this.quiet) this.touch();
      return { pitches: ps, label, chord: ch, assist: true, reason: "" };
    };
    if (c.mode === "traditional") return done([note], noteLabel(note), null);

    const needsKey = c.mode !== "one-finger" || c.chordBank !== "by-key";
    const key = ctx.key;
    if (needsKey && (!key || ctx.mode === "free")) {
      const why = ctx.mode === "free" ? "Free performance: assistance is off" : ctx.warnings[0] ?? "No musical key is known: assistance is off";
      return pass(why, c.fallback === "silent");
    }
    const k = key as MusicalKey;
    switch (c.mode) {
      case "scale-lock": {
        if (inScale(note, k)) return done([note], noteLabel(note), null);
        if (c.snap === "block") return pass("That note is out of key", true);
        const n = snapToScale(note, k, c.snap);
        return done([n], `${noteLabel(n)} (moved from ${noteLabel(note)})`, null);
      }
      case "easy-play":
      case "pentatonic": {
        const scale = c.mode === "easy-play" ? "full" : "pentatonic";
        const tonic = nearestPitch(k.root, c.easyBase);
        const place = (n: number) => scaleStep(tonic, whiteIndex(n) - whiteIndex(c.anchor), k, scale);
        if (!isBlack(note)) { const n = place(note); return done([n], `${noteLabel(n)} · degree ${degreeOf(n, k, scale)}`, null); }
        if (c.blackKeys === "silent") return pass("Black key: silent in this mode", true);
        const lowerWhite = note - 1, n = place(lowerWhite);
        if (c.blackKeys === "octave") return done([n + 12], `${noteLabel(n + 12)} (octave up)`, null);
        const chord = { root: pc(n), quality: scale === "full" ? diatonicChord(k, degreeIndex(n, k), false).quality : "maj" } as Chord;
        return done(this.voice(chord), `${chordName(chord)}`, chord);
      }
      case "root": {
        const pcn = pc(note), root = nearestPitch(k.root, 36 + 12 * clampOct(Math.floor(note / 12) - Math.floor(c.anchor / 12), -1, 1));
        const lo = Math.max(24, Math.min(60, root));
        const out = pcn === 7 ? lo + 7 : pcn === 11 ? lo + 12 : lo;
        return done([out], `${noteLabel(out)} · ${pcn === 7 ? "fifth" : pcn === 11 ? "octave" : "root"}`, null);
      }
      case "chord-tone": {
        const chord = this.currentChord() ?? { root: k.root, quality: k.mode === "minor" ? "min" : "maj" } as Chord;
        const set = new Set(chordPitchClasses(chord));
        let n = note;
        for (let d = 0; d <= 6 && !set.has(pc(n)); d++) { if (set.has(pc(note - d))) n = note - d; else if (set.has(pc(note + d))) n = note + d; }
        return done([n], `${noteLabel(n)} · ${chordName(chord)} tone`, null);
      }
      case "one-finger": return this.oneFinger(note, k ?? null, done, pass);
      case "progression": {
        const chord = this.currentChord();
        if (!chord) return pass("Choose a chord progression first", c.fallback === "silent");
        const notes = this.voice(chord);
        const r = done(notes, `${chordName(chord)} · ${notes.map((n) => noteLabel(n)).join(" ")}`, chord);
        if (c.advance === "press") this.progIndex++;
        return r;
      }
    }
    return done([note], noteLabel(note), null);
  }

  private oneFinger(note: number, k: MusicalKey | null, done: (p: number[], l: string, c: Chord | null) => MapResult, pass: (r: string, s?: boolean) => MapResult): MapResult {
    const c = this.cfg;
    let chord: Chord | null = null;
    if (c.chordBank === "by-key") chord = { root: pc(note), quality: c.quality };
    else if (k) {
      const black = isBlack(note);
      const white = WHITE_INDEX[pc(black ? note - 1 : note)]!;
      const bank = c.chordBank === "simple" ? simpleBank(k) : [0, 1, 2, 3, 4, 5, 6].map((d) => diatonicChord(k, d, c.sevenths));
      const base = bank[white]!;
      if (!black) chord = base;
      else if (c.blackChord === "silent") return pass("Black key: no chord assigned", true);
      else chord = c.blackChord === "seventh" ? { root: base.root, quality: base.quality === "maj" ? "7" : base.quality === "min" ? "min7" : base.quality === "dim" ? "m7b5" : "7" } : { root: base.root, quality: "sus4" };
    }
    if (!chord) return pass("No musical key is known: chords cannot follow the track", c.fallback === "silent");
    const notes = this.voice(chord);
    return done(notes, `${chordName(chord)} · ${notes.map((n) => noteLabel(n)).join(" ")}`, chord);
  }

  private voice(chord: Chord): number[] {
    const c = this.cfg;
    const notes = voiceChord(chord, { voicing: c.voicing, bass: c.bass, previous: c.voiceLeading ? this.prev : null, centre: c.centre, low: Math.min(c.low, c.centre - 6), high: Math.max(c.high, c.centre + 6) });
    this.prev = notes.filter((n) => n >= c.low - 12);
    return notes;
  }
  /** Forget the previous chord (voice leading starts afresh), e.g. after Panic. */
  resetVoicing(): void { this.prev = null; }

  // ───────────── state for the screen ─────────────
  state(): SmartState {
    const ctx = this.getContext();
    const list = this.chords(ctx.key);
    const names = list.map((x) => chordName(x));
    const p = this.allProgressions().find((x) => x.id === this.cfg.progressionId);
    const i = list.length ? ((this.progIndex % list.length) + list.length) % list.length : 0;
    const needs = PLAY_MODES.find((m) => m.id === this.cfg.mode)?.needsKey && !(this.cfg.mode === "one-finger" && this.cfg.chordBank === "by-key");
    const noKey = !!needs && !ctx.key;
    return {
      config: this.cfg, context: ctx, assistActive: !noKey && this.assist, reason: noKey ? (ctx.warnings[0] ?? "No musical key is known: assistance is off") : this.lastReason,
      last: this.lastOut, progressions: this.allProgressions().map((x) => ({ id: x.id, name: x.name, style: x.style })),
      progression: p && list.length ? { name: p.name, chords: names, index: i, current: names[i]!, upcoming: names[(i + 1) % names.length]!, paused: this.paused } : null,
      preview: this.previewKeys(),
    };
  }

  /** What each of the 25-ish keys would do (short labels), without playing or advancing anything. */
  private previewKeys(): Record<number, string> {
    const out: Record<number, string> = {};
    const saved = { prev: this.prev, last: this.lastOut, idx: this.progIndex, assist: this.assist, reason: this.lastReason };
    const ctx = this.getContext();
    if (this.cfg.mode === "traditional" || (!ctx.key && this.cfg.mode !== "one-finger")) return out;
    this.quiet = true;
    try {
      for (let n = this.cfg.anchor; n < this.cfg.anchor + 25; n++) { const r = this.map(n); out[n] = r.pitches.length ? (r.chord ? chordName(r.chord) : noteLabel(r.pitches[0]!).replace(/\d+$/, "")) : "–"; if (this.cfg.mode === "progression") break; }
    } finally { this.quiet = false; this.prev = saved.prev; this.lastOut = saved.last; this.progIndex = saved.idx; this.assist = saved.assist; this.lastReason = saved.reason; }
    return out;
  }

  private touch(): void { if (this.quiet) return; this.emit("change", this.state()); }
  private save(): void { try { this.store?.set(JSON.stringify({ version: 1, config: this.cfg })); } catch { /* storage is optional */ } }
  private load(): void {
    try { const raw = this.store?.get(); if (raw) this.cfg = sanitiseConfig(JSON.parse(raw).config); } catch { this.cfg = { ...DEFAULT_SMART }; }
  }
}

function nearestPitch(p: number, near: number): number {
  const up = pitchAtOrAbove(p, near - 6);
  return up;
}
const clampOct = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
function degreeIndex(n: number, k: MusicalKey): number { const iv = [0, 2, 3, 5, 7, 8, 10]; const rel = pc(n - k.root); return k.mode === "minor" ? Math.max(0, iv.indexOf(rel)) : Math.max(0, [0, 2, 4, 5, 7, 9, 11].indexOf(rel)); }
function degreeOf(n: number, k: MusicalKey, scale: "full" | "pentatonic"): number {
  const set = scale === "full" ? (k.mode === "major" ? [0, 2, 4, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 8, 10]) : k.mode === "major" ? [0, 2, 4, 7, 9] : [0, 3, 5, 7, 10];
  return Math.max(0, set.indexOf(pc(n - k.root))) + 1;
}

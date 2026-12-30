/**
 * Music theory for Performance Keys: keys, scales, chords, voicings, voice leading and progressions. Pure and
 * deterministic — no audio, no app state — so every rule here is unit-tested in isolation.
 */
import { camelotKey } from "../../analysis/discovery";

export type Mode = "major" | "minor";
export interface MusicalKey { root: number; mode: Mode }

export const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;
const FLAT_NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"] as const;
/** Keys that are conventionally spelled with flats (major: F Bb Eb Ab Db Gb, minor: D G C F Bb Eb). */
const FLAT_MAJOR = new Set([5, 10, 3, 8, 1, 6]);
const FLAT_MINOR = new Set([2, 7, 0, 5, 10, 3]);

export const pc = (n: number): number => ((Math.round(n) % 12) + 12) % 12;

// Camelot wheel: number 1..12 → pitch class of the tonic.
const CAMELOT_MINOR = [8, 3, 10, 5, 0, 7, 2, 9, 4, 11, 6, 1]; // 1A..12A
const CAMELOT_MAJOR = [11, 6, 1, 8, 3, 10, 5, 0, 7, 2, 9, 4]; // 1B..12B

export function keyName(k: MusicalKey): string {
  const flats = k.mode === "major" ? FLAT_MAJOR.has(k.root) : FLAT_MINOR.has(k.root);
  return `${(flats ? FLAT_NAMES : NOTE_NAMES)[k.root]} ${k.mode}`;
}
export function noteLabel(n: number, flats = false): string { return `${(flats ? FLAT_NAMES : NOTE_NAMES)[pc(n)]}${Math.floor(n / 12) - 1}`; }
export function pcLabel(p: number, flats = false): string { return (flats ? FLAT_NAMES : NOTE_NAMES)[pc(p)]!; }

export function toCamelot(k: MusicalKey): string {
  const table = k.mode === "minor" ? CAMELOT_MINOR : CAMELOT_MAJOR;
  return `${table.indexOf(k.root) + 1}${k.mode === "minor" ? "A" : "B"}`;
}

/** Parse "8A", "Am", "A minor", "C", "F#m" … . Returns null for anything that is not a recognisable key (never guesses). */
export function parseKey(text: string | null | undefined): MusicalKey | null {
  const c = camelotKey(text ?? null);
  if (!c) return null;
  const n = parseInt(c, 10);
  if (!(n >= 1 && n <= 12)) return null;
  return c.endsWith("A") ? { root: CAMELOT_MINOR[n - 1]!, mode: "minor" } : { root: CAMELOT_MAJOR[n - 1]!, mode: "major" };
}

export function transposeKey(k: MusicalKey, semitones: number): MusicalKey { return { root: pc(k.root + semitones), mode: k.mode }; }

/** Camelot-compatible neighbours: same key, ±1 on the wheel, and the relative major/minor. */
export function compatibleKeys(k: MusicalKey): MusicalKey[] {
  const c = toCamelot(k); const n = parseInt(c, 10); const letter = c.slice(-1);
  const wrap = (x: number) => ((x - 1 + 12) % 12) + 1;
  const wanted = [`${n}${letter}`, `${wrap(n + 1)}${letter}`, `${wrap(n - 1)}${letter}`, `${n}${letter === "A" ? "B" : "A"}`];
  return wanted.map((w) => parseKey(w)!).filter(Boolean);
}

// ───────────────────────────── scales ─────────────────────────────

export type ScaleId = "major" | "minor" | "pentatonic" | "blues";
export const SCALES: Record<ScaleId, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  pentatonic: [0, 2, 4, 7, 9],
  blues: [0, 3, 5, 6, 7, 10],
};
/** The scale a key is played in. Pentatonic is the major or minor pentatonic that matches the key's mode. */
export function scaleIntervals(mode: Mode, scale: "full" | "pentatonic"): number[] {
  if (scale === "full") return mode === "major" ? SCALES.major : SCALES.minor;
  return mode === "major" ? [0, 2, 4, 7, 9] : [0, 3, 5, 7, 10];
}
export function scalePitchClasses(k: MusicalKey, scale: "full" | "pentatonic" = "full"): Set<number> {
  return new Set(scaleIntervals(k.mode, scale).map((i) => pc(k.root + i)));
}
export function inScale(note: number, k: MusicalKey, scale: "full" | "pentatonic" = "full"): boolean { return scalePitchClasses(k, scale).has(pc(note)); }

export type SnapMode = "nearest" | "down" | "up";
/** Move a note onto the scale. Ties in "nearest" go down (a lower, safer note). Returns the note unchanged when already in key. */
export function snapToScale(note: number, k: MusicalKey, how: SnapMode = "nearest", scale: "full" | "pentatonic" = "full"): number {
  const set = scalePitchClasses(k, scale);
  if (set.has(pc(note))) return note;
  for (let d = 1; d <= 6; d++) {
    const dn = set.has(pc(note - d)), up = set.has(pc(note + d));
    if (how === "down" && dn) return note - d;
    if (how === "up" && up) return note + d;
    if (how === "nearest" && (dn || up)) return dn ? note - d : note + d;
  }
  return note;
}

/** The note `steps` scale degrees above (or below) `from` (which is first snapped onto the scale). */
export function scaleStep(from: number, steps: number, k: MusicalKey, scale: "full" | "pentatonic" = "full"): number {
  const iv = scaleIntervals(k.mode, scale).map((i) => pc(k.root + i)).sort((a, b) => a - b);
  let n = snapToScale(from, k, "down", scale);
  const dir = steps >= 0 ? 1 : -1;
  for (let s = Math.abs(steps); s > 0; s--) { n += dir; while (!iv.includes(pc(n))) n += dir; }
  return n;
}

/** Lowest note at or above `floor` that has the given pitch class. */
export function pitchAtOrAbove(p: number, floor: number): number { let n = floor + ((pc(p) - pc(floor) + 12) % 12); if (n < floor) n += 12; return n; }

// ───────────────────────────── chords ─────────────────────────────

export type ChordQuality = "maj" | "min" | "dim" | "aug" | "sus2" | "sus4" | "7" | "maj7" | "min7" | "m7b5" | "dim7" | "6" | "min6" | "add9" | "9" | "min9" | "maj9" | "5";
export const CHORD_INTERVALS: Record<ChordQuality, number[]> = {
  maj: [0, 4, 7], min: [0, 3, 7], dim: [0, 3, 6], aug: [0, 4, 8], sus2: [0, 2, 7], sus4: [0, 5, 7],
  "7": [0, 4, 7, 10], maj7: [0, 4, 7, 11], min7: [0, 3, 7, 10], m7b5: [0, 3, 6, 10], dim7: [0, 3, 6, 9],
  "6": [0, 4, 7, 9], min6: [0, 3, 7, 9], add9: [0, 4, 7, 14], "9": [0, 4, 7, 10, 14], min9: [0, 3, 7, 10, 14], maj9: [0, 4, 7, 11, 14], "5": [0, 7, 12],
};
export const CHORD_SUFFIX: Record<ChordQuality, string> = {
  maj: "", min: "m", dim: "dim", aug: "aug", sus2: "sus2", sus4: "sus4", "7": "7", maj7: "maj7", min7: "m7", m7b5: "m7♭5", dim7: "dim7", "6": "6", min6: "m6", add9: "add9", "9": "9", min9: "m9", maj9: "maj9", "5": "5",
};
export const CHORD_QUALITIES = Object.keys(CHORD_INTERVALS) as ChordQuality[];

export interface Chord { root: number; quality: ChordQuality }
export function chordName(c: Chord, flats = false): string { return `${pcLabel(c.root, flats)}${CHORD_SUFFIX[c.quality]}`; }
/** Chord tones as pitch classes in stack order (root first). */
export function chordPitchClasses(c: Chord): number[] { return CHORD_INTERVALS[c.quality].map((i) => pc(c.root + i)); }
/** Root-position MIDI notes with the root at or above `floor`. */
export function chordNotes(c: Chord, floor: number): number[] { const r = pitchAtOrAbove(c.root, floor); return CHORD_INTERVALS[c.quality].map((i) => r + i); }

/** Diatonic triad (or seventh chord) on scale degree 0..6 of the key. */
export function diatonicChord(k: MusicalKey, degree: number, sevenths = false): Chord {
  const scale = scaleIntervals(k.mode, "full");
  const at = (d: number) => k.root + scale[((d % 7) + 7) % 7]! + 12 * Math.floor(d / 7);
  const third = at(degree + 2) - at(degree), fifth = at(degree + 4) - at(degree), seventh = at(degree + 6) - at(degree);
  const root = pc(at(degree));
  let quality: ChordQuality;
  if (!sevenths) quality = third === 4 ? (fifth === 8 ? "aug" : "maj") : fifth === 6 ? "dim" : "min";
  else if (third === 4) quality = fifth === 8 ? "aug" : seventh === 11 ? "maj7" : "7";
  else quality = fifth === 6 ? (seventh === 9 ? "dim7" : "m7b5") : "min7";
  return { root, quality };
}
export function diatonicChords(k: MusicalKey, sevenths = false): Chord[] { return [0, 1, 2, 3, 4, 5, 6].map((d) => diatonicChord(k, d, sevenths)); }

const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII"];
export function romanNumeral(k: MusicalKey, c: Chord): string {
  const degs = diatonicChords(k);
  const i = degs.findIndex((d) => d.root === c.root);
  if (i < 0) return "?";
  const minorish = c.quality === "min" || c.quality === "dim" || c.quality === "min7" || c.quality === "m7b5";
  return (minorish ? ROMAN[i]!.toLowerCase() : ROMAN[i]!) + (c.quality === "dim" ? "°" : "");
}

/** The three "simple bank" chords most songs in the key use: I, IV, V and the relative vi/III, plus ii/VII where they help. */
export function simpleBank(k: MusicalKey): Chord[] {
  const d = diatonicChords(k);
  return k.mode === "minor" ? [d[0]!, d[3]!, d[4]!, d[5]!, d[6]!, d[2]!, d[1]!] : [d[0]!, d[3]!, d[4]!, d[5]!, d[1]!, d[2]!, d[6]!];
}

// ───────────────────────────── voicing and voice leading ─────────────────────────────

export type Voicing = "close" | "open" | "spread" | "bass";
export interface VoicingOptions { voicing: Voicing; /** Add the root one octave below the chord. */ bass: boolean; /** Previous chord's notes, for voice leading. null = none. */ previous: number[] | null; /** Centre of the chord range (MIDI). */ centre: number; low: number; high: number }

/** All inversions of a chord's pitch classes, each placed near `centre`. */
function candidates(c: Chord, centre: number, low: number, high: number): number[][] {
  const base = chordNotes(c, 0);
  const out: number[][] = [];
  const n = base.length;
  for (let inv = 0; inv < n; inv++) {
    let notes = base.map((x, i) => (i < inv ? x + 12 : x)).sort((a, b) => a - b);
    // Shift the whole shape by octaves so its middle sits near the centre.
    const mid = (notes[0]! + notes[notes.length - 1]!) / 2;
    const shift = Math.round((centre - mid) / 12) * 12;
    notes = notes.map((x) => x + shift);
    out.push(notes);
  }
  const inRange = out.filter((ns) => ns[0]! >= low && ns[ns.length - 1]! <= high);
  return inRange.length ? inRange : out;
}

/** Total movement between two chords when each voice goes to its nearest partner (voices matched by sorted order). */
export function movement(a: number[], b: number[]): number {
  const x = [...a].sort((p, q) => p - q), y = [...b].sort((p, q) => p - q);
  const n = Math.min(x.length, y.length);
  let sum = 0;
  for (let i = 0; i < n; i++) sum += Math.abs(x[i]! - y[i]!);
  return sum + Math.abs(x.length - y.length) * 3;
}

/**
 * Voice a chord: pick the inversion that moves least from the previous chord (or the root position when there is none),
 * then apply the voicing shape. The result is always within [low, high] except for the optional bass note.
 */
export function voiceChord(c: Chord, o: VoicingOptions): number[] {
  const cands = candidates(c, o.centre, o.low, o.high);
  let best = cands[0]!;
  if (o.previous && o.previous.length) {
    let bestCost = Infinity;
    for (const cand of cands) { const cost = movement(o.previous, cand); if (cost < bestCost) { bestCost = cost; best = cand; } }
  } else best = cands.find((ns) => pc(ns[0]!) === c.root) ?? cands[0]!;
  let notes = [...best];
  if (o.voicing === "open" && notes.length >= 3) { const i = notes.length - 2; notes[i] = notes[i]! - 12; notes.sort((a, b) => a - b); }
  if (o.voicing === "spread" && notes.length >= 3) { const top = notes.pop()!; notes.unshift(notes.shift()! - 12); notes.push(top); notes.sort((a, b) => a - b); }
  if (o.voicing === "bass") notes = [...notes];
  if (o.bass || o.voicing === "bass") {
    let b = pitchAtOrAbove(c.root, Math.max(0, notes[0]! - 12));
    while (b >= notes[0]!) b -= 12;
    if (b >= 0) notes.unshift(b);
  }
  return [...new Set(notes.map((n) => Math.max(0, Math.min(127, n))))].sort((a, b) => a - b);
}

/** Name the chord a set of notes forms, or null if it is not a chord this app knows (used to label what is being played). */
export function identifyChord(notes: number[]): Chord | null {
  if (notes.length < 2) return null;
  const set = new Set(notes.map(pc));
  const bass = pc(Math.min(...notes));
  const order = [...CHORD_QUALITIES].sort((a, b) => CHORD_INTERVALS[b].length - CHORD_INTERVALS[a].length);
  let found: Chord | null = null;
  for (const root of [bass, ...Array.from(set)]) {
    for (const q of order) {
      const want = new Set(CHORD_INTERVALS[q].map((i) => pc(root + i)));
      if (want.size === set.size && [...want].every((p) => set.has(p))) { found = { root, quality: q }; break; }
    }
    if (found) break;
  }
  return found;
}

// ───────────────────────────── progressions ─────────────────────────────

export type ProgressionStyle = "pop" | "dance" | "house" | "ambient" | "cinematic" | "custom";
export interface ProgressionStep { /** Scale degree 0..6. */ degree: number; sevenths?: boolean; /** Override the diatonic quality. */ quality?: ChordQuality; /** Semitone offset for borrowed chords (e.g. ♭VII). */ rootOffset?: number }
export interface Progression { id: string; name: string; style: ProgressionStyle; mode: Mode | "both"; steps: ProgressionStep[]; note?: string }
const s = (degree: number, extra: Partial<ProgressionStep> = {}): ProgressionStep => ({ degree, ...extra });
export const FACTORY_PROGRESSIONS: Progression[] = [
  { id: "pop-1564", name: "Pop: I–V–vi–IV", style: "pop", mode: "major", steps: [s(0), s(4), s(5), s(3)] },
  { id: "pop-6415", name: "Pop: vi–IV–I–V", style: "pop", mode: "major", steps: [s(5), s(3), s(0), s(4)] },
  { id: "pop-1645", name: "50s: I–vi–IV–V", style: "pop", mode: "major", steps: [s(0), s(5), s(3), s(4)] },
  { id: "pop-minor", name: "Pop minor: i–♭VI–♭III–♭VII", style: "pop", mode: "minor", steps: [s(0), s(5), s(2), s(6)] },
  { id: "dance-minor", name: "Dance minor: i–♭VII–♭VI–♭VII", style: "dance", mode: "minor", steps: [s(0), s(6), s(5), s(6)] },
  { id: "dance-major", name: "Dance major: I–V–vi–iii", style: "dance", mode: "major", steps: [s(0), s(4), s(5), s(2)] },
  { id: "dance-anthem", name: "Anthem: vi–V–IV–V", style: "dance", mode: "major", steps: [s(5), s(4), s(3), s(4)] },
  { id: "house-minor7", name: "House: im7–♭VII–♭VImaj7–♭VII", style: "house", mode: "minor", steps: [s(0, { sevenths: true }), s(6), s(5, { sevenths: true }), s(6)] },
  { id: "house-piano", name: "House piano: ii7–V7–Imaj7", style: "house", mode: "major", steps: [s(1, { sevenths: true }), s(4, { sevenths: true }), s(0, { sevenths: true }), s(0, { sevenths: true })] },
  { id: "house-deep", name: "Deep house: im7–ivm7", style: "house", mode: "minor", steps: [s(0, { sevenths: true }), s(0, { sevenths: true }), s(3, { sevenths: true }), s(3, { sevenths: true })] },
  { id: "ambient-sus", name: "Ambient: Isus2–IVsus2–vi–Vsus4", style: "ambient", mode: "major", steps: [s(0, { quality: "sus2" }), s(3, { quality: "sus2" }), s(5, { quality: "min7" }), s(4, { quality: "sus4" })] },
  { id: "ambient-minor", name: "Ambient minor: i–♭III–♭VII–iv", style: "ambient", mode: "minor", steps: [s(0, { quality: "min7" }), s(2, { quality: "maj7" }), s(6), s(3, { quality: "min7" })] },
  { id: "cinematic-rise", name: "Cinematic: i–♭VI–♭III–♭VII", style: "cinematic", mode: "minor", steps: [s(0), s(5), s(2), s(6)] },
  { id: "cinematic-hero", name: "Cinematic: I–♭VII–IV–I", style: "cinematic", mode: "major", steps: [s(0), s(6, { rootOffset: -1, quality: "maj" }), s(3), s(0)] },
];

export function resolveProgression(p: Progression, k: MusicalKey): Chord[] {
  return p.steps.map((st) => {
    const base = diatonicChord(k, st.degree, st.sevenths);
    const root = st.rootOffset ? pc(k.root + scaleIntervals(k.mode, "full")[st.degree]! + st.rootOffset) : base.root;
    return { root, quality: st.quality ?? base.quality };
  });
}
export function progressionsFor(mode: Mode | null): Progression[] { return FACTORY_PROGRESSIONS.filter((p) => mode === null || p.mode === "both" || p.mode === mode); }

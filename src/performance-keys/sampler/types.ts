/** Sampler data model (WP5). Samples are immutable PCM; everything that changes how one plays lives in a pad or setup. */
export type SampleSource = "factory" | "imported" | "captured";
/**
 * What a captured sample is: a copy of a source region (pre-fader, unprocessed deck or stem audio) or a recording of
 * actual output (what was heard, with the effects in the tap). Provenance travels with the audio.
 */
export interface SampleInfo {
  captureKind: "source" | "output" | "file";
  /** Stems included when captured from a deck ("vocals" | "drums" | "bass" | "instruments"); absent = full mix. */
  stems?: string[];
  /** Musical key of the source track as the library reports it (e.g. "8A"). */
  key?: string | null;
  /** Beats the region spans and where it starts (seconds into the source track). */
  beats?: number | null; startSec?: number | null;
  /** Detected or user-set root note and the detector's confidence (0..1). */
  root?: { note: number; cents: number; confidence: number; manual: boolean } | null;
  /** The source track's library reference. */
  srcRef?: string | null;
  /** A recording tap description (WP11). */
  tap?: string | null;
}
export interface SampleData { id: string; name: string; rate: number; channels: Float32Array[]; source: SampleSource; origin?: string; bpm?: number | null; info?: SampleInfo }
export interface SampleMeta { id: string; name: string; source: SampleSource; origin?: string; bpm?: number | null; rate: number; frames: number; seconds: number; favourite: boolean; info?: SampleInfo }

export interface PadDef {
  /** The incoming MIDI note that plays this pad. */
  note: number;
  sampleId: string;
  /** Linear gain 0..2. */
  gain: number;
  /** Pitch in semitones (can be fractional). */
  semis: number;
  /** Seconds. */
  attack: number;
  release: number;
  loop: boolean;
  reverse: boolean;
  /** Start and end of the part that plays, 0..1 of the sample. */
  trim: [number, number];
  /** Pads in the same choke group cut each other off (closed/open hi-hat). */
  choke: number | null;
  /** Hold-to-play: sounds while the key is down, then releases. Otherwise it plays out (one-shot). */
  hold: boolean;
  /** Most simultaneous voices of this pad. */
  poly: number;
  /** Velocity-sensitive level. */
  velocity: boolean;
  label?: string;
}
export type SamplerKind = "kit" | "pitch" | "slicer";
/** A multisample layer of a Pitch Play set: which sample, which key and velocity range it covers, and the note it sounds at its original pitch. */
export interface SampleLayer { sampleId: string; root: number; lo: number; hi: number; velLo: number; velHi: number; gain: number }
export const MAX_LAYERS = 64;
/**
 * How pitch and tempo are applied. classic: resampling (pitch and speed move together, instant, no preparation).
 * independent: pitch and tempo are separate, using prepared time-stretched variants (a few notes may play classic while
 * their variant is still being prepared).
 */
export interface RemixSettings {
  mode: "classic" | "independent";
  /** The sample's own tempo (beats per minute); null = unknown, so no tempo change is applied. */
  sampleBpm: number | null;
  /** Tempo to play at: a number, or "deck" to follow the master deck. */
  targetBpm: number | "deck" | null;
  /** Extra stretch factor on top of the tempo (1 = none). */
  stretch: number;
  /** Fine tuning in cents, added to the pitch. */
  fineCents: number;
  /** Keep vocal formants where they are while the pitch moves (monophonic voices). */
  formant: boolean;
  quality: "fast" | "balanced" | "high";
  /** "prepared": time-stretched copies made in the background (the original engine). "live": streaming stretch inside the audio thread, no waiting and tempo/pitch follow instantly. Live falls back to prepared if the audio worklet is not available. */
  engine?: "prepared" | "live";
}
export const DEFAULT_REMIX: RemixSettings = { mode: "classic", sampleBpm: null, targetBpm: null, stretch: 1, fineCents: 0, formant: false, quality: "balanced" };
export interface SamplerSetup {
  id: string; name: string; kind: SamplerKind; factory: boolean; description: string;
  /** kit: one pad per note. */
  pads: PadDef[];
  /** kit: notes outside the pad range wrap round (so an octave shift still plays the kit). */
  fold: boolean;
  /** pitch / slicer: the sample to play. */
  sampleId: string | null;
  /** pitch: the note that plays the sample at its original pitch. */
  rootNote: number;
  mono: boolean;
  /** slicer: slice start points as 0..1 fractions, ascending; slice i runs to the next point (the last to the end). */
  slices: number[];
  /** slicer: reorder — key i plays slice order[i] (absent = in order). */
  order?: number[];
  /** slicer: the note that plays the first slice. */
  firstNote: number;
  /** pitch / slicer shared settings. */
  gain: number; attack: number; release: number; loop: boolean; reverse: boolean; hold: boolean; poly: number;
  /** slicer: random pitch variation in semitones (±). */
  pitchVar: number;
  /** slicer: play every second slice backwards. */
  altReverse: boolean;
  trim: [number, number];
  /** WP10: independent pitch and tempo. Absent = classic resampling. */
  remix?: RemixSettings;
  /** WP14: multisample layers (Pitch Play only). When present they replace the single sample: each note plays the layer whose key and velocity range holds it. */
  layers?: SampleLayer[];
}
export const DEFAULT_PAD: Omit<PadDef, "note" | "sampleId"> = { gain: 1, semis: 0, attack: 0.002, release: 0.05, loop: false, reverse: false, trim: [0, 1], choke: null, hold: false, poly: 4, velocity: true };
export const emptySetup = (id: string, name: string, kind: SamplerKind): SamplerSetup => ({
  id, name, kind, factory: false, description: "", pads: [], fold: true, sampleId: null, rootNote: 60, mono: false, slices: [0], firstNote: 48,
  gain: 1, attack: 0.003, release: 0.08, loop: false, reverse: false, hold: false, poly: 8, pitchVar: 0, altReverse: false, trim: [0, 1],
});

/** Sampler data model (WP5). Samples are immutable PCM; everything that changes how one plays lives in a pad or setup. */
export type SampleSource = "factory" | "imported" | "captured";
export interface SampleData { id: string; name: string; rate: number; channels: Float32Array[]; source: SampleSource; origin?: string; bpm?: number | null }
export interface SampleMeta { id: string; name: string; source: SampleSource; origin?: string; bpm?: number | null; rate: number; frames: number; seconds: number; favourite: boolean }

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
}
export const DEFAULT_PAD: Omit<PadDef, "note" | "sampleId"> = { gain: 1, semis: 0, attack: 0.002, release: 0.05, loop: false, reverse: false, trim: [0, 1], choke: null, hold: false, poly: 4, velocity: true };
export const emptySetup = (id: string, name: string, kind: SamplerKind): SamplerSetup => ({
  id, name, kind, factory: false, description: "", pads: [], fold: true, sampleId: null, rootNote: 60, mono: false, slices: [0], firstNote: 48,
  gain: 1, attack: 0.003, release: 0.08, loop: false, reverse: false, hold: false, poly: 8, pitchVar: 0, altReverse: false, trim: [0, 1],
});

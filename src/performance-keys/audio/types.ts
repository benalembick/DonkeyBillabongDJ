import type { ModMatrix } from "./mod";
/** Performance Keys instrument model (schema "dbdj.pk-preset" v1). Procedural synthesis only — no bundled samples, so no licensing exposure. */
export const PRESET_FORMAT = "dbdj.pk-preset";
export const PRESET_SCHEMA = 1;

export type Wave = OscillatorType | "noise";
export type InstrumentCategory = "piano" | "keys" | "organ" | "lead" | "pluck" | "bass" | "pad" | "strings" | "brass" | "percussion" | "fx" | "toolkit";

export interface LayerDef {
  id: string;
  name: string;
  enabled: boolean;
  wave: Wave;
  /** Second oscillator: waveform, frequency ratio to the first, detune (cents) and level 0..1. */
  wave2: Wave | "none";
  ratio2: number;
  detune2: number;
  mix2: number;
  /** Sine one octave below the note, level 0..1. */
  sub: number;
  octave: number;
  transpose: number;
  /** 0..1 layer level and −1..1 pan. */
  gain: number;
  pan: number;
  velMin: number;
  velMax: number;
  /** Incoming key range (MIDI notes) this layer answers; the full range by default. */
  keyLow: number;
  keyHigh: number;
  env: { a: number; d: number; s: number; r: number };
  filter: { type: BiquadFilterType; cutoff: number; q: number; /** Filter envelope depth in octaves (can be 0). */ envOct: number; keyTrack: number; velToCutoff: number };
  /** Percussive layers: ignore the note's pitch and play this frequency. */
  fixedHz?: number;
  /** Pitch drop at the start (kicks, toms): semitones over `time` seconds. */
  drop?: { semitones: number; time: number };
}

export interface InstrumentPreset {
  format: typeof PRESET_FORMAT;
  schema: number;
  id: string;
  name: string;
  category: InstrumentCategory;
  description: string;
  factory: boolean;
  favourite: boolean;
  layers: LayerDef[];
  /** Notes (not layer voices) that may sound at once; further notes steal the quietest-oldest. */
  maxVoices: number;
  /** Overall preset level 0..1. */
  gain: number;
  velocityCurve: "linear" | "soft" | "hard";
  /** Monophonic with glide (seconds) when > 0 and `mono`. */
  mono: boolean;
  glide: number;
  /** Effect sends 0..1 as designed (the Reverb/Delay knobs scale these; centre = as designed). */
  fx: { reverb: number; delay: number; chorus: number };
  /** Optional modulation matrix and LFOs (WP17C). Absent = no modulation. */
  mod?: ModMatrix;
}

export interface PerformanceSoundStatus {
  state: "idle" | "preparing" | "ready" | "fault" | "unavailable";
  message: string;
  presetId: string;
  /** The sampler setup being played instead of a synth instrument, or null. */
  sourceId: string | null;
  sampleVoices: number;
  voices: number;
  layerVoices: number;
  droppedNotes: number;
  stolen: number;
  faults: number;
  muted: boolean;
  pan: number;
  routing: "master" | "cue" | "both";
  cueAvailable: boolean | null;
  level: number;
  clipped: boolean;
  sampleRate: number;
  baseLatencyMs: number | null;
  outputLatencyMs: number | null;
  noteOnP50: number;
  noteOnP95: number;
  noteOnMax: number;
}

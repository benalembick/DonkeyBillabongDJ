/**
 * VDJ Studio — the audio half of the visual input contract (V1.1). Pure data and validation: no DOM, Node,
 * Electron or Web Audio types, so the operator preview, a future audience renderer and the tests share it.
 *
 * Every value that can be missing says so (`quality`), and a missing value is `null`, never a guess:
 *   measured    read from the live signal this frame (levels, bands, spectrum)
 *   analysed    from the track's stored analysis / beat grid (BPM, grid-derived phase, track energy)
 *   estimated   inferred live (onset-derived pulse when there is no usable grid)
 *   simulated   produced by the demonstration signal — never presented as live music
 *   unavailable not known; the value is null
 */
import { CALIBRATION_STATUSES, type CalibrationFrame } from "../audio/sensitivity";
export type { CalibrationFrame } from "../audio/sensitivity";
export const VISUAL_AUDIO_VERSION = 1;
/** Fixed spectrum resolution. Small and constant so the payload is bounded (64 bytes). */
export const SPECTRUM_BINS = 64;
/** Hard ceiling for a serialised frame; anything larger is rejected at the receiving boundary. */
export const MAX_AUDIO_FRAME_BYTES = 2048;

export type ValueQuality = "measured" | "analysed" | "estimated" | "simulated" | "unavailable";
export type VisualAudioSource = "master" | "deckA" | "deckB" | "demo";
export const VISUAL_AUDIO_SOURCES: readonly VisualAudioSource[] = ["master", "deckA", "deckB", "demo"];
export const SOURCE_LABELS: Record<VisualAudioSource, string> = { master: "Master mix", deckA: "Deck A", deckB: "Deck B", demo: "Demonstration signal" };
export type PlaybackKind = "playing" | "paused" | "stopped" | "unknown";

export interface Quantity {
  /** null when unavailable. */
  v: number | null;
  q: ValueQuality;
}

export interface VisualAudioFrame {
  version: typeof VISUAL_AUDIO_VERSION;
  /** Increments for each frame produced by one adapter session. */
  seq: number;
  /** Monotonic milliseconds (performance.now clock of the producer). Never wall-clock. */
  t: number;
  source: VisualAudioSource;
  /** false for the demonstration signal. The UI must label a non-live frame. */
  live: boolean;
  playback: PlaybackKind;
  /** Why live analysis is not available right now (null = fine). */
  issue: string | null;
  /** True when the signal is below the noise floor. Processed values are then ~0 and gain is not amplified. */
  silent: boolean;
  /** Increments on a discontinuity (source change, analyser replaced, track change, tempo-grid change, seek). */
  epoch: number;

  // processed, 0..1 (after sensitivity / gain normalisation / smoothing / reactivity amount)
  level: Quantity; // RMS
  peak: Quantity;
  bass: Quantity;
  mid: Quantity;
  treble: Quantity;
  /** Held peaks with decay (for peak indicators). */
  bassPeak: number;
  midPeak: number;
  treblePeak: number;
  /** Onset event this frame. */
  onset: boolean;
  /** 0..1 transient strength (decays after an onset). */
  transient: number;
  /** 0..1 beat pulse, strongest on the beat. From the grid when reliable, otherwise from onsets (quality "estimated"). */
  beatPulse: Quantity;

  // timing (existing master clock; null when no grid)
  bpm: Quantity;
  /** 0..1 within the beat. */
  beatPhase: Quantity;
  /** 0..3 beat within the bar. */
  beatInBar: Quantity;
  /** 0..1 within the bar. */
  barPhase: Quantity;
  /** 0..1 trust in the beat grid (0 = none/unreliable). Always a number: 0 means "do not rely on it". */
  beatConfidence: number;

  /** Track energy 0..1 from stored analysis; null when the track has none. */
  trackEnergy: Quantity;
  /** SPECTRUM_BINS values 0..255, log-spaced 30 Hz – 16 kHz, same normalisation as the bands. */
  spectrum: number[];
  /**
   * CV2B.5 automatic-sensitivity stream (measured/simulated like the fields above; per-band normalised). Optional so frames from older producers,
   * tests and the offline assessment stay valid: consumers fall back to the legacy fields above when it is absent.
   */
  cal?: CalibrationFrame | null;
}

const QUALITIES: readonly ValueQuality[] = ["measured", "analysed", "estimated", "simulated", "unavailable"];
const PLAYBACK: readonly PlaybackKind[] = ["playing", "paused", "stopped", "unknown"];

export const unavailable = (): Quantity => ({ v: null, q: "unavailable" });
export const quantity = (v: number | null | undefined, q: ValueQuality): Quantity => (v === null || v === undefined || !Number.isFinite(v) ? unavailable() : { v, q });

export type ValidationResult = { ok: true; frame: VisualAudioFrame } | { ok: false; error: string };

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const NUM_CAL = ["bass", "mid", "treble", "level", "rawBass", "rawMid", "rawTreble", "energy", "transient", "beatPulse"] as const;
/** Validate the optional calibration block; returns a clean copy, null when absent, or undefined when it is present but invalid. */
function cleanCal(x: unknown): CalibrationFrame | null | undefined {
  if (x === undefined || x === null) return null;
  if (!isObj(x)) return undefined;
  for (const k of NUM_CAL) if (typeof x[k] !== "number" || !Number.isFinite(x[k] as number) || (x[k] as number) < 0 || (x[k] as number) > 1) return undefined;
  if (typeof x.gainDb !== "number" || !Number.isFinite(x.gainDb) || Math.abs(x.gainDb) > 60) return undefined;
  if (typeof x.onsetSens !== "number" || !Number.isFinite(x.onsetSens) || x.onsetSens < 0 || x.onsetSens > 4) return undefined;
  if (x.rangeDb !== null && (typeof x.rangeDb !== "number" || !Number.isFinite(x.rangeDb) || x.rangeDb < 0 || x.rangeDb > 150)) return undefined;
  if (typeof x.onset !== "boolean" || !CALIBRATION_STATUSES.includes(x.status as never)) return undefined;
  if (!Array.isArray(x.spectrum) || x.spectrum.length !== SPECTRUM_BINS || x.spectrum.some((v) => typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 255)) return undefined;
  const o = {} as Record<string, unknown>;
  for (const k of NUM_CAL) o[k] = x[k];
  return { ...(o as unknown as CalibrationFrame), gainDb: x.gainDb, onsetSens: x.onsetSens, rangeDb: x.rangeDb as number | null, onset: x.onset, status: x.status as CalibrationFrame["status"], silent: x.silent === true, spectrum: (x.spectrum as number[]).slice() };
}
const num01 = (x: unknown) => typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= 1;

function checkQuantity(name: string, x: unknown, min: number, max: number): string | null {
  if (!isObj(x)) return `${name} is not an object`;
  if (typeof x.q !== "string" || !QUALITIES.includes(x.q as ValueQuality)) return `${name}.q is invalid`;
  if (x.v === null) return x.q === "unavailable" ? null : `${name} is null but quality is ${String(x.q)}`;
  if (typeof x.v !== "number" || !Number.isFinite(x.v) || x.v < min || x.v > max) return `${name}.v is out of range`;
  return x.q === "unavailable" ? `${name} has a value but quality is unavailable` : null;
}

/**
 * Validate an untrusted frame (message boundary). Rejects wrong versions, non-finite or out-of-range numbers,
 * a wrong spectrum size and oversized payloads; returns a clean copy containing only known fields.
 */
export function validateVisualAudioFrame(x: unknown): ValidationResult {
  if (!isObj(x)) return { ok: false, error: "frame is not an object" };
  if (x.version !== VISUAL_AUDIO_VERSION) return { ok: false, error: `unsupported audio frame version ${String(x.version)}` };
  let size = 0;
  try {
    size = JSON.stringify(x).length;
  } catch {
    return { ok: false, error: "frame is not serialisable" };
  }
  if (size > MAX_AUDIO_FRAME_BYTES) return { ok: false, error: `frame is too large (${size} > ${MAX_AUDIO_FRAME_BYTES} bytes)` };
  if (typeof x.seq !== "number" || !Number.isInteger(x.seq) || x.seq < 0) return { ok: false, error: "seq is invalid" };
  if (typeof x.t !== "number" || !Number.isFinite(x.t) || x.t < 0) return { ok: false, error: "t is invalid" };
  if (typeof x.source !== "string" || !VISUAL_AUDIO_SOURCES.includes(x.source as VisualAudioSource)) return { ok: false, error: "source is invalid" };
  if (typeof x.live !== "boolean") return { ok: false, error: "live is invalid" };
  if ((x.source === "demo") === x.live) return { ok: false, error: "live must be false exactly for the demonstration source" };
  if (typeof x.playback !== "string" || !PLAYBACK.includes(x.playback as PlaybackKind)) return { ok: false, error: "playback is invalid" };
  if (x.issue !== null && (typeof x.issue !== "string" || x.issue.length > 200)) return { ok: false, error: "issue is invalid" };
  if (typeof x.silent !== "boolean") return { ok: false, error: "silent is invalid" };
  if (typeof x.epoch !== "number" || !Number.isInteger(x.epoch) || x.epoch < 0) return { ok: false, error: "epoch is invalid" };
  for (const k of ["level", "peak", "bass", "mid", "treble", "beatPulse", "beatPhase", "barPhase", "trackEnergy"] as const) {
    const e = checkQuantity(k, x[k], 0, 1);
    if (e) return { ok: false, error: e };
  }
  for (const [k, lo, hi] of [["bpm", 20, 400], ["beatInBar", 0, 3.999999]] as const) {
    const e = checkQuantity(k, x[k], lo, hi);
    if (e) return { ok: false, error: e };
  }
  for (const k of ["bassPeak", "midPeak", "treblePeak", "transient", "beatConfidence"] as const) if (!num01(x[k])) return { ok: false, error: `${k} is out of range` };
  if (typeof x.onset !== "boolean") return { ok: false, error: "onset is invalid" };
  if (!Array.isArray(x.spectrum) || x.spectrum.length !== SPECTRUM_BINS) return { ok: false, error: `spectrum must have ${SPECTRUM_BINS} bins` };
  for (const v of x.spectrum) if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 255) return { ok: false, error: "spectrum value out of range" };
  const cal = cleanCal(x.cal);
  if (cal === undefined) return { ok: false, error: "cal is invalid" };
  // Rebuild from known fields only (unknown properties are dropped, never forwarded).
  const q = (o: unknown): Quantity => ({ v: (o as Quantity).v, q: (o as Quantity).q });
  return {
    ok: true,
    frame: {
      version: VISUAL_AUDIO_VERSION,
      seq: x.seq,
      t: x.t,
      source: x.source as VisualAudioSource,
      live: x.live,
      playback: x.playback as PlaybackKind,
      issue: x.issue as string | null,
      silent: x.silent,
      epoch: x.epoch,
      level: q(x.level),
      peak: q(x.peak),
      bass: q(x.bass),
      mid: q(x.mid),
      treble: q(x.treble),
      bassPeak: x.bassPeak as number,
      midPeak: x.midPeak as number,
      treblePeak: x.treblePeak as number,
      onset: x.onset,
      transient: x.transient as number,
      beatPulse: q(x.beatPulse),
      bpm: q(x.bpm),
      beatPhase: q(x.beatPhase),
      beatInBar: q(x.beatInBar),
      barPhase: q(x.barPhase),
      beatConfidence: x.beatConfidence as number,
      trackEnergy: q(x.trackEnergy),
      spectrum: (x.spectrum as number[]).slice(),
      cal,
    },
  };
}

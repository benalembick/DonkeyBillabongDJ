/**
 * Musical response (CV2B.5): the shared, per-visual response settings — automatic sensitivity, six response styles and the independent
 * response weights — as ordinary preset parameters (so they are saved and restored with a visual preset, in their own "response" section).
 *
 * Layering, so nothing is amplified twice:
 *   1. Calibration (audio/sensitivity.ts) turns the music into per-band 0..1 values. Automatic, or a manual sensitivity gain.
 *   2. This style layer shapes those 0..1 values with weights that are all <= 1 and a response curve, then clamps to 0..1 again. A style can
 *      therefore only redistribute or reduce the drive the visual was assessed with (the maximum input is still exactly 1); it never adds gain.
 *   3. The visual's own scene-specific response sliders and the global Audio reactivity / Beat / Movement boosts (assessed, profile-capped) are
 *      applied afterwards exactly as before.
 * Movement and brightness are separate: the movement weight scales the audio-to-motion drivers, the brightness weight scales only the
 * governed beat drive and each visual's brightness response — raising one never raises the other.
 */
import type { ParamSpec } from "./types";

export const RESPONSE_STYLE_NAMES = ["Ambient", "Balanced", "Dance Floor", "Bass Heavy", "High Energy", "Custom"] as const;
export const RESPONSE_CUSTOM = 5;
export const RESPONSE_STYLE_DESCRIPTIONS: readonly string[] = [
  "Gentle movement and gradual changes: softer, slower, beats and onsets barely felt.",
  "Natural, proportionate response: every part of the music counts the same.",
  "Strong rhythmic movement: beats and onsets lead, quick response, fine treble detail held back.",
  "Bass-driven spatial movement: low frequencies lead, mids and highs recede.",
  "Expressive and quick: every band, onset and accent counts, with a lifted response curve and fast reaction.",
  "Your own settings: change any slider below and the style becomes Custom.",
];

export interface ResponseWeights {
  rsOverall: number; rsBass: number; rsMid: number; rsTreble: number; rsBeat: number; rsOnset: number; rsEnergy: number; rsMove: number; rsBright: number;
  /** Reaction speed (0.25 slower … 2 faster; the safety profile's own smoothing floor still applies). */
  rsSpeed: number;
  /** Extra smoothing 0 (crisp) … 1 (very smooth); 0.5 is the unchanged behaviour. */
  rsSmooth: number;
  /** Response curve: below 1 lifts moderate levels (more expressive), above 1 keeps only the peaks (gentler). Output stays 0..1. */
  rsCurve: number;
}
export type ResponseWeightId = keyof ResponseWeights;
export const RESPONSE_WEIGHT_IDS: readonly ResponseWeightId[] = ["rsOverall", "rsBass", "rsMid", "rsTreble", "rsBeat", "rsOnset", "rsEnergy", "rsMove", "rsBright", "rsSpeed", "rsSmooth", "rsCurve"];

const w = (o: ResponseWeights): ResponseWeights => o;
/** The five fixed styles (index 0..4). Balanced is exactly the unchanged behaviour (all weights 1, speed 1, smoothing 0.5, curve 1). */
export const RESPONSE_STYLES: readonly ResponseWeights[] = Object.freeze([
  w({ rsOverall: 0.6, rsBass: 0.7, rsMid: 0.6, rsTreble: 0.5, rsBeat: 0.35, rsOnset: 0.3, rsEnergy: 0.6, rsMove: 0.55, rsBright: 0.4, rsSpeed: 0.5, rsSmooth: 0.85, rsCurve: 1.25 }),
  w({ rsOverall: 1, rsBass: 1, rsMid: 1, rsTreble: 1, rsBeat: 1, rsOnset: 1, rsEnergy: 1, rsMove: 1, rsBright: 1, rsSpeed: 1, rsSmooth: 0.5, rsCurve: 1 }),
  w({ rsOverall: 1, rsBass: 1, rsMid: 0.75, rsTreble: 0.65, rsBeat: 1, rsOnset: 1, rsEnergy: 0.85, rsMove: 1, rsBright: 0.8, rsSpeed: 1.4, rsSmooth: 0.3, rsCurve: 0.85 }),
  w({ rsOverall: 1, rsBass: 1, rsMid: 0.6, rsTreble: 0.4, rsBeat: 0.85, rsOnset: 0.6, rsEnergy: 0.9, rsMove: 1, rsBright: 0.6, rsSpeed: 1, rsSmooth: 0.5, rsCurve: 0.9 }),
  w({ rsOverall: 1, rsBass: 1, rsMid: 1, rsTreble: 1, rsBeat: 1, rsOnset: 1, rsEnergy: 1, rsMove: 1, rsBright: 0.9, rsSpeed: 1.7, rsSmooth: 0.2, rsCurve: 0.75 }),
]);

const R = (id: string, label: string, min: number, max: number, def: number, step = 0.01): ParamSpec => ({ id, label, min, max, def, step, group: "Musical Response" });
/**
 * The response parameters (persisted in the "response" section). Defaults: automatic sensitivity ON, Balanced style. Presets saved before CV2B.5
 * are restored with the explicit LEGACY values below (automatic OFF, manual sensitivity neutral), so they behave exactly as they did.
 */
export const RESPONSE_PARAM_SPECS: readonly ParamSpec[] = Object.freeze([
  R("rsStyle", "Response style", 0, 5, 1, 1),
  R("sensAuto", "Automatic sensitivity", 0, 1, 1, 1),
  R("sensManual", "Manual sensitivity", 0, 1, 0.5),
  R("rsOverall", "Overall response (style)", 0, 1, 1), R("rsBass", "Bass response (style)", 0, 1, 1), R("rsMid", "Mid-range response (style)", 0, 1, 1), R("rsTreble", "Treble response (style)", 0, 1, 1),
  R("rsBeat", "Beat response (style)", 0, 1, 1), R("rsOnset", "Onset response (style)", 0, 1, 1), R("rsEnergy", "Energy response (style)", 0, 1, 1), R("rsMove", "Movement response (style)", 0, 1, 1), R("rsBright", "Brightness response (style)", 0, 1, 1),
  R("rsSpeed", "Response speed (style)", 0.25, 2, 1), R("rsSmooth", "Response smoothing (style)", 0, 1, 0.5), R("rsCurve", "Response curve (style; lower = more expressive)", 0.6, 1.6, 1),
]);
export const RESPONSE_PARAM_IDS: ReadonlySet<string> = new Set(RESPONSE_PARAM_SPECS.map((s) => s.id));
export const isResponseParam = (id: string) => RESPONSE_PARAM_IDS.has(id);

/** Explicit values a pre-CV2B.5 saved preset is restored with (frozen: never edit). */
export const LEGACY_RESPONSE_VALUES: Readonly<Record<string, number>> = Object.freeze({
  rsStyle: 1, sensAuto: 0, sensManual: 0.5, rsOverall: 1, rsBass: 1, rsMid: 1, rsTreble: 1, rsBeat: 1, rsOnset: 1, rsEnergy: 1, rsMove: 1, rsBright: 1, rsSpeed: 1, rsSmooth: 0.5, rsCurve: 1,
});

const c = (v: number, lo: number, hi: number) => (Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : lo);
/** Resolve the response weights from a parameter map (any missing value is the neutral Balanced value; every value is clamped to its range). */
export function readResponse(p: Record<string, number>): ResponseWeights {
  const b = RESPONSE_STYLES[1];
  const g = (id: ResponseWeightId, lo: number, hi: number) => c(p[id] ?? b[id], lo, hi);
  return { rsOverall: g("rsOverall", 0, 1), rsBass: g("rsBass", 0, 1), rsMid: g("rsMid", 0, 1), rsTreble: g("rsTreble", 0, 1), rsBeat: g("rsBeat", 0, 1), rsOnset: g("rsOnset", 0, 1), rsEnergy: g("rsEnergy", 0, 1), rsMove: g("rsMove", 0, 1), rsBright: g("rsBright", 0, 1), rsSpeed: g("rsSpeed", 0.25, 2), rsSmooth: g("rsSmooth", 0, 1), rsCurve: g("rsCurve", 0.6, 1.6) };
}
/** Values a fixed style writes (index 0..4); Custom (5) writes nothing. */
export function styleValues(index: number): ResponseWeights | null { const i = Math.round(index); return i >= 0 && i < RESPONSE_STYLES.length ? RESPONSE_STYLES[i] : null; }
/** Response shaping of one 0..1 drive: curve then weight, clamped back to 0..1 (never exceeds the input's maximum). */
export const shapeDrive = (v: number, weight: number, curve: number): number => { const x = Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0; return Math.max(0, Math.min(1, Math.pow(x, curve) * weight)); };
/** Manual sensitivity (0..1, 0.5 neutral) → linear gain applied to the legacy-stream bands before shaping: 0 → ×0.35, 0.5 → ×1, 1 → ×2.83. */
export const manualGain = (sens: number): number => Math.pow(2, (c(sens, 0, 1) - 0.5) * 3);

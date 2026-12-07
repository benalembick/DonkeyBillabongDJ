/**
 * Virtual faders (Phase 2C): one column of eight pads standing in for a fader or knob. Pure maths — no
 * Launchpad, no Web Audio — shared by the Launchpad mixer profiles, the Stem Mixer and the on-screen readouts.
 *
 *  Unipolar (volume, levels, FX amounts): pad 0 (bottom) = the minimum (silence for volume), pad 7 (top) =
 *  the maximum — unity gain for every volume, never above. Volume pads sit on perceptual dB steps:
 *      pad   0     1      2      3      4      5     6     7
 *      dB   −∞   −30    −21    −15    −10     −6    −3     0
 *
 *  Bipolar (pan, EQ, filter, trim): an 8-pad column has no middle pad, so the two middle pads (3 and 4) are
 *  BOTH the exact neutral value — a double-width centre detent that is easy to hit — and three pads either
 *  side reach the ends. Exact neutral is prioritised over strictly symmetrical spacing.
 *      pad   0       1       2      3 · 4     5       6       7
 *      pan   L100    L67     L33    centre    R33     R67     R100
 *
 *  Fine adjustment (Mixer modifier + pad): a small step towards the pressed pad (1 dB for volumes, 1/64 of
 *  the travel otherwise); a centre pad resets a bipolar control to neutral.
 */
import { dbToEqKnob, describeEqKnob, describeFaderKnob, describeFilterKnob, describeGainKnob, describePanKnob, VOLUME_STEP_DB, volumeFaderForDb } from "../engine/mixerMath";

export type FaderKind = "unipolar" | "bipolar";
export const FADER_PADS = 8;

export interface FaderSpec {
  id: string;
  label: string;
  kind: FaderKind;
  /** Control values (the parameter's own 0..1-style scale) for pads 0 (bottom) … 7 (top), ascending. */
  positions: readonly number[];
  /** Bipolar: the exact neutral value. Unipolar: the value "reset" returns to. */
  neutral: number;
  /** A small step from `v` (dir +1 up / −1 down), clamped to the range. */
  nudge(v: number, dir: 1 | -1): number;
  /** Human-readable value ("−6.0 dB", "Centre", "Low-pass, cutoff 1.2 kHz"…). */
  describe(v: number): string;
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const EPS = 1e-4;

/** Fine step in dB on a gain, expressed through a value↔gain mapping (silence ↔ −60 dB). */
function dbNudge(toGain: (v: number) => number, fromGain: (g: number) => number, stepDb = 1) {
  return (v: number, dir: 1 | -1): number => {
    const g = toGain(v);
    if (g <= 0) return dir > 0 ? fromGain(Math.pow(10, -60 / 20)) : 0;
    const db = 20 * Math.log10(g) + dir * stepDb;
    if (db < -60) return 0;
    return Math.min(1, fromGain(Math.pow(10, Math.min(0, db) / 20)));
  };
}

const linearNudge = (step = 1 / 64) => (v: number, dir: 1 | -1) => clamp01(Math.round((v + dir * step) / step) * step);

/** Channel/master fader position (0..1, gain = position², the app's fader curve). */
export const VOLUME_FADER: FaderSpec = {
  id: "volume",
  label: "Volume",
  kind: "unipolar",
  positions: VOLUME_STEP_DB.map(volumeFaderForDb),
  neutral: 1,
  nudge: dbNudge((v) => v * v, (g) => Math.sqrt(g)),
  describe: describeFaderKnob,
};

const fmtDb = (g: number) => (g <= 0 ? "silent" : `${20 * Math.log10(g) >= -0.05 ? "0.0" : (20 * Math.log10(g)).toFixed(1)} dB`);

/** A linear gain 0..1 (Sampler pad volume, Looper output, Vocal monitor level) on the same dB steps. */
export const GAIN_FADER: FaderSpec = {
  id: "gain-linear",
  label: "Level",
  kind: "unipolar",
  positions: VOLUME_STEP_DB.map((db) => (db === -Infinity ? 0 : Math.pow(10, db / 20))),
  neutral: 1,
  nudge: dbNudge((v) => v, (g) => g),
  describe: (v) => `${Math.round(v * 100)}% (${fmtDb(v)})`,
};

const bipolar = (id: string, label: string, positions: number[], describe: (v: number) => string): FaderSpec => ({
  id,
  label,
  kind: "bipolar",
  positions,
  neutral: 0.5,
  nudge: linearNudge(),
  describe,
});

const EVEN_BIPOLAR = [0, 1 / 6, 2 / 6, 0.5, 0.5, 4 / 6, 5 / 6, 1];

export const PAN_FADER = bipolar("pan", "Pan", EVEN_BIPOLAR, describePanKnob);
/** Channel EQ knob: full cut (kill depth), −12, −6, flat, flat, +2, +4, +6 dB (the engine's existing range). */
export const EQ_FADER = bipolar("eq", "EQ", [0, dbToEqKnob(-12), dbToEqKnob(-6), 0.5, 0.5, dbToEqKnob(2), dbToEqKnob(4), 1], (v) => describeEqKnob(v, false));
/** Colour filter: low-pass (down) — open — high-pass (up). */
export const FILTER_FADER = bipolar("filter", "Filter", EVEN_BIPOLAR, describeFilterKnob);
/** Trim: −12 … +12 dB. */
export const TRIM_FADER = bipolar("trim", "Trim", EVEN_BIPOLAR, describeGainKnob);
/** Crossfader: A — centre — B. */
export const CROSSFADER_FADER = bipolar("crossfader", "Crossfader", EVEN_BIPOLAR, (v) => (Math.abs(v - 0.5) < EPS ? "Centre" : v < 0.5 ? `${Math.round((0.5 - v) * 200)}% to A` : `${Math.round((v - 0.5) * 200)}% to B`));

/** A plain 0..1 amount (FX level, FX parameter, headphone cue/master blend): even steps, reset to 0.5. */
export const AMOUNT_FADER: FaderSpec = {
  id: "amount",
  label: "Amount",
  kind: "unipolar",
  positions: Array.from({ length: FADER_PADS }, (_, i) => i / (FADER_PADS - 1)),
  neutral: 0.5,
  nudge: linearNudge(),
  describe: (v) => `${Math.round(v * 100)}%`,
};

// ───────────── value ↔ pads ─────────────

/** The pad a value sits on: the highest pad at or below it (unipolar); the nearest pad (bipolar). */
export function padForValue(spec: FaderSpec, v: number): number {
  const p = spec.positions;
  if (spec.kind === "unipolar") {
    let k = 0;
    for (let i = 0; i < p.length; i++) if (p[i] <= v + EPS) k = i;
    return k;
  }
  if (Math.abs(v - spec.neutral) <= EPS) return v <= spec.neutral ? 3 : 4;
  const side = v < spec.neutral ? [0, 1, 2, 3] : [4, 5, 6, 7];
  let best = side[0];
  for (const i of side) if (Math.abs(p[i] - v) < Math.abs(p[best] - v)) best = i;
  return best;
}

/** What one pad of a virtual fader shows for value `v`. */
export type FaderCell =
  | "off" // above the level / outside the span
  | "fill" // inside the level / span
  | "cap" // the pad the value sits on
  | "floor" // unipolar pad 0 while the value is above it (silence marker, dim)
  | "floor-active" // unipolar: the value is at the minimum (silent)
  | "centre" // bipolar centre detent while off-centre (dim marker)
  | "centre-active"; // bipolar: exactly neutral

export function faderCell(spec: FaderSpec, v: number, pad: number): FaderCell {
  const at = padForValue(spec, v);
  if (spec.kind === "unipolar") {
    if (pad === 0) return at === 0 ? "floor-active" : "floor";
    if (pad > at) return "off";
    return pad === at ? "cap" : "fill";
  }
  if (Math.abs(v - spec.neutral) <= EPS) return pad === 3 || pad === 4 ? "centre-active" : "off";
  if (pad === at) return "cap";
  if (pad === 3 || pad === 4) return "centre";
  if (v < spec.neutral) return pad > at && pad < 3 ? "fill" : "off";
  return pad < at && pad > 4 ? "fill" : "off";
}

/**
 * Result of pressing pad `pad`: "set" jumps to that pad's value; "fine" moves a small step towards it
 * (a bipolar centre pad resets to neutral). Never outside the spec's range.
 */
export function pressValue(spec: FaderSpec, current: number, pad: number, mode: "set" | "fine"): number {
  const target = spec.positions[Math.max(0, Math.min(FADER_PADS - 1, pad))];
  if (mode === "set") return target;
  if (spec.kind === "bipolar" && (pad === 3 || pad === 4)) return spec.neutral;
  if (Math.abs(target - current) <= EPS) return current;
  return spec.nudge(current, target > current ? 1 : -1);
}

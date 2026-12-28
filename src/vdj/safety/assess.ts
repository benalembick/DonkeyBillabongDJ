/**
 * VDJ visual safety assessment harness (V1.3C). Offline / test-time analysis of a sequence of RGBA frames.
 * Pure, deterministic, no DOM and no GPU: frames come from synthetic fixtures or from reading back an engineering scene.
 *
 * Implemented checks (definitions from standards.ts, verified from WCAG 2.2 and ITU-R BT.1702-3):
 *  - general flash: per pixel, opposing changes in relative luminance ≥ 0.10 where the darker state < 0.80;
 *  - flash rate: counted per pixel over any 1-second window; "over rate" = more than three flashes (≥ 6 recorded reversals);
 *  - area: the over-rate pixels, as a fraction of (a) the whole frame (BT.1702: 25 %) and (b) the worst 341×256-equivalent
 *    window (WCAG: 25 % of a 10° field), whichever is worse;
 *  - saturated-red flash: R/(R+G+B) ≥ 0.8 for one state and CIE 1976 u'v' distance > 0.2 between states, same rate/area tests;
 *  - sustained flashing > 5 s (BT.1702 cumulative-risk caution) → requires review;
 *  - VDJ's own stricter profile limit (flash rate and area tolerance) — an engineering limit, reported separately.
 *
 * NOT implemented (reported as unverified): spatial stripe patterns (BT.1702 Guideline 2), flashes from fast cuts across
 * differently-sized regions beyond the per-pixel model, any dependence on real display luminance, size, distance or surroundings.
 * A pass means "passed the implemented checks on this input", never "safe".
 */
import { STANDARDS, STANDARD_REFERENCES } from "./standards";
import { limitsFor, type SafetyProfileId } from "./policy";

export const ASSESSMENT_ALGORITHM_VERSION = 1;
/** VDJ engineering tolerance: share of the frame that may exceed the *profile* flash rate before the profile check fails. */
export const PROFILE_AREA_TOLERANCE = 0.02;
const OVER_RATE_REVERSALS = 6; // > 3 flashes ⇒ ≥ 6 recorded reversals within one second (conservative reading of "six changes")
const RING = 12;
const MAX_PIXELS = 1920 * 1080;
const MAX_FRAMES = 60 * 120;

export interface FrameSequence {
  width: number;
  height: number;
  fps: number;
  /** RGBA 8-bit frames, row-major. Alpha is ignored (frames are assumed opaque and already composited over black). */
  frames: ArrayLike<number>[];
}

export type CheckStatus = "pass" | "fail" | "review" | "unsupported";
export interface Check {
  id: string;
  source: string;
  status: CheckStatus;
  detail: string;
}
export type AssessmentStatus = "passed-implemented-checks" | "failed-implemented-checks" | "requires-review" | "not-assessed" | "unsupported";

export interface Measurements {
  /** Highest flashes per second seen at any single pixel over any 1 s window ((reversals + 1) / 2, rounded down to 0.5). */
  maxGeneralFlashesPerSecond: number;
  /** Largest fraction of the whole frame that was over the 3-flash rate at one instant. */
  maxOverRateAreaFrame: number;
  /** Same, as the worst fraction of any 341×256-equivalent window. */
  maxOverRateAreaField: number;
  maxRedFlashesPerSecond: number;
  maxRedOverRateAreaFrame: number;
  maxRedOverRateAreaField: number;
  /** Largest fraction of the frame over the PROFILE's flash rate at one instant. */
  maxProfileOverRateAreaFrame: number;
  /** Longest period (s) with ≥ 2 reversals per second over ≥ 25 % of a field. */
  sustainedFlashingS: number;
  meanLuminanceMin: number;
  meanLuminanceMax: number;
  /** Largest change of the frame's mean luminance per second. */
  maxMeanLuminanceSlewPerSec: number;
  /** Mean absolute per-pixel luminance change per second (a coarse motion/activity measure, 0..1). */
  motionActivity: number;
  framesAtOrAboveMaxMeanLuminance: number;
}

export interface AssessmentResult {
  subject: { id: string; version: string };
  algorithmVersion: number;
  standards: string[];
  profile: SafetyProfileId;
  config: unknown;
  audioInput: string;
  resolution: { width: number; height: number };
  fps: number;
  frames: number;
  durationS: number;
  measurements: Measurements | null;
  checks: Check[];
  status: AssessmentStatus;
  limitations: string[];
  unverified: string[];
}

const LIMITATIONS = [
  "Implements a per-pixel approximation of the published flash definitions; it is not a certified analyser and does not claim compliance.",
  "Works on relative luminance of sRGB frames. Real screen luminance (cd/m²) depends on display, brightness setting and surroundings, which are unknown.",
  "Area is measured against a 341×256 block at 1024×768 scaled to the frame, i.e. a typical monitor viewing geometry; projectors and LED walls differ.",
  "Reversals are counted on the frames supplied; flashes shorter than one frame at the supplied frame rate cannot be seen.",
];
const UNVERIFIED = [
  "Spatial stripe/pattern risk (ITU-R BT.1702-3 Guideline 2) is not assessed.",
  "Actual display peak luminance, size, viewing distance and ambient light.",
  "Behaviour of this scene at parameters, palettes, audio inputs and quality levels other than those tested.",
  "Final composited output when several scenes, layers or effects are combined (future phases).",
];

// sRGB → linear lookup (WCAG relative luminance definition, threshold 0.04045)
const LIN = (() => {
  const t = new Float64Array(256);
  for (let i = 0; i < 256; i++) {
    const c = i / 255;
    t[i] = c <= STANDARDS.wcag.srgbLinearThreshold ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }
  return t;
})();

/** CIE 1976 u'v' from linear RGB (sRGB primaries, as in WCAG 2.2's formulae). */
function uv(r: number, g: number, b: number): [number, number] {
  const X = 0.4124564 * r + 0.3575761 * g + 0.1804375 * b;
  const Y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
  const Z = 0.0193339 * r + 0.119192 * g + 0.9503041 * b;
  const d = X + 15 * Y + 3 * Z;
  return d > 1e-9 ? [(4 * X) / d, (9 * Y) / d] : [0, 0];
}

class Reversals {
  readonly t: Float32Array;
  readonly head: Uint8Array;
  constructor(n: number) {
    this.t = new Float32Array(n * RING).fill(-1e9);
    this.head = new Uint8Array(n);
  }
  push(i: number, time: number): void {
    this.t[i * RING + this.head[i]] = time;
    this.head[i] = (this.head[i] + 1) % RING;
  }
  count(i: number, time: number): number {
    let n = 0;
    const base = i * RING;
    for (let k = 0; k < RING; k++) if (time - this.t[base + k] < 1) n++;
    return n;
  }
}

/** Worst fraction of any (bw × bh) window that is set in `mask` (integral image). */
function worstWindow(mask: Uint8Array, w: number, h: number, bw: number, bh: number, integral: Int32Array): number {
  const W = w + 1;
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += mask[y * w + x];
      integral[(y + 1) * W + x + 1] = integral[y * W + x + 1] + row;
    }
  }
  const cw = Math.min(w, bw);
  const ch = Math.min(h, bh);
  let best = 0;
  for (let y = 0; y + ch <= h; y++)
    for (let x = 0; x + cw <= w; x++) {
      const c = integral[(y + ch) * W + x + cw] - integral[y * W + x + cw] - integral[(y + ch) * W + x] + integral[y * W + x];
      if (c > best) best = c;
    }
  return best / (cw * ch);
}

export interface AssessOptions {
  subject: { id: string; version: string };
  profile: SafetyProfileId;
  custom?: unknown;
  config?: unknown;
  audioInput?: string;
}

function notAssessed(seq: FrameSequence, o: AssessOptions, why: string): AssessmentResult {
  return { subject: o.subject, algorithmVersion: ASSESSMENT_ALGORITHM_VERSION, standards: STANDARD_REFERENCES.map((r) => r.id), profile: o.profile, config: o.config ?? null, audioInput: o.audioInput ?? "none", resolution: { width: seq.width, height: seq.height }, fps: seq.fps, frames: Array.isArray(seq.frames) ? seq.frames.length : 0, durationS: 0, measurements: null, checks: [{ id: "input", source: "harness", status: "unsupported", detail: why }], status: "not-assessed", limitations: LIMITATIONS, unverified: UNVERIFIED };
}

export function assessFrames(seq: FrameSequence, o: AssessOptions): AssessmentResult {
  const { width: w, height: h, fps } = seq;
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 4 || h < 4 || w * h > MAX_PIXELS) return notAssessed(seq, o, "invalid or unsupported frame size");
  if (!Number.isFinite(fps) || fps < 1 || fps > 240) return notAssessed(seq, o, "invalid frame rate");
  if (!Array.isArray(seq.frames) || seq.frames.length < 2) return notAssessed(seq, o, "at least two frames are required");
  if (seq.frames.length > MAX_FRAMES) return notAssessed(seq, o, "sequence too long for the harness");
  const n = w * h;
  for (const f of seq.frames) if (!f || f.length !== n * 4) return notAssessed(seq, o, "a frame has the wrong length for the declared size");

  const limits = limitsFor(o.profile, o.custom);
  const profileOver = Math.max(1, Math.floor(2 * limits.maxFlashesPerSecond) + 1); // reversals that exceed the profile rate
  const L = new Float32Array(n);
  const red = new Uint8Array(n);
  const peak = new Float32Array(n);
  const dir = new Int8Array(n);
  const rev = new Reversals(n);
  const rstate = new Uint8Array(n); // 0 non-red, 1 saturated red
  const ruv = new Float32Array(n * 2); // u'v' of the colour when the state last changed
  const rcur = new Float32Array(n * 2);
  const rrev = new Reversals(n);
  const mOver = new Uint8Array(n);
  const mRed = new Uint8Array(n);
  const mProf = new Uint8Array(n);
  const mSust = new Uint8Array(n);
  const integral = new Int32Array((w + 1) * (h + 1));
  const bw = Math.max(1, Math.round((w * STANDARDS.wcag.fieldBlock.w) / STANDARDS.wcag.fieldBlock.screenW));
  const bh = Math.max(1, Math.round((h * STANDARDS.wcag.fieldBlock.h) / STANDARDS.wcag.fieldBlock.screenH));
  const thr = STANDARDS.wcag.generalFlashDelta;
  const m: Measurements = { maxGeneralFlashesPerSecond: 0, maxOverRateAreaFrame: 0, maxOverRateAreaField: 0, maxRedFlashesPerSecond: 0, maxRedOverRateAreaFrame: 0, maxRedOverRateAreaField: 0, maxProfileOverRateAreaFrame: 0, sustainedFlashingS: 0, meanLuminanceMin: 1, meanLuminanceMax: 0, maxMeanLuminanceSlewPerSec: 0, motionActivity: 0, framesAtOrAboveMaxMeanLuminance: 0 };
  let prevMean = -1;
  let sustainedRun = 0;
  let activitySum = 0;
  let prevL: Float32Array | null = null;

  for (let fi = 0; fi < seq.frames.length; fi++) {
    const t = fi / fps;
    const px = seq.frames[fi];
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const r = LIN[px[i * 4] & 255];
      const g = LIN[px[i * 4 + 1] & 255];
      const b = LIN[px[i * 4 + 2] & 255];
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      L[i] = lum;
      sum += lum;
      const s = r + g + b;
      red[i] = s > 1e-6 && r / s >= STANDARDS.wcag.redRatio ? 1 : 0;
      if (fi === 0) {
        peak[i] = lum;
        rstate[i] = red[i];
        const [u, v] = uv(r, g, b);
        ruv[i * 2] = u;
        ruv[i * 2 + 1] = v;
      } else {
        // general flash detector
        if (dir[i] === 0) {
          if (Math.abs(lum - peak[i]) >= thr) {
            dir[i] = lum > peak[i] ? 1 : -1;
            peak[i] = lum;
          }
        } else if (dir[i] > 0) {
          if (lum > peak[i]) peak[i] = lum;
          else if (peak[i] - lum >= thr) {
            if (lum < STANDARDS.wcag.generalFlashDarkerBelow) rev.push(i, t);
            dir[i] = -1;
            peak[i] = lum;
          }
        } else {
          if (lum < peak[i]) peak[i] = lum;
          else if (lum - peak[i] >= thr) {
            if (peak[i] < STANDARDS.wcag.generalFlashDarkerBelow) rev.push(i, t);
            dir[i] = 1;
            peak[i] = lum;
          }
        }
        // saturated-red transitions
        const [u, v] = uv(r, g, b);
        rcur[i * 2] = u;
        rcur[i * 2 + 1] = v;
        if (red[i] !== rstate[i]) {
          const du = u - ruv[i * 2];
          const dv = v - ruv[i * 2 + 1];
          if (Math.sqrt(du * du + dv * dv) > STANDARDS.wcag.redChromaticityDelta) rrev.push(i, t);
          rstate[i] = red[i];
          ruv[i * 2] = u;
          ruv[i * 2 + 1] = v;
        }
      }
    }
    const mean = sum / n;
    m.meanLuminanceMin = Math.min(m.meanLuminanceMin, mean);
    m.meanLuminanceMax = Math.max(m.meanLuminanceMax, mean);
    if (mean >= limits.maxMeanLuminance) m.framesAtOrAboveMaxMeanLuminance++;
    if (prevMean >= 0) m.maxMeanLuminanceSlewPerSec = Math.max(m.maxMeanLuminanceSlewPerSec, Math.abs(mean - prevMean) * fps);
    prevMean = mean;
    if (prevL) {
      let d = 0;
      for (let i = 0; i < n; i++) d += Math.abs(L[i] - prevL[i]);
      activitySum += (d / n) * fps;
    }
    prevL = (prevL ?? new Float32Array(n)) as Float32Array;
    prevL.set(L);
    if (fi === 0) continue;

    // per-frame flash sets
    let cOver = 0;
    let cRed = 0;
    let cProf = 0;
    let cSust = 0;
    let maxRev = 0;
    let maxRRev = 0;
    for (let i = 0; i < n; i++) {
      const c = rev.count(i, t);
      const rc = rrev.count(i, t);
      if (c > maxRev) maxRev = c;
      if (rc > maxRRev) maxRRev = rc;
      mOver[i] = c >= OVER_RATE_REVERSALS ? 1 : 0;
      mRed[i] = rc >= OVER_RATE_REVERSALS ? 1 : 0;
      mProf[i] = c >= profileOver || rc >= profileOver ? 1 : 0;
      mSust[i] = c >= 2 ? 1 : 0;
      cOver += mOver[i];
      cRed += mRed[i];
      cProf += mProf[i];
      cSust += mSust[i];
    }
    m.maxGeneralFlashesPerSecond = Math.max(m.maxGeneralFlashesPerSecond, Math.floor(maxRev + 1) / 2);
    m.maxRedFlashesPerSecond = Math.max(m.maxRedFlashesPerSecond, Math.floor(maxRRev + 1) / 2);
    if (cOver) {
      m.maxOverRateAreaFrame = Math.max(m.maxOverRateAreaFrame, cOver / n);
      m.maxOverRateAreaField = Math.max(m.maxOverRateAreaField, worstWindow(mOver, w, h, bw, bh, integral));
    }
    if (cRed) {
      m.maxRedOverRateAreaFrame = Math.max(m.maxRedOverRateAreaFrame, cRed / n);
      m.maxRedOverRateAreaField = Math.max(m.maxRedOverRateAreaField, worstWindow(mRed, w, h, bw, bh, integral));
    }
    if (cProf) m.maxProfileOverRateAreaFrame = Math.max(m.maxProfileOverRateAreaFrame, cProf / n);
    const sustained = cSust > 0 && worstWindow(mSust, w, h, bw, bh, integral) >= STANDARDS.wcag.areaFractionOfField;
    sustainedRun = sustained ? sustainedRun + 1 / fps : 0;
    m.sustainedFlashingS = Math.max(m.sustainedFlashingS, sustainedRun);
  }
  m.motionActivity = activitySum / (seq.frames.length - 1);

  const durationS = seq.frames.length / fps;
  const checks: Check[] = [];
  const areaA = STANDARDS.itu.areaFractionOfScreen;
  const areaW = STANDARDS.wcag.areaFractionOfField;
  const genFail = m.maxOverRateAreaFrame > areaA || m.maxOverRateAreaField > areaW;
  checks.push({ id: "general-flash", source: "WCAG 2.2 SC 2.3.1; ITU-R BT.1702-3 Guideline 1", status: genFail ? "fail" : "pass", detail: `max ${m.maxGeneralFlashesPerSecond} flashes/s at a pixel; over-rate area ${(m.maxOverRateAreaFrame * 100).toFixed(1)} % of frame, ${(m.maxOverRateAreaField * 100).toFixed(1)} % of a field (limit 25 %)` });
  const redFail = m.maxRedOverRateAreaFrame > areaA || m.maxRedOverRateAreaField > areaW;
  checks.push({ id: "red-flash", source: "WCAG 2.2 SC 2.3.1 (saturated red); ITU-R BT.1702-3 Guideline 1", status: redFail ? "fail" : "pass", detail: `max ${m.maxRedFlashesPerSecond} red transitions pairs/s; over-rate area ${(m.maxRedOverRateAreaFrame * 100).toFixed(1)} % of frame` });
  checks.push({ id: "sustained-flashing", source: "ITU-R BT.1702-3 Guideline 1 (cumulative risk > 5 s)", status: m.sustainedFlashingS > STANDARDS.itu.cumulativeCautionS ? "review" : "pass", detail: `longest period of repeated flashing over a field: ${m.sustainedFlashingS.toFixed(1)} s (caution above ${STANDARDS.itu.cumulativeCautionS} s)` });
  const profFail = m.maxProfileOverRateAreaFrame > PROFILE_AREA_TOLERANCE;
  checks.push({ id: "profile-flash-rate", source: "VDJ engineering limit (not a published standard)", status: profFail ? "fail" : "pass", detail: `profile ${o.profile} allows ${limits.maxFlashesPerSecond} flashes/s; ${(m.maxProfileOverRateAreaFrame * 100).toFixed(1)} % of the frame exceeded it (tolerance ${PROFILE_AREA_TOLERANCE * 100} %)` });
  checks.push({ id: "mean-luminance", source: "VDJ engineering limit (not a published standard)", status: m.framesAtOrAboveMaxMeanLuminance > 0 ? "fail" : "pass", detail: `mean luminance ${m.meanLuminanceMin.toFixed(2)}–${m.meanLuminanceMax.toFixed(2)}; profile limit ${limits.maxMeanLuminance}; ${m.framesAtOrAboveMaxMeanLuminance} frames at or above` });
  checks.push({ id: "patterns", source: "ITU-R BT.1702-3 Guideline 2", status: "unsupported", detail: "Stripe/pattern analysis is not implemented." });
  if (durationS < 1) checks.push({ id: "window", source: "harness", status: "review", detail: `sequence is ${durationS.toFixed(2)} s; one second is needed to evaluate the 1-second flash window` });

  let status: AssessmentStatus;
  if (checks.some((c) => c.status === "fail")) status = "failed-implemented-checks";
  else if (checks.some((c) => c.status === "review")) status = "requires-review";
  else status = "passed-implemented-checks";
  return { subject: o.subject, algorithmVersion: ASSESSMENT_ALGORITHM_VERSION, standards: STANDARD_REFERENCES.map((r) => r.id), profile: o.profile, config: o.config ?? null, audioInput: o.audioInput ?? "none", resolution: { width: w, height: h }, fps, frames: seq.frames.length, durationS, measurements: m, checks, status, limitations: LIMITATIONS, unverified: UNVERIFIED };
}

// ───────────────────────── synthetic fixtures (offline only; never rendered live) ─────────────────────────

export type RGB = [number, number, number];
const clamp8 = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

/** Build a sequence from a per-frame colour function; `region` limits the changing area to a fraction of the frame (left-aligned block). */
export function fixture(opts: { w: number; h: number; fps: number; seconds: number; colour: (frame: number, t: number) => RGB; base?: RGB; region?: number }): FrameSequence {
  const { w, h, fps, seconds } = opts;
  const frames: Uint8Array[] = [];
  const base = opts.base ?? [0, 0, 0];
  const regionCols = Math.round(w * Math.sqrt(opts.region ?? 1));
  const regionRows = Math.round(h * Math.sqrt(opts.region ?? 1));
  for (let f = 0; f < Math.round(fps * seconds); f++) {
    const c = opts.colour(f, f / fps);
    const px = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const inside = x < regionCols && y < regionRows;
        const col = inside ? c : base;
        const i = (y * w + x) * 4;
        px[i] = clamp8(col[0]);
        px[i + 1] = clamp8(col[1]);
        px[i + 2] = clamp8(col[2]);
        px[i + 3] = 255;
      }
    frames.push(px);
  }
  return { width: w, height: h, fps, frames };
}

/** Grey level (sRGB 8-bit) whose relative luminance is `lum` (inverse of the WCAG linearisation). */
export function greyForLuminance(lum: number): number {
  const l = Math.max(0, Math.min(1, lum));
  const c = l <= STANDARDS.wcag.srgbLinearThreshold / 12.92 ? l * 12.92 : 1.055 * Math.pow(l, 1 / 2.4) - 0.055;
  return clamp8(c * 255);
}

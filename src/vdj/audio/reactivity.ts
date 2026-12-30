/**
 * VDJ Studio audio-reactivity processing (V1.1): turns one FFT read into bounded, smoothed 0..1 visual drivers.
 *
 * Deliberately small and self-contained (it does not import Lighting's analysers): VDJ has its own tuning
 * (visual attack/release, peak hold, onset pulse) and must keep working with Lighting closed. The FFT itself is
 * shared through SharedAnalysis, so this class only does arithmetic on the buffer it is handed.
 *
 * Guarantees: every output is finite and in 0..1; silence never gets amplified (the gain reference cannot fall
 * below the noise floor + MIN_RANGE_DB); missing frames decay to zero instead of freezing or spiking.
 */
import { SPECTRUM_BINS } from "../contracts/audioFrame";
import { SensitivityCalibrator, type CalibrationFrame } from "./sensitivity";

export interface SpectrumLike {
  db: Float32Array;
  binHz: number;
  rms: number;
}

export interface ReactivityConfig {
  /** Overall input sensitivity 0..1 (0.5 = neutral). */
  sensitivity: number;
  /** Automatic gain normalisation: the reference follows the loudest recent level. */
  agc: boolean;
  /** Per-band multipliers on the normalised value, 0..2. */
  bassSens: number;
  midSens: number;
  trebleSens: number;
  attackMs: number;
  releaseMs: number;
  /** Time for a held peak to fall from 1 to 0. */
  peakDecayMs: number;
  /** Extra smoothing 0..1 applied after attack/release. */
  smoothing: number;
  /** Signals below this dBFS count as silence. */
  noiseFloorDb: number;
  /** Strength of the beat pulse 0..1. */
  beatPulse: number;
  /** Strength of the onset (transient) response 0..1. */
  onsetResponse: number;
  /** Overall reactivity 0..1, applied to every output. */
  amount: number;
}

export const DEFAULT_REACTIVITY: ReactivityConfig = {
  sensitivity: 0.5,
  agc: true,
  bassSens: 1,
  midSens: 1,
  trebleSens: 1,
  attackMs: 35,
  releaseMs: 260,
  peakDecayMs: 900,
  smoothing: 0.2,
  noiseFloorDb: -70,
  beatPulse: 0.7,
  onsetResponse: 0.6,
  amount: 1,
};

type Bound = [min: number, max: number];
export const REACTIVITY_BOUNDS: Record<Exclude<keyof ReactivityConfig, "agc">, Bound> = {
  sensitivity: [0, 1],
  bassSens: [0, 2],
  midSens: [0, 2],
  trebleSens: [0, 2],
  attackMs: [1, 500],
  releaseMs: [20, 3000],
  peakDecayMs: [100, 5000],
  smoothing: [0, 1],
  noiseFloorDb: [-90, -30],
  beatPulse: [0, 1],
  onsetResponse: [0, 1],
  amount: [0, 1],
};

/** Clamp every field into its bound and replace non-finite / wrong-typed values with the default. Unknown keys are dropped. */
export function sanitiseReactivity(x: unknown): ReactivityConfig {
  const src = typeof x === "object" && x !== null ? (x as Record<string, unknown>) : {};
  const out = { ...DEFAULT_REACTIVITY };
  for (const k of Object.keys(REACTIVITY_BOUNDS) as (keyof typeof REACTIVITY_BOUNDS)[]) {
    const v = src[k];
    if (typeof v === "number" && Number.isFinite(v)) out[k] = Math.max(REACTIVITY_BOUNDS[k][0], Math.min(REACTIVITY_BOUNDS[k][1], v));
  }
  if (typeof src.agc === "boolean") out.agc = src.agc;
  return out;
}

export interface TimingInput {
  /** Existing master clock values; null when there is no usable grid. */
  bpm: number | null;
  /** 0..1 within the beat. */
  beatPhase: number | null;
  beatInBar: number | null;
  barPhase: number | null;
  confidence: number;
  /** A grid we may rely on for beat-exact visuals. */
  reliable: boolean;
}

export interface ProcessedAudio {
  level: number;
  peak: number;
  bass: number;
  mid: number;
  treble: number;
  bassPeak: number;
  midPeak: number;
  treblePeak: number;
  onset: boolean;
  transient: number;
  beatPulse: number;
  /** "grid" when derived from a reliable beat grid, "onsets" when inferred from the signal, "none" when neither is available. */
  pulseFrom: "grid" | "onsets" | "none";
  silent: boolean;
  /** Always SPECTRUM_BINS values 0..255. */
  spectrum: number[];
  /** CV2B.5 automatic-sensitivity stream (per-band normalisation). The fields above are the unchanged legacy stream. */
  cal: CalibrationFrame;
}

const BASS: [number, number] = [30, 250];
const MID: [number, number] = [250, 4000];
const TREBLE: [number, number] = [4000, 16000];
const SPEC_LO = 30;
const SPEC_HI = 16000;
const MIN_DB = -120;
/** The AGC window never narrows below this, so a quiet room can't be stretched into full-scale movement. */
const MIN_RANGE_DB = 24;
const DEFAULT_RANGE_DB = 42;
const ONSET_REFRACTORY_MS = 90;

const clamp01 = (v: number) => (Number.isFinite(v) ? (v < 0 ? 0 : v > 1 ? 1 : v) : 0);
const coef = (ms: number, dtS: number) => (ms <= 0 ? 1 : 1 - Math.exp(-dtS / (ms / 1000)));
const toDb = (p: number) => (p > 1e-12 ? 10 * Math.log10(p) : MIN_DB);

/** Precomputed bin → spectrum-column mapping for one (binHz, length) pair. */
interface SpecMap {
  binHz: number;
  len: number;
  /** For each of SPECTRUM_BINS columns the inclusive FFT-bin range. */
  lo: Uint16Array;
  hi: Uint16Array;
}

function buildSpecMap(binHz: number, len: number): SpecMap {
  const lo = new Uint16Array(SPECTRUM_BINS);
  const hi = new Uint16Array(SPECTRUM_BINS);
  const ratio = SPEC_HI / SPEC_LO;
  for (let i = 0; i < SPECTRUM_BINS; i++) {
    const f0 = SPEC_LO * Math.pow(ratio, i / SPECTRUM_BINS);
    const f1 = SPEC_LO * Math.pow(ratio, (i + 1) / SPECTRUM_BINS);
    const a = Math.max(1, Math.min(len - 1, Math.floor(f0 / binHz)));
    const b = Math.max(a, Math.min(len - 1, Math.max(a, Math.ceil(f1 / binHz) - 1)));
    lo[i] = a;
    hi[i] = b;
  }
  return { binHz, len, lo, hi };
}

export class ReactivityProcessor {
  private cfg: ReactivityConfig;
  private specMap: SpecMap | null = null;
  /** Smoothed band values (post attack/release). */
  private env = { bass: 0, mid: 0, treble: 0, level: 0, peak: 0 };
  private sm = { bass: 0, mid: 0, treble: 0, level: 0, peak: 0 };
  private held = { bass: 0, mid: 0, treble: 0 };
  /** AGC reference: the loudest recent band level (dB) and the dB it decays towards. */
  private refDb = -20;
  private rebaselineUntil = 0;
  private t = 0;
  private prevBassDb = MIN_DB;
  private prevMidDb = MIN_DB;
  private fluxAvg = 0.5;
  private lastOnsetT = -Infinity;
  private transient = 0;
  private pulse = 0;
  private scratch = new Float64Array(SPECTRUM_BINS);
  private smoothSpec = new Float64Array(SPECTRUM_BINS);
  private silentFor = 0;
  private calib = new SensitivityCalibrator();
  private calCols = new Float64Array(SPECTRUM_BINS);

  constructor(config: Partial<ReactivityConfig> = {}) {
    this.cfg = sanitiseReactivity({ ...DEFAULT_REACTIVITY, ...config });
  }

  get config(): ReactivityConfig {
    return this.cfg;
  }

  setConfig(c: Partial<ReactivityConfig>): void {
    this.cfg = sanitiseReactivity({ ...this.cfg, ...c });
  }

  /** Forget adaptive state (source changed, audio rebuilt). */
  reset(): void {
    this.env = { bass: 0, mid: 0, treble: 0, level: 0, peak: 0 };
    this.sm = { bass: 0, mid: 0, treble: 0, level: 0, peak: 0 };
    this.held = { bass: 0, mid: 0, treble: 0 };
    this.refDb = -20;
    this.prevBassDb = MIN_DB;
    this.prevMidDb = MIN_DB;
    this.fluxAvg = 0.5;
    this.transient = 0;
    this.pulse = 0;
    this.smoothSpec.fill(0);
    this.specMap = null;
    this.calib.reset();
  }

  /** Operator "Reset calibration": forget the learned references (and nothing else). */
  resetCalibration(): void { this.calib.reset(); }

  /** A new track or tempo grid: let the gain reference re-learn faster for a couple of seconds. */
  rebaseline(): void {
    this.rebaselineUntil = this.t + 2;
    this.calib.rebaseline();
  }

  /** One processed frame. `s` null = no analysis this frame (outputs decay towards zero). */
  process(s: SpectrumLike | null, dtS: number, timing: TimingInput): ProcessedAudio {
    const dt = Number.isFinite(dtS) ? Math.max(0.001, Math.min(0.25, dtS)) : 0.016;
    this.t += dt;
    const cfg = this.cfg;
    const aA = coef(cfg.attackMs, dt);
    const aR = coef(cfg.releaseMs, dt);

    let bassDb = MIN_DB;
    let midDb = MIN_DB;
    let trebleDb = MIN_DB;
    let rmsDb = MIN_DB;
    let have = false;
    if (s && s.db.length > 8 && Number.isFinite(s.binHz) && s.binHz > 0) {
      have = true;
      if (!this.specMap || this.specMap.binHz !== s.binHz || this.specMap.len !== s.db.length) this.specMap = buildSpecMap(s.binHz, s.db.length);
      bassDb = this.bandDb(s, BASS);
      midDb = this.bandDb(s, MID);
      trebleDb = this.bandDb(s, TREBLE);
      rmsDb = Number.isFinite(s.rms) && s.rms > 1e-6 ? 20 * Math.log10(s.rms) : MIN_DB;
      this.columns(s);
    }

    // Silence: everything under the noise floor. Gain is frozen (and the reference may only relax) while silent.
    const loud = Math.max(bassDb, midDb, trebleDb);
    const silent = !have || loud < cfg.noiseFloorDb + 18 || rmsDb < cfg.noiseFloorDb;
    this.silentFor = silent ? this.silentFor + dt : 0;

    // Gain reference (dB of the loudest band) — fast up, slow down, never below floor + MIN_RANGE.
    const refMin = cfg.noiseFloorDb + MIN_RANGE_DB + 18;
    if (cfg.agc) {
      if (silent) {
        /* hold: silence must not pull the reference down and so amplify the noise floor */
      } else if (loud > this.refDb) this.refDb += (loud - this.refDb) * coef(80, dt);
      else this.refDb += (loud - this.refDb) * coef(this.t < this.rebaselineUntil ? 3000 : 14000, dt);
      this.refDb = Math.max(refMin, Math.min(0, this.refDb));
    } else this.refDb = -6;
    // sensitivity 0.5 = neutral; each side shifts the window by ±12 dB.
    const shift = (cfg.sensitivity - 0.5) * 24;
    const top = this.refDb - shift;
    const range = DEFAULT_RANGE_DB;
    const norm = (db: number) => (silent ? 0 : clamp01((db - (top - range)) / range));

    const tBass = clamp01(norm(bassDb) * cfg.bassSens);
    const tMid = clamp01(norm(midDb) * cfg.midSens);
    const tTreble = clamp01(norm(trebleDb) * cfg.trebleSens);
    const tLevel = clamp01(norm(rmsDb + 6));
    const follow = (cur: number, target: number) => cur + (target - cur) * (target > cur ? aA : aR);
    this.env.bass = follow(this.env.bass, tBass);
    this.env.mid = follow(this.env.mid, tMid);
    this.env.treble = follow(this.env.treble, tTreble);
    this.env.level = follow(this.env.level, tLevel);
    this.env.peak = follow(this.env.peak, clamp01(norm(loud)));
    // Extra smoothing: a second one-pole stage whose weight grows with `smoothing` (0 = off).
    const kS = 1 - 0.9 * clamp01(cfg.smoothing);
    const sm = this.sm;
    sm.bass += (this.env.bass - sm.bass) * kS;
    sm.mid += (this.env.mid - sm.mid) * kS;
    sm.treble += (this.env.treble - sm.treble) * kS;
    sm.level += (this.env.level - sm.level) * kS;
    sm.peak += (this.env.peak - sm.peak) * kS;

    // Peak hold with linear decay.
    const decay = dt / (cfg.peakDecayMs / 1000);
    this.held.bass = Math.max(sm.bass, this.held.bass - decay);
    this.held.mid = Math.max(sm.mid, this.held.mid - decay);
    this.held.treble = Math.max(sm.treble, this.held.treble - decay);

    // Onsets: positive flux of the bass+mid level against its running average, with a refractory period.
    let onset = false;
    if (!silent) {
      const flux = Math.max(0, bassDb - this.prevBassDb) + Math.max(0, midDb - this.prevMidDb) * 0.7;
      this.fluxAvg += (flux - this.fluxAvg) * coef(600, dt);
      const thr = Math.max(2.2, this.fluxAvg * 2.2);
      if (flux > thr && (this.t - this.lastOnsetT) * 1000 >= ONSET_REFRACTORY_MS) {
        onset = true;
        this.lastOnsetT = this.t;
        this.transient = Math.max(this.transient, clamp01((flux - thr) / 12 + 0.5));
      }
    }
    this.prevBassDb = bassDb;
    this.prevMidDb = midDb;
    this.transient = Math.max(0, this.transient - dt / 0.28);

    // Beat pulse: the existing clock when its grid is reliable (exact), otherwise from onsets (labelled estimated).
    let pulseFrom: ProcessedAudio["pulseFrom"] = "none";
    let target = 0;
    if (timing.reliable && timing.beatPhase !== null && !silent) {
      pulseFrom = "grid";
      target = Math.exp(-timing.beatPhase * 5.5);
    } else if (!silent) {
      pulseFrom = "onsets";
      target = this.transient;
    }
    // Attack immediately on the beat, release smoothly: max of the decaying value and the new target.
    this.pulse = Math.max(target, this.pulse - dt / 0.35);
    if (silent) this.pulse = Math.max(0, this.pulse - dt / 0.2);

    const amt = cfg.amount;
    for (let i = 0; i < SPECTRUM_BINS; i++) this.calCols[i] = this.scratch[i];
    const gridPulse = timing.reliable && timing.beatPhase !== null && !silent ? Math.exp(-timing.beatPhase * 5.5) : null;
    const cal = this.calib.step({ have, silent, bassDb, midDb, trebleDb, rmsDb, dt, aA, aR, kS, noiseFloorDb: cfg.noiseFloorDb, gridPulse, columns: have ? this.calCols : null });
    if (amt < 1) { cal.bass *= amt; cal.mid *= amt; cal.treble *= amt; cal.level *= amt; cal.beatPulse *= amt; cal.spectrum = cal.spectrum.map((v) => Math.round(v * amt)); }
    const spectrum: number[] = new Array(SPECTRUM_BINS);
    for (let i = 0; i < SPECTRUM_BINS; i++) {
      const v = silent ? 0 : norm(this.scratch[i]);
      this.smoothSpec[i] += (v - this.smoothSpec[i]) * (v > this.smoothSpec[i] ? aA : aR);
      spectrum[i] = Math.round(clamp01(this.smoothSpec[i] * amt) * 255);
    }
    return {
      level: clamp01(sm.level * amt),
      peak: clamp01(sm.peak * amt),
      bass: clamp01(sm.bass * amt),
      mid: clamp01(sm.mid * amt),
      treble: clamp01(sm.treble * amt),
      bassPeak: clamp01(this.held.bass * amt),
      midPeak: clamp01(this.held.mid * amt),
      treblePeak: clamp01(this.held.treble * amt),
      onset,
      transient: clamp01(this.transient * cfg.onsetResponse * amt),
      beatPulse: clamp01(this.pulse * cfg.beatPulse * amt),
      pulseFrom,
      // S01: the frame is silent only when the legacy band-power test AND the calibrator's RMS test agree, so quiet music is not reported as silence.
      silent: silent && (cal ? cal.silent : true),
      spectrum,
      cal,
    };
  }

  /** Power-summed dB over a frequency range of the FFT. */
  private bandDb(s: SpectrumLike, [f0, f1]: [number, number]): number {
    const a = Math.max(1, Math.floor(f0 / s.binHz));
    const b = Math.min(s.db.length - 1, Math.ceil(f1 / s.binHz));
    let p = 0;
    for (let i = a; i <= b; i++) {
      const d = s.db[i];
      if (Number.isFinite(d)) p += Math.pow(10, d / 10);
    }
    return toDb(p);
  }

  /** Fill `scratch` with the dB of each of the SPECTRUM_BINS log columns (max within the column). */
  private columns(s: SpectrumLike): void {
    const m = this.specMap!;
    for (let i = 0; i < SPECTRUM_BINS; i++) {
      let mx = MIN_DB;
      for (let j = m.lo[i]; j <= m.hi[i]; j++) {
        const d = s.db[j];
        if (Number.isFinite(d) && d > mx) mx = d;
      }
      // Band dB sums power over many bins; a single column is one bin's level, so lift it by the typical bin count of a
      // band to keep columns and bands on a comparable scale (about +10 dB in the mids).
      this.scratch[i] = mx + 10;
    }
  }
}

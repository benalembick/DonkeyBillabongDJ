/**
 * VDJ Studio automatic musical sensitivity (CV2B.5). Visual response only: it reads the band levels the ReactivityProcessor already derives
 * from the shared analysis (no extra FFT, no extra audio workload) and never touches audio gain, EQ, tempo or playback.
 *
 * Each band (bass / mid / treble) and the overall level have an independent, bounded rolling picture of the music:
 *   - a decaying 1 dB histogram of recent band level (≈ 25 s window, silence never enters it);
 *   - a reference "top" = the 95th percentile, moved with hysteresis, a slew limit and slow release (no pumping);
 *   - a window height that follows the measured dynamic range (compressed music is spread a little, dynamic music is not flattened).
 * The calibrated value is how far a band sits inside its own window, so a bass-heavy track no longer hides its treble and a quiet acoustic
 * track still moves the picture. Quiet passages are NOT amplified back to full scale (the reference releases slowly and stops falling while
 * the music is far below it), and silence/noise is gated to zero. A track or source change lets the reference re-learn quickly.
 *
 * Nothing here is persisted: the histograms and references are runtime measurements and are rebuilt after a restart.
 */
export type CalibrationStatus = "listening" | "calibrating" | "calibrated" | "adapting" | "quiet" | "silence";
export const CALIBRATION_STATUSES: readonly CalibrationStatus[] = ["listening", "calibrating", "calibrated", "adapting", "quiet", "silence"];

export interface CalibrationFrame {
  /** Calibrated 0..1 (after attack/release smoothing). */
  bass: number; mid: number; treble: number; level: number;
  /** The same bands against a FIXED reference (−20 dB top, 42 dB window) — what the music would show with no calibration. */
  rawBass: number; rawMid: number; rawTreble: number;
  /** Smoothed musical energy 0..1 (slow average of the calibrated level). */
  energy: number;
  /** Estimated dynamic range (dB) of the recent overall level; null until enough music has been heard. */
  rangeDb: number | null;
  /** Effective sensitivity: dB the calibrated bands are lifted (+) or lowered (−) relative to the fixed reference, averaged over the three bands. */
  gainDb: number;
  /** Calibrated onset this frame, its decaying strength, and the automatic onset threshold multiplier (1 = neutral). */
  onset: boolean; transient: number; onsetSens: number;
  /** Beat pulse from the calibrated stream: the grid pulse when one is reliable, otherwise from calibrated onsets. */
  beatPulse: number;
  status: CalibrationStatus;
  /** True while the calibrator judges the input to be silence/noise (broadband RMS under the silence threshold, with hysteresis). Quiet MUSIC is not silence. */
  silent: boolean;
  /** 64 values 0..255 normalised per band (same layout as the legacy spectrum). */
  spectrum: number[];
}

const HMIN = -100, HN = 101;                 // 1 dB bins, −100 … 0 dBFS
const WINDOW_S = 25;                         // history length
const TOP_MIN = -72, TOP_MAX = -2;           // reference bounds: at most +52 dB lift / 18 dB cut against the fixed −20 dB reference. Noise is rejected by the RMS silence gate and the per-band noise floors below, not by this bound.
/**
 * Silence is decided from the BROADBAND RMS level (what the ear hears), not from per-band spectral power. Band power in the shared analysis is about 19 dB below
 * the RMS for tonal/bass-heavy music (measured in S01), so the earlier test on band power called music 20 dB under a normal master level "silence". Enter silence under
 * noiseFloor+2 dB (−68), leave it above noiseFloor+6 dB (−64). (Measured in S01: a quiet acoustic stand-in at a low fader sat near −62 dBFS and flapped around the earlier −64 entry point; at −74 dBFS it is genuinely near-inaudible and still reads Silence.)
 */
const SILENT_ENTER_DB = 2, SILENT_EXIT_DB = 6;
/**
 * Per-band noise floors: the band power white noise at the silence threshold would produce (band share of the 0–22 kHz range, plus the −19 dB analysis scale),
 * with 6 dB margin. A band cannot be calibrated down to a level that noise alone would reach.
 */
const BAND_NOISE_OFFSET = { bass: -39, mid: -27, treble: -22 } as const;
const FIXED_TOP = -20, FIXED_RANGE = 42;
/** The reference (95th percentile) sits at 82 % of the window, so steady or highly compressed music is not pinned at full scale and its transients keep some headroom. */
const HEADROOM = 0.82;
const clamp01 = (v: number) => (Number.isFinite(v) ? (v < 0 ? 0 : v > 1 ? 1 : v) : 0);
const coef = (ms: number, dt: number) => (ms <= 0 ? 1 : 1 - Math.exp(-dt / (ms / 1000)));
const smoothstep = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

class Tracker {
  hist = new Float64Array(HN);
  total = 0;
  top = FIXED_TOP;
  range = FIXED_RANGE;
  rangeEst: number | null = null;
  db = -120;                                  // fast level, for the "far below the reference" test
  private p95 = FIXED_TOP; private p10 = FIXED_TOP - FIXED_RANGE; private tick = 0; private inited = false;
  env = 0; sm = 0;
  reset(): void { this.hist.fill(0); this.total = 0; this.top = FIXED_TOP; this.range = FIXED_RANGE; this.rangeEst = null; this.db = -120; this.p95 = FIXED_TOP; this.p10 = FIXED_TOP - FIXED_RANGE; this.tick = 0; this.env = 0; this.sm = 0; this.inited = false; }
  forget(keep: number): void { for (let i = 0; i < HN; i++) this.hist[i] *= keep; this.total *= keep; }
  private percentile(q: number): number {
    const want = this.total * q; let acc = 0;
    for (let i = 0; i < HN; i++) { acc += this.hist[i]; if (acc >= want) return HMIN + i + 0.5; }
    return HMIN + HN - 1;
  }
  /** Feed one non-silent sample and move the reference. Returns the top's rate of change in dB/s (for the "adapting" status). */
  step(dbIn: number, dt: number, floorDb: number, fastIn: boolean, learned: boolean): number {
    const fast = fastIn || !learned;                                           // while a source is still being learned the reference may move quickly
    const db = Number.isFinite(dbIn) ? Math.max(HMIN, Math.min(0, dbIn)) : HMIN;
    this.db += (db - this.db) * coef(250, dt);
    const keep = Math.exp(-dt / WINDOW_S);
    if (keep < 1) { for (let i = 0; i < HN; i++) this.hist[i] *= keep; this.total *= keep; }
    this.hist[Math.max(0, Math.min(HN - 1, Math.round(db - HMIN)))] += dt; this.total += dt;
    if (++this.tick % 6 === 0 && this.total > 0.8) { this.p95 = this.percentile(0.95); this.p10 = this.percentile(0.1); }
    let before = this.top;
    if (this.total > 0.8) {
      const minTop = Math.max(TOP_MIN, floorDb + 16);
      const target = Math.max(minTop, Math.min(TOP_MAX, this.p95));
      const quiet = learned && this.db < this.top - 14;                       // far below the reference: a breakdown/quiet passage must not be pulled up to full scale
      if (!this.inited) { this.top = target; before = target; this.inited = true; }            // first estimate: start from what the music actually does, not from the fixed reference
      else if (target > this.top + 0.75) this.top += Math.min((target - this.top) * coef(fast ? 200 : 1500, dt), (fast ? 24 : 6) * dt);
      else if (target < this.top - 1.5) this.top -= Math.min((this.top - target) * coef(quiet ? 40000 : fast ? 1500 : 12000, dt), (fast ? 12 : quiet ? 0.4 : 1.5) * dt);
      const r = Math.max(8, this.p95 - this.p10);
      this.rangeEst = this.rangeEst === null ? r : this.rangeEst + (r - this.rangeEst) * coef(2500, dt);
      const wantRange = Math.max(26, Math.min(42, this.rangeEst + 12));      // compressed music is spread a little; dynamic music keeps the full window
      this.range += (wantRange - this.range) * coef(3000, dt);
    }
    return dt > 0 ? (this.top - before) / dt : 0;
  }
  norm(db: number, floorDb: number): number {
    const gate = smoothstep(floorDb, floorDb + 8, db);
    return clamp01(((db - (this.top - this.range)) / this.range) * HEADROOM) * gate;
  }
}

export interface CalibratorStep {
  have: boolean; silent: boolean;
  bassDb: number; midDb: number; trebleDb: number; rmsDb: number;
  dt: number; aA: number; aR: number; kS: number;
  noiseFloorDb: number;
  /** 0..1 grid beat pulse target when a reliable grid exists, otherwise null. */
  gridPulse: number | null;
  /** Per-column dB (64) from the shared analysis, already lifted to the band scale; null when absent. */
  columns: Float64Array | null;
}

const BASS_COL_END = 21, MID_COL_END = 49;     // columns 0-21 bass, 22-49 mid, 50-63 treble (≈250 Hz and ≈4 kHz on the log axis)
const ONSET_REFRACTORY_S = 0.09;

export class SensitivityCalibrator {
  private bass = new Tracker(); private mid = new Tracker(); private treble = new Tracker(); private lvl = new Tracker();
  private t = 0; private learnedS = 0; private silentFor = 0; private quietFor = 0; private fastUntil = 0; private topRate = 0;
  private energy = 0; private pulse = 0; private transient = 0; private lastOnsetT = -Infinity;
  private prevBass = -120; private prevMid = -120; private fluxAvg = 0.5; private onsetRate = 0; private onsetSens = 1;
  private colEnv = new Float64Array(64);
  private lastStatus: CalibrationStatus = "listening";
  private silentNow = true;

  reset(): void {
    this.bass.reset(); this.mid.reset(); this.treble.reset(); this.lvl.reset();
    this.learnedS = 0; this.silentFor = 0; this.quietFor = 0; this.fastUntil = 0; this.topRate = 0; this.energy = 0; this.pulse = 0; this.transient = 0; this.lastOnsetT = -Infinity;
    this.prevBass = -120; this.prevMid = -120; this.fluxAvg = 0.5; this.onsetRate = 0; this.onsetSens = 1; this.colEnv.fill(0); this.lastStatus = "listening"; this.silentNow = true;
  }
  /** Track or tempo-grid change: forget most of the old history and let the references move quickly for a few seconds. */
  rebaseline(): void {
    for (const b of [this.bass, this.mid, this.treble, this.lvl]) b.forget(0);
    this.fastUntil = this.t + 8; this.learnedS = Math.min(this.learnedS, 1.2);
  }

  step(s: CalibratorStep): CalibrationFrame {
    const dt = s.dt; this.t += dt;
    // RMS silence gate with hysteresis (the legacy `s.silent`, which tests band power, is deliberately not consulted).
    const wasSilent = this.silentNow;
    const silent = !s.have || (wasSilent ? s.rmsDb < s.noiseFloorDb + SILENT_EXIT_DB : s.rmsDb < s.noiseFloorDb + SILENT_ENTER_DB);
    this.silentNow = silent;
    this.silentFor = silent ? this.silentFor + dt : 0;
    const floor = s.noiseFloorDb + 8;                                           // level floor (RMS domain): about −62 dBFS
    const fb = floor + BAND_NOISE_OFFSET.bass + 6, fm = floor + BAND_NOISE_OFFSET.mid + 6, ft = floor + BAND_NOISE_OFFSET.treble + 6; // band floors (band-power domain)
    const fast = this.t < this.fastUntil;
    if (!silent) {
      if (this.lastStatus === "silence" && this.longSilence) { this.rebaseline(); this.longSilence = false; }
      this.learnedS += dt;
      const learned = this.learnedS > 6;
      const r = [this.bass.step(s.bassDb, dt, fb, fast, learned), this.mid.step(s.midDb, dt, fm, fast, learned), this.treble.step(s.trebleDb, dt, ft, fast, learned)];
      this.lvl.step(s.rmsDb + 6, dt, floor, fast, learned);
      this.topRate += ((Math.abs(r[0]) + Math.abs(r[1]) + Math.abs(r[2])) / 3 - this.topRate) * coef(1500, dt);
    } else {
      this.topRate *= Math.exp(-dt / 1.5);
      if (this.silentFor > 6) this.longSilence = true;                          // new material after a long gap: re-learn quickly
    }
    const nb = silent ? 0 : this.bass.norm(s.bassDb, fb), nm = silent ? 0 : this.mid.norm(s.midDb, fm), nt = silent ? 0 : this.treble.norm(s.trebleDb, ft), nl = silent ? 0 : this.lvl.norm(s.rmsDb + 6, floor);
    const follow = (cur: number, target: number) => cur + (target - cur) * (target > cur ? s.aA : s.aR);
    for (const [tr, v] of [[this.bass, nb], [this.mid, nm], [this.treble, nt], [this.lvl, nl]] as const) { tr.env = follow(tr.env, v); tr.sm += (tr.env - tr.sm) * s.kS; }
    this.energy += (this.lvl.sm - this.energy) * coef(2000, dt);

    // spectrum columns: each column uses its band's window
    const spectrum: number[] = new Array(64);
    for (let i = 0; i < 64; i++) {
      const tr = i <= BASS_COL_END ? this.bass : i <= MID_COL_END ? this.mid : this.treble;
      const v = silent || !s.columns ? 0 : tr.norm(s.columns[i], i <= BASS_COL_END ? fb : i <= MID_COL_END ? fm : ft);
      this.colEnv[i] += (v - this.colEnv[i]) * (v > this.colEnv[i] ? s.aA : s.aR);
      spectrum[i] = Math.round(clamp01(this.colEnv[i]) * 255);
    }

    // automatic onset sensitivity: a busy signal raises the threshold, a sparse one lowers it (bounded, slow)
    let onset = false;
    if (!silent) {
      const flux = Math.max(0, s.bassDb - this.prevBass) + Math.max(0, s.midDb - this.prevMid) * 0.7;
      this.fluxAvg += (flux - this.fluxAvg) * coef(600, dt);
      const thr = Math.max(2.2, this.fluxAvg * 2.2) * this.onsetSens;
      if (flux > thr && this.t - this.lastOnsetT >= ONSET_REFRACTORY_S) { onset = true; this.lastOnsetT = this.t; this.transient = Math.max(this.transient, clamp01((flux - thr) / 12 + 0.5)); this.onsetRate += 1 / 6; }
    }
    this.onsetRate *= Math.exp(-dt / 6);
    if (!silent && this.learnedS > 6) {
      if (this.onsetRate > 4.5) this.onsetSens = Math.min(1.6, this.onsetSens + 0.15 * dt);
      else if (this.onsetRate < 0.4) this.onsetSens = Math.max(0.7, this.onsetSens - 0.08 * dt);
      else this.onsetSens += (1 - this.onsetSens) * coef(8000, dt);
    }
    this.prevBass = s.bassDb; this.prevMid = s.midDb;
    this.transient = Math.max(0, this.transient - dt / 0.28);
    const target = silent ? 0 : s.gridPulse !== null ? s.gridPulse : this.transient;
    this.pulse = Math.max(target, this.pulse - dt / 0.35);
    if (silent) this.pulse = Math.max(0, this.pulse - dt / 0.2);

    // status
    this.quietFor = !silent && this.lvl.db < this.lvl.top - 14 ? this.quietFor + dt : 0;
    let status: CalibrationStatus;
    if (silent && this.silentFor >= 0.5) status = "silence";
    else if (silent) status = this.lastStatus;
    else if (this.learnedS < 1) status = "listening";
    else if (this.learnedS < 6) status = "calibrating";
    else if (fast || this.topRate > 1.0) status = "adapting";
    else if (this.quietFor > 1) status = "quiet";
    else status = "calibrated";
    this.lastStatus = status;

    const meanTop = (this.bass.top + this.mid.top + this.treble.top) / 3;
    const rawN = (db: number) => (silent ? 0 : clamp01((db - (FIXED_TOP - FIXED_RANGE)) / FIXED_RANGE));
    return {
      bass: clamp01(this.bass.sm), mid: clamp01(this.mid.sm), treble: clamp01(this.treble.sm), level: clamp01(this.lvl.sm),
      rawBass: rawN(s.bassDb), rawMid: rawN(s.midDb), rawTreble: rawN(s.trebleDb),
      energy: clamp01(this.energy),
      rangeDb: this.learnedS >= 4 && this.lvl.rangeEst !== null ? Math.round(this.lvl.rangeEst * 10) / 10 : null,
      gainDb: Math.round((FIXED_TOP - meanTop) * 10) / 10,
      onset, transient: clamp01(this.transient), onsetSens: Math.round(this.onsetSens * 100) / 100, beatPulse: clamp01(this.pulse),
      status, silent, spectrum,
    };
  }
  private longSilence = false;
}

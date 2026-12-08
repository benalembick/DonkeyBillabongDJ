/**
 * Frequency-band analysis for intelligent lighting (Phase L3). Pure maths over ONE FFT read per source per
 * analysis frame (the existing AnalyserNode taps — see audioInputs.readSpectrum, which shares a frame's FFT
 * between sound-to-light and this module). Nothing here runs per fixture or per mapping.
 *
 *   FFT (dB per bin) ─► band power (sum of bin power over each band's edges) ─► dBFS
 *     ─► noise floor ─► normalise against an adaptive per-band peak (automatic gain) over a dynamic range
 *     ─► sensitivity ─► attack / release envelope ─► smoothing ─► BandFrame { level, raw, peak, db }
 *
 * Phase L5 adds absolute evidence next to it (noise floor, long-term reference, presence, silence gate, limited and
 * frozen gain) — see BandAnalyser.update. Event detection uses the absolute evidence, never `level` alone.
 */
import { BAND_IDS, DEFAULT_BAND_EDGES, type BandFrame, type BandId, type BandSettings } from "./types";

/** One FFT read: magnitude in dB per bin (as AnalyserNode.getFloatFrequencyData), bin width and time-domain RMS. */
export interface SpectrumRead {
  db: Float32Array;
  binHz: number;
  rms: number;
}

export const MIN_DB = -120;
const clamp01 = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);
export const toDb = (power: number) => (power > 1e-12 ? 10 * Math.log10(power) : MIN_DB);

/** Valid, ascending band edges (9 values), clamped to 10 Hz … Nyquist. */
export function sanitiseEdges(edges: unknown, nyquist = 24000): number[] {
  const src = Array.isArray(edges) && edges.length === BAND_IDS.length + 1 ? edges : DEFAULT_BAND_EDGES;
  const out: number[] = [];
  for (let i = 0; i < src.length; i++) {
    const v = Number(src[i]);
    const prev = i ? out[i - 1] : 10;
    out.push(Math.max(i ? prev + 1 : 10, Math.min(nyquist, Number.isFinite(v) ? v : DEFAULT_BAND_EDGES[i])));
  }
  return out;
}

/**
 * Band powers (linear, summed bin power) for the 8 bands. Bins are assigned by their centre frequency; a band
 * narrower than one bin (sub-bass at small FFT sizes) takes the nearest bin, so it is never silently empty.
 */
export function bandPowers(s: SpectrumRead, edges: readonly number[], out = new Float64Array(BAND_IDS.length)): Float64Array {
  out.fill(0);
  const bins = s.db.length;
  const nyq = s.binHz * bins;
  for (let b = 0; b < BAND_IDS.length; b++) {
    const lo = Math.min(edges[b], nyq);
    const hi = Math.min(edges[b + 1], nyq);
    if (hi <= lo) continue;
    let i0 = Math.max(1, Math.ceil(lo / s.binHz - 0.5));
    let i1 = Math.min(bins - 1, Math.floor(hi / s.binHz - 0.5));
    if (i1 < i0) i0 = i1 = Math.max(1, Math.min(bins - 1, Math.round((lo + hi) / 2 / s.binHz)));
    let p = 0;
    for (let i = i0; i <= i1; i++) {
      const db = s.db[i];
      if (Number.isFinite(db) && db > MIN_DB) p += Math.pow(10, db / 10);
    }
    out[b] = p;
  }
  return out;
}

/** Spectral "brightness": share of power above 2 kHz (0..1). */
export function brightnessOf(powers: Float64Array, edges: readonly number[]): number {
  let total = 0;
  let hi = 0;
  for (let b = 0; b < powers.length; b++) {
    total += powers[b];
    if (edges[b] >= 2000) hi += powers[b];
  }
  return total > 0 ? hi / total : 0;
}

/** One-pole follower coefficient for a time constant (ms) over dt (s). */
export const coef = (ms: number, dtS: number) => (ms <= 0 ? 1 : 1 - Math.exp(-dtS / (ms / 1000)));

/** Normalise a dB value against an adaptive peak over a dynamic range → 0..1. */
export function normaliseDb(db: number, peakDb: number, rangeDb: number, floorDb: number): number {
  if (db <= floorDb) return 0;
  const range = Math.max(6, rangeDb);
  return clamp01((db - (peakDb - range)) / range);
}

/** Sensitivity 0..1 (0.5 neutral) as a response exponent: higher sensitivity lifts quieter signals. */
export const sensitivityGamma = (s: number) => Math.pow(4, 1 - 2 * clamp01(s)); // 0 → 4, 0.5 → 1, 1 → 0.25

/** Attack / release envelope + extra smoothing for one value (state kept by the caller). */
export function follow(state: { env: number; smooth: number }, target: number, dtS: number, attackMs: number, releaseMs: number, smoothing: number): number {
  const k = target > state.env ? coef(attackMs, dtS) : coef(releaseMs, dtS);
  state.env += (target - state.env) * k;
  const sm = clamp01(smoothing);
  state.smooth = sm > 0 ? state.smooth + (state.env - state.smooth) * coef(20 + 480 * sm * sm, dtS) : state.env;
  return state.smooth;
}

/** Per-band analysis state for one source (no allocation per frame). */
export class BandAnalyser {
  private peakDb = new Float64Array(BAND_IDS.length).fill(-30);
  private env = BAND_IDS.map(() => ({ env: 0, smooth: 0 }));
  private peakHold = new Float64Array(BAND_IDS.length);
  private powers = new Float64Array(BAND_IDS.length);
  private levelPeakDb = -30;
  private onsetPrev = 0;
  private onsetTimes: number[] = [];
  private lastOnset = -1;
  // Phase L5: absolute evidence, kept apart from the fast automatic gain.
  /** Tracked background noise floor per band (dBFS): follows dips quickly, rises slowly. */
  private noiseDb = new Float64Array(BAND_IDS.length).fill(-90);
  /** Long-term reference per band (dBFS): a slow average of the band while it sounds (rises over ~3 s, falls over ~30 s); frozen in silence. */
  private refDb = new Float64Array(BAND_IDS.length).fill(-120);
  private presentT = BAND_IDS.map(() => ({ on: false, for: 0 }));
  private levelRefDb = -120;
  private levelEnvDb = -120;
  /** Silence-gate envelope (dB): follows rises at once, falls 60 dB/s — gaps between notes don't count as silence, a real stop does within ~1 s. */
  private gateDb = -120;
  /** Low end (≤ 120 Hz: kick and bass instruments, not vocal / melodic fundamentals): envelope, reference, presence. */
  private lowEnvDb = -120;
  private lowEnvP = 0;
  private levelEnvP = 0;
  private levelSlowP = 0;
  private hfSlowP = 0;
  /** Smoothed absolute high-frequency level (4–12 kHz, dBFS, ~1 s): hats, risers and rolls — a build cue. */
  hfSlowDb = -120;
  private lowRefDb = -120;
  private lowNoiseDb = -90;
  private lowT = { on: false, for: 0 };
  lowPresence = 0;
  lowPresent = false;
  /** Smoothed absolute level (dBFS, ~1 s) — for build detection (a rise in real level, not in auto-gained level). */
  levelSlowDb = -120;
  /** Seconds of continuous silence (gate closed) and when the baseline was last re-established. */
  private silentFor = 0;
  private recoverUntil = -1;
  private prevDb = new Float64Array(BAND_IDS.length).fill(-120);
  /** Seconds of analysis time (for onset rate). */
  private t = 0;
  frame: Record<BandId, BandFrame> = Object.fromEntries(BAND_IDS.map((b) => [b, { level: 0, raw: 0, peak: 0, db: MIN_DB }])) as Record<BandId, BandFrame>;
  level = 0;
  levelDb = MIN_DB;
  onsetRate = 0;
  brightness = 0;
  /** Phase L5: the silence gate is closed (RMS below `silenceDb`). */
  silent = true;
  /** Phase L5: overall level against its long-term reference, 0..1 (not auto-gained). */
  levelRel = 0;
  /** Phase L5: spectral change (positive dB flux over the bands, smoothed, 0..1). */
  flux = 0;

  reset(): void {
    this.peakDb.fill(-30);
    for (const e of this.env) e.env = e.smooth = 0;
    this.peakHold.fill(0);
    this.levelPeakDb = -30;
    this.onsetTimes = [];
    this.level = 0;
    this.onsetRate = 0;
    this.noiseDb.fill(-90);
    this.refDb.fill(-120);
    for (const p of this.presentT) {
      p.on = false;
      p.for = 0;
    }
    this.levelRefDb = this.levelEnvDb = this.gateDb = this.levelSlowDb = -120;
    this.lowEnvDb = this.lowRefDb = -120;
    this.lowEnvP = this.levelEnvP = this.levelSlowP = this.hfSlowP = 0;
    this.hfSlowDb = -120;
    this.lowNoiseDb = -90;
    this.lowT.on = false;
    this.lowT.for = 0;
    this.lowPresence = 0;
    this.lowPresent = false;
    this.silentFor = 0;
    this.recoverUntil = -1;
    this.silent = true;
    this.levelRel = 0;
    this.flux = 0;
    this.prevDb.fill(-120);
    for (const b of BAND_IDS) this.frame[b] = { level: 0, raw: 0, peak: 0, db: MIN_DB };
  }

  /**
   * Analyse one read (or null = no signal path: everything decays to 0). `powersIn` lets a caller pass summed band
   * powers (combined decks) instead of a single read.
   *
   * Phase L5 separates the evidence: `db` (absolute) · `noiseDb` (tracked floor) · `refDb` (long-term reference) ·
   * `presence` / `present` (absolute, hysteresis) · `level` (relative, auto-gained — for lively mappings only).
   * Automatic gain is limited (`maxGainDb` below the long-term reference) and frozen while the silence gate is
   * closed; after ≥ 3 s of silence (a stop, a gap between tracks) the baseline is re-established from the new
   * material instead of being compared with the old track.
   */
  update(read: SpectrumRead | null, settings: BandSettings, dtS: number, powersIn?: Float64Array, rmsIn?: number): void {
    this.t += dtS;
    const edges = settings.edges;
    const powers = powersIn ?? (read ? bandPowers(read, edges, this.powers) : this.powers.fill(0));
    const rms = rmsIn ?? read?.rms ?? 0;
    this.levelDb = rms > 1e-9 ? 20 * Math.log10(rms) : MIN_DB;
    const silenceDb = settings.silenceDb ?? -60;
    const maxGain = settings.maxGainDb ?? 24;
    const presRange = settings.presenceRangeDb ?? 14;
    const wasSilent = this.silent;
    this.gateDb = this.levelDb > this.gateDb ? this.levelDb : Math.max(MIN_DB, this.gateDb - 60 * dtS);
    this.silent = this.gateDb < silenceDb;
    if (this.silent) this.silentFor += dtS;
    // Baseline recovery: the first sound ever, or after a gap of 3 s or more, starts a fresh reference (the long-term
    // references follow it quickly for 4 s instead of comparing new material with the previous track).
    else if (wasSilent) {
      if (this.recoverUntil < 0 || this.silentFor >= 3) this.recoverUntil = this.t + 4;
      this.silentFor = 0;
    }
    const recovering = this.t < this.recoverUntil;
    const frozen = this.silent;
    const decay = settings.adaptS > 0 ? Math.exp(-dtS / settings.adaptS) : 1;
    /** Slow average while sounding: rises over ~3 s, falls over ~30 s (a transient barely moves it). */
    const slow = (ref: number, v: number) => (recovering ? ref + (v - ref) * coef(v > ref ? 300 : 1000, dtS) : ref + (v - ref) * coef(v > ref ? 3000 : 30000, dtS));
    const gamma = sensitivityGamma(settings.sensitivity);
    let fluxSum = 0;
    for (let b = 0; b < BAND_IDS.length; b++) {
      const db = toDb(powers[b]);
      // Noise floor: follows dips within ~0.5 s, rises at most 1 dB/s (sustained music isn't mistaken for noise).
      if (db < this.noiseDb[b]) this.noiseDb[b] += (db - this.noiseDb[b]) * coef(500, dtS);
      else this.noiseDb[b] = Math.min(db, this.noiseDb[b] + 1 * dtS);
      if (!frozen && db > this.noiseDb[b] + 3) this.refDb[b] = this.refDb[b] < -110 ? db : slow(this.refDb[b], db);
      // Automatic gain, limited: the reference follows the band's recent peak but never more than maxGain dB below
      // its long-term level; frozen in silence.
      if (settings.adaptS > 0) {
        if (!frozen) this.peakDb[b] = Math.max(db, settings.noiseFloorDb + settings.rangeDb * 0.5, this.refDb[b] - maxGain, this.peakDb[b] - (1 - decay) * 40);
      } else this.peakDb[b] = 0;
      // Nothing within 3 dB of the tracked noise floor reads as music.
      const audible = db > this.noiseDb[b] + 3 && !this.silent;
      const raw = audible ? Math.pow(normaliseDb(db, this.peakDb[b], settings.rangeDb, settings.noiseFloorDb), gamma) : 0;
      const level = follow(this.env[b], raw, dtS, settings.attackMs, settings.releaseMs, settings.smoothing);
      this.peakHold[b] = Math.max(raw, this.peakHold[b] * Math.exp(-dtS / 0.6));
      const presence = audible && db > settings.noiseFloorDb + 6 ? clamp01((db - (this.refDb[b] - presRange)) / presRange) : 0;
      // Presence with hysteresis (on ≥ 0.6, off ≤ 0.35) and attack 60 ms / release 250 ms (no flicker on a gap).
      const pt = this.presentT[b];
      const want = pt.on ? presence > 0.35 : presence >= 0.6;
      if (want !== pt.on) {
        pt.for += dtS;
        if (pt.for >= (want ? 0.06 : 0.25)) {
          pt.on = want;
          pt.for = 0;
        }
      } else pt.for = 0;
      if (!this.silent) fluxSum += Math.max(0, db - this.prevDb[b]);
      this.prevDb[b] = db;
      const f = this.frame[BAND_IDS[b]];
      f.level = level;
      f.raw = raw;
      f.peak = this.peakHold[b];
      f.db = db;
      f.presence = presence;
      f.present = pt.on;
      f.noiseDb = this.noiseDb[b];
      f.refDb = this.refDb[b];
    }
    this.flux += (clamp01(fluxSum / 48) - this.flux) * coef(150, dtS);
    // Low end (≤ 120 Hz) from the bins when there is a read; summed sources use sub + a quarter of the bass band.
    let lowP = 0;
    if (read && !powersIn) {
      const top = Math.max(1, Math.floor(120 / read.binHz));
      for (let i = 1; i <= Math.min(top, read.db.length - 1); i++) {
        const d = read.db[i];
        if (Number.isFinite(d) && d > MIN_DB) lowP += Math.pow(10, d / 10);
      }
    } else lowP = powers[0] + 0.25 * powers[1];
    // Envelopes are smoothed in POWER (a gap between notes doesn't drag a dB average down to −120).
    this.lowEnvP += (lowP - this.lowEnvP) * coef(lowP > this.lowEnvP ? 30 : 300, dtS);
    this.lowEnvDb = toDb(this.lowEnvP);
    if (this.lowEnvDb < this.lowNoiseDb) this.lowNoiseDb += (this.lowEnvDb - this.lowNoiseDb) * coef(500, dtS);
    else this.lowNoiseDb = Math.min(this.lowEnvDb, this.lowNoiseDb + 1 * dtS);
    const lowSounding = !this.silent && this.lowEnvDb > Math.max(this.lowNoiseDb + 6, settings.noiseFloorDb + 6);
    // The reference only learns while the low end sounds: a long breakdown is still compared with the track's bass.
    if (!frozen && lowSounding) this.lowRefDb = this.lowRefDb < -110 ? this.lowEnvDb : slow(this.lowRefDb, this.lowEnvDb);
    const lowRange = Math.max(6, Math.min(30, presRange - 2));
    this.lowPresence = lowSounding ? clamp01((this.lowEnvDb - (this.lowRefDb - lowRange)) / lowRange) : 0;
    const lowWant = this.lowT.on ? this.lowPresence > 0.35 : this.lowPresence >= 0.6;
    if (lowWant !== this.lowT.on) {
      this.lowT.for += dtS;
      if (this.lowT.for >= (lowWant ? 0.1 : 0.4)) {
        this.lowT.on = lowWant;
        this.lowT.for = 0;
      }
    } else this.lowT.for = 0;
    this.lowPresent = this.lowT.on;
    // Overall level: RMS against its own adaptive peak (relative to the source, not absolute volume), with the same
    // gain limit and freeze; plus levelRel against the long-term reference (absolute evidence for energy).
    const ms = rms * rms;
    this.levelEnvP += (ms - this.levelEnvP) * coef(ms > this.levelEnvP ? 30 : 300, dtS);
    this.levelSlowP += (this.levelEnvP - this.levelSlowP) * coef(1000, dtS);
    this.levelEnvDb = toDb(this.levelEnvP);
    this.levelSlowDb = toDb(this.levelSlowP);
    this.hfSlowP += (powers[5] + powers[6] - this.hfSlowP) * coef(1000, dtS);
    this.hfSlowDb = this.silent ? MIN_DB : toDb(this.hfSlowP);
    if (!frozen) this.levelRefDb = this.levelRefDb < -110 ? this.levelEnvDb : slow(this.levelRefDb, this.levelEnvDb);
    if (settings.adaptS > 0 && !frozen) this.levelPeakDb = Math.max(this.levelDb, -40, this.levelRefDb - maxGain, this.levelPeakDb - (1 - decay) * 40);
    const lvl = this.silent ? 0 : normaliseDb(this.levelDb, settings.adaptS > 0 ? this.levelPeakDb : 0, settings.rangeDb, settings.noiseFloorDb);
    this.level += (lvl - this.level) * coef(80, dtS);
    const rel = this.silent ? 0 : clamp01((this.levelEnvDb - (this.levelRefDb - 12)) / 18);
    this.levelRel += (rel - this.levelRel) * coef(250, dtS);
    this.brightness += (brightnessOf(powers, edges) - this.brightness) * coef(250, dtS);
    // Onsets: a sharp rise of the low + low-mid energy (kick / snare) — at most one per 120 ms.
    const drive = (this.frame.sub.raw + this.frame.bass.raw + this.frame.lowMid.raw) / 3;
    if (drive - this.onsetPrev > 0.18 && drive > 0.45 && this.t - this.lastOnset > 0.12) {
      this.lastOnset = this.t;
      this.onsetTimes.push(this.t);
    }
    this.onsetPrev += (drive - this.onsetPrev) * coef(40, dtS);
    while (this.onsetTimes.length && this.t - this.onsetTimes[0] > 4) this.onsetTimes.shift();
    this.onsetRate += (this.onsetTimes.length / 4 - this.onsetRate) * coef(500, dtS);
  }

  /**
   * Phase L5: low-end (≤ 120 Hz — kick and bass instruments) presence 0..1 and the present flag, against the low
   * end's own long-term level while it sounds — absolute evidence, not auto-gained. Vocal and melodic fundamentals
   * (above ~120 Hz) don't count as bass.
   */
  bassEvidence(): { presence: number; present: boolean; riseDb: number } {
    return { presence: this.lowPresence, present: this.lowPresent, riseDb: this.lowPresent && this.lowRefDb > -110 ? this.lowEnvDb - this.lowRefDb : 0 };
  }

  /** Phase L5: start a fresh baseline (a new track on the analysed deck): references re-learn from the new material. */
  rebaseline(): void {
    this.recoverUntil = this.t + 4;
    this.lowRefDb = -120;
    this.refDb.fill(-120);
    this.levelRefDb = -120;
  }

  /** Band powers of the last update (linear) — for summing sources. */
  lastPowers(): Float64Array {
    return this.powers;
  }
}

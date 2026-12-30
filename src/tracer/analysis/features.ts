/**
 * Track Tracer analysis, step 1 (T2a): beat-synchronous features. Mono PCM + the reference's beat grid in; per-beat
 * level, band-group levels, spectral centroid and transient strength out. Pure and worker-safe; reuses the Drum
 * Transcriber's FFT band spectrogram and onset flux rather than adding a second DSP stack.
 */
import { bandSpectrogram, toAnalysisRate } from "../../production/drums/dsp";
import { logBands, regionFlux } from "../../production/drums/onsets";

export interface AnalysisGrid { bpm: number; firstBeat: number; beatsPerBar: number }
export interface AnalysisHooks {
  onProgress?(stage: string, fraction: number): void;
  signal?: AbortSignal;
  /** Called at checkpoints (the inline runner yields here; the worker sleeps here when throttled). */
  yieldControl?(): Promise<void>;
}
export class AnalysisAborted extends Error { constructor() { super("Analysis cancelled"); this.name = "AbortError"; } }
export const aborted = (e: unknown): boolean => e instanceof Error && e.name === "AbortError";
export async function checkpoint(hooks: AnalysisHooks, stage: string, fraction: number): Promise<void> {
  if (hooks.signal?.aborted) throw new AnalysisAborted();
  hooks.onProgress?.(stage, Math.max(0, Math.min(1, fraction)));
  if (hooks.yieldControl) await hooks.yieldControl();
  if (hooks.signal?.aborted) throw new AnalysisAborted();
}

/** Band-group boundaries (Hz): low = kick/bass region, mid = body of most instruments and vocals, high = hats/air. */
export const LOW_MAX_HZ = 200, MID_MAX_HZ = 2500;

export interface BeatFeatures {
  analysisRate: number;
  /** Time of beat 0 (the first beat at or after 0 that lies on the bar grid: bar 0 starts here). */
  t0: number; beat: number; beatsPerBar: number;
  count: number;
  rms: Float32Array; low: Float32Array; mid: Float32Array; high: Float32Array; centroid: Float32Array;
  fluxLow: Float32Array; fluxMid: Float32Array; fluxHigh: Float32Array;
  /** Per-beat mean of the log-compressed band magnitudes, beat-major: `bands` values per beat. */
  bandLog: Float32Array; bands: number;
}

const db = (x: number): number => 20 * Math.log10(Math.max(1e-9, x));

/** The bar grid: bars start at `t0` (the downbeat modulo one bar, so the lead-in before bar 1 is part of the grid). */
export function barGrid(grid: AnalysisGrid): { t0: number; beat: number; bar: number } {
  const beat = 60 / grid.bpm, bar = beat * grid.beatsPerBar; const k = Math.floor(grid.firstBeat / bar + 1e-9);
  return { t0: Math.max(0, grid.firstBeat - k * bar), beat, bar };
}

export async function beatFeatures(mono: Float32Array, rate: number, grid: AnalysisGrid, hooks: AnalysisHooks = {}): Promise<BeatFeatures> {
  await checkpoint(hooks, "preparing", 0);
  const { data, rate: r } = toAnalysisRate(mono, rate);
  const duration = data.length / r; const { t0, beat } = barGrid(grid);
  const count = Math.max(0, Math.floor((duration - t0) / beat + 1e-9));
  if (count < grid.beatsPerBar * 2) throw new Error("This audio is too short to analyse its structure (under two bars)");
  const spec = await bandSpectrogram(data, r, { size: 1024, hop: 256, checkpoint: (f) => checkpoint(hooks, "spectrum", f) });
  await checkpoint(hooks, "features", 0);
  const log = logBands(spec); const [fl, fm, fh] = regionFlux(spec, log); const bands = spec.bands;
  const lowBands: number[] = [], midBands: number[] = [], highBands: number[] = [];
  spec.centres.forEach((c, b) => (c < LOW_MAX_HZ ? lowBands : c < MID_MAX_HZ ? midBands : highBands).push(b));
  const out: BeatFeatures = { analysisRate: r, t0, beat, beatsPerBar: grid.beatsPerBar, count, rms: new Float32Array(count), low: new Float32Array(count), mid: new Float32Array(count), high: new Float32Array(count), centroid: new Float32Array(count), fluxLow: new Float32Array(count), fluxMid: new Float32Array(count), fluxHigh: new Float32Array(count), bandLog: new Float32Array(count * bands), bands };
  const mean = (idx: number[], f: number): number => { let s = 0; for (const b of idx) s += spec.data[f * bands + b]; return idx.length ? s / idx.length : 0; };
  for (let k = 0; k < count; k++) {
    const ta = t0 + k * beat, tb = ta + beat; const sa = Math.floor(ta * r), sb = Math.min(data.length, Math.floor(tb * r));
    let sum = 0; for (let i = sa; i < sb; i++) sum += data[i] * data[i]; out.rms[k] = db(Math.sqrt(sum / Math.max(1, sb - sa)));
    const f0 = spec.frameAt(ta), f1 = Math.max(f0 + 1, spec.frameAt(tb)); const n = f1 - f0;
    let l = 0, m = 0, h = 0, c = 0, xl = 0, xm = 0, xh = 0;
    for (let f = f0; f < f1; f++) {
      l += mean(lowBands, f); m += mean(midBands, f); h += mean(highBands, f); xl += fl[f]; xm += fm[f]; xh += fh[f];
      let num = 0, den = 0; for (let b = 0; b < bands; b++) { const v = spec.data[f * bands + b]; num += spec.centres[b] * v; den += v; } c += den > 1e-12 ? num / den : 0;
      for (let b = 0; b < bands; b++) out.bandLog[k * bands + b] += log[f * bands + b] / n;
    }
    out.low[k] = db(l / n); out.mid[k] = db(m / n); out.high[k] = db(h / n); out.centroid[k] = c / n; out.fluxLow[k] = xl / n; out.fluxMid[k] = xm / n; out.fluxHigh[k] = xh / n;
    if (k % 256 === 255) await checkpoint(hooks, "features", k / count);
  }
  return out;
}

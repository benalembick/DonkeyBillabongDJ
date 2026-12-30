/**
 * Rhythm & groove (Phase T3b): a step grid of transient strength in three frequency regions for a few bars of the reference,
 * folded onto 16ths, plus a swing estimate. The regions are low (kick), mid (snare/clap/toms) and high (hats/shakers); when the
 * input is the separated drums stem they are much cleaner than on the full mix. These are band onsets, not recognised drum hits.
 */
import { bandSpectrogram, percentile, toAnalysisRate } from "../../production/drums/dsp";
import { logBands, regionFlux } from "../../production/drums/onsets";
import { barGrid, checkpoint, type AnalysisGrid, type AnalysisHooks } from "./features";

export type GrooveLane = "low" | "mid" | "high";
export const GROOVE_LANES: readonly { id: GrooveLane; label: string }[] = [{ id: "low", label: "Low · kick" }, { id: "mid", label: "Mid · snare / clap" }, { id: "high", label: "High · hats" }];
export const MAX_GROOVE_BARS = 16;

export interface GrooveResult {
  startBar: number; bars: number; stepsPerBar: number;
  /** 0–1 per lane, bar-major: `lanes[lane][bar * stepsPerBar + step]`. */
  lanes: Record<GrooveLane, number[]>;
  /** Mean over the bars, `stepsPerBar` values per lane. */
  average: Record<GrooveLane, number[]>;
  /** Mean lateness of the off-beat 16ths in the high lane as a fraction of a 16th (0 = straight, 0.33 ≈ triplet swing); null when there is too little to tell. */
  swing: number | null;
  /** How closely the bars match the average bar (1 = a perfect loop, lower = the pattern changes bar to bar). */
  repetition: number;
}

export async function grooveGrid(mono: Float32Array, rate: number, grid: AnalysisGrid, startBar: number, bars: number, hooks: AnalysisHooks = {}): Promise<GrooveResult> {
  bars = Math.max(1, Math.min(MAX_GROOVE_BARS, Math.round(bars))); const { t0, bar } = barGrid(grid); const per = Math.max(1, Math.round(grid.beatsPerBar)) * 4; const step = bar / per;
  const begin = t0 + startBar * bar, pad = step; const from = Math.max(0, Math.floor((begin - pad) * rate)), to = Math.min(mono.length, Math.ceil((begin + bars * bar + pad) * rate));
  if (to - from < rate * .5) throw new Error("There is not enough audio here to read a groove");
  await checkpoint(hooks, "groove", 0);
  const { data, rate: r } = toAnalysisRate(mono.subarray(from, to), rate); const offset = from / rate;
  const spec = await bandSpectrogram(data, r, { size: 1024, hop: 256 }); const log = logBands(spec); const flux = regionFlux(spec, log);
  await checkpoint(hooks, "groove", .7);
  const names: GrooveLane[] = ["low", "mid", "high"]; const lanes = { low: [] as number[], mid: [] as number[], high: [] as number[] };
  const swingSamples: { off: number; w: number }[] = [];
  names.forEach((lane, li) => {
    const f = flux[li]; const norm = Math.max(1e-9, percentile(f, .98)); const half = step * .45;
    for (let b = 0; b < bars; b++) for (let s = 0; s < per; s++) {
      const t = begin + b * bar + s * step - offset; const f0 = Math.max(0, spec.frameAt(t - half)), f1 = Math.min(spec.frames - 1, spec.frameAt(t + half));
      let best = 0, at = t; for (let k = f0; k <= f1; k++) if (f[k] > best) { best = f[k]; at = spec.timeOf(k); }
      const v = Math.min(1, best / norm); lanes[lane].push(+v.toFixed(3));
      if (lane === "high" && s % 2 === 1 && v > .35) swingSamples.push({ off: (at - t) / step, w: v });
    }
  });
  const average = { low: [] as number[], mid: [] as number[], high: [] as number[] };
  for (const lane of names) for (let s = 0; s < per; s++) { let sum = 0; for (let b = 0; b < bars; b++) sum += lanes[lane][b * per + s]; average[lane].push(+(sum / bars).toFixed(3)); }
  let swing: number | null = null;
  // Only trust it when most off-beat 16ths actually carry a hat (otherwise the "late" hits are just other sounds).
  if (swingSamples.length >= Math.max(4, Math.ceil(.6 * (per / 2) * bars))) { const w = swingSamples.reduce((a, x) => a + x.w, 0); swing = +(swingSamples.reduce((a, x) => a + x.off * x.w, 0) / w).toFixed(3); }
  // Repetition: how closely each bar's pattern matches the average bar (cosine similarity, 1 = every bar identical).
  const vec = (b: number) => names.flatMap((l) => lanes[l].slice(b * per, (b + 1) * per)); const mean = names.flatMap((l) => average[l]);
  const cos = (a: number[], c: number[]) => { let d = 0, na = 0, nc = 0; for (let i = 0; i < a.length; i++) { d += a[i] * c[i]; na += a[i] * a[i]; nc += c[i] * c[i]; } return na > 0 && nc > 0 ? d / Math.sqrt(na * nc) : 0; };
  let repetition = 0; for (let b = 0; b < bars; b++) repetition += cos(vec(b), mean) / bars;
  await checkpoint(hooks, "groove", 1);
  return { startBar, bars, stepsPerBar: per, lanes, average, swing, repetition: +repetition.toFixed(3) };
}

export const swingLabel = (swing: number | null): string => swing === null ? "not enough off-beat hats to tell" : Math.abs(swing) < .06 ? "straight" : swing > 0 ? (swing < .2 ? "slight swing" : "swung") : "pushed (early off-beats)";

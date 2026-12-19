/**
 * Track Tracer analysis pipeline (pure; runs in analysis.worker.ts, inline as a fallback, and in tests):
 * mono PCM + beat grid → per-beat curves → structure (novelty, phrases, segments, repetition) → suggested sections.
 * No cloud service, no model download. Cancellable and progress-reporting at every checkpoint.
 */
import { validateAudio } from "../../production/drums/transcribe";
import { barGrid, beatFeatures, checkpoint, type AnalysisGrid, type AnalysisHooks } from "./features";
import { analyseStructure } from "./structure";
import { ANALYSIS_ALGORITHM, ANALYSIS_VERSION, gridKey, provenanceOf } from "./status";
import { makeTracerId, sectionLabel, type ReferenceAnalysis, type ReferenceSection } from "../types";


export { ANALYSIS_ALGORITHM, ANALYSIS_VERSION, analysisStatus, fromBase64, gridKey, provenanceOf } from "./status";

export interface AnalysisResult { analysis: ReferenceAnalysis; sections: ReferenceSection[] }
export type AnalyseFn = (mono: Float32Array, rate: number, grid: AnalysisGrid, hooks: { onProgress(stage: string, fraction: number): void; signal: AbortSignal }, options: { throttleMs: number }) => Promise<AnalysisResult>;

const r2 = (a: Float32Array, digits = 2): number[] => Array.from(a, (v) => +v.toFixed(digits));
const toBase64 = (bytes: Uint8Array): string => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };

export async function analyseReference(mono: Float32Array, rate: number, grid: AnalysisGrid, hooks: AnalysisHooks = {}): Promise<AnalysisResult> {
  const started = Date.now();
  if (!(grid.bpm > 0)) throw new Error("Set the reference's BPM and downbeat first: the analysis counts bars on the beat grid");
  validateAudio(mono, rate);
  const wrapped: AnalysisHooks = { ...hooks, onProgress: (stage, fraction) => hooks.onProgress?.(stage, stage === "preparing" ? fraction * .02 : stage === "spectrum" ? .02 + fraction * .7 : stage === "features" ? .72 + fraction * .2 : fraction) };
  const features = await beatFeatures(mono, rate, grid, wrapped);
  await checkpoint(hooks, "structure", .92);
  const result = analyseStructure(features);
  await checkpoint(hooks, "structure", .98);
  const { t0, bar } = barGrid(grid); const barTime = (b: number) => b === 0 ? 0 : t0 + b * bar; const duration = mono.length / rate;
  const seen = new Map<string, number>(); const totals = new Map<string, number>(); result.classes.forEach((c) => totals.set(c.type, (totals.get(c.type) ?? 0) + 1));
  const letters = result.groups.map((g) => String.fromCharCode(65 + g % 26));
  const sections: ReferenceSection[] = result.segments.map((s, i) => {
    const c = result.classes[i]; const index = (seen.get(c.type) ?? 0) + 1; seen.set(c.type, index);
    const same = result.groups.map((g, j) => (g === result.groups[i] && j !== i ? j : -1)).filter((j) => j >= 0);
    return { id: makeTracerId("sec"), name: (totals.get(c.type) ?? 0) > 1 ? `${sectionLabel(c.type)} ${index}` : sectionLabel(c.type), type: c.type, start: barTime(s.startBar), end: i === result.segments.length - 1 ? duration : barTime(s.endBar), notes: same.length ? `Sounds like ${same.map((j) => `section ${j + 1}`).join(", ")} (group ${letters[i]}).` : "", origin: "detected", review: "suggested", confidence: +c.confidence.toFixed(2), provenance: provenanceOf(), reasons: c.reasons, group: letters[i] };
  });
  const q = new Uint8Array(result.ssm.length); for (let i = 0; i < q.length; i++) q[i] = Math.max(0, Math.min(255, Math.round((result.ssm[i] + 1) / 2 * 255)));
  const groupIds = [...new Set(letters)];
  const analysis: ReferenceAnalysis = {
    schemaVersion: 1, algorithm: ANALYSIS_ALGORITHM, algorithmVersion: ANALYSIS_VERSION, analysedAt: Date.now(), elapsedMs: Date.now() - started, gridKey: gridKey(grid), analysisRate: features.analysisRate,
    t0: features.t0, beat: features.beat, beatsPerBar: features.beatsPerBar,
    curves: { rms: r2(features.rms, 1), low: r2(features.low, 1), mid: r2(features.mid, 1), high: r2(features.high, 1), centroid: r2(features.centroid, 0), fluxLow: r2(features.fluxLow, 3), fluxMid: r2(features.fluxMid, 3), fluxHigh: r2(features.fluxHigh, 3) },
    novelty: r2(result.novelty, 3), phrase: result.phrase, ssm: { size: result.bars, data: toBase64(q) },
    groups: groupIds.map((id) => ({ id, sections: letters.map((l, i) => l === id ? i : -1).filter((i) => i >= 0) })),
  };
  hooks.onProgress?.("done", 1);
  return { analysis, sections };
}

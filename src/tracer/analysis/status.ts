/** Light, UI-safe helpers about a stored analysis (no DSP imports). */
import type { ReferenceAnalysis } from "../types";

export const ANALYSIS_ALGORITHM = "dbdj-structure";
export const ANALYSIS_VERSION = 1;
export const provenanceOf = (version = ANALYSIS_VERSION): string => `${ANALYSIS_ALGORITHM} v${version}`;
export const gridKey = (g: { bpm: number; firstBeat: number; beatsPerBar: number }): string => `${g.bpm.toFixed(3)}|${g.firstBeat.toFixed(3)}|${g.beatsPerBar}`;
export const fromBase64 = (text: string): Uint8Array => { const s = atob(text); const out = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i); return out; };

/** Is the stored analysis usable for the document's current grid? */
export function analysisStatus(analysis: ReferenceAnalysis | null, grid: { bpm: number; firstBeat: number; beatsPerBar: number }): { state: "none" | "current" | "stale-grid" | "outdated"; message: string } {
  if (!analysis) return { state: "none", message: "Not analysed yet" };
  if (analysis.algorithmVersion !== ANALYSIS_VERSION || analysis.algorithm !== ANALYSIS_ALGORITHM) return { state: "outdated", message: "Made by an older analysis — re-analyse for current results" };
  if (analysis.gridKey !== gridKey(grid)) return { state: "stale-grid", message: "The beat grid changed since the analysis — its bars no longer line up. Re-analyse." };
  return { state: "current", message: `Analysed ${new Date(analysis.analysedAt).toLocaleString()} (${(analysis.elapsedMs / 1000).toFixed(1)} s)` };
}

/**
 * Analytic bounds of the Electric Organism's branch hierarchy (cinematic workstream WP3A). Pure: no GPU readback, no particle or geometry reconstruction.
 *
 * The shader draws up to 8 levels. Level k is a segment of length L * vis_k in a frame that is rescaled by 1/ratio at every level, so its length in the picture is
 * L * ratio^k. Every level also bends/rotates, so the straight-line sum of the lengths is a conservative upper bound on how far a tip can be from the centre.
 * `reachFactor` (default 0.85, raised from 0.6 after the WP3A measurement showed 0.6 under-covered) turns that upper bound into the typical outer extent of the visible structure; it is verified against rendered structures by the
 * Chromium harness (`framing --part=ob`) and the measured relationship is recorded in docs/architecture/VDJ_AUTOMATIC_FRAMING.md.
 * Units: screen units where the half-height of the frame is 1 (the shader's `p`).
 */
export interface OrganismShape { branchLen?: number; complexity?: number; grow?: number; depthLayer?: number; asym?: number; scale?: number; breathe?: number; symmetry?: number; curvature?: number; brAngle?: number }
export const ORGANISM_REACH_FACTOR = 0.85;
/** The optional deep layer samples the same tree at 0.62x coordinates (so it reaches 1/0.62 further out). */
export const DEEP_LAYER_REACH = 1 / 0.62;
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const fin = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
/** Straight-line sum of the visible segment lengths (the strict upper bound on tip distance), in structure units. */
export function organismUpperReach(p: OrganismShape, bassS: number): number {
  const ratio = clamp(fin(p.branchLen, 0.7), 0.45, 0.92), L = 0.36 * (1 + 0.35 * Math.max(0, fin(bassS, 0)));
  const n = clamp(fin(p.complexity, 6), 2, 8) * clamp(fin(p.grow, 0.9), 0.12, 1);
  return L * (1 + 0.4 * clamp(fin(p.asym, 0), 0, 1)) * (1 - Math.pow(ratio, n)) / (1 - ratio);   // WP7: independent branches may be up to 40 % longer (asym = Branch independence)
}
/** Estimated outer radius of the structure in screen units (half-height = 1). */
export function organismRadius(p: OrganismShape, bassS: number, beatS: number, reachFactor = ORGANISM_REACH_FACTOR): number {
  return Math.max(0.3, fin(p.scale, 1)) * (1 + fin(p.breathe, 0.7) * 0.09) * (1 + 0.18 * Math.max(0, fin(bassS, 0)) + 0.08 * Math.max(0, fin(beatS, 0))) * (fin(p.depthLayer, 0) > 0.5 ? DEEP_LAYER_REACH : 1) * organismUpperReach(p, bassS) * reachFactor;
}

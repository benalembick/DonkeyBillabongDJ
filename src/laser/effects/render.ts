/** Effect state → drawable virtual preview (and Virtual Stage test look). Approximate and illustrative by definition. */
import type { LaserPath } from "../patterns";
import { virtualPaths } from "../patterns";
import { sanitiseTransform, transformPaths, type PreviewTransform } from "../preview";
import type { EvalState } from "./evaluator";

export function stateTransform(st: EvalState): PreviewTransform {
  const p = st.params;
  const zoom = typeof p.zoom === "number" ? p.zoom : 0.5;
  return sanitiseTransform({ rotation: p.rotation, flipH: p.flipH, flipV: p.flipV, posH: p.posH, posV: p.posV, size: (typeof p.size === "number" ? p.size : 0.8) * (0.5 + zoom), colour: p.colour });
}

/** Keep the first `f` (0…1) of the total path length — the draw-on visual of "pattern animation". */
export function trimPaths(paths: readonly LaserPath[], f: number): LaserPath[] {
  if (f >= 0.999) return paths.map((p) => ({ ...p, pts: [...p.pts] }));
  if (f <= 0) return [];
  const len = (p: LaserPath) => p.pts.reduce((a, q, i) => (i ? a + Math.hypot(q[0] - p.pts[i - 1][0], q[1] - p.pts[i - 1][1]) : 0), 0);
  let left = paths.reduce((a, p) => a + len(p), 0) * f;
  const out: LaserPath[] = [];
  for (const p of paths) {
    const pts: [number, number][] = p.pts.length ? [p.pts[0]] : [];
    for (let i = 1; i < p.pts.length && left > 0; i++) {
      const d = Math.hypot(p.pts[i][0] - p.pts[i - 1][0], p.pts[i][1] - p.pts[i - 1][1]);
      if (d <= left) { pts.push(p.pts[i]); left -= d; } else { const t = left / d; pts.push([p.pts[i - 1][0] + (p.pts[i][0] - p.pts[i - 1][0]) * t, p.pts[i - 1][1] + (p.pts[i][1] - p.pts[i - 1][1]) * t]); left = 0; }
    }
    if (pts.length > 1) out.push({ pts, closed: false });
    if (left <= 0) break;
  }
  return out;
}

/** Paths to draw for a state. Fixture slots draw nothing unless the operator chose an approximate virtual stand-in (resolver). */
export function drawState(st: EvalState, resolve: (patternRef: string) => string | LaserPath[] | null = (r) => (r.startsWith("virtual/") ? r : null)): LaserPath[] {
  if (st.params.blackout === true || !st.pattern) return [];
  const id = resolve(st.pattern);
  if (!id) return [];
  const anim = typeof st.params.patternAnim === "number" ? st.params.patternAnim : 1;
  const base = typeof id === "string" ? virtualPaths(id.replace(/^virtual\//, "")) : id;
  return transformPaths(trimPaths(base, anim), stateTransform(st));
}

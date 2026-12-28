/** Creative Studio WP6: easing curves. Pure functions of progress 0..1; output is bounded (overshoot is limited) so a curve can never push a property outside what its own range allows. */
export const EASE_IDS = ["linear", "step", "in-quad", "out-quad", "inout-quad", "in-cubic", "out-cubic", "inout-cubic", "in-sine", "out-sine", "inout-sine", "in-expo", "out-expo", "inout-expo", "in-back", "out-back", "inout-back", "in-bounce", "out-bounce", "out-elastic", "bezier"] as const;
export type EaseId = (typeof EASE_IDS)[number];
export const EASE_LABELS: Record<EaseId, string> = {
  linear: "Linear", step: "Step (hold)", "in-quad": "Ease in (quad)", "out-quad": "Ease out (quad)", "inout-quad": "Ease in/out (quad)", "in-cubic": "Ease in (cubic)", "out-cubic": "Ease out (cubic)", "inout-cubic": "Ease in/out (cubic)",
  "in-sine": "Ease in (sine)", "out-sine": "Ease out (sine)", "inout-sine": "Ease in/out (sine)", "in-expo": "Ease in (expo)", "out-expo": "Ease out (expo)", "inout-expo": "Ease in/out (expo)", "in-back": "Back in", "out-back": "Back out", "inout-back": "Back in/out",
  "in-bounce": "Bounce in", "out-bounce": "Bounce out", "out-elastic": "Elastic out", bezier: "Custom Bézier",
};
export type Bezier = [number, number, number, number];
export const DEFAULT_BEZIER: Bezier = [0.25, 0.1, 0.25, 1];
/** Overshoot allowed beyond 0..1 (a curve value outside this range is clamped). */
export const MAX_OVERSHOOT = 0.35;

const c1 = 1.70158, c3 = c1 + 1, c2 = c1 * 1.525;
function outBounce(x: number): number { const n = 7.5625, d = 2.75; if (x < 1 / d) return n * x * x; if (x < 2 / d) return n * (x -= 1.5 / d) * x + 0.75; if (x < 2.5 / d) return n * (x -= 2.25 / d) * x + 0.9375; return n * (x -= 2.625 / d) * x + 0.984375; }

export function clampBezier(b: ArrayLike<number> | undefined): Bezier {
  const d = DEFAULT_BEZIER; const f = (v: unknown, lo: number, hi: number, k: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d[k]);
  return [f(b?.[0], 0, 1, 0), f(b?.[1], -0.5, 1.5, 1), f(b?.[2], 0, 1, 2), f(b?.[3], -0.5, 1.5, 3)];
}
function bezierY(b: Bezier, x: number): number {
  // Solve x(t) = x with bisection (monotonic because x1,x2 are clamped to 0..1).
  const [x1, y1, x2, y2] = b; let lo = 0, hi = 1, t = x;
  const cx = (u: number) => 3 * (1 - u) * (1 - u) * u * x1 + 3 * (1 - u) * u * u * x2 + u * u * u;
  for (let i = 0; i < 22; i++) { t = (lo + hi) / 2; if (cx(t) < x) lo = t; else hi = t; }
  return 3 * (1 - t) * (1 - t) * t * y1 + 3 * (1 - t) * t * t * y2 + t * t * t;
}

export function ease(id: EaseId, p: number, bez?: ArrayLike<number>): number {
  const x = Math.max(0, Math.min(1, Number.isFinite(p) ? p : 0));
  let y: number;
  switch (id) {
    case "linear": y = x; break;
    case "step": y = x >= 1 ? 1 : 0; break;
    case "in-quad": y = x * x; break;
    case "out-quad": y = 1 - (1 - x) * (1 - x); break;
    case "inout-quad": y = x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2; break;
    case "in-cubic": y = x * x * x; break;
    case "out-cubic": y = 1 - Math.pow(1 - x, 3); break;
    case "inout-cubic": y = x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; break;
    case "in-sine": y = 1 - Math.cos((x * Math.PI) / 2); break;
    case "out-sine": y = Math.sin((x * Math.PI) / 2); break;
    case "inout-sine": y = -(Math.cos(Math.PI * x) - 1) / 2; break;
    case "in-expo": y = x === 0 ? 0 : Math.pow(2, 10 * x - 10); break;
    case "out-expo": y = x === 1 ? 1 : 1 - Math.pow(2, -10 * x); break;
    case "inout-expo": y = x === 0 ? 0 : x === 1 ? 1 : x < 0.5 ? Math.pow(2, 20 * x - 10) / 2 : (2 - Math.pow(2, -20 * x + 10)) / 2; break;
    case "in-back": y = c3 * x * x * x - c1 * x * x; break;
    case "out-back": y = 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); break;
    case "inout-back": y = x < 0.5 ? (Math.pow(2 * x, 2) * ((c2 + 1) * 2 * x - c2)) / 2 : (Math.pow(2 * x - 2, 2) * ((c2 + 1) * (x * 2 - 2) + c2) + 2) / 2; break;
    case "in-bounce": y = 1 - outBounce(1 - x); break;
    case "out-bounce": y = outBounce(x); break;
    case "out-elastic": { const c4 = (2 * Math.PI) / 3; y = x === 0 ? 0 : x === 1 ? 1 : Math.pow(2, -10 * x) * Math.sin((x * 10 - 0.75) * c4) + 1; break; }
    case "bezier": y = bezierY(clampBezier(bez), x); break;
    default: y = x;
  }
  return Math.max(-MAX_OVERSHOOT, Math.min(1 + MAX_OVERSHOOT, y));
}
export const isEaseId = (x: unknown): x is EaseId => typeof x === "string" && (EASE_IDS as readonly string[]).includes(x);

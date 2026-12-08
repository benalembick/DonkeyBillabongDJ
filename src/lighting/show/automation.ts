/**
 * Automation lanes (Phase L4B core, used from L4A): keyframe sampling by binary search. Pure — the value at a
 * position never depends on how the playhead got there, so seeks need no replay.
 *
 *  continuous lanes: hold / linear / smooth / ease-in / ease-out / ease-in-out between keyframes;
 *  colour lanes:     the same shapes, blended in RGB;
 *  option lanes:     always hold — a discrete parameter (gobo, prism, colour wheel…) only ever switches between
 *                    documented options, never sweeps through the slots in between.
 * Before the first keyframe a lane holds the first value; after the last, the last value.
 */
import { hexToRgb } from "../performance/effects";
import type { AutomationLane, Interp, Keyframe } from "./types";

export function ease(interp: Interp, x: number): number {
  const t = x <= 0 ? 0 : x >= 1 ? 1 : x;
  switch (interp) {
    case "hold":
      return 0;
    case "smooth":
      return t * t * (3 - 2 * t);
    case "easeIn":
      return t * t;
    case "easeOut":
      return 1 - (1 - t) * (1 - t);
    case "easeInOut":
      return t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t);
    default:
      return t;
  }
}

/** Index of the last keyframe at or before t (-1 if none). Keyframes are sorted by t. */
export function keyIndex(k: readonly Keyframe[], t: number): number {
  let lo = 0;
  let hi = k.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (k[mid].t <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

const toHex = (r: number, g: number, b: number) => "#" + [r, g, b].map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, "0")).join("");

/** Value of a lane at time t, or null if the lane is disabled or empty. */
export function sampleLane(lane: AutomationLane, t: number): number | string | null {
  const k = lane.keyframes;
  if (!lane.enabled || !k.length) return null;
  const i = keyIndex(k, t);
  if (i < 0) return k[0].v;
  const a = k[i];
  const b = k[i + 1];
  if (!b || a.interp === "hold" || typeof a.v !== typeof b.v) return a.v;
  const span = b.t - a.t;
  const x = span > 0 ? ease(a.interp, (t - a.t) / span) : 1;
  if (typeof a.v === "number" && typeof b.v === "number") return a.v + (b.v - a.v) * x;
  if (typeof a.v === "string" && typeof b.v === "string" && a.v.startsWith("#") && b.v.startsWith("#")) {
    const p = hexToRgb(a.v);
    const q = hexToRgb(b.v);
    // hexToRgb gives 0..1 components.
    return toHex((p.r + (q.r - p.r) * x) * 255, (p.g + (q.g - p.g) * x) * 255, (p.b + (q.b - p.b) * x) * 255);
  }
  return a.v; // option names: hold
}

/** Insert or replace a keyframe at t (within `eps` beats), keeping the lane sorted and bounded. */
export function setKeyframe(lane: AutomationLane, kf: Keyframe, max: number, eps = 1e-6): AutomationLane {
  const ks = lane.keyframes.filter((k) => Math.abs(k.t - kf.t) > eps);
  ks.push(kf);
  ks.sort((a, b) => a.t - b.t);
  return { ...lane, keyframes: ks.slice(0, max) };
}

/**
 * Thin a dense lane (recorded automation): drop keyframes that a straight line between their neighbours already
 * reproduces within `tolerance`. Option / colour lanes keep only value changes.
 */
export function simplifyKeyframes(ks: readonly Keyframe[], tolerance = 0.01): Keyframe[] {
  if (ks.length <= 2) return [...ks];
  const out: Keyframe[] = [ks[0]];
  for (let i = 1; i < ks.length - 1; i++) {
    const prev = out[out.length - 1];
    const cur = ks[i];
    const next = ks[i + 1];
    if (typeof cur.v !== "number" || typeof prev.v !== "number" || typeof next.v !== "number") {
      if (cur.v !== prev.v) out.push(cur);
      continue;
    }
    const span = next.t - prev.t;
    const expect = span > 0 ? prev.v + (next.v - prev.v) * ((cur.t - prev.t) / span) : prev.v;
    if (Math.abs(expect - cur.v) > tolerance) out.push(cur);
  }
  out.push(ks[ks.length - 1]);
  return out;
}

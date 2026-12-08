/**
 * Pure gesture maths for the software arrangement / automation editors (Phase L5A §8–9). Kept free of React so the
 * pixel → beat conversions, snapping and clamping that decide what a drag commits can be unit-tested. The editors
 * pass the results straight to the ShowStudio editing API (which also snaps and validates — these helpers decide
 * only what the gesture *asked for*).
 */
import type { LightingShow } from "./types";

/** Track row height in the arrangement editor, px (a vertical drag of one row moves the clip one track). */
export const ROW_PX = 44;
/** Automation lane height, px. */
export const LANE_PX = 96;
/** Movement below this many px is a click, not a drag. */
export const DRAG_SLOP_PX = 2;

type Snap = (beats: number) => number;

/** A clip-move gesture: beats (snapped) and whole tracks. */
export function moveGesture(dxPx: number, dyPx: number, ppb: number, snap: Snap): { beats: number; tracks: number } {
  return { beats: snap(dxPx / ppb), tracks: Math.round(dyPx / ROW_PX) };
}

/** An edge-trim gesture → the resizeClip argument (null = a click, nothing to commit). */
export function trimGesture(clip: { start: number; length: number }, side: "left" | "right", dxPx: number, ppb: number): { start: number } | { length: number } | null {
  if (Math.abs(dxPx) < DRAG_SLOP_PX) return null;
  const db = dxPx / ppb;
  return side === "left" ? { start: clip.start + db } : { length: Math.max(1 / 16, clip.length + db) };
}

/** A ruler loop gesture → the setLoopRegion argument (null = too short to be a loop). */
export function loopGesture(kind: "loop-new" | "loop-start" | "loop-end", from: number, at: number, loop: LightingShow["loop"], snap: Snap): Partial<LightingShow["loop"]> | null {
  if (kind === "loop-new") {
    const a = snap(Math.min(from, at));
    const b = snap(Math.max(from, at));
    return b - a >= 1 ? { enabled: true, start: a, end: b } : null;
  }
  if (kind === "loop-start") return { start: Math.min(snap(at), loop.end - 1) };
  return { end: Math.max(snap(at), loop.start + 1) };
}

/** A keyframe drag → its new time (snapped, inside the lane) and, for continuous lanes, its new value (0..1, 2 dp). */
export function keyframeGesture(t0: number, v0: number, dxPx: number, dyPx: number, ppb: number, span: number, snap: Snap, continuous: boolean): { t: number; v: number | null } | null {
  if (Math.abs(dxPx) < DRAG_SLOP_PX && Math.abs(dyPx) < DRAG_SLOP_PX) return null;
  const t = snap(Math.max(0, Math.min(span, t0 + dxPx / ppb)));
  const v = continuous && Math.abs(dyPx) >= DRAG_SLOP_PX ? Math.round(Math.max(0, Math.min(1, v0 - dyPx / LANE_PX)) * 100) / 100 : null;
  return { t, v };
}

/** Where a keyframe value is drawn (0 = bottom, 1 = top). Options are spread evenly; colours sit mid-lane. */
export function keyframeHeight(v: number | string, kind: "continuous" | "colour" | "option" | undefined, options: readonly string[]): number {
  if (typeof v === "number") return Math.max(0, Math.min(1, v));
  if (kind === "option") return Math.max(0, options.indexOf(v)) / Math.max(1, options.length - 1);
  return 0.5;
}

/** The value a click at height y (0..1) creates: continuous → y (2 dp); option → the nearest DOCUMENTED option
 * (null when the fixtures document none — never a guess); colour → white. */
export function keyframeValueAt(y: number, kind: "continuous" | "colour" | "option" | undefined, options: readonly string[]): number | string | null {
  if (kind === "colour") return "#ffffff";
  if (kind === "option") return options.length ? options[Math.round(Math.max(0, Math.min(1, y)) * (options.length - 1))] : null;
  return Math.round(Math.max(0, Math.min(1, y)) * 100) / 100;
}

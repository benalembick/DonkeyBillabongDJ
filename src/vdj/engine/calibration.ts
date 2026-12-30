/**
 * VDJ Studio calibration sequences (V1.2G). Pure data: each step says what to draw (via the same Draw model the scenes use) and
 * how long. Calibration is silent (never plays audio), never flashes, and every step is within the active safety profile because
 * it is rendered through the engine like any other scene. Hazardous patterns do NOT exist here (see assess.ts fixtures, offline only).
 */
import type { Draw } from "./scenes";

export interface CalibrationStep { id: string; label: string; seconds: number; what: string; draw: Draw }
const empty = (fill: number): Draw => ({ background: [0, 0, 0], fill, items: [], shaderLoops: 0, particleCount: 0 });
const bars = (n: number): Draw => ({ ...empty(0), items: Array.from({ length: n }, (_, i) => ({ x: (i / (n - 1)) * 1.8 - 0.9, y: 0, s: 0.05, r: 0, l: i / (n - 1) })) });

export const CALIBRATION_STEPS: readonly CalibrationStep[] = Object.freeze([
  { id: "black", label: "Black level", seconds: 5, what: "Whole frame black. Confirms blackout is truly dark and shows any light leak.", draw: empty(0) },
  { id: "grey-ramp", label: "Grey ramp", seconds: 8, what: "Eight grey steps from dark to the profile's brightness ceiling. Every step should be distinguishable.", draw: bars(8) },
  { id: "mid-grey", label: "Mid grey", seconds: 5, what: "A steady mid grey at 25 % brightness. Check even illumination.", draw: empty(0.25) },
  { id: "motion", label: "Slow motion", seconds: 8, what: "A few slow-moving shapes at the profile's motion cap. No flashing.", draw: { ...bars(5), shaderLoops: 0 } },
  { id: "frame-edge", label: "Frame edge", seconds: 5, what: "Items placed at the edges to check cropping and overscan.", draw: { ...empty(0), items: [-0.95, 0.95].flatMap((x) => [-0.95, 0.95].map((y) => ({ x, y, s: 0.04, r: 0, l: 0.4 }))) } },
]);
export const CALIBRATION_TOTAL_S = CALIBRATION_STEPS.reduce((a, s) => a + s.seconds, 0);
export function stepAt(tS: number): CalibrationStep | null {
  if (!Number.isFinite(tS) || tS < 0) return null;
  let acc = 0;
  for (const s of CALIBRATION_STEPS) {
    acc += s.seconds;
    if (tS < acc) return s;
  }
  return null;
}

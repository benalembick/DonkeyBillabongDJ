/**
 * Shared analytic particle-field helpers (CV2B.3B.1). The attraction centres of the analytic particle fields are computed ONCE per frame here (double precision, deterministic
 * from the formation seed) and handed to the shader as uniforms, so the GPU does not recompute them per pixel and the camera service can track the very same centres.
 * Also home of the reference perspective projection used by the tests (it is the same geometry the Cosmic Drift shader evaluates per pixel).
 */
const TAU = Math.PI * 2;
const fract = (v: number) => v - Math.floor(v);
export interface Centre { x: number; y: number }
/** World-xy positions of up to 4 attraction centres. fieldR is the already scaled radius (control x 1.3). */
export function analyticCentres(seed: number, orbitPhase: number, fieldR: number): Centre[] {
  const out: Centre[] = [];
  for (let j = 0; j < 4; j++) {
    const hx = fract(Math.sin(j * 12.9898 + seed) * 43758.5453), hy = fract(Math.sin(j * 78.233 + seed * 0.3) * 43758.5453);
    const ang = hx * TAU + orbitPhase * (0.1 + 0.04 * j) * (hy > 0.5 ? 1 : -1);
    const k = (0.7 + 1.5 * hy) * fieldR * 1.2 * (1 + 0.25 * Math.sin(orbitPhase * 0.2 + j));
    out.push({ x: Math.cos(ang) * k, y: Math.sin(ang) * 0.7 * k });
  }
  return out;
}
export const centreMean = (c: readonly Centre[], n: number): Centre => { const m = Math.max(1, Math.min(4, Math.round(n))); let x = 0, y = 0; for (let i = 0; i < m; i++) { x += c[i].x; y += c[i].y; } return { x: x / m, y: y / m }; };
export const COSMIC_FOV = 1.25;
/** Perspective projection of a world point onto the screen (screen units, vertical range +-1) for a camera at (cx, cy, cz) with the given field-of-view factor. null = behind the camera. */
export function projectPoint(px: number, py: number, pz: number, cx: number, cy: number, cz: number, fovFactor = 1): { x: number; y: number; depth: number } | null {
  const d = pz - cz; if (d <= 0.05) return null; const f = COSMIC_FOV / fovFactor; return { x: ((px - cx) / d) * f, y: ((py - cy) / d) * f, depth: d };
}

/**
 * VDJ Studio engineering scenes (V1.2B). These are NOT factory presets (V1.4): they exist to exercise the engine, the quality
 * ladder, the safety path and the benchmark. Each scene is declared as data + a pure `frame()` that turns a RenderState into a
 * draw description; the Three.js adapter (ThreeRenderer.ts) only knows how to draw that description.
 *
 * Every scene must: be deterministic for (seed, animT, params, audio); use only bounded counts; and route any beat/onset
 * luminance modulation through the safety limits it is given (see `drive()`), never directly.
 */
import type { RenderState } from "../contracts/render";

export type SceneId = "eng.solid" | "eng.geometry" | "eng.reactive" | "eng.particles" | "eng.shader";
export const SCENE_IDS: readonly SceneId[] = ["eng.solid", "eng.geometry", "eng.reactive", "eng.particles", "eng.shader"];
export const MAX_PARTICLES = 20000;
export const MAX_SHADER_LOOPS = 64;

export interface Draw {
  background: [number, number, number];
  /** Solid fill luminance multiplier (applied to the whole frame). */
  fill: number;
  /** Instances to draw (positions normalised -1..1) — bounded. */
  items: { x: number; y: number; s: number; r: number; l: number }[];
  /** Fragment workload (loop count) for the adjustable shader scene. */
  shaderLoops: number;
  particleCount: number;
  /** Production preset program (V1.4). When present the renderer draws it instead of the engineering primitives. */
  program?: ProgramDraw;
}
export interface ProgramDraw {
  /** Key into the shader table (shaders.ts FRAGMENTS) or "galaxy" for the particle program. */
  id: string;
  kind: "quad" | "points" | "ribbons" | "feedback";
  /** Number of particles for kind "points" (bounded by the renderer). */
  count: number;
  /** Deterministic seed for generated geometry (particle seeds). */
  seed?: number;
  uniforms: Record<string, number | number[] | Float32Array>;
}

export interface SceneDef {
  id: SceneId;
  label: string;
  /** Parameter schema: default and range. Unknown params are ignored. */
  params: Record<string, { def: number; min: number; max: number }>;
  frame(s: RenderState): Draw;
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
/** Deterministic PRNG (mulberry32). */
export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const param = (s: RenderState, def: SceneDef, k: string): number => {
  const p = def.params[k];
  const v = s.params[k];
  return clamp(Number.isFinite(v) ? v : p.def, p.min, p.max);
};
/** The one sanctioned way a scene turns audio into a luminance drive: capped by the resolved safety values. */
export function drive(s: RenderState, raw: number): number {
  return clamp(raw, 0, 1) * clamp(s.safety.beatPulse, 0, 1);
}
const base = (s: RenderState, fill: number): Draw => ({ background: [0, 0, 0], fill: clamp(fill, 0, s.safety.brightness) * s.safety.intensity, items: [], shaderLoops: 0, particleCount: 0 });

const solid: SceneDef = {
  id: "eng.solid", label: "Solid colour", params: { level: { def: 0.3, min: 0, max: 1 } },
  frame(s) { return base(s, param(s, solid, "level")); },
};
const geometry: SceneDef = {
  id: "eng.geometry", label: "Moving geometry", params: { count: { def: 24, min: 1, max: 256 }, speed: { def: 0.3, min: 0, max: 1 } },
  frame(s) {
    const d = base(s, 0);
    const n = Math.round(param(s, geometry, "count") * s.quality.detail) || 1;
    const sp = param(s, geometry, "speed") * s.safety.motion;
    const r = prng(s.seed);
    for (let i = 0; i < n; i++) {
      const a = r() * Math.PI * 2, rad = 0.2 + r() * 0.7;
      d.items.push({ x: Math.cos(a + s.animT * sp * (0.2 + r())) * rad, y: Math.sin(a + s.animT * sp * (0.2 + r())) * rad, s: 0.03 + r() * 0.05, r: s.animT * sp, l: clamp(0.4 * s.safety.brightness, 0, 1) });
    }
    return d;
  },
};
const reactive: SceneDef = {
  id: "eng.reactive", label: "Audio-reactive geometry", params: { count: { def: 32, min: 1, max: 256 } },
  frame(s) {
    const d = base(s, 0);
    const n = Math.round(param(s, reactive, "count") * s.quality.detail) || 1;
    const spec = s.audio?.spectrum ?? null;
    const live = !!s.audio && s.audio.live && !s.audio.silent;
    for (let i = 0; i < n; i++) {
      const bin = spec ? (spec[Math.floor((i / n) * spec.length)] ?? 0) : 0;
      const e = live ? bin : 0; // idle (small, still) when there is no usable audio: nothing is invented
      d.items.push({ x: (i / n) * 2 - 1, y: 0, s: 0.01 + e * 0.4 * s.safety.motion, r: 0, l: clamp(0.15 + drive(s, e) * 0.5, 0, 1) * s.safety.brightness });
    }
    return d;
  },
};
const particles: SceneDef = {
  id: "eng.particles", label: "Bounded particles", params: { count: { def: 2000, min: 0, max: MAX_PARTICLES }, speed: { def: 0.2, min: 0, max: 1 } },
  frame(s) {
    const d = base(s, 0);
    d.particleCount = Math.min(MAX_PARTICLES, Math.round(param(s, particles, "count") * s.quality.detail));
    return d;
  },
};
const shader: SceneDef = {
  id: "eng.shader", label: "Adjustable shader workload", params: { loops: { def: 8, min: 0, max: MAX_SHADER_LOOPS } },
  frame(s) {
    const d = base(s, 0.2);
    d.shaderLoops = Math.round(param(s, shader, "loops"));
    return d;
  },
};
export const SCENES: Readonly<Record<SceneId, SceneDef>> = Object.freeze({ "eng.solid": solid, "eng.geometry": geometry, "eng.reactive": reactive, "eng.particles": particles, "eng.shader": shader });
export const isSceneId = (x: string): x is SceneId => (SCENE_IDS as readonly string[]).includes(x);

/**
 * Autonomous visual evolution (CV2A foundation for the later Classic Visualizer Mode). Pure and deterministic: the same
 * (seed, elapsed evolution time) always yields the same sample, so an evolution can be restarted, replayed and unit-tested.
 *
 * Every channel is a sum of low-frequency sinusoids with seed-derived (incommensurate) frequencies and phases, so values change
 * smoothly and never jump. "Formations" are slow weighted transitions between source-pattern families (spiral / blobs / rings / lines).
 * Evolution only offsets creative parameters; it has no access to luminance and is not part of any safety path.
 */
export interface EvolutionSample {
  /** Rotation-rate offset, -1..1 (the preset scales it). */
  rot: number;
  /** Distortion multiplier offset, -1..1. */
  distort: number;
  /** Colour progression offset (palette phase, unbounded but smooth). */
  colour: number;
  /** Drift direction offset, turns (0..1 wraps). */
  dir: number;
  /** Source-pattern weights, 0..1 each, normalised so the strongest is 1. */
  formation: [number, number, number, number];
  /** Pattern scale offset, -1..1. */
  scale: number;
  /** Pattern complexity offset, -1..1. */
  complexity: number;
}

function mulberry(seed: number): () => number {
  let a = (Math.floor(Math.abs(seed)) ^ 0x9e3779b9) >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

interface Wave { f: number[]; p: number[] }
function waves(seed: number, n: number): Wave[] {
  const r = mulberry(seed);
  return Array.from({ length: n }, () => ({ f: [0.011 + r() * 0.02, 0.023 + r() * 0.03, 0.051 + r() * 0.04], p: [r() * 6.2831853, r() * 6.2831853, r() * 6.2831853] }));
}
const TAU = Math.PI * 2;
const wv = (w: Wave, t: number): number => (Math.sin(TAU * w.f[0] * t + w.p[0]) * 0.55 + Math.sin(TAU * w.f[1] * t + w.p[1]) * 0.3 + Math.sin(TAU * w.f[2] * t + w.p[2]) * 0.15);

const cache = new Map<number, Wave[]>();
function seedWaves(seed: number): Wave[] {
  const key = Math.floor(Math.abs(seed)) % 100000;
  let w = cache.get(key);
  if (!w) { if (cache.size > 16) cache.clear(); w = waves(key, 12); cache.set(key, w); }
  return w;
}

/** Evolution sample at evolution-time `t` seconds (monotonic; the caller advances it by speed and musical influence). */
export function sampleEvolution(seed: number, t: number): EvolutionSample {
  const w = seedWaves(seed);
  const f: number[] = [];
  for (let i = 0; i < 4; i++) {
    // Formation weights are smooth, mostly one dominant family at a time; the power sharpens the dominance and the max keeps a visible pattern.
    const v = Math.max(0, wv(w[6 + i], t) * 0.5 + 0.5);
    f.push(Math.pow(v, 1.8));
  }
  const m = Math.max(0.2, ...f);
  return {
    rot: wv(w[0], t), distort: wv(w[1], t), colour: t * 0.01 * (1 + 0.5 * wv(w[2], t)) + 0.15 * wv(w[2], t * 0.5), dir: wv(w[3], t) * 0.5, scale: wv(w[4], t), complexity: wv(w[5], t),
    formation: [f[0] / m, f[1] / m, f[2] / m, f[3] / m],
  };
}

/** Elapsed-time accumulator: music (energy 0..1) speeds evolution by up to `musical`×; zero speed freezes it. */
export class EvolutionClock {
  t = 0;
  private run = 0;
  step(dt: number, speed: number, energy: number, musical: number): void {
    if (!(dt > 0) || !Number.isFinite(dt)) return;
    this.t += dt * Math.max(0, speed) * (1 + Math.max(0, musical) * Math.max(0, Math.min(1, energy)) * 1.5);
  }
  /** Restart when the operator bumps the restart counter or changes the seed. */
  sync(run: number, seed: number): boolean {
    const key = run * 100003 + Math.floor(seed);
    if (key === this.run) return false;
    const first = this.run === 0;
    this.run = key; this.t = 0;
    return !first;
  }
  reset(): void { this.t = 0; this.run = 0; }
}

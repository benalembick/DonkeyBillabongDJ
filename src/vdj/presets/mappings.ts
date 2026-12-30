/**
 * Declarative audio→visual mappings (V1.4D foundation for the V1.5C editor). No expressions, no scripting: a mapping is a fixed
 * record evaluated by a fixed function. Outputs feed named targets; the safety layers apply AFTER evaluation (a mapping can ask for
 * more brightness, but only the governed, capped value ever reaches a shader).
 */
import { CURVES, MAPPING_SOURCES, MAPPING_TARGETS, MAX_MAPPINGS, type Curve, type Mapping, type MappingSource, type MappingTarget } from "./types";

export interface Sources { bass: number; mid: number; treble: number; level: number; peak: number; beatPulse: number; onset: number; energy: number }
export const ZERO_SOURCES: Sources = { bass: 0, mid: 0, treble: 0, level: 0, peak: 0, beatPulse: 0, onset: 0, energy: 0 };
export type Targets = Record<MappingTarget, number>;
export const zeroTargets = (): Targets => ({ scale: 0, rotation: 0, speed: 0, brightness: 0, distortion: 0, cameraMovement: 0 });

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);
export function applyCurve(c: Curve, x: number): number {
  const v = clamp01(x);
  switch (c) {
    case "easeIn": return v * v;
    case "easeOut": return 1 - (1 - v) * (1 - v);
    case "smoothstep": return v * v * (3 - 2 * v);
    default: return v;
  }
}

const m = (id: string, source: MappingSource, target: MappingTarget, o: Partial<Mapping> = {}): Mapping => ({ id, enabled: true, source, target, inMin: 0, inMax: 1, outMin: 0, outMax: 1, amount: 1, attackMs: 40, releaseMs: 220, invert: false, curve: "linear", ...o });

/** Factory reactivity configurations. "High Energy" is still bounded: brightness mappings are capped by the safety layer afterwards. */
export const FACTORY_REACTIVITY: Readonly<Record<string, { name: string; mappings: Mapping[] }>> = Object.freeze({
  balanced: { name: "Balanced", mappings: [m("b1", "bass", "scale", { amount: 0.9 }), m("b2", "mid", "distortion", { amount: 0.8 }), m("b3", "treble", "rotation", { amount: 0.5, releaseMs: 300 }), m("b4", "level", "cameraMovement", { amount: 0.6, releaseMs: 400 })] },
  bassDriven: { name: "Bass Driven", mappings: [m("d1", "bass", "scale", { amount: 1.3, attackMs: 25 }), m("d2", "bass", "distortion", { amount: 1, curve: "easeIn" }), m("d3", "level", "cameraMovement", { amount: 0.4 })] },
  beatDriven: { name: "Beat Driven", mappings: [m("e1", "beatPulse", "scale", { amount: 1, attackMs: 20, releaseMs: 260, curve: "smoothstep" }), m("e2", "beatPulse", "brightness", { amount: 0.8, releaseMs: 300 }), m("e3", "onset", "rotation", { amount: 0.6, releaseMs: 350 })] },
  trebleDetail: { name: "Treble Detail", mappings: [m("t1", "treble", "distortion", { amount: 1.2, attackMs: 20 }), m("t2", "treble", "rotation", { amount: 0.8 }), m("t3", "mid", "scale", { amount: 0.5 })] },
  gentle: { name: "Gentle", mappings: [m("g1", "level", "scale", { amount: 0.5, attackMs: 120, releaseMs: 700, curve: "smoothstep" }), m("g2", "mid", "distortion", { amount: 0.4, attackMs: 150, releaseMs: 800 }), m("g3", "level", "cameraMovement", { amount: 0.3, releaseMs: 900 })] },
  highEnergy: { name: "High Energy", mappings: [m("h1", "bass", "scale", { amount: 1.5, attackMs: 15, releaseMs: 180 }), m("h2", "beatPulse", "brightness", { amount: 1, attackMs: 15 }), m("h3", "mid", "distortion", { amount: 1.3 }), m("h4", "treble", "rotation", { amount: 1.2, attackMs: 15 }), m("h5", "onset", "speed", { amount: 0.8, releaseMs: 300 })] },
});
export const REACTIVITY_IDS = Object.keys(FACTORY_REACTIVITY);

export function validateMapping(x: unknown): Mapping | null {
  if (typeof x !== "object" || x === null) return null;
  const o = x as Record<string, unknown>;
  const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
  if (typeof o.id !== "string" || !/^[A-Za-z0-9._-]{1,32}$/.test(o.id)) return null;
  if (!MAPPING_SOURCES.includes(o.source as MappingSource) || !MAPPING_TARGETS.includes(o.target as MappingTarget)) return null;
  return {
    id: o.id, enabled: o.enabled !== false, source: o.source as MappingSource, target: o.target as MappingTarget,
    inMin: num(o.inMin, 0, 1, 0), inMax: num(o.inMax, 0, 1, 1), outMin: num(o.outMin, 0, 1, 0), outMax: num(o.outMax, 0, 1, 1),
    amount: num(o.amount, 0, 2, 1), attackMs: num(o.attackMs, 1, 2000, 40), releaseMs: num(o.releaseMs, 1, 4000, 220),
    invert: o.invert === true, curve: CURVES.includes(o.curve as Curve) ? (o.curve as Curve) : "linear",
  };
}
export function validateMappings(x: unknown): Mapping[] {
  if (!Array.isArray(x)) return [];
  const out: Mapping[] = [];
  for (const e of x.slice(0, MAX_MAPPINGS)) { const v = validateMapping(e); if (v) out.push(v); }
  return out;
}

/** Stateful evaluator: one smoothed value per mapping, frame-rate independent. */
export class MappingEvaluator {
  private smoothed = new Map<string, number>();
  evaluate(maps: readonly Mapping[], src: Sources, dtS: number, supported: readonly MappingTarget[]): Targets {
    const out = zeroTargets();
    const dt = Number.isFinite(dtS) ? Math.max(0, Math.min(0.25, dtS)) : 0;
    const live = new Set<string>();
    for (const mp of maps) {
      if (!mp.enabled || !supported.includes(mp.target)) continue;
      live.add(mp.id);
      const span = Math.max(1e-6, mp.inMax - mp.inMin);
      let x = clamp01((src[mp.source] - mp.inMin) / span);
      x = applyCurve(mp.curve, x);
      if (mp.invert) x = 1 - x;
      x = clamp01(x * mp.amount);
      const prev = this.smoothed.get(mp.id) ?? 0;
      const tau = (x > prev ? mp.attackMs : mp.releaseMs) / 1000;
      const k = tau <= 0 ? 1 : 1 - Math.exp(-dt / tau);
      const cur = prev + (x - prev) * k;
      this.smoothed.set(mp.id, cur);
      out[mp.target] = clamp01(out[mp.target] + mp.outMin + (mp.outMax - mp.outMin) * cur);
    }
    for (const k of [...this.smoothed.keys()]) if (!live.has(k)) this.smoothed.delete(k);
    return out;
  }
  reset(): void { this.smoothed.clear(); }
}

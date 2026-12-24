/**
 * Pure, deterministic effect evaluator (LS2B). evaluate(effect, input) → semantic state. No clocks, no history, no randomness:
 * seeking straight to a position gives exactly the state continuous playback reaches there. The show evaluator (LS3A) is built on this.
 */
import { BEATS_PER_UNIT, PARAMS, PARAM_IDS, isDiscrete, type Combine, type EffectDoc, type Generator, type Interp, type Layer, type LoopMode, type ParamId } from "./model";

export type ParamValue = number | string | boolean;
export interface EvalInput {
  /** Seconds since the effect (clip) started. */
  seconds: number;
  /** Beats since it started, when the timeline has a beat grid (otherwise derived from bpm). */
  beat?: number;
  /** Tempo used when `beat` is not given; null/absent = the effect's own previewBpm (a warning is returned). */
  bpm?: number | null;
}
export interface EvalState {
  params: Record<ParamId, ParamValue>;
  /** Pattern reference or null. */
  pattern: string | null;
  activeLayers: string[];
  warnings: string[];
  /** Position inside the effect in its own timing unit, after looping (0 … duration). */
  local: number;
  /** 0…1 within the effect's duration. */
  phase: number;
  beat: number;
}

export const ease = (kind: Interp, u: number): number => {
  const x = Math.max(0, Math.min(1, u));
  switch (kind) {
    case "hold": return 0;
    case "easeIn": return x * x;
    case "easeOut": return 1 - (1 - x) * (1 - x);
    case "easeInOut": return x < 0.5 ? 2 * x * x : 1 - 2 * (1 - x) * (1 - x);
    case "smooth": return x * x * (3 - 2 * x);
    default: return x;
  }
};

/** Map a running position onto [0, length] following a loop mode. `done` = a "once" run has finished. */
export function loopPosition(pos: number, length: number, mode: LoopMode, count = 0): { x: number; cycles: number; done: boolean } {
  if (!(length > 0)) return { x: 0, cycles: 0, done: true };
  const raw = pos / length;
  if (count > 0 && raw >= count) return { x: mode === "pingpong" ? (count % 2 === 0 ? 0 : length) : length, cycles: count, done: true };
  if (mode === "once") return raw >= 1 ? { x: length, cycles: 1, done: true } : { x: Math.max(0, pos), cycles: 0, done: false };
  const whole = Math.floor(raw + 1e-12);
  const frac = raw - whole;
  if (mode === "pingpong") return { x: (whole % 2 === 0 ? frac : 1 - frac) * length, cycles: whole, done: false };
  return { x: frac * length, cycles: whole, done: false };
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const frac1 = (v: number) => v - Math.floor(v);

/** Value of a generator at u ∈ [0,1] of its layer. Continuous results are numbers; discrete ones may be anything. */
export function generate(g: Generator, u: number): ParamValue | null {
  const x = Math.max(0, Math.min(1, u));
  switch (g.kind) {
    case "constant": return g.value;
    case "linear": return lerp(g.from, g.to, ease(g.easing, x));
    case "ramp": { const f = frac1(x * g.cycles); return lerp(g.from, g.to, ease(g.easing, x >= 1 ? 1 : f)); }
    case "sine": return lerp(g.min, g.max, (1 - Math.cos(2 * Math.PI * (g.cycles * x + g.phase))) / 2);
    case "triangle": { const f = frac1(g.cycles * x + g.phase); return lerp(g.min, g.max, f < 0.5 ? f * 2 : 2 - f * 2); }
    case "sawtooth": return lerp(g.min, g.max, frac1(g.cycles * x + g.phase));
    case "square": case "pulse": return frac1(g.cycles * x + g.phase) < g.duty ? g.max : g.min;
    case "steps": return g.values.length ? g.values[Math.min(g.values.length - 1, Math.floor(x * g.values.length))] : null;
    case "keyframes": {
      const k = g.keys;
      if (!k.length) return null;
      if (x <= k[0].t) return k[0].v;
      for (let i = 0; i < k.length - 1; i++) {
        const a = k[i], b = k[i + 1];
        if (x >= a.t && x < b.t) {
          if (typeof a.v !== "number" || typeof b.v !== "number" || a.interp === "hold") return a.v; // discrete values never interpolate
          return lerp(a.v, b.v, ease(a.interp, (x - a.t) / Math.max(1e-9, b.t - a.t)));
        }
      }
      return k[k.length - 1].v;
    }
  }
}

/** A layer's own value at position x (effect units, within the effect's duration); null before it starts or when it has no values. */
export function sampleLayer(l: Pick<Layer, "startOffset" | "duration" | "loop" | "loopCount" | "generator">, effectDuration: number, x: number): ParamValue | null {
  const at = x - l.startOffset;
  if (at < 0) return null;
  const len = l.duration ?? effectDuration;
  const lp = loopPosition(at, len, l.loop, l.loopCount);
  return generate(l.generator, len > 0 ? lp.x / len : 0);
}

function combine(mode: Combine, cur: number, v: number): number {
  switch (mode) {
    case "add": return cur + v;
    case "multiply": return cur * v;
    case "max": return Math.max(cur, v);
    case "min": return Math.min(cur, v);
    default: return v;
  }
}

const clampTo = (p: ParamId, v: number) => Math.max(PARAMS[p].min, Math.min(PARAMS[p].max, v));

/** Convert an input position to the effect's timing unit. */
export function toUnits(e: Pick<EffectDoc, "timing" | "previewBpm">, input: EvalInput): { units: number; beat: number; bpmAssumed: boolean } {
  const bpmAssumed = (input.bpm == null || !(input.bpm > 0)) && input.beat === undefined;
  const bpm = input.bpm != null && input.bpm > 0 ? input.bpm : e.previewBpm;
  const beat = input.beat !== undefined ? input.beat : (Math.max(0, input.seconds) * bpm) / 60;
  const per = BEATS_PER_UNIT[e.timing.mode];
  return { units: per === null ? Math.max(0, input.seconds) : Math.max(0, beat) / per, beat: Math.max(0, beat), bpmAssumed: bpmAssumed && per !== null };
}

export function evaluateEffect(e: EffectDoc, input: EvalInput): EvalState {
  const warnings: string[] = [];
  const { units, beat, bpmAssumed } = toUnits(e, input);
  if (bpmAssumed) warnings.push(`No tempo available — using the effect's preview tempo (${e.previewBpm} BPM)`);
  const dur = e.timing.duration;
  const eff = loopPosition(units, dur, e.timing.loop);
  const params = {} as Record<ParamId, ParamValue>;
  for (const p of PARAM_IDS) params[p] = e.base[p] ?? PARAMS[p].def;
  if (e.basePattern && e.base.pattern === undefined) params.pattern = e.basePattern;
  const active: string[] = [];
  const layers = e.layers.map((l, i) => ({ l, i })).filter(({ l }) => l.enabled).sort((a, b) => a.l.order - b.l.order || a.i - b.i);
  for (const { l } of layers) {
    if (eff.x - l.startOffset < 0) continue;
    const v = sampleLayer(l, dur, eff.x);
    if (v === null) { warnings.push(`Layer "${l.name}" has no values`); continue; }
    active.push(l.id);
    if (isDiscrete(l.param)) { if (l.combine !== "replace") warnings.push(`Layer "${l.name}": ${l.param} is discrete — replace is used`); params[l.param] = v; continue; }
    if (typeof v !== "number") { warnings.push(`Layer "${l.name}" produced a non-numeric value for ${l.param}`); continue; }
    const cur = typeof params[l.param] === "number" ? (params[l.param] as number) : (PARAMS[l.param].def as number);
    params[l.param] = clampTo(l.param, combine(l.combine, cur, v));
  }
  for (const p of PARAM_IDS) if (typeof params[p] === "number" && !isDiscrete(p)) params[p] = clampTo(p, params[p] as number);
  const pat = params.pattern;
  return { params, pattern: typeof pat === "string" && pat ? pat : null, activeLayers: active, warnings, local: eff.x, phase: dur > 0 ? eff.x / dur : 0, beat };
}

/** Effect duration in seconds at a tempo (null when time-based or tempo unknown → falls back to previewBpm). */
export function durationSeconds(e: Pick<EffectDoc, "timing" | "previewBpm">, bpm?: number | null): number {
  const per = BEATS_PER_UNIT[e.timing.mode];
  if (per === null) return e.timing.duration;
  const b = bpm && bpm > 0 ? bpm : e.previewBpm;
  return (e.timing.duration * per * 60) / b;
}

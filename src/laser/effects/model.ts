/**
 * Laser effect model (LS2A/LS2B): a reusable, versioned, HARDWARE-INDEPENDENT semantic definition — a base pattern, static
 * parameter values and animation layers. It is never raw DMX. Whether a given fixture can perform it is a separate
 * question answered by compatibility (compat.ts); nothing here can produce output.
 */
import type { CapabilityId } from "../capability";
import type { ProfileRef } from "../profile";

export const EFFECT_SCHEMA = 1;
export const LIMITS = { layers: 16, keys: 256, steps: 64, name: 80, tags: 20, duration: 4096 };

export const PARAM_IDS = ["pattern", "colour", "rotation", "flipH", "flipV", "posH", "posV", "size", "zoom", "patternAnim", "blackout"] as const;
export type ParamId = (typeof PARAM_IDS)[number];
export type ParamKind = "continuous" | "discrete" | "bool";
export interface ParamMeta {
  label: string;
  kind: ParamKind;
  min: number;
  max: number;
  def: number | string | boolean;
  unit: string;
  /** The fixture capability that must be verified for this to be physically compatible (null: virtual-only parameter). */
  capability: CapabilityId | null;
  /** Shown as illustrative in the editor: the preview invents a visual for it. */
  illustrative?: boolean;
}
export const PARAMS: Record<ParamId, ParamMeta> = {
  pattern: { label: "Pattern", kind: "discrete", min: 0, max: 0, def: "", unit: "", capability: "pattern" },
  colour: { label: "Colour", kind: "discrete", min: 0, max: 0, def: "#40ff70", unit: "", capability: "colour" },
  rotation: { label: "Rotation", kind: "continuous", min: -3600, max: 3600, def: 0, unit: "°", capability: "rotation" },
  flipH: { label: "Horizontal flip", kind: "bool", min: 0, max: 1, def: false, unit: "", capability: "flipH" },
  flipV: { label: "Vertical flip", kind: "bool", min: 0, max: 1, def: false, unit: "", capability: "flipV" },
  posH: { label: "Horizontal position", kind: "continuous", min: -1, max: 1, def: 0, unit: "", capability: "positionH" },
  posV: { label: "Vertical position", kind: "continuous", min: -1, max: 1, def: 0, unit: "", capability: "positionV" },
  size: { label: "Size", kind: "continuous", min: 0.15, max: 1.4, def: 0.8, unit: "", capability: "size" },
  zoom: { label: "Zoom", kind: "continuous", min: 0, max: 1, def: 0.5, unit: "", capability: "zoom" },
  patternAnim: { label: "Pattern animation (draw-on)", kind: "continuous", min: 0, max: 1, def: 1, unit: "", capability: "animationModes", illustrative: true },
  blackout: { label: "Blackout", kind: "bool", min: 0, max: 1, def: false, unit: "", capability: "blackout" },
};

export type TimingMode = "time" | "beats" | "bars" | "phrases";
export const TIMING_LABELS: Record<TimingMode, string> = { time: "Seconds", beats: "Beats", bars: "Bars", phrases: "Phrases (8 bars)" };
export const BEATS_PER_BAR = 4;
export const BARS_PER_PHRASE = 8;
/** Beats in one unit of a timing mode (null for absolute time). */
export const BEATS_PER_UNIT: Record<TimingMode, number | null> = { time: null, beats: 1, bars: BEATS_PER_BAR, phrases: BEATS_PER_BAR * BARS_PER_PHRASE };
/** Common durations offered as presets, in beats. */
export const DURATION_PRESETS: { label: string; beats: number }[] = [
  { label: "Half beat", beats: 0.5 }, { label: "One beat", beats: 1 }, { label: "Two beats", beats: 2 }, { label: "Four beats", beats: 4 },
  { label: "One bar", beats: 4 }, { label: "Two bars", beats: 8 }, { label: "Four bars", beats: 16 }, { label: "Eight bars", beats: 32 },
];

export type Interp = "hold" | "linear" | "easeIn" | "easeOut" | "easeInOut" | "smooth";
export const INTERPS: Interp[] = ["hold", "linear", "easeIn", "easeOut", "easeInOut", "smooth"];
export interface Key { id: string; /** 0…1 within the layer's duration */ t: number; v: number | string | boolean; interp: Interp }

export type Generator =
  | { kind: "constant"; value: number | string | boolean }
  | { kind: "linear"; from: number; to: number; easing: Interp }
  | { kind: "ramp"; from: number; to: number; cycles: number; easing: Interp }
  | { kind: "sine" | "triangle" | "sawtooth"; min: number; max: number; cycles: number; phase: number }
  | { kind: "square" | "pulse"; min: number; max: number; cycles: number; phase: number; duty: number }
  | { kind: "steps"; values: (number | string | boolean)[] }
  | { kind: "keyframes"; keys: Key[] };
export type GeneratorKind = Generator["kind"];
export const CONTINUOUS_ONLY: GeneratorKind[] = ["linear", "ramp", "sine", "triangle", "sawtooth", "square", "pulse"];
export const GENERATOR_KINDS: GeneratorKind[] = ["constant", "linear", "ramp", "sine", "triangle", "square", "sawtooth", "pulse", "steps", "keyframes"];

export type LoopMode = "loop" | "once" | "pingpong";
export type Combine = "replace" | "add" | "multiply" | "max" | "min";
export interface Layer {
  id: string;
  name: string;
  param: ParamId;
  enabled: boolean;
  /** Lower numbers are applied first; later layers combine onto the result (ties: array order). */
  order: number;
  generator: Generator;
  /** Start offset and duration in the effect's timing unit (duration null = the effect's duration). */
  startOffset: number;
  duration: number | null;
  loop: LoopMode;
  /** 0 = unlimited; N = stop after N cycles and hold the final value. */
  loopCount: number;
  combine: Combine;
}

export interface EffectDoc {
  id: string;
  schema: typeof EFFECT_SCHEMA;
  revision: number;
  name: string;
  description: string;
  category: string;
  tags: string[];
  favourite: boolean;
  /** `virtual/<id>` or a fixture slot id; null = no pattern (colour/transform-only look). */
  basePattern: string | null;
  base: Partial<Record<ParamId, number | string | boolean>>;
  layers: Layer[];
  timing: { mode: TimingMode; duration: number; loop: LoopMode };
  /** The preview tempo used when no track timing is available. */
  previewBpm: number;
  source: { kind: "user" | "preset" | "import" | "template"; presetId?: string };
  /** The fixture profile revision the author was checking against (stale-profile detection). */
  profileRef: ProfileRef | null;
  createdAt: number;
  updatedAt: number;
  lastUsedAt: number;
}

const n = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
const s = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
const HEX = /^#[0-9a-fA-F]{6}$/;
const isInterp = (v: unknown): v is Interp => INTERPS.includes(v as Interp);
const isMode = (v: unknown): v is TimingMode => v === "time" || v === "beats" || v === "bars" || v === "phrases";
const isLoop = (v: unknown): v is LoopMode => v === "loop" || v === "once" || v === "pingpong";

/** Coerce a value to what a parameter accepts (null = invalid). */
export function coerceValue(param: ParamId, v: unknown): number | string | boolean | null {
  const m = PARAMS[param];
  if (m.kind === "bool") return typeof v === "boolean" ? v : typeof v === "number" ? v >= 0.5 : null;
  if (param === "colour") return typeof v === "string" && HEX.test(v) ? v.toLowerCase() : null;
  if (param === "pattern") return typeof v === "string" && v.length > 0 && v.length <= 160 ? v : null;
  return typeof v === "number" && Number.isFinite(v) ? Math.max(m.min, Math.min(m.max, v)) : null;
}
export const isDiscrete = (p: ParamId): boolean => PARAMS[p].kind !== "continuous";

function migrateGenerator(raw: unknown, param: ParamId): Generator {
  const g = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const m = PARAMS[param];
  const lo = m.kind === "continuous" ? m.min : 0, hi = m.kind === "continuous" ? m.max : 1;
  const def = m.def;
  const c = (v: unknown) => coerceValue(param, v);
  const cont = !isDiscrete(param);
  switch (g.kind) {
    case "keyframes": {
      const keys = (Array.isArray(g.keys) ? g.keys : []).slice(0, LIMITS.keys).map((k, i): Key | null => {
        const kk = (k && typeof k === "object" ? k : {}) as Record<string, unknown>;
        const v = c(kk.v);
        return v === null ? null : { id: s(kk.id, 40) || `k${i}`, t: n(kk.t, 0, 1, 0), v, interp: cont && isInterp(kk.interp) ? kk.interp : "hold" };
      }).filter((k): k is Key => !!k).sort((a, b) => a.t - b.t);
      return { kind: "keyframes", keys };
    }
    case "steps": return { kind: "steps", values: (Array.isArray(g.values) ? g.values : []).slice(0, LIMITS.steps).map(c).filter((v): v is number | string | boolean => v !== null) };
    case "linear": return cont ? { kind: "linear", from: n(g.from, lo, hi, lo), to: n(g.to, lo, hi, hi), easing: isInterp(g.easing) ? g.easing : "linear" } : { kind: "constant", value: def };
    case "ramp": return cont ? { kind: "ramp", from: n(g.from, lo, hi, lo), to: n(g.to, lo, hi, hi), cycles: n(g.cycles, 0.01, 256, 1), easing: isInterp(g.easing) ? g.easing : "linear" } : { kind: "constant", value: def };
    case "sine": case "triangle": case "sawtooth": return cont ? { kind: g.kind, min: n(g.min, lo, hi, lo), max: n(g.max, lo, hi, hi), cycles: n(g.cycles, 0.01, 256, 1), phase: n(g.phase, -1, 1, 0) } : { kind: "constant", value: def };
    case "square": case "pulse": return cont ? { kind: g.kind, min: n(g.min, lo, hi, lo), max: n(g.max, lo, hi, hi), cycles: n(g.cycles, 0.01, 256, 1), phase: n(g.phase, -1, 1, 0), duty: n(g.duty, 0.01, 0.99, g.kind === "pulse" ? 0.25 : 0.5) } : { kind: "constant", value: def };
    default: { const v = c(g.value); return { kind: "constant", value: v === null ? def : v }; }
  }
}

export function migrateLayer(raw: unknown, i: number): Layer | null {
  const l = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (!PARAM_IDS.includes(l.param as ParamId)) return null;
  const param = l.param as ParamId;
  const combine: Combine = l.combine === "add" || l.combine === "multiply" || l.combine === "max" || l.combine === "min" ? l.combine : "replace";
  return {
    id: s(l.id, 40) || `l${i}`, name: s(l.name, 60) || PARAMS[param].label, param, enabled: l.enabled !== false, order: n(l.order, -1000, 1000, i),
    generator: migrateGenerator(l.generator, param), startOffset: n(l.startOffset, 0, LIMITS.duration, 0),
    duration: l.duration === null || l.duration === undefined ? null : n(l.duration, 0.01, LIMITS.duration, 1),
    loop: isLoop(l.loop) ? l.loop : "loop", loopCount: Math.round(n(l.loopCount, 0, 1000, 0)),
    combine: isDiscrete(param) ? "replace" : combine,
  };
}

export function migrateEffect(raw: unknown): EffectDoc {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (typeof r.id !== "string" || !r.id) throw new Error("effect without id");
  const base: EffectDoc["base"] = {};
  if (r.base && typeof r.base === "object") for (const p of PARAM_IDS) { const v = coerceValue(p, (r.base as Record<string, unknown>)[p]); if (v !== null && (r.base as Record<string, unknown>)[p] !== undefined) base[p] = v; }
  const t = (r.timing && typeof r.timing === "object" ? r.timing : {}) as Record<string, unknown>;
  const pr = r.profileRef as Partial<ProfileRef> | null | undefined;
  const src = (r.source && typeof r.source === "object" ? r.source : {}) as Record<string, unknown>;
  return {
    id: r.id.slice(0, 80), schema: EFFECT_SCHEMA, revision: Math.max(1, Math.round(n(r.revision, 1, 1e9, 1))), name: s(r.name, LIMITS.name) || "Untitled effect",
    description: s(r.description, 1000), category: s(r.category, 40), tags: (Array.isArray(r.tags) ? r.tags : []).filter((x): x is string => typeof x === "string").map((x) => x.slice(0, 30)).slice(0, LIMITS.tags),
    favourite: r.favourite === true, basePattern: typeof r.basePattern === "string" && r.basePattern ? r.basePattern.slice(0, 160) : null, base,
    layers: (Array.isArray(r.layers) ? r.layers : []).slice(0, LIMITS.layers).map(migrateLayer).filter((l): l is Layer => !!l),
    timing: { mode: isMode(t.mode) ? t.mode : "beats", duration: n(t.duration, 0.01, LIMITS.duration, 4), loop: isLoop(t.loop) ? t.loop : "loop" },
    previewBpm: n(r.previewBpm, 40, 240, 120),
    source: { kind: src.kind === "preset" || src.kind === "import" || src.kind === "template" ? src.kind : "user", ...(typeof src.presetId === "string" ? { presetId: src.presetId.slice(0, 60) } : {}) },
    profileRef: pr && typeof pr.id === "string" && Number.isInteger(pr.baseRevision) && Number.isInteger(pr.stateRevision) ? { id: pr.id, baseRevision: pr.baseRevision as number, stateRevision: pr.stateRevision as number } : null,
    createdAt: Number(r.createdAt) || 0, updatedAt: Number(r.updatedAt) || 0, lastUsedAt: Number(r.lastUsedAt) || 0,
  };
}

/** Parameters an effect actually uses (static values and enabled layers) — what a fixture would have to support. */
export function requiredParams(e: EffectDoc): ParamId[] {
  const set = new Set<ParamId>();
  if (e.basePattern) set.add("pattern");
  for (const p of PARAM_IDS) if (e.base[p] !== undefined && e.base[p] !== PARAMS[p].def) set.add(p);
  for (const l of e.layers) if (l.enabled) set.add(l.param);
  return PARAM_IDS.filter((p) => set.has(p));
}

export function newEffect(id: string, now: number, name = "New effect"): EffectDoc {
  return { id, schema: EFFECT_SCHEMA, revision: 1, name, description: "", category: "", tags: [], favourite: false, basePattern: "virtual/circle", base: {}, layers: [], timing: { mode: "beats", duration: 4, loop: "loop" }, previewBpm: 120, source: { kind: "user" }, profileRef: null, createdAt: now, updatedAt: now, lastUsedAt: 0 };
}

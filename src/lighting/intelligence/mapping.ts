/**
 * Reactive mapping engine (Phase L3): audio signal → response processing → lighting target.
 *
 *   signal (shared analysis frame: band / stem / level / energy / beat / downbeat / onsets / brightness)
 *     ─► unavailable? → fallback (neutral · hold · minimum · a LABELLED frequency band — never passed off as a stem)
 *     ─► sensitivity gain ─► threshold ─► input window ─► response curve ─► invert
 *     ─► attack / release envelope ─► smoothing ─► beat / bar sample-and-hold ─► output range
 *     ─► depth (mapping depth × reactive master amount)
 *
 * One evaluation per mapping per tick (not per fixture). Fixtures then look up the winning value for each target:
 * when several mappings drive the same target on the same fixture, the HIGHEST PRIORITY wins (ties: the earlier
 * mapping in the list). Values never add up, so mappings can't stack into a brighter or faster output.
 *
 * With "no rapid flashing" on, brightness / colour mappings get a minimum attack (80 ms) and release (300 ms), and
 * every light-output channel still passes the final output guard (LightingService.guardFlashing).
 */
import { ALL_GROUP } from "../performance/LightingPerformance";
import type { FixtureLook, Rgb } from "../performance/types";
import { hexToRgb } from "../performance/types";
import { coef } from "./spectrum";
import {
  BAND_IDS,
  MAPPING_TARGETS,
  RESPONSE_CURVES,
  SIGNAL_LABELS,
  STEM_IDS,
  STEM_LABEL,
  BAND_LABELS,
  TARGET_DRIVE,
  TARGET_LABELS,
  type AnalysisFrame,
  type BandId,
  type MappingFallback,
  type MappingPreset,
  type MappingTarget,
  type ReactiveMapping,
  type ResponseCurve,
  type SignalKind,
  type StemId,
} from "./types";

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);
const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);

/** Targets that multiply what's there (brightness-like) rather than set a value. */
export const SCALE_TARGETS: ReadonlySet<MappingTarget> = new Set<MappingTarget>(["dimmer", "colourIntensity", "fxIntensity", "movement"]);
/** Sensitivity pads (Spectrum / Stem Reactive rows). */
export const SENSITIVITY_STEPS = [0.15, 0.3, 0.4, 0.5, 0.6, 0.7, 0.85, 1] as const;
/** Response pads: tight → smooth (attack, release ms). */
export const RESPONSE_STEPS: readonly { attackMs: number; releaseMs: number; smoothing: number; label: string }[] = [
  { attackMs: 5, releaseMs: 90, smoothing: 0, label: "Tight" },
  { attackMs: 10, releaseMs: 160, smoothing: 0, label: "Punchy" },
  { attackMs: 20, releaseMs: 250, smoothing: 0.1, label: "Snappy" },
  { attackMs: 40, releaseMs: 400, smoothing: 0.2, label: "Balanced" },
  { attackMs: 80, releaseMs: 600, smoothing: 0.3, label: "Soft" },
  { attackMs: 150, releaseMs: 900, smoothing: 0.45, label: "Smooth" },
  { attackMs: 300, releaseMs: 1500, smoothing: 0.6, label: "Slow" },
  { attackMs: 600, releaseMs: 3000, smoothing: 0.8, label: "Ambient" },
];
/** Minimums applied to brightness / colour mappings while "no rapid flashing" is on. */
export const SAFE_ATTACK_MS = 80;
export const SAFE_RELEASE_MS = 300;

/** Shape a 0..1 value with a response curve. */
export function applyCurve(x: number, c: ResponseCurve): number {
  const v = clamp01(x);
  switch (c) {
    case "exponential":
      return v * v;
    case "logarithmic":
      return Math.sqrt(v);
    case "sCurve":
      return v * v * (3 - 2 * v);
    case "step":
      return Math.min(1, Math.floor(v * 4) / 3);
    default:
      return v;
  }
}

/** Sensitivity 0..1 → input gain (0.5 = ×1, 1 = ×4, 0 = ×0.25). */
export const sensitivityGain = (s: number) => Math.pow(2, (clamp01(s) - 0.5) * 4);

/** The static part of the pipeline (no envelope): sensitivity, threshold, input window, curve, invert. */
export function shapeInput(x: number, m: Pick<ReactiveMapping, "sensitivity" | "threshold" | "inMin" | "inMax" | "curve" | "invert">): number {
  let v = clamp01(x * sensitivityGain(m.sensitivity));
  const thr = clamp01(m.threshold);
  v = v <= thr ? 0 : thr >= 1 ? 0 : (v - thr) / (1 - thr);
  const lo = clamp01(m.inMin);
  const hi = Math.max(lo + 1e-3, clamp01(m.inMax));
  v = clamp01((v - lo) / (hi - lo));
  v = applyCurve(v, m.curve);
  return m.invert ? 1 - v : v;
}

/** The raw analysis signal a mapping reads (0..1), or null when the source has no data (e.g. stems not prepared). */
export function signalOf(m: Pick<ReactiveMapping, "source">, f: AnalysisFrame, bands?: AnalysisFrame["bands"]): number | null {
  const s = m.source;
  switch (s.kind) {
    case "band": {
      const b = (bands ?? f.bands)[s.id as BandId];
      return b && f.signal ? b.raw : f.signal ? null : 0;
    }
    case "stem": {
      const st = f.stems[s.id as StemId];
      return st && st.level !== null ? st.level : null;
    }
    case "level":
      return f.signal ? f.level : 0;
    case "energy":
      return f.energy.smoothed;
    case "beat":
      return f.timing.beat === null || !f.timing.playing ? 0 : Math.max(0, 1 - f.timing.phase * 4);
    case "downbeat":
      return f.timing.beat === null || !f.timing.playing || f.timing.beatInBar !== 0 ? 0 : Math.max(0, 1 - f.timing.phase * 2);
    case "onsets":
      return clamp01(f.onsetRate / 4);
    case "brightness":
      return f.signal ? f.brightness : 0;
  }
}

/** Plain-language description of a mapping's source (shown in the editor and the dashboard). */
export function sourceLabel(m: Pick<ReactiveMapping, "source">): string {
  const s = m.source;
  if (s.kind === "band") return BAND_LABELS[s.id as BandId] ?? "Band";
  if (s.kind === "stem") return `${STEM_LABEL[s.id as StemId] ?? "Stem"} stem`;
  return SIGNAL_LABELS[s.kind];
}

export const mappingLabel = (m: ReactiveMapping) => `${sourceLabel(m)} → ${TARGET_LABELS[m.target]}`;

interface MappingState {
  env: number;
  smooth: number;
  held: number;
  last: number | null;
  /** Value used this tick (0..1 of the output range), null = neutral. */
  out: number | null;
  /** Input signal this tick (0..1), null = unavailable. */
  input: number | null;
  /** The mapping is running on its fallback. */
  fallback: boolean;
}

export interface EvaluateOpts {
  dtS: number;
  /** Rapid flashing disabled: enforce minimum attack / release on brightness / colour targets. */
  flashSafe: boolean;
  /** Per-source band frames for mappings with their own audio source. */
  bandsFor?: (m: ReactiveMapping) => AnalysisFrame["bands"] | undefined;
}

/** Evaluates mappings once per tick and keeps their envelope state. */
export class MappingEngine {
  private state = new Map<string, MappingState>();

  /** Advance every enabled mapping. Disabled / removed mappings drop their state. */
  evaluate(mappings: readonly ReactiveMapping[], f: AnalysisFrame | null, o: EvaluateOpts): void {
    const seen = new Set<string>();
    for (const m of mappings) {
      if (!m.enabled) continue;
      seen.add(m.id);
      let st = this.state.get(m.id);
      if (!st) this.state.set(m.id, (st = { env: 0, smooth: 0, held: 0, last: null, out: null, input: null, fallback: false }));
      let x = f ? signalOf(m, f, o.bandsFor?.(m)) : null;
      st.fallback = false;
      if (x === null) {
        st.input = null;
        const fb: MappingFallback = m.fallback;
        if (fb === "band" && f) {
          const band = f.bands[m.fallbackBand ?? "bass"];
          x = f.signal ? band.raw : 0;
          st.fallback = true;
        } else if (fb === "hold") {
          st.out = st.last;
          continue;
        } else if (fb === "minimum") {
          st.out = clamp01(m.outMin);
          st.last = st.out;
          continue;
        } else {
          st.out = null;
          st.env = st.smooth = 0;
          continue;
        }
      }
      st.input = x;
      const shaped = shapeInput(x, m);
      const lightOut = TARGET_DRIVE[m.target] === "dimmer" || TARGET_DRIVE[m.target] === "colour";
      const attack = o.flashSafe && lightOut ? Math.max(SAFE_ATTACK_MS, m.attackMs) : m.attackMs;
      const release = o.flashSafe && lightOut ? Math.max(SAFE_RELEASE_MS, m.releaseMs) : m.releaseMs;
      st.env += (shaped - st.env) * (shaped > st.env ? coef(attack, o.dtS) : coef(release, o.dtS));
      const sm = clamp01(m.smoothing);
      st.smooth = sm > 0 ? st.smooth + (st.env - st.smooth) * coef(20 + 600 * sm * sm, o.dtS) : st.env;
      let v = st.smooth;
      if (m.quantise !== "none" && f) {
        const crossed = m.quantise === "beat" ? f.timing.beatCrossed : f.timing.downbeatCrossed;
        if (crossed || st.last === null) st.held = v;
        v = st.held;
      }
      st.out = clamp01(m.outMin) + (clamp01(m.outMax) - clamp01(m.outMin)) * v;
      st.last = st.out;
    }
    for (const id of [...this.state.keys()]) if (!seen.has(id)) this.state.delete(id);
  }

  /** The mapping's current output (0..1 of the target) — null = neutral / disabled. */
  value(id: string): number | null {
    return this.state.get(id)?.out ?? null;
  }

  input(id: string): number | null {
    return this.state.get(id)?.input ?? null;
  }

  onFallback(id: string): boolean {
    return this.state.get(id)?.fallback ?? false;
  }

  clear(): void {
    this.state.clear();
  }
}

/** The winning mapping per (fixture, target): highest priority, ties → earlier in the list. */
export function resolveConflicts(mappings: readonly ReactiveMapping[], fixturesOf: (m: ReactiveMapping) => readonly string[]): Map<string, Map<MappingTarget, ReactiveMapping>> {
  const out = new Map<string, Map<MappingTarget, ReactiveMapping>>();
  mappings.forEach((m) => {
    if (!m.enabled) return;
    for (const id of fixturesOf(m)) {
      let t = out.get(id);
      if (!t) out.set(id, (t = new Map()));
      const cur = t.get(m.target);
      if (!cur || m.priority > cur.priority) t.set(m.target, m);
    }
  });
  return out;
}

// ───────────── applying to a look ─────────────

function rgbToHsv(c: Rgb): [number, number, number] {
  const max = Math.max(c.r, c.g, c.b);
  const min = Math.min(c.r, c.g, c.b);
  const d = max - min;
  let h = 0;
  if (d > 1e-6) {
    if (max === c.r) h = ((c.g - c.b) / d) % 6;
    else if (max === c.g) h = (c.b - c.r) / d + 2;
    else h = (c.r - c.g) / d + 4;
    h /= 6;
    if (h < 0) h += 1;
  }
  return [h, max > 0 ? d / max : 0, max];
}
function hsvToRgb(h: number, s: number, v: number): Rgb {
  const i = Math.floor(h * 6);
  const f = h * 6 - i;
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const t = v * (1 - (1 - f) * s);
  switch (((i % 6) + 6) % 6) {
    case 0:
      return { r: v, g: t, b: p };
    case 1:
      return { r: q, g: v, b: p };
    case 2:
      return { r: p, g: v, b: t };
    case 3:
      return { r: p, g: q, b: v };
    case 4:
      return { r: t, g: p, b: v };
    default:
      return { r: v, g: p, b: q };
  }
}
export const rotateHue = (c: Rgb, turns: number): Rgb => {
  const [h, s, v] = rgbToHsv(c);
  return hsvToRgb((((h + turns) % 1) + 1) % 1, s, v);
};
/** A position 0..1 along a palette (colours blend between neighbours). */
export function paletteAt(colours: readonly string[], pos: number): Rgb | null {
  if (!colours.length) return null;
  if (colours.length === 1) return hexToRgb(colours[0]);
  const x = clamp01(pos) * (colours.length - 1);
  const i = Math.min(colours.length - 2, Math.floor(x));
  const a = hexToRgb(colours[i]);
  const b = hexToRgb(colours[i + 1]);
  const t = x - i;
  return { r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t };
}

export interface FixtureCaps {
  canColour: boolean;
  canDim: boolean;
  hasDimmer: boolean;
  has(param: "white" | "amber" | "uv" | "zoom" | "focus" | "iris" | "frost"): boolean;
  /** Calibrated, movable head: envelope-relative centre. */
  moveCentre: { u: number; v: number } | null;
}

/**
 * Apply the winning mapping per target to a look. `value(m)` = the mapping's output (null = neutral), `depth(m)` =
 * mapping depth × master amount, `palette(m)` = colours for target "palette". Returns the same object when nothing
 * applies (no allocation on the common path).
 */
export function applyMappings(look: FixtureLook | null, caps: FixtureCaps, winners: Map<MappingTarget, ReactiveMapping>, value: (m: ReactiveMapping) => number | null, depth: (m: ReactiveMapping) => number, palette: (m: ReactiveMapping) => readonly string[], blocked: (t: MappingTarget) => boolean): FixtureLook | null {
  let out: FixtureLook | null = null;
  const ensure = () => (out ??= look ? { ...look, ...(look.colour ? { colour: { ...look.colour } } : {}), ...(look.params ? { params: { ...look.params } } : {}) } : {});
  for (const [t, m] of winners) {
    if (t === "fxIntensity" || t === "fxSpeed") continue; // applied to effects, not looks
    if (blocked(t)) continue;
    const v = value(m);
    if (v === null) continue;
    const d = clamp01(depth(m));
    if (d <= 0) continue;
    const factor = 1 - d + d * v;
    switch (t) {
      case "dimmer": {
        if (!caps.canDim) break;
        const l = ensure();
        l.dimmer = clamp01((l.dimmer ?? 1) * factor);
        if (!caps.hasDimmer && !l.colour && caps.canColour) l.colour = { r: 1, g: 1, b: 1 };
        break;
      }
      case "colourIntensity": {
        const l = ensure();
        if (!caps.canColour || !l.colour) break;
        l.colour = { r: l.colour.r * factor, g: l.colour.g * factor, b: l.colour.b * factor };
        break;
      }
      case "hue": {
        const l = ensure();
        if (!caps.canColour || !l.colour) break;
        l.colour = rotateHue(l.colour, v * d);
        break;
      }
      case "palette": {
        if (!caps.canColour) break;
        const c = paletteAt(palette(m), v);
        if (!c) break;
        const l = ensure();
        const base = l.colour ?? c;
        l.colour = { r: base.r + (c.r - base.r) * d, g: base.g + (c.g - base.g) * d, b: base.b + (c.b - base.b) * d };
        break;
      }
      case "movement": {
        const l = ensure();
        const c = caps.moveCentre;
        if (!c || l.params?.pan === undefined || l.params?.tilt === undefined) break;
        l.params = { ...l.params, pan: c.u + (l.params.pan - c.u) * factor, tilt: c.v + (l.params.tilt - c.v) * factor };
        break;
      }
      default: {
        const p = t as "white" | "amber" | "uv" | "zoom" | "focus" | "iris" | "frost";
        if (!caps.has(p)) break;
        const l = ensure();
        const base = l.params?.[p];
        l.params = { ...l.params, [p]: base === undefined ? v : base + (v - base) * d };
      }
    }
  }
  return out ?? look;
}

// ───────────── sanitising, defaults, presets ─────────────

let seq = 0;
export const newMappingId = () => `rx-${Date.now().toString(36)}-${(seq++).toString(36)}`;

export const DEFAULT_MAPPING: Omit<ReactiveMapping, "id" | "name"> = {
  enabled: true,
  source: { kind: "band", id: "bass", audio: null },
  groups: [ALL_GROUP],
  fixtures: [],
  target: "dimmer",
  inMin: 0,
  inMax: 1,
  outMin: 0.25,
  outMax: 1,
  curve: "linear",
  sensitivity: 0.5,
  threshold: 0.05,
  attackMs: 20,
  releaseMs: 250,
  smoothing: 0.1,
  invert: false,
  quantise: "none",
  priority: 0,
  owner: "user",
  fallback: "neutral",
  depth: 1,
};

const SIGNALS: readonly SignalKind[] = ["band", "stem", "level", "energy", "beat", "downbeat", "onsets", "brightness"];
const FALLBACKS: readonly MappingFallback[] = ["neutral", "hold", "minimum", "band"];

/** A valid mapping from anything (imports, old configs). Never throws. */
export function sanitiseMapping(raw: unknown): ReactiveMapping | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Partial<ReactiveMapping> & { source?: Partial<ReactiveMapping["source"]> };
  // Unknown values (a newer version's target, a corrupt file) are rejected — never silently re-targeted.
  if (r.target !== undefined && !MAPPING_TARGETS.includes(r.target as MappingTarget)) return null;
  if (r.source?.kind !== undefined && !SIGNALS.includes(r.source.kind as SignalKind)) return null;
  if (r.source?.kind === "band" && r.source.id !== undefined && !BAND_IDS.includes(r.source.id as BandId)) return null;
  if (r.source?.kind === "stem" && r.source.id !== undefined && !STEM_IDS.includes(r.source.id as StemId)) return null;
  const kind = SIGNALS.includes(r.source?.kind as SignalKind) ? (r.source!.kind as SignalKind) : "band";
  const id = kind === "band" ? (BAND_IDS.includes(r.source?.id as BandId) ? r.source!.id : "bass") : kind === "stem" ? (STEM_IDS.includes(r.source?.id as StemId) ? r.source!.id : "drums") : undefined;
  const target = MAPPING_TARGETS.includes(r.target as MappingTarget) ? (r.target as MappingTarget) : "dimmer";
  const inMin = clamp01(num(r.inMin, 0));
  const outMin = clamp01(num(r.outMin, DEFAULT_MAPPING.outMin));
  return {
    id: typeof r.id === "string" && r.id ? r.id : newMappingId(),
    name: typeof r.name === "string" && r.name.trim() ? r.name.trim().slice(0, 60) : "Mapping",
    enabled: r.enabled !== false,
    source: { kind, ...(id ? { id } : {}), audio: typeof r.source?.audio === "string" ? (r.source.audio as ReactiveMapping["source"]["audio"]) : null },
    groups: Array.isArray(r.groups) ? r.groups.filter((g): g is string => typeof g === "string") : [ALL_GROUP],
    fixtures: Array.isArray(r.fixtures) ? r.fixtures.filter((g): g is string => typeof g === "string") : [],
    target,
    inMin,
    inMax: Math.max(inMin + 0.01, clamp01(num(r.inMax, 1))),
    outMin,
    outMax: Math.max(outMin, clamp01(num(r.outMax, 1))),
    curve: RESPONSE_CURVES.includes(r.curve as ResponseCurve) ? (r.curve as ResponseCurve) : "linear",
    sensitivity: clamp01(num(r.sensitivity, 0.5)),
    threshold: Math.min(0.95, clamp01(num(r.threshold, 0.05))),
    attackMs: Math.max(0, Math.min(5000, num(r.attackMs, 20))),
    releaseMs: Math.max(0, Math.min(10000, num(r.releaseMs, 250))),
    smoothing: clamp01(num(r.smoothing, 0.1)),
    invert: r.invert === true,
    quantise: r.quantise === "beat" || r.quantise === "bar" ? r.quantise : "none",
    priority: Math.max(-100, Math.min(100, Math.round(num(r.priority, 0)))),
    owner: typeof r.owner === "string" && r.owner ? r.owner : "user",
    ...(r.momentary ? { momentary: true } : {}),
    fallback: FALLBACKS.includes(r.fallback as MappingFallback) ? (r.fallback as MappingFallback) : "neutral",
    ...(BAND_IDS.includes(r.fallbackBand as BandId) ? { fallbackBand: r.fallbackBand } : {}),
    depth: clamp01(num(r.depth, 1)),
    ...(r.previewOnly ? { previewOnly: true } : {}),
    ...(typeof r.palette === "string" ? { palette: r.palette } : {}),
  };
}

type PresetMapping = MappingPreset["mappings"][number];
const pm = (name: string, over: Partial<PresetMapping>): PresetMapping => {
  const { id: _id, groups: _g, fixtures: _f, owner: _o, ...rest } = { ...DEFAULT_MAPPING, id: "", name, ...over };
  return { ...rest, name };
};

/** Built-in mapping presets (editable copies are made when you save one of your own). */
export const BUILT_IN_MAPPING_PRESETS: readonly MappingPreset[] = [
  { id: "builtin:sub-pulse", name: "Sub-bass pulse", builtIn: true, description: "Sub-bass → brightness, smooth", mappings: [pm("Sub-bass pulse", { source: { kind: "band", id: "sub", audio: null }, target: "dimmer", outMin: 0.35, attackMs: 30, releaseMs: 350, smoothing: 0.15 })] },
  { id: "builtin:bass-colour", name: "Bass colour intensity", builtIn: true, description: "Bass → colour intensity", mappings: [pm("Bass colour", { source: { kind: "band", id: "bass", audio: null }, target: "colourIntensity", outMin: 0.4 })] },
  { id: "builtin:lowmid-gradient", name: "Low-mid gradient", builtIn: true, description: "Low mids → palette position", mappings: [pm("Low-mid gradient", { source: { kind: "band", id: "lowMid", audio: null }, target: "palette", outMin: 0, outMax: 1, attackMs: 150, releaseMs: 1200, smoothing: 0.5 })] },
  { id: "builtin:mid-fx", name: "Mids → effect intensity", builtIn: true, description: "Mids → effect intensity", mappings: [pm("Mid FX", { source: { kind: "band", id: "mid", audio: null }, target: "fxIntensity", outMin: 0.3, attackMs: 80, releaseMs: 600 })] },
  { id: "builtin:high-sparkle", name: "High sparkle", builtIn: true, description: "Highs → smooth effect intensity (never raw)", mappings: [pm("High sparkle", { source: { kind: "band", id: "high", audio: null }, target: "fxIntensity", outMin: 0.2, attackMs: 120, releaseMs: 900, smoothing: 0.4 })] },
  { id: "builtin:air-ambient", name: "Air ambience", builtIn: true, description: "Air → slow hue variation", mappings: [pm("Air ambience", { source: { kind: "band", id: "air", audio: null }, target: "hue", outMin: 0, outMax: 0.15, attackMs: 600, releaseMs: 3000, smoothing: 0.8 })] },
  {
    id: "builtin:stem-drums",
    name: "Drums",
    builtIn: true,
    description: "Drums → smooth brightness accents; downbeat colour steps",
    mappings: [pm("Drums accents", { source: { kind: "stem", id: "drums", audio: null }, target: "dimmer", outMin: 0.35, attackMs: 15, releaseMs: 220, fallback: "neutral" })],
  },
  {
    id: "builtin:stem-bass",
    name: "Bass",
    builtIn: true,
    description: "Bass → brightness envelope and colour intensity",
    mappings: [pm("Bass envelope", { source: { kind: "stem", id: "bass", audio: null }, target: "colourIntensity", outMin: 0.45, attackMs: 40, releaseMs: 500, smoothing: 0.2, fallback: "neutral" })],
  },
  {
    id: "builtin:stem-vocals",
    name: "Vocals",
    builtIn: true,
    description: "Vocals → spotlight-style brightness (soft)",
    mappings: [pm("Vocal spotlight", { source: { kind: "stem", id: "vocals", audio: null }, target: "dimmer", outMin: 0.3, attackMs: 150, releaseMs: 1200, smoothing: 0.5, fallback: "neutral" })],
  },
  {
    id: "builtin:stem-instruments",
    name: "Instruments",
    builtIn: true,
    description: "Instruments → slow palette gradient (background wash)",
    mappings: [pm("Instrument wash", { source: { kind: "stem", id: "instruments", audio: null }, target: "palette", outMin: 0, outMax: 1, attackMs: 400, releaseMs: 2500, smoothing: 0.7, fallback: "neutral" })],
  },
];
export const STEM_PRESET: Record<StemId, string> = { drums: "builtin:stem-drums", bass: "builtin:stem-bass", vocals: "builtin:stem-vocals", instruments: "builtin:stem-instruments" };

export function sanitisePreset(raw: unknown): MappingPreset | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Partial<MappingPreset>;
  if (typeof r.name !== "string" || !r.name.trim() || !Array.isArray(r.mappings)) return null;
  const mappings = r.mappings
    .map((m) => sanitiseMapping({ ...(m as object), id: "x", groups: [], fixtures: [], owner: "user" }))
    .filter((m): m is ReactiveMapping => !!m)
    .map(({ id: _i, groups: _g, fixtures: _f, owner: _o, ...rest }) => ({ ...rest, enabled: true }));
  if (!mappings.length) return null;
  return { id: typeof r.id === "string" && r.id && !r.id.startsWith("builtin:") ? r.id : `rxp-${Date.now().toString(36)}-${(seq++).toString(36)}`, name: r.name.trim().slice(0, 60), mappings, ...(typeof r.description === "string" ? { description: r.description.slice(0, 200) } : {}) };
}

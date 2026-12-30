/**
 * Creative Studio WP5: layer animation. A versioned, optional `anim` block on any layer: tracks of keyframes with per-segment easing,
 * evaluated as a pure function of (animation, clock view, anchor). Layers without `anim` are untouched (existing compositions are unchanged).
 *
 * Precedence for every property (documented, tested):  static value  <  keyframe track  <  audio-reactive mapping (additive, bounded)  <  safety dimming / master  <  blackout.
 * The result of a track is always clamped to the property's own range, whatever the easing does.
 */
import { ease, clampBezier, isEaseId, type Bezier, type EaseId } from "./easing";
import { beatsAt, type ClockView, type LayerAnchor } from "./visualClock";
import type { Layer, LayerKind } from "./types";

export const ANIM_VERSION = 1;
export const MAX_TRACKS = 12, MAX_KEYS = 64, MAX_TOTAL_KEYS = 160;
export const MAX_DUR_MS = 3600_000, MAX_DUR_BEATS = 512;
/** Shortest allowed cycle (ms) of a looping animation: ≈ 3 cycles per second. */
export const MIN_LOOP_MS = 334;

export interface PropSpec { lo: number; hi: number; label: string; kinds?: readonly LayerKind[]; step: number }
export const ANIM_PROPS = {
  x: { lo: -0.5, hi: 1.5, label: "Position X", step: 0.01 },
  y: { lo: -0.5, hi: 1.5, label: "Position Y", step: 0.01 },
  scale: { lo: 0.02, hi: 6, label: "Scale", step: 0.01 },
  sx: { lo: 0.1, hi: 4, label: "Stretch X", step: 0.01 },
  sy: { lo: 0.1, hi: 4, label: "Stretch Y", step: 0.01 },
  rotation: { lo: -720, hi: 720, label: "Rotation", step: 1 },
  opacity: { lo: 0, hi: 1, label: "Opacity", step: 0.01 },
  brightness: { lo: 0.4, hi: 1.2, label: "Brightness", step: 0.01 },
  contrast: { lo: 0.5, hi: 1.6, label: "Contrast", step: 0.01 },
  saturation: { lo: 0, hi: 2, label: "Saturation", step: 0.01 },
  blur: { lo: 0, hi: 0.05, label: "Blur", step: 0.001 },
  tintAmount: { lo: 0, hi: 1, label: "Tint amount", step: 0.01 },
  vignette: { lo: 0, hi: 1, label: "Vignette", step: 0.01 },
  maskFeather: { lo: 0, hi: 0.3, label: "Mask feather", step: 0.005 },
  maskRadius: { lo: 0, hi: 0.5, label: "Mask radius", step: 0.005 },
  hue: { lo: -180, hi: 180, label: "Hue shift", step: 1 },
  intensity: { lo: 0, hi: 1, label: "Effect intensity", kinds: ["effect"], step: 0.01 },
  size: { lo: 0.02, hi: 0.5, label: "Text size", kinds: ["text"], step: 0.005 },
  letterSpacing: { lo: -0.1, hi: 0.5, label: "Letter spacing", kinds: ["text"], step: 0.005 },
  reveal: { lo: 0, hi: 1, label: "Text reveal", kinds: ["text"], step: 0.01 },
  shapeW: { lo: 0.01, hi: 2, label: "Shape width", kinds: ["shape"], step: 0.01 },
  shapeH: { lo: 0.01, hi: 2, label: "Shape height", kinds: ["shape"], step: 0.01 },
  strokeW: { lo: 0, hi: 0.1, label: "Stroke width", kinds: ["shape"], step: 0.002 },
  cornerRadius: { lo: 0, hi: 0.5, label: "Corner radius", kinds: ["shape"], step: 0.01 },
  chromaTolerance: { lo: 0, hi: 1, label: "Chroma tolerance", kinds: ["image", "video", "slideshow"], step: 0.01 },
} as const satisfies Record<string, PropSpec>;
export type AnimProp = keyof typeof ANIM_PROPS;
export const ANIM_PROP_IDS = Object.keys(ANIM_PROPS) as AnimProp[];
export const COLOR_PROPS = { color: { label: "Colour", kinds: ["solid", "text", "shape", "effect"] as readonly LayerKind[] }, colorTo: { label: "Colour 2 / gradient end", kinds: ["gradient", "shape"] as readonly LayerKind[] } } as const;
export type ColorProp = keyof typeof COLOR_PROPS;
export type TrackProp = AnimProp | ColorProp;
export const isColorProp = (p: string): p is ColorProp => p in COLOR_PROPS;
export const isAnimProp = (p: string): p is AnimProp => p in ANIM_PROPS;

export function propsFor(kind: LayerKind): TrackProp[] {
  const out: TrackProp[] = [];
  for (const id of ANIM_PROP_IDS) { const k = (ANIM_PROPS[id] as PropSpec).kinds; if (!k || k.includes(kind)) out.push(id); }
  for (const id of Object.keys(COLOR_PROPS) as ColorProp[]) if (COLOR_PROPS[id].kinds.includes(kind)) out.push(id);
  return out;
}
export const propLabel = (p: TrackProp): string => (isColorProp(p) ? COLOR_PROPS[p].label : ANIM_PROPS[p].label);

export const TRIGGERS = ["scene", "manual", "clip", "cue", "stage", "beat"] as const;
export type AnimTrigger = (typeof TRIGGERS)[number];
export const TRIGGER_LABELS: Record<AnimTrigger, string> = { scene: "When the scene goes on air", manual: "Manual trigger", clip: "Clip launch", cue: "Show timeline cue", stage: "Event stage change", beat: "Next beat (quantised)" };
export const LOOPS = ["once", "loop", "pingpong"] as const;
export type LoopMode = (typeof LOOPS)[number];
export const QUANTS = ["off", "beat", "bar"] as const;
export type Quant = (typeof QUANTS)[number];

export interface Keyframe { t: number; v: number; c?: string; ease: EaseId; bez?: number[] }
export interface AnimTrack { id: string; prop: TrackProp; keys: Keyframe[] }
export interface LayerAnim {
  v: typeof ANIM_VERSION;
  /** Duration in `units`. */
  dur: number;
  units: "ms" | "beats";
  loop: LoopMode;
  /** Number of cycles for loop/pingpong (0 = until stopped). */
  repeat: number;
  delay: number;
  speed: number;
  /** After a "once" animation (or finite repeat): keep the last values, or return to the layer's static values. */
  hold: "final" | "reset";
  trigger: AnimTrigger;
  quant: Quant;
  /** Tempo used for "beats" units when the transport has no tempo. */
  fallbackBpm: number;
  tracks: AnimTrack[];
}

const fin = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
const HEX = /^#[0-9a-fA-F]{6}$/;

export function emptyAnim(over: Partial<LayerAnim> = {}): LayerAnim {
  return { v: ANIM_VERSION, dur: 2000, units: "ms", loop: "once", repeat: 0, delay: 0, speed: 1, hold: "final", trigger: "scene", quant: "off", fallbackBpm: 120, tracks: [], ...over };
}

export function sanitiseAnim(x: unknown): LayerAnim | undefined {
  if (!x || typeof x !== "object" || Array.isArray(x)) return undefined;
  const o = x as Record<string, unknown>;
  const units = o.units === "beats" ? "beats" : "ms";
  const maxDur = units === "beats" ? MAX_DUR_BEATS : MAX_DUR_MS;
  const tracks: AnimTrack[] = []; let total = 0;
  if (Array.isArray(o.tracks)) for (const tr of o.tracks.slice(0, MAX_TRACKS)) {
    if (!tr || typeof tr !== "object") continue; const t = tr as Record<string, unknown>;
    const prop = typeof t.prop === "string" && (isAnimProp(t.prop) || isColorProp(t.prop)) ? (t.prop as TrackProp) : null; if (!prop) continue;
    if (tracks.some((q) => q.prop === prop)) continue;
    const keys: Keyframe[] = [];
    if (Array.isArray(t.keys)) for (const k of t.keys.slice(0, MAX_KEYS)) {
      if (total >= MAX_TOTAL_KEYS) break; if (!k || typeof k !== "object") continue; const kk = k as Record<string, unknown>; if (!fin(kk.t)) continue;
      const key: Keyframe = { t: clamp(kk.t, 0, maxDur), v: 0, ease: isEaseId(kk.ease) ? kk.ease : "linear" };
      if (isColorProp(prop)) { if (typeof kk.c !== "string" || !HEX.test(kk.c)) continue; key.c = kk.c.toLowerCase(); }
      else { const sp = ANIM_PROPS[prop]; key.v = fin(kk.v) ? clamp(kk.v, sp.lo, sp.hi) : sp.lo; }
      if (key.ease === "bezier") key.bez = clampBezier(Array.isArray(kk.bez) ? (kk.bez as number[]) : undefined);
      keys.push(key); total++;
    }
    keys.sort((a, b) => a.t - b.t);
    if (keys.length) tracks.push({ id: typeof t.id === "string" && /^[A-Za-z0-9._:-]{1,40}$/.test(t.id) ? t.id : `t-${prop}`, prop, keys });
  }
  return {
    v: ANIM_VERSION, dur: clamp(fin(o.dur) ? o.dur : 2000, units === "beats" ? 0.25 : 100, maxDur), units, loop: (LOOPS as readonly unknown[]).includes(o.loop) ? (o.loop as LoopMode) : "once",
    repeat: Math.round(clamp(fin(o.repeat) ? o.repeat : 0, 0, 1000)), delay: clamp(fin(o.delay) ? o.delay : 0, 0, maxDur), speed: clamp(fin(o.speed) ? o.speed : 1, 0.1, 8),
    hold: o.hold === "reset" ? "reset" : "final", trigger: (TRIGGERS as readonly unknown[]).includes(o.trigger) ? (o.trigger as AnimTrigger) : "scene",
    quant: (QUANTS as readonly unknown[]).includes(o.quant) ? (o.quant as Quant) : "off", fallbackBpm: clamp(fin(o.fallbackBpm) ? o.fallbackBpm : 120, 40, 240), tracks,
  };
}

// ── evaluation ──────────────────────────────────────────────────────────────────────────────────────────────────────

export interface AnimValues { num: Partial<Record<AnimProp, number>>; col: Partial<Record<ColorProp, string>> }

/** Animation time in the animation's own units, or null when the animation is not running (waiting for its trigger, or finished with hold:"reset"). */
export function animTime(a: LayerAnim, view: ClockView, anchor: LayerAnchor | undefined): number | null {
  if (anchor && anchor.idx === 1) return anchor.tIn;         // held (scrubbing / recording): the playhead is pinned to a time
  if (!anchor && a.trigger !== "scene") return 0;           // not triggered yet: sit at the first values
  const at = anchor?.at ?? view.on;
  let t: number;
  if (a.units === "ms") t = view.pos - at;
  else { const bpm = view.bpm > 0 ? view.bpm : a.fallbackBpm; t = ((view.pos - at) * bpm) / 60000; }
  t = (t - a.delay) * a.speed;
  if (!view.run && t < 0) t = 0;
  // Safety: a repeating animation never cycles faster than ~3 Hz, whatever the beat rate, speed or duration (no strobing through animation/beat sync).
  if (a.loop !== "once" && t > 0) {
    const bpm = view.bpm > 0 ? view.bpm : a.fallbackBpm; const unitMs = a.units === "ms" ? 1 : 60000 / bpm;
    const cycleMs = (a.dur * unitMs * (a.loop === "pingpong" ? 2 : 1)) / a.speed; const f = cycleMs / MIN_LOOP_MS;
    if (f < 1) t = (t / a.speed) * (a.speed * f);
  }
  return t;
}
function cycleTime(a: LayerAnim, t: number): number | null {
  if (t <= 0) return 0;
  const d = a.dur;
  if (a.loop === "once") return t >= d ? (a.hold === "final" ? d : null) : t;
  const cycles = Math.floor(t / d);
  if (a.repeat > 0 && cycles >= a.repeat) return a.hold === "final" ? (a.loop === "pingpong" && a.repeat % 2 === 0 ? 0 : d) : null;
  const ph = t % (a.loop === "pingpong" ? d * 2 : d);
  return a.loop === "pingpong" && ph > d ? d * 2 - ph : ph;
}
function hexMix(a: string, b: string, p: number): string {
  const x = parseInt(a.slice(1), 16), y = parseInt(b.slice(1), 16);
  const ch = (s: number) => Math.round(((x >> s) & 255) + ((((y >> s) & 255) - ((x >> s) & 255)) * p));
  return `#${((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, "0")}`;
}
export function evalTrack(tr: AnimTrack, t: number): number | string {
  const ks = tr.keys; const color = isColorProp(tr.prop);
  const val = (k: Keyframe) => (color ? (k.c as string) : k.v);
  if (t <= ks[0].t) return val(ks[0]);
  const last = ks[ks.length - 1]; if (t >= last.t) return val(last);
  let i = 0; while (i < ks.length - 2 && ks[i + 1].t <= t) i++;
  const a = ks[i], b = ks[i + 1]; const span = b.t - a.t; const p = span > 0 ? (t - a.t) / span : 1;
  const e = ease(a.ease, p, a.bez as Bezier | undefined);
  if (color) return hexMix(a.c as string, b.c as string, clamp(e, 0, 1));
  const v = a.v + (b.v - a.v) * e;
  const sp = ANIM_PROPS[tr.prop as AnimProp]; return clamp(v, sp.lo, sp.hi);
}
/** Where the playhead is, in the animation's own units (0..dur). */
export function playhead(a: LayerAnim, view: ClockView, anchor: LayerAnchor | undefined): number { const raw = animTime(a, view, anchor); if (raw === null) return a.dur; return cycleTime(a, raw) ?? a.dur; }
export const unitsToMs = (a: Pick<LayerAnim, "units">, t: number, bpm: number): number => (a.units === "ms" ? t : (t * 60000) / (bpm > 0 ? bpm : 120));
export function evalAnim(a: LayerAnim, view: ClockView, anchor: LayerAnchor | undefined): AnimValues | null {
  if (!a.tracks.length) return null;
  const raw = animTime(a, view, anchor); if (raw === null) return null;
  const t = cycleTime(a, raw); if (t === null) return null;
  const out: AnimValues = { num: {}, col: {} };
  for (const tr of a.tracks) { const v = evalTrack(tr, t); if (typeof v === "string") out.col[tr.prop as ColorProp] = v; else out.num[tr.prop as AnimProp] = v; }
  return out;
}

/** Apply evaluated values to a copy of the layer. Only the touched parts are cloned. `hue` is returned separately (it is a draw-time filter). */
export function applyAnim(l: Layer, v: AnimValues): { layer: Layer; hue: number; reveal: number } {
  const n = v.num; let o: Layer = l;
  const set = (p: Partial<Layer> | Record<string, unknown>) => { o = { ...o, ...p } as Layer; };
  if (n.x !== undefined || n.y !== undefined || n.scale !== undefined || n.rotation !== undefined || n.sx !== undefined || n.sy !== undefined) {
    set({ transform: { ...o.transform, ...(n.x !== undefined && { x: n.x }), ...(n.y !== undefined && { y: n.y }), ...(n.scale !== undefined && { scale: n.scale }), ...(n.rotation !== undefined && { rotation: n.rotation }), ...(n.sx !== undefined && { sx: n.sx }), ...(n.sy !== undefined && { sy: n.sy }) } });
  }
  if (n.opacity !== undefined) set({ opacity: n.opacity });
  if (n.brightness !== undefined || n.contrast !== undefined || n.saturation !== undefined || n.blur !== undefined || n.tintAmount !== undefined || n.vignette !== undefined || n.maskFeather !== undefined || n.maskRadius !== undefined) {
    const f = o.fx; set({ fx: { ...f, ...(n.brightness !== undefined && { brightness: n.brightness }), ...(n.contrast !== undefined && { contrast: n.contrast }), ...(n.saturation !== undefined && { saturation: n.saturation }), ...(n.blur !== undefined && { blur: n.blur }), ...(n.tintAmount !== undefined && { tintAmount: n.tintAmount }), ...(n.vignette !== undefined && { vignette: n.vignette }),
      mask: { ...f.mask, ...(n.maskFeather !== undefined && { feather: n.maskFeather }), ...(n.maskRadius !== undefined && { radius: n.maskRadius }) } } });
  }
  if (o.kind === "effect" && n.intensity !== undefined) set({ intensity: n.intensity });
  if (o.kind === "text") { if (n.size !== undefined) set({ size: n.size }); if (n.letterSpacing !== undefined) set({ spacing: n.letterSpacing }); }
  if (o.kind === "shape") { const p: Record<string, unknown> = {}; if (n.shapeW !== undefined) p.w = n.shapeW; if (n.shapeH !== undefined) p.h = n.shapeH; if (n.strokeW !== undefined) p.strokeW = n.strokeW; if (n.cornerRadius !== undefined) p.radius = n.cornerRadius; if (Object.keys(p).length) set(p); }
  if ((o.kind === "image" || o.kind === "video" || o.kind === "slideshow") && n.chromaTolerance !== undefined && (o as { chroma?: { on: boolean } }).chroma) set({ chroma: { ...(o as unknown as { chroma: object }).chroma, tolerance: n.chromaTolerance } });
  const c = v.col;
  if (c.color) { if (o.kind === "solid" || o.kind === "text" || o.kind === "effect") set({ color: c.color }); else if (o.kind === "shape") set({ fill: c.color }); }
  if (c.colorTo) { if (o.kind === "gradient") set({ to: c.colorTo }); else if (o.kind === "shape") set({ fill2: c.colorTo }); }
  return { layer: o, hue: n.hue ?? 0, reveal: n.reveal ?? 1 };
}

// ── editing helpers (pure) ───────────────────────────────────────────────────────────────────────────────────────────

export function upsertKey(a: LayerAnim, prop: TrackProp, key: Keyframe): LayerAnim {
  const tracks = a.tracks.map((t) => ({ ...t, keys: t.keys.slice() }));
  let tr = tracks.find((t) => t.prop === prop);
  if (!tr) { if (tracks.length >= MAX_TRACKS) return a; tr = { id: `t-${prop}`, prop, keys: [] }; tracks.push(tr); }
  const eps = a.units === "beats" ? 0.01 : 10;
  const i = tr.keys.findIndex((k) => Math.abs(k.t - key.t) < eps);
  if (i >= 0) tr.keys[i] = { ...tr.keys[i], ...key, t: tr.keys[i].t }; else tr.keys.push(key);
  tr.keys.sort((x, y) => x.t - y.t);
  return sanitiseAnim({ ...a, tracks }) ?? a;
}
export function removeKey(a: LayerAnim, prop: TrackProp, t: number): LayerAnim {
  const eps = a.units === "beats" ? 0.01 : 10;
  const tracks = a.tracks.map((tr) => (tr.prop === prop ? { ...tr, keys: tr.keys.filter((k) => Math.abs(k.t - t) >= eps) } : tr)).filter((tr) => tr.keys.length > 0);
  return { ...a, tracks };
}
export function moveKey(a: LayerAnim, prop: TrackProp, from: number, to: number): LayerAnim {
  const tr = a.tracks.find((t) => t.prop === prop); const k = tr?.keys.find((q) => Math.abs(q.t - from) < (a.units === "beats" ? 0.01 : 10)); if (!tr || !k) return a;
  return upsertKey(removeKey(a, prop, from), prop, { ...k, t: clamp(to, 0, a.units === "beats" ? MAX_DUR_BEATS : MAX_DUR_MS) });
}
/** Value of a track at time t (for "add keyframe here" / recording), or undefined when the track does not exist. */
export function valueAt(a: LayerAnim, prop: TrackProp, t: number): number | string | undefined { const tr = a.tracks.find((q) => q.prop === prop); return tr ? evalTrack(tr, t) : undefined; }
/** Time of the next/previous keyframe across all tracks (or null). */
export function neighbourKey(a: LayerAnim, t: number, dir: 1 | -1): number | null {
  let best: number | null = null; const eps = a.units === "beats" ? 0.01 : 10;
  for (const tr of a.tracks) for (const k of tr.keys) { if (dir > 0 ? k.t > t + eps : k.t < t - eps) if (best === null || (dir > 0 ? k.t < best : k.t > best)) best = k.t; }
  return best;
}
/** Quantise a clock position up to the next beat/bar boundary (null when free-running). */
export function quantisePos(view: Pick<ClockView, "bpm" | "bt">, pos: number, q: Quant): number {
  if (q === "off") return pos; const b = beatsAt(view, pos); if (b === null) return pos;
  const unit = q === "bar" ? 4 : 1; const next = Math.ceil(b / unit - 1e-6) * unit;
  return view.bt + (next * 60000) / view.bpm;
}

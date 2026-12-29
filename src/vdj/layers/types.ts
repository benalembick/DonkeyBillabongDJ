/**
 * VML – Visual Media & Layering: the composition document (pure data + validation + edit operations; no DOM, Electron or Three types).
 *
 * A composition is an ordered stack of layers (index 0 = bottom). The preview and the audience window both draw the SAME document with the
 * same compositor, so they cannot disagree. The document never carries a file path: media is referenced by an opaque asset id that the main
 * process resolves (dbdj-media://<id>), and nothing in it is ever executed or interpreted as code.
 *
 * Versioning: `version` is the document version; a reader rejects other majors. Unknown fields are dropped on read.
 */
import { sanitiseAnim, type LayerAnim } from "./animation";
import { NO_FX, sanitiseFx, type LayerFx } from "./fx";
import { FILTERS, NO_FILTER, type FilterId, type LayerFilter } from "./filters";
export const COMPOSITION_VERSION = 1;
export const MAX_LAYERS = 24;               // total, including group children
export const MAX_GROUP_CHILDREN = 12;
export const MAX_SLIDES = 60;
export const MIN_SLIDE_MS = 1000, MAX_SLIDE_MS = 120000;
export const MAX_VISUALISER_LAYERS = 4;       // copies of the one rendered visual
export const MAX_VIDEO_LAYERS = 4;           // live video decoders; more are kept but drawn as their poster frame (see compositor)
export const MAX_COMPOSITION_BYTES = 60 * 1024;
export const MAX_NAME_LEN = 60;
export const MAX_TEXT_LEN = 240;

export const LAYER_KINDS = ["visualiser", "solid", "gradient", "image", "video", "slideshow", "text", "shape", "effect", "group"] as const;
export type LayerKind = (typeof LAYER_KINDS)[number];
export const BLEND_MODES = ["normal", "add", "multiply", "screen", "overlay"] as const;
export type BlendMode = (typeof BLEND_MODES)[number];
export const BLEND_LABELS: Record<BlendMode, string> = { normal: "Normal", add: "Additive", multiply: "Multiply", screen: "Screen", overlay: "Overlay" };
export const ANCHORS = ["center", "top-left", "top", "top-right", "left", "right", "bottom-left", "bottom", "bottom-right"] as const;
export type Anchor = (typeof ANCHORS)[number];
export const FITS = ["fit", "fill", "stretch", "none"] as const;
export type Fit = (typeof FITS)[number];
export const EFFECTS = ["vignette", "tint", "pulse-ring", "scanlines"] as const;
export type EffectId = (typeof EFFECTS)[number];
export const ASPECTS = { "16:9": [16, 9], "4:3": [4, 3], "21:9": [21, 9], "1:1": [1, 1], "9:16": [9, 16] } as const;
export type AspectId = keyof typeof ASPECTS;

export const REACT_SOURCES = ["bass", "mid", "treble", "level", "beat"] as const;
export type ReactSource = (typeof REACT_SOURCES)[number];
export const REACT_TARGETS = ["opacity", "scale", "rotation", "intensity", "hue"] as const;
export type ReactTarget = (typeof REACT_TARGETS)[number];

/** One audio→parameter mapping. `amount` scales the (smoothed, sensitivity-shaped) source into the target's range; min/max bound the result. */
export interface ReactiveMapping {
  source: ReactSource;
  target: ReactTarget;
  /** -1..1: the fraction of the target range the source can add (negative inverts). */
  amount: number;
  /** 0..1 smoothing (higher = slower). */
  smoothing: number;
  /** 0.25..4 multiplier applied to the source before mapping. */
  sensitivity: number;
  /** Resulting value bounds, in the target's own unit (see reactive.ts). */
  min: number;
  max: number;
}

export interface Transform {
  /** Anchor position in composition fractions 0..1 (0,0 = top-left). */
  x: number;
  y: number;
  /** Size multiplier relative to the layer's natural fitted size. 0.02..6 */
  scale: number;
  /** Degrees, -360..360. */
  rotation: number;
  /** Which point of the layer sits at (x, y). */
  anchor: Anchor;
  /** Optional non-uniform stretch (Creative Studio canvas handles). 0.1..4, default 1. */
  sx?: number; sy?: number;
}
/** Chroma key for images, videos and slideshows (WP3). */
export interface ChromaKey { on: boolean; key: string; tolerance: number; softness: number; spill: number; invert: boolean }
export const NO_CHROMA: ChromaKey = { on: false, key: "#00ff00", tolerance: 0.35, softness: 0.12, spill: 0.5, invert: false };
export function sanitiseChroma(x: unknown): ChromaKey | undefined {
  if (!isObj(x)) return undefined; const k = typeof x.key === "string" && HEX.test(x.key) ? x.key.toLowerCase() : NO_CHROMA.key;
  return { on: x.on === true, key: k, tolerance: num(x.tolerance, 0.35, 0, 1), softness: num(x.softness, 0.12, 0, 0.5), spill: num(x.spill, 0.5, 0, 1), invert: x.invert === true };
}

export interface LayerBase {
  id: string;
  name: string;
  kind: LayerKind;
  visible: boolean;
  locked: boolean;
  opacity: number;
  blend: BlendMode;
  transform: Transform;
  reactive: ReactiveMapping[];
  /** Colour look applied over this layer (images, videos, visualiser, groups…). */
  filter: LayerFilter;
  /** Adjustments, tint, vignette and shape mask (WP2). */
  fx: LayerFx;
  /** Keyframe animation (optional; absent = static). */
  anim?: LayerAnim;
  /** Chroma key (media layers only). */
  chroma?: ChromaKey;
}
export interface VisualiserLayer extends LayerBase { kind: "visualiser" }
export interface SolidLayer extends LayerBase { kind: "solid"; color: string }
export interface GradientLayer extends LayerBase { kind: "gradient"; from: string; to: string; angle: number }
export interface ImageLayer extends LayerBase { kind: "image"; assetId: string | null; fit: Fit; crop: { l: number; t: number; r: number; b: number } }
export interface VideoLayer extends LayerBase {
  kind: "video"; assetId: string | null; fit: Fit; loop: boolean; speed: number; inPoint: number; outPoint: number | null; playing: boolean;
  /** Increments to restart playback from the in point (the runtime compares tokens; it is part of the document so the audience restarts too). */
  restart: number;
  crop: { l: number; t: number; r: number; b: number };
}
export const FONTS = ["sans", "serif", "mono", "display", "rounded"] as const;
export type FontId = (typeof FONTS)[number];
export const FONT_STACKS: Record<FontId, string> = { sans: 'system-ui, "Segoe UI", Roboto, sans-serif', serif: 'Georgia, "Times New Roman", serif', mono: 'Consolas, "SF Mono", Menlo, monospace', display: 'Impact, "Arial Black", "Helvetica Neue", sans-serif', rounded: '"Trebuchet MS", "Varela Round", "Segoe UI", sans-serif' };
export const REVEAL_MODES = ["fade", "chars", "words"] as const;
export type RevealMode = (typeof REVEAL_MODES)[number];
export interface TextLayer extends LayerBase {
  kind: "text"; text: string; color: string; size: number; weight: "normal" | "bold"; align: "left" | "center" | "right"; shadow: boolean;
  font?: FontId; lineH?: number; spacing?: number; fill2?: string | null; gradAngle?: number; outline?: string | null; outlineW?: number;
  bg?: string | null; bgAlpha?: number; pad?: number; bgRadius?: number; wrap?: boolean; revealMode?: RevealMode;
  /** Scrolling ticker speed in box widths per second (0 = off). */
  ticker?: number;
}
export const SHAPES = ["rect", "rrect", "circle", "ellipse", "triangle", "polygon", "star", "line", "arrow", "path"] as const;
export type ShapeId = (typeof SHAPES)[number];
export const SHAPE_LABELS: Record<ShapeId, string> = { rect: "Rectangle", rrect: "Rounded rectangle", circle: "Circle", ellipse: "Ellipse", triangle: "Triangle", polygon: "Polygon", star: "Star", line: "Line", arrow: "Arrow", path: "Custom path" };
/** Native editable vector shape: geometry stays parameters (never flattened to pixels). w/h are fractions of the composition. */
export interface ShapeLayer extends LayerBase {
  kind: "shape"; shape: ShapeId; w: number; h: number; fill: string | null; fill2: string | null; gradAngle: number; stroke: string; strokeW: number; radius: number; sides: number; inner: number; pts: [number, number][];
}
export interface EffectLayer extends LayerBase { kind: "effect"; effect: EffectId; color: string; intensity: number }
export interface GroupLayer extends LayerBase { kind: "group"; children: Layer[] }
/** A timed playlist of images/videos shown in one layer: sequence or seeded shuffle, optional crossfade between images and a gentle zoom. Items play one decoder at a time. */
export interface SlideItem { assetId: string; kind: "image" | "video"; durationMs: number | null }
export interface SlideshowLayer extends LayerBase {
  kind: "slideshow"; items: SlideItem[]; defaultMs: number; order: "sequence" | "shuffle"; seed: number; repeat: boolean; fit: Fit; crossMs: number; zoom: number; playing: boolean;
  /** Increment to restart from the first item. `skip` is a running count of next(+1)/previous(-1) presses; each client applies the difference. */
  restart: number; skip: number;
}
export type Layer = VisualiserLayer | SolidLayer | GradientLayer | ImageLayer | VideoLayer | SlideshowLayer | TextLayer | ShapeLayer | EffectLayer | GroupLayer;

export interface Composition {
  version: typeof COMPOSITION_VERSION;
  id: string;
  name: string;
  aspect: AspectId;
  background: string;
  layers: Layer[];
  /** Master visual intensity 0..1 (performance control; multiplies the final picture, never brightens). */
  master: number;
  /** Final colour grade applied to the whole composite (launcher "effect" slots, templates). */
  grade: LayerFilter;
  /** Controls pinned to the Performance workspace; saved with the composition/scene. */
  pins: Pin[];
}
export const PIN_CONTROLS = ["visible", "opacity", "restart", "play"] as const;
export type PinControl = (typeof PIN_CONTROLS)[number];
export interface Pin { layerId: string; control: PinControl }
export const MAX_PINS = 12;

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const fin = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const num = (x: unknown, d: number, lo: number, hi: number) => (fin(x) ? clamp(x, lo, hi) : d);
const str = (x: unknown, d: string, max: number) => (typeof x === "string" ? x.slice(0, max) : d);
const HEX = /^#[0-9a-fA-F]{6}$/;
const colour = (x: unknown, d: string) => (typeof x === "string" && HEX.test(x) ? x.toLowerCase() : d);
export const ID_RE = /^[A-Za-z0-9._:-]{1,64}$/;
const pick = <T extends string>(x: unknown, all: readonly T[], d: T): T => (typeof x === "string" && (all as readonly string[]).includes(x) ? (x as T) : d);

let idSeq = 0;
export function newId(prefix = "l"): string {
  idSeq = (idSeq + 1) % 1e6;
  return `${prefix}-${Date.now().toString(36)}${idSeq.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}

export const defaultTransform = (): Transform => ({ x: 0.5, y: 0.5, scale: 1, rotation: 0, anchor: "center" });

export const KIND_LABELS: Record<LayerKind, string> = { visualiser: "Visualiser", solid: "Solid colour", gradient: "Gradient", image: "Image / logo", video: "Video", slideshow: "Slideshow / playlist", text: "Text", shape: "Shape", effect: "Effect", group: "Group" };
export const KIND_ICONS: Record<LayerKind, string> = { visualiser: "◉", solid: "■", gradient: "◪", image: "▣", video: "▶", slideshow: "▦", text: "T", shape: "◆", effect: "✦", group: "▤" };

export function makeLayer(kind: LayerKind, over: Partial<LayerBase> & Record<string, unknown> = {}): Layer {
  const base: LayerBase = { id: newId(), name: KIND_LABELS[kind], kind, visible: true, locked: false, opacity: 1, blend: "normal", transform: defaultTransform(), reactive: [], filter: { ...NO_FILTER }, fx: { ...NO_FX, mask: { ...NO_FX.mask } } };
  let l: Layer;
  switch (kind) {
    case "visualiser": l = { ...base, kind }; break;
    case "solid": l = { ...base, kind, color: "#101020" }; break;
    case "gradient": l = { ...base, kind, from: "#1b1464", to: "#c0127a", angle: 90 }; break;
    case "image": l = { ...base, kind, assetId: null, fit: "fit", crop: { l: 0, t: 0, r: 0, b: 0 } }; break;
    case "video": l = { ...base, kind, assetId: null, fit: "fill", loop: true, speed: 1, inPoint: 0, outPoint: null, playing: true, restart: 0, crop: { l: 0, t: 0, r: 0, b: 0 } }; break;
    case "slideshow": l = { ...base, kind, items: [], defaultMs: 5000, order: "sequence", seed: 1, repeat: true, fit: "fit", crossMs: 800, zoom: 0.08, playing: true, restart: 0, skip: 0 }; break;
    case "text": l = { ...base, kind, text: "Your text", color: "#ffffff", size: 0.09, weight: "bold", align: "center", shadow: true }; break;
    case "shape": l = { ...base, kind, shape: "rrect", w: 0.3, h: 0.3, fill: "#ff3d9a", fill2: null, gradAngle: 90, stroke: "#ffffff", strokeW: 0, radius: 0.12, sides: 5, inner: 0.45, pts: [[0.1, 0.9], [0.5, 0.1], [0.9, 0.9]] }; break;
    case "effect": l = { ...base, kind, effect: "vignette", color: "#000000", intensity: 0.6 }; break;
    case "group": l = { ...base, kind, children: [] }; break;
  }
  // A partial transform override (e.g. only x/y) keeps the defaults for everything it leaves out, so a layer can never be built without an anchor.
  const t = (over as { transform?: unknown }).transform;
  const transform = t && typeof t === "object" ? { ...defaultTransform(), ...(t as object) } : undefined;
  return { ...l, ...over, ...(transform ? { transform } : {}), kind } as Layer;
}

export function emptyComposition(name = "New composition"): Composition {
  return { version: COMPOSITION_VERSION, id: newId("c"), name, aspect: "16:9", background: "#000000", layers: [makeLayer("visualiser", { name: "Visualiser" })], master: 1, grade: { ...NO_FILTER }, pins: [] };
}

// ── validation / sanitising ────────────────────────────────────────────────────────────────────────────────────────

function readMapping(x: unknown): ReactiveMapping | null {
  if (!isObj(x)) return null;
  const source = pick(x.source, REACT_SOURCES, "bass"), target = pick(x.target, REACT_TARGETS, "opacity");
  const lim = TARGET_RANGE[target];
  const min = num(x.min, lim.min, lim.lo, lim.hi), max = num(x.max, lim.max, lim.lo, lim.hi);
  return { source, target, amount: num(x.amount, 0.5, -1, 1), smoothing: num(x.smoothing, 0.5, 0, 0.98), sensitivity: num(x.sensitivity, 1, 0.25, 4), min: Math.min(min, max), max: Math.max(min, max) };
}
/** Target value ranges: `lo..hi` is the absolute clamp; `min..max` the default bounds. */
export const TARGET_RANGE: Record<ReactTarget, { lo: number; hi: number; min: number; max: number; unit: string }> = {
  opacity: { lo: 0, hi: 1, min: 0, max: 1, unit: "" },
  scale: { lo: 0.02, hi: 6, min: 0.5, max: 1.5, unit: "×" },
  rotation: { lo: -360, hi: 360, min: -30, max: 30, unit: "°" },
  intensity: { lo: 0, hi: 1, min: 0, max: 1, unit: "" },
  hue: { lo: -180, hi: 180, min: -60, max: 60, unit: "°" },
};

export function sanitiseItems(x: unknown): SlideItem[] {
  if (!Array.isArray(x)) return [];
  return x.slice(0, MAX_SLIDES).flatMap((i): SlideItem[] => isObj(i) && typeof i.assetId === "string" && ID_RE.test(i.assetId) ? [{ assetId: i.assetId, kind: i.kind === "video" ? "video" : "image", durationMs: i.durationMs === null || i.durationMs === undefined ? null : num(i.durationMs, MIN_SLIDE_MS, MIN_SLIDE_MS, MAX_SLIDE_MS) }] : []);
}

function readLayer(x: unknown, depth: number, budget: { n: number }): Layer | null {
  if (!isObj(x) || budget.n <= 0) return null;
  const kind = pick(x.kind, LAYER_KINDS, "" as LayerKind);
  if (!kind || (kind === "group" && depth > 1)) return null;     // groups nest two levels deep
  budget.n--;
  const t = isObj(x.transform) ? x.transform : {};
  const base: LayerBase = {
    id: typeof x.id === "string" && ID_RE.test(x.id) ? x.id : newId(),
    name: str(x.name, KIND_LABELS[kind], MAX_NAME_LEN).trim() || KIND_LABELS[kind],
    kind, visible: x.visible !== false, locked: x.locked === true, opacity: num(x.opacity, 1, 0, 1), blend: pick(x.blend, BLEND_MODES, "normal"),
    transform: { x: num(t.x, 0.5, -1, 2), y: num(t.y, 0.5, -1, 2), scale: num(t.scale, 1, 0.02, 6), rotation: num(t.rotation, 0, -360, 360), anchor: pick(t.anchor, ANCHORS, "center"), ...(fin(t.sx) && t.sx !== 1 ? { sx: clamp(t.sx, 0.1, 4) } : {}), ...(fin(t.sy) && t.sy !== 1 ? { sy: clamp(t.sy, 0.1, 4) } : {}) },
    filter: (() => { const o = isObj(x.filter) ? x.filter : {}; return { id: pick(o.id, FILTERS, "none" as FilterId), amount: num(o.amount, 1, 0, 1) }; })(),
    fx: sanitiseFx(x.fx),
    reactive: Array.isArray(x.reactive) ? x.reactive.slice(0, 6).map(readMapping).filter((m): m is ReactiveMapping => !!m) : [],
  };
  const anim = sanitiseAnim(x.anim); if (anim) base.anim = anim;
  if (kind === "image" || kind === "video" || kind === "slideshow") { const ch = sanitiseChroma(x.chroma); if (ch && ch.on) base.chroma = ch; }
  const crop = (c: unknown) => { const o = isObj(c) ? c : {}; const l = num(o.l, 0, 0, 0.9), r = num(o.r, 0, 0, 0.9), tp = num(o.t, 0, 0, 0.9), b = num(o.b, 0, 0, 0.9); return { l, r: Math.min(r, 0.95 - l), t: tp, b: Math.min(b, 0.95 - tp) }; };
  const asset = (a: unknown) => (typeof a === "string" && ID_RE.test(a) ? a : null);
  switch (kind) {
    case "visualiser": return { ...base, kind };
    case "solid": return { ...base, kind, color: colour(x.color, "#101020") };
    case "gradient": return { ...base, kind, from: colour(x.from, "#1b1464"), to: colour(x.to, "#c0127a"), angle: num(x.angle, 90, 0, 360) };
    case "image": return { ...base, kind, assetId: asset(x.assetId), fit: pick(x.fit, FITS, "fit"), crop: crop(x.crop) };
    case "video": {
      const inP = num(x.inPoint, 0, 0, 86400), out = x.outPoint === null || x.outPoint === undefined ? null : num(x.outPoint, 0, 0, 86400);
      return { ...base, kind, assetId: asset(x.assetId), fit: pick(x.fit, FITS, "fill"), loop: x.loop !== false, speed: num(x.speed, 1, 0.25, 2), inPoint: inP, outPoint: out !== null && out > inP ? out : null, playing: x.playing !== false, restart: Math.floor(num(x.restart, 0, 0, 1e9)), crop: crop(x.crop) };
    }
    case "slideshow": return { ...base, kind, items: sanitiseItems(x.items), defaultMs: num(x.defaultMs, 5000, MIN_SLIDE_MS, MAX_SLIDE_MS), order: x.order === "shuffle" ? "shuffle" : "sequence", seed: Math.floor(num(x.seed, 1, 0, 1e9)), repeat: x.repeat !== false, fit: pick(x.fit, FITS, "fit"), crossMs: num(x.crossMs, 800, 0, 3000), zoom: num(x.zoom, 0, 0, 0.3), playing: x.playing !== false, restart: Math.floor(num(x.restart, 0, 0, 1e9)), skip: Math.floor(num(x.skip, 0, -1e9, 1e9)) };
    case "text": {
      const t: TextLayer = { ...base, kind, text: str(x.text, "", MAX_TEXT_LEN), color: colour(x.color, "#ffffff"), size: num(x.size, 0.09, 0.02, 0.5), weight: x.weight === "normal" ? "normal" : "bold", align: pick(x.align, ["left", "center", "right"] as const, "center"), shadow: x.shadow !== false };
      if (x.font !== undefined) t.font = pick(x.font, FONTS, "sans"); if (x.lineH !== undefined) t.lineH = num(x.lineH, 1.15, 0.8, 2.2); if (x.spacing !== undefined) t.spacing = num(x.spacing, 0, -0.1, 0.5);
      if (typeof x.fill2 === "string" && HEX.test(x.fill2)) { t.fill2 = x.fill2.toLowerCase(); t.gradAngle = num(x.gradAngle, 90, 0, 360); }
      if (typeof x.outline === "string" && HEX.test(x.outline)) { t.outline = x.outline.toLowerCase(); t.outlineW = num(x.outlineW, 0.06, 0, 0.3); }
      if (typeof x.bg === "string" && HEX.test(x.bg)) { t.bg = x.bg.toLowerCase(); t.bgAlpha = num(x.bgAlpha, 0.6, 0, 1); t.pad = num(x.pad, 0.3, 0, 1); t.bgRadius = num(x.bgRadius, 0.2, 0, 0.5); }
      if (x.wrap === true) t.wrap = true; if (x.revealMode !== undefined) t.revealMode = pick(x.revealMode, REVEAL_MODES, "fade"); if (fin(x.ticker) && x.ticker > 0) t.ticker = num(x.ticker, 0.15, 0, 1);
      return t;
    }
    case "shape": return { ...base, kind, shape: pick(x.shape, SHAPES, "rrect"), w: num(x.w, 0.3, 0.01, 2), h: num(x.h, 0.3, 0.01, 2), fill: x.fill === null ? null : colour(x.fill, "#ff3d9a"), fill2: typeof x.fill2 === "string" && HEX.test(x.fill2) ? x.fill2.toLowerCase() : null, gradAngle: num(x.gradAngle, 90, 0, 360),
      stroke: colour(x.stroke, "#ffffff"), strokeW: num(x.strokeW, 0, 0, 0.1), radius: num(x.radius, 0.12, 0, 0.5), sides: Math.round(num(x.sides, 5, 3, 12)), inner: num(x.inner, 0.45, 0.1, 0.9),
      pts: Array.isArray(x.pts) ? x.pts.slice(0, 24).flatMap((p): [number, number][] => (Array.isArray(p) && fin(p[0]) && fin(p[1]) ? [[clamp(p[0], 0, 1), clamp(p[1], 0, 1)]] : [])) : [] };
    case "effect": return { ...base, kind, effect: pick(x.effect, EFFECTS, "vignette"), color: colour(x.color, "#000000"), intensity: num(x.intensity, 0.6, 0, 1) };
    case "group": {
      const kids: Layer[] = [];
      if (Array.isArray(x.children)) for (const c of x.children.slice(0, MAX_GROUP_CHILDREN)) { const k = readLayer(c, depth + 1, budget); if (k) kids.push(k); }
      return { ...base, kind, children: kids };
    }
  }
}

export type CompositionValidation = { ok: true; comp: Composition } | { ok: false; error: string };

/** Parse + sanitise. Never throws; out-of-range values are clamped, unknown fields dropped; a structurally wrong document is rejected. */
export function validateComposition(x: unknown): CompositionValidation {
  if (!isObj(x)) return { ok: false, error: "not an object" };
  if (x.version !== COMPOSITION_VERSION) return { ok: false, error: "unsupported composition version" };
  let size = 0;
  try { size = JSON.stringify(x).length; } catch { return { ok: false, error: "not serialisable" }; }
  if (size > MAX_COMPOSITION_BYTES) return { ok: false, error: "composition too large" };
  if (!Array.isArray(x.layers)) return { ok: false, error: "layers missing" };
  const budget = { n: MAX_LAYERS };
  const layers: Layer[] = [];
  for (const l of x.layers) { const r = readLayer(l, 0, budget); if (r) layers.push(r); }
  // There is one shared WebGL renderer, so every visualiser layer shows the same picture (different transform/blend/opacity). Capped: extra draws are cheap but not free.
  let seen = 0;
  const dedupe = (ls: Layer[]): Layer[] => ls.filter((l) => { if (l.kind === "visualiser") { if (seen >= MAX_VISUALISER_LAYERS) return false; seen++; } return true; }).map((l) => (l.kind === "group" ? { ...l, children: dedupe(l.children) } : l));
  return {
    ok: true,
    comp: {
      version: COMPOSITION_VERSION,
      id: typeof x.id === "string" && ID_RE.test(x.id) ? x.id : newId("c"),
      name: str(x.name, "Composition", MAX_NAME_LEN).trim() || "Composition",
      aspect: pick(x.aspect, Object.keys(ASPECTS) as AspectId[], "16:9"),
      background: colour(x.background, "#000000"),
      layers: dedupe(layers),
      master: num(x.master, 1, 0, 1),
      grade: (() => { const o = isObj(x.grade) ? x.grade : {}; return { id: pick(o.id, FILTERS, "none" as FilterId), amount: num(o.amount, 1, 0, 1) }; })(),
      pins: Array.isArray(x.pins) ? x.pins.slice(0, MAX_PINS).flatMap((p): Pin[] => (isObj(p) && typeof p.layerId === "string" && ID_RE.test(p.layerId) && (PIN_CONTROLS as readonly unknown[]).includes(p.control) ? [{ layerId: p.layerId, control: p.control as PinControl }] : [])) : [],
    },
  };
}

// ── queries ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export function walk(layers: Layer[], f: (l: Layer, parent: GroupLayer | null) => void, parent: GroupLayer | null = null): void {
  for (const l of layers) { f(l, parent); if (l.kind === "group") walk(l.children, f, l); }
}
export function countLayers(c: Composition): number { let n = 0; walk(c.layers, () => n++); return n; }
export function findLayer(c: Composition, id: string): Layer | null { let r: Layer | null = null; walk(c.layers, (l) => { if (l.id === id) r = l; }); return r; }
export function assetIds(c: Composition): string[] { const s = new Set<string>(); walk(c.layers, (l) => { if ((l.kind === "image" || l.kind === "video") && l.assetId) s.add(l.assetId); else if (l.kind === "slideshow") for (const i of l.items) s.add(i.assetId); if (l.fx.imgMask?.assetId) s.add(l.fx.imgMask.assetId); }); return [...s]; }
export function countVisualisers(c: Composition): number { let n = 0; walk(c.layers, (l) => { if (l.kind === "visualiser") n++; }); return n; }
export function hasVisualiser(c: Composition): boolean { let r = false; walk(c.layers, (l) => { if (l.kind === "visualiser") r = true; }); return r; }
export function videoLayerCount(c: Composition): number { let n = 0; walk(c.layers, (l) => { if (l.kind === "video" && l.visible) n++; }); return n; }
/** A composition that is only the single visualiser (plus nothing else) draws exactly like the pre-VML pipeline and bypasses the compositor. */
export function isLegacyOnly(c: Composition): boolean {
  return c.layers.length === 1 && c.layers[0].kind === "visualiser" && c.layers[0].opacity === 1 && c.layers[0].blend === "normal" && c.layers[0].visible && c.layers[0].reactive.length === 0 && c.layers[0].filter.id === "none" && c.master === 1 && c.grade.id === "none"
    && c.layers[0].transform.x === 0.5 && c.layers[0].transform.y === 0.5 && c.layers[0].transform.scale === 1 && c.layers[0].transform.rotation === 0 && c.background === "#000000" && c.aspect === "16:9";
}

// ── edit operations (pure: return a new composition or the same one when nothing changed) ──────────────────────────────

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
function mapLayers(c: Composition, f: (ls: Layer[]) => Layer[]): Composition {
  const rec = (ls: Layer[]): Layer[] => f(ls).map((l) => (l.kind === "group" ? { ...l, children: rec(l.children) } : l));
  return { ...c, layers: rec(c.layers) };
}
export function addLayer(c: Composition, layer: Layer, groupId?: string): Composition {
  if (countLayers(c) >= MAX_LAYERS) return c;
  if (layer.kind === "visualiser" && countVisualisers(c) >= MAX_VISUALISER_LAYERS) return c;
  if (groupId) {
    const g = findLayer(c, groupId);
    if (!g || g.kind !== "group" || g.children.length >= MAX_GROUP_CHILDREN || (layer.kind === "group" && groupDepth(c, groupId) >= 1)) return c;
    return mapLayers(c, (ls) => ls.map((l) => (l.id === groupId && l.kind === "group" ? { ...l, children: [...l.children, layer] } : l)));
  }
  return { ...c, layers: [...c.layers, layer] };
}
/** 0 for a top-level layer, 1 for a child of a top-level group… */
export function groupDepth(c: Composition, id: string): number { let d = -1; const rec = (ls: Layer[], k: number): boolean => { for (const l of ls) { if (l.id === id) { d = k; return true; } if (l.kind === "group" && rec(l.children, k + 1)) return true; } return false; }; rec(c.layers, 0); return d; }
/** True when the layer or any ancestor group is locked. */
export function effectivelyLocked(c: Composition, id: string): boolean { let r = false; const rec = (ls: Layer[], anc: boolean): boolean => { for (const l of ls) { const lk = anc || l.locked; if (l.id === id) { r = lk; return true; } if (l.kind === "group" && rec(l.children, lk)) return true; } return false; }; rec(c.layers, false); return r; }
export function removeLayer(c: Composition, id: string): Composition {
  const t = findLayer(c, id); if (!t || t.locked) return c;
  return mapLayers(c, (ls) => ls.filter((l) => l.id !== id));
}
export function updateLayer(c: Composition, id: string, patch: Partial<Layer> | ((l: Layer) => Layer)): Composition {
  const t = findLayer(c, id); if (!t) return c;
  const next = typeof patch === "function" ? patch(t) : ({ ...t, ...patch, id: t.id, kind: t.kind } as Layer);
  const v = readLayer(JSON.parse(JSON.stringify(next)), 0, { n: MAX_LAYERS });
  if (!v) return c;
  return mapLayers(c, (ls) => ls.map((l) => (l.id === id ? (l.kind === "group" && v.kind === "group" ? { ...v, children: l.children } : v) : l)));
}
export function duplicateLayer(c: Composition, id: string): Composition {
  const t = findLayer(c, id); if (!t || (t.kind === "visualiser" && countVisualisers(c) >= MAX_VISUALISER_LAYERS) || countLayers(c) >= MAX_LAYERS) return c;
  const copy = clone(t); copy.id = newId(); copy.name = `${t.name} copy`.slice(0, MAX_NAME_LEN);
  if (copy.kind === "group") copy.children = copy.children.map((k) => ({ ...k, id: newId() }));
  return mapLayers(c, (ls) => { const i = ls.findIndex((l) => l.id === id); if (i < 0) return ls; const o = ls.slice(); o.splice(i + 1, 0, copy); return o; });
}
/** Move a layer to `toIndex` within its current list (clamped). Locked layers can still be reordered (locking protects properties, not position). */
export function moveLayer(c: Composition, id: string, toIndex: number): Composition {
  return mapLayers(c, (ls) => { const i = ls.findIndex((l) => l.id === id); if (i < 0) return ls; const o = ls.slice(); const [m] = o.splice(i, 1); o.splice(clamp(toIndex, 0, o.length), 0, m); return o; });
}
export function groupLayers(c: Composition, ids: string[], name = "Group"): Composition {
  const top = c.layers.filter((l) => ids.includes(l.id) && l.kind !== "visualiser" && !l.locked);
  if (top.length < 1 || top.length > MAX_GROUP_CHILDREN) return c;
  const at = c.layers.findIndex((l) => l.id === top[0].id);
  const g = makeLayer("group", { name }) as GroupLayer; g.children = top.map(clone);
  const rest = c.layers.filter((l) => !top.some((t) => t.id === l.id));
  rest.splice(Math.min(at, rest.length), 0, g);
  return { ...c, layers: rest };
}
export function ungroup(c: Composition, id: string): Composition {
  const i = c.layers.findIndex((l) => l.id === id); const g = c.layers[i];
  if (!g || g.kind !== "group") return c;
  const o = c.layers.slice(); o.splice(i, 1, ...g.children);
  return { ...c, layers: o };
}

// ── placement presets (VML-3) ──────────────────────────────────────────────────────────────────────────────────────────

export const PLACEMENTS = ["full", "centre", "top-left", "top-right", "bottom-left", "bottom-right", "lower-third"] as const;
export type Placement = (typeof PLACEMENTS)[number];
export const PLACEMENT_LABELS: Record<Placement, string> = { full: "Full screen", centre: "Centred", "top-left": "Top left", "top-right": "Top right", "bottom-left": "Bottom left", "bottom-right": "Bottom right", "lower-third": "Lower third" };
export function placementPatch(p: Placement): { transform: Transform; fit: Fit } {
  const m = 0.03;
  switch (p) {
    case "full": return { transform: { x: 0.5, y: 0.5, scale: 1, rotation: 0, anchor: "center" }, fit: "fill" };
    case "centre": return { transform: { x: 0.5, y: 0.5, scale: 0.6, rotation: 0, anchor: "center" }, fit: "fit" };
    case "top-left": return { transform: { x: m, y: m, scale: 0.22, rotation: 0, anchor: "top-left" }, fit: "fit" };
    case "top-right": return { transform: { x: 1 - m, y: m, scale: 0.22, rotation: 0, anchor: "top-right" }, fit: "fit" };
    case "bottom-left": return { transform: { x: m, y: 1 - m, scale: 0.22, rotation: 0, anchor: "bottom-left" }, fit: "fit" };
    case "bottom-right": return { transform: { x: 1 - m, y: 1 - m, scale: 0.22, rotation: 0, anchor: "bottom-right" }, fit: "fit" };
    case "lower-third": return { transform: { x: 0.5, y: 1 - m, scale: 0.4, rotation: 0, anchor: "bottom" }, fit: "fit" };
  }
}

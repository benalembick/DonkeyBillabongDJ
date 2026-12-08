/**
 * Lighting effect generators (Phase L2). Pure functions: given an effect's settings, its phase (in cycles) and a
 * fixture's position in the effect's target order, return a colour, a brightness shape and/or a movement offset.
 * No timers and no engine access here — LightingPerformance evaluates every running effect once per 40 Hz
 * output tick and composes the results (see "composition" in docs/architecture/lighting-performance-integration.md).
 *
 * Determinism: randomised generators use a seeded hash, so the same seed, phase and fixture always give the
 * same value (preview, tests, scenes). Nothing here strobes: brightness shapes are smooth.
 */
import type { Rgb } from "./types";

export type EffectType =
  // colour
  | "static"
  | "colourFade"
  | "colourCycle"
  | "rainbow"
  | "alternate"
  | "gradient"
  | "paletteChase"
  // brightness
  | "pulse"
  | "sine"
  | "chase"
  | "centreOut"
  | "outsideIn"
  | "bounce"
  | "scanner"
  | "sparkle"
  | "randomLevel"
  // combined
  | "colourWave"
  | "buildUp"
  | "fadeOut"
  | "dropAccent"
  | "mirrorChase"
  | "altGroups"
  // movement
  | "circle"
  | "ellipse"
  | "figure8"
  | "sweepH"
  | "sweepV"
  | "sweepDiag"
  | "rectangle"
  | "diamond"
  | "fan"
  | "mirror"
  | "follow"
  | "randomMove";

export type EffectFamily = "colour" | "brightness" | "combined" | "movement";

export interface EffectSettings {
  /** Cycle length: beats of the master deck, or seconds (free-running). */
  speed: { unit: "beats" | "seconds"; value: number };
  /** 0 = no modulation (steady at max), 1 = full modulation (brightness); colour: mix with the underlying colour. */
  intensity: number;
  /** Brightness range 0..1 (min ≤ max). */
  min: number;
  max: number;
  direction: 1 | -1;
  /** Phase offset, cycles 0..1. */
  phase: number;
  /** Phase spread across the target fixtures, cycles 0..1 (0 = all together). */
  spread: number;
  fadeInMs: number;
  fadeOutMs: number;
  /** Total run time (ms) for one-shot effects; null = until stopped. */
  durationMs: number | null;
  /** Colours (#rrggbb) for colour effects. */
  palette: string[];
  /** Seed for randomised effects. */
  seed: number;
  /** Movement: centre (envelope-relative 0..1), amplitudes (fraction of the envelope), smoothing 0..1. */
  movement: { centrePan: number; centreTilt: number; ampPan: number; ampTilt: number; smoothing: number };
}

export interface EffectDef {
  type: EffectType;
  label: string;
  short: string;
  family: EffectFamily;
  drives: { colour?: boolean; dimmer?: boolean; position?: boolean };
  /** Defaults that differ from DEFAULT_EFFECT_SETTINGS (conservative: one beat or slower, smooth). */
  defaults?: Partial<EffectSettings>;
}

export const DEFAULT_EFFECT_SETTINGS: EffectSettings = {
  speed: { unit: "beats", value: 4 },
  intensity: 1,
  min: 0,
  max: 1,
  direction: 1,
  phase: 0,
  spread: 0,
  fadeInMs: 0,
  fadeOutMs: 0,
  durationMs: null,
  palette: ["#ff0000", "#0040ff"],
  seed: 1,
  movement: { centrePan: 0.5, centreTilt: 0.5, ampPan: 0.5, ampTilt: 0.5, smoothing: 0.5 },
};

const d = (type: EffectType, label: string, short: string, family: EffectFamily, drives: EffectDef["drives"], defaults?: Partial<EffectSettings>): EffectDef => ({ type, label, short, family, drives, ...(defaults ? { defaults } : {}) });

export const EFFECTS: readonly EffectDef[] = [
  d("static", "Static colour", "STATIC", "colour", { colour: true }, { palette: ["#ffffff"] }),
  d("colourFade", "Colour fade", "FADE", "colour", { colour: true }, { speed: { unit: "beats", value: 16 } }),
  d("colourCycle", "Colour cycle", "CYCLE", "colour", { colour: true }, { speed: { unit: "beats", value: 8 } }),
  d("rainbow", "Rainbow", "RAINBW", "colour", { colour: true }, { speed: { unit: "beats", value: 16 }, spread: 1 }),
  d("alternate", "Alternating colours", "ALT", "colour", { colour: true }, { speed: { unit: "beats", value: 2 } }),
  d("gradient", "Colour gradient", "GRAD", "colour", { colour: true }, { speed: { unit: "beats", value: 32 }, palette: ["#ff0000", "#ffb000", "#0040ff"] }),
  d("paletteChase", "Palette chase", "PCHASE", "colour", { colour: true }, { speed: { unit: "beats", value: 4 }, palette: ["#ff0000", "#00ff40", "#0040ff", "#ffb000"] }),
  d("pulse", "Smooth pulse", "PULSE", "brightness", { dimmer: true }, { speed: { unit: "beats", value: 1 }, min: 0.2 }),
  d("sine", "Sine wave", "WAVE", "brightness", { dimmer: true }, { speed: { unit: "beats", value: 2 }, spread: 1, min: 0.1 }),
  d("chase", "Sequential chase", "CHASE", "brightness", { dimmer: true }, { speed: { unit: "beats", value: 2 } }),
  d("centreOut", "Centre-out", "C-OUT", "brightness", { dimmer: true }, { speed: { unit: "beats", value: 2 } }),
  d("outsideIn", "Outside-in", "O-IN", "brightness", { dimmer: true }, { speed: { unit: "beats", value: 2 } }),
  d("bounce", "Bounce", "BOUNCE", "brightness", { dimmer: true }, { speed: { unit: "beats", value: 4 } }),
  d("scanner", "Scanner", "SCAN", "brightness", { dimmer: true }, { speed: { unit: "beats", value: 4 } }),
  d("sparkle", "Smooth sparkle", "SPARK", "brightness", { dimmer: true }, { speed: { unit: "beats", value: 1 }, min: 0.1 }),
  d("randomLevel", "Random intensity", "RANDOM", "brightness", { dimmer: true }, { speed: { unit: "beats", value: 4 }, min: 0.3 }),
  d("colourWave", "Colour wave", "CWAVE", "combined", { colour: true, dimmer: true }, { speed: { unit: "beats", value: 8 }, spread: 1, min: 0.2 }),
  d("buildUp", "Build-up", "BUILD", "combined", { dimmer: true }, { speed: { unit: "beats", value: 16 }, min: 0.1 }),
  d("fadeOut", "Fade-out", "FADEOUT", "combined", { dimmer: true }, { speed: { unit: "beats", value: 8 } }),
  d("dropAccent", "Drop accent", "ACCENT", "combined", { dimmer: true }, { speed: { unit: "beats", value: 4 }, min: 0.3 }),
  d("mirrorChase", "Mirrored colour chase", "MIRROR", "combined", { colour: true, dimmer: true }, { speed: { unit: "beats", value: 2 }, min: 0.1 }),
  d("altGroups", "Alternating fixture halves", "ALT GRP", "combined", { dimmer: true }, { speed: { unit: "beats", value: 2 }, min: 0.1 }),
  d("circle", "Circle", "CIRCLE", "movement", { position: true }),
  d("ellipse", "Ellipse", "ELLIPSE", "movement", { position: true }, { movement: { centrePan: 0.5, centreTilt: 0.5, ampPan: 0.6, ampTilt: 0.3, smoothing: 0.5 } }),
  d("figure8", "Figure eight", "FIG 8", "movement", { position: true }, { speed: { unit: "beats", value: 8 } }),
  d("sweepH", "Horizontal sweep", "SWP H", "movement", { position: true }, { movement: { centrePan: 0.5, centreTilt: 0.5, ampPan: 0.6, ampTilt: 0, smoothing: 0.5 } }),
  d("sweepV", "Vertical sweep", "SWP V", "movement", { position: true }, { movement: { centrePan: 0.5, centreTilt: 0.5, ampPan: 0, ampTilt: 0.6, smoothing: 0.5 } }),
  d("sweepDiag", "Diagonal sweep", "SWP D", "movement", { position: true }),
  d("rectangle", "Rectangle", "RECT", "movement", { position: true }, { speed: { unit: "beats", value: 8 } }),
  d("diamond", "Diamond", "DIAMND", "movement", { position: true }, { speed: { unit: "beats", value: 8 } }),
  d("fan", "Fan", "FAN", "movement", { position: true }),
  d("mirror", "Mirror (pairs)", "MIRROR", "movement", { position: true }),
  d("follow", "Follow", "FOLLOW", "movement", { position: true }, { spread: 0.25 }),
  d("randomMove", "Bounded random", "RND MV", "movement", { position: true }, { speed: { unit: "beats", value: 8 } }),
];

export const effectDef = (t: EffectType): EffectDef | undefined => EFFECTS.find((e) => e.type === t);
export const isEffectType = (v: unknown): v is EffectType => typeof v === "string" && EFFECTS.some((e) => e.type === v);

/** Settings for a new effect of a type: defaults, then the type's own defaults, then `over`. */
export function effectSettings(type: EffectType, over: Partial<EffectSettings> = {}): EffectSettings {
  const base = { ...DEFAULT_EFFECT_SETTINGS, ...effectDef(type)?.defaults };
  return sanitiseSettings({ ...base, ...over, movement: { ...base.movement, ...over.movement }, speed: { ...base.speed, ...over.speed } });
}

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);
const isHex = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);

/** Valid ranges only (min ≤ max, positive speed, known palette colours). */
export function sanitiseSettings(s: EffectSettings): EffectSettings {
  const min = clamp01(s.min);
  const max = Math.max(min, clamp01(s.max));
  return {
    speed: { unit: s.speed.unit === "seconds" ? "seconds" : "beats", value: Math.max(0.125, Math.min(256, Number.isFinite(s.speed.value) ? s.speed.value : 4)) },
    intensity: clamp01(s.intensity),
    min,
    max,
    direction: s.direction === -1 ? -1 : 1,
    phase: ((s.phase % 1) + 1) % 1,
    spread: clamp01(s.spread),
    fadeInMs: Math.max(0, Math.min(30000, s.fadeInMs || 0)),
    fadeOutMs: Math.max(0, Math.min(30000, s.fadeOutMs || 0)),
    durationMs: s.durationMs === null || s.durationMs === undefined ? null : Math.max(0, Math.min(600000, s.durationMs)),
    palette: (Array.isArray(s.palette) ? s.palette.filter(isHex) : []).slice(0, 16).length ? s.palette.filter(isHex).slice(0, 16) : ["#ffffff"],
    seed: Number.isFinite(s.seed) ? Math.floor(s.seed) : 1,
    movement: {
      centrePan: clamp01(s.movement.centrePan),
      centreTilt: clamp01(s.movement.centreTilt),
      ampPan: clamp01(s.movement.ampPan),
      ampTilt: clamp01(s.movement.ampTilt),
      smoothing: clamp01(s.movement.smoothing),
    },
  };
}

// ───────────── helpers ─────────────

export const hexToRgb = (hex: string): Rgb => {
  const n = parseInt(hex.replace("#", ""), 16) || 0;
  return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 };
};
const mix = (a: Rgb, b: Rgb, t: number): Rgb => ({ r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t });
const frac = (x: number) => x - Math.floor(x);
const smooth = (t: number) => t * t * (3 - 2 * t);
/** Deterministic hash → 0..1. */
export function hash01(seed: number, a: number, b: number): number {
  let h = (seed * 374761393 + a * 668265263 + b * 2246822519) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
/** Smooth value noise along t for a stream (seed, k). */
function noise(seed: number, k: number, t: number): number {
  const i = Math.floor(t);
  return hash01(seed, k, i) + (hash01(seed, k, i + 1) - hash01(seed, k, i)) * smooth(frac(t));
}
/** Colour along the palette at x (0..1, wraps), crossfading between neighbours. */
function paletteAt(pal: Rgb[], x: number, hard = 0): Rgb {
  const n = pal.length;
  if (n === 1) return pal[0];
  const p = frac(x) * n;
  const i = Math.floor(p);
  let t = p - i;
  if (hard > 0) t = t < 1 - hard ? 0 : smooth((t - (1 - hard)) / hard);
  return mix(pal[i % n], pal[(i + 1) % n], t);
}
function hsv(h: number): Rgb {
  const x = frac(h) * 6;
  const c = (k: number) => clamp01(Math.abs(((x + k) % 6) - 3) - 1);
  return { r: c(0), g: c(4), b: c(2) };
}
/** A smooth bump at `p` (0..1) of half-width `w`, 0 elsewhere. */
const bump = (x: number, p: number, w: number, wrap: boolean) => {
  let dist = Math.abs(x - p);
  if (wrap) dist = Math.min(dist, 1 - dist);
  return dist >= w ? 0 : smooth(1 - dist / w);
};
const tri = (x: number) => 1 - Math.abs(1 - 2 * frac(x));

// ───────────── evaluation ─────────────

export interface EffectSample {
  colour?: Rgb;
  /** Brightness shape 0..1 (before min/max/intensity). */
  shape?: number;
  /** Movement offset −1..1 on each axis (before amplitude / centre / envelope). */
  move?: { x: number; y: number };
}

/**
 * Evaluate one effect for the fixture at index `i` of `n` targets. `cycles` = the effect's running phase in cycles
 * (direction already applied); `elapsedCycles` = cycles since it started (for build-up / fade-out / accent).
 */
export function sampleEffect(type: EffectType, s: EffectSettings, i: number, n: number, cycles: number, elapsedCycles: number): EffectSample {
  const pos = n > 1 ? i / (n - 1) : 0;
  const ph = cycles + s.phase + s.spread * (n > 1 ? i / n : 0);
  const pal = s.palette.map(hexToRgb);
  const w = Math.max(0.12, 1.5 / Math.max(1, n));
  switch (type) {
    case "static":
      return { colour: pal[0] };
    case "colourFade":
      return { colour: paletteAt(pal, ph) };
    case "colourCycle":
      return { colour: paletteAt(pal, ph, 0.15) };
    case "rainbow":
      return { colour: hsv(ph) };
    case "alternate": {
      const t = tri(cycles + s.phase);
      const a = pal[0];
      const b = pal[1] ?? pal[0];
      return { colour: i % 2 === 0 ? mix(a, b, smooth(t)) : mix(b, a, smooth(t)) };
    }
    case "gradient":
      return { colour: paletteAt(pal, pos * (pal.length - 1) / Math.max(1, pal.length) + cycles + s.phase) };
    case "paletteChase":
      return { colour: paletteAt(pal, (cycles + s.phase) + (n > 1 ? i / n : 0), 0.25) };
    case "pulse":
    case "sine":
      return { shape: 0.5 - 0.5 * Math.cos(2 * Math.PI * ph) };
    case "chase":
      return { shape: bump(pos, frac(cycles + s.phase), w, true) };
    case "centreOut":
      return { shape: bump(Math.abs(pos - 0.5) * 2, frac(cycles + s.phase), w, false) };
    case "outsideIn":
      return { shape: bump(1 - Math.abs(pos - 0.5) * 2, frac(cycles + s.phase), w, false) };
    case "bounce":
      return { shape: bump(pos, tri(cycles + s.phase), w, false) };
    case "scanner": {
      const p = tri(cycles + s.phase);
      const head = bump(pos, p, Math.max(0.08, 0.8 / Math.max(1, n)), false);
      return { shape: Math.max(head, 0.35 * bump(pos, p, w * 2, false)) };
    }
    case "sparkle":
      return { shape: noise(s.seed, i, ph * 2) ** 3 };
    case "randomLevel":
      return { shape: noise(s.seed, i, ph) };
    case "colourWave":
      return { colour: hsv(ph), shape: 0.5 - 0.5 * Math.cos(2 * Math.PI * ph) };
    case "buildUp": {
      const ramp = clamp01(elapsedCycles);
      return { shape: ramp * (0.75 + 0.25 * (0.5 - 0.5 * Math.cos(2 * Math.PI * ph * 4 * (0.5 + ramp)))) };
    }
    case "fadeOut":
      return { shape: 1 - clamp01(elapsedCycles) };
    case "dropAccent": {
      const t = frac(cycles + s.phase);
      return { shape: Math.exp(-t * 6) };
    }
    case "mirrorChase": {
      const m = Math.abs(pos - 0.5) * 2;
      return { colour: paletteAt(pal, cycles + s.phase + m * 0.5), shape: bump(m, frac(cycles + s.phase), w, true) };
    }
    case "altGroups": {
      const half = n > 1 && i >= n / 2 ? 1 : 0;
      const t = 0.5 - 0.5 * Math.cos(2 * Math.PI * (cycles + s.phase));
      return { shape: half ? t : 1 - t };
    }
    // movement (x, y in −1..1)
    case "circle":
      return { move: { x: Math.cos(2 * Math.PI * ph), y: Math.sin(2 * Math.PI * ph) } };
    case "ellipse":
      return { move: { x: Math.cos(2 * Math.PI * ph), y: Math.sin(2 * Math.PI * ph) } };
    case "figure8":
      return { move: { x: Math.sin(2 * Math.PI * ph), y: Math.sin(4 * Math.PI * ph) } };
    case "sweepH":
      return { move: { x: Math.sin(2 * Math.PI * ph), y: 0 } };
    case "sweepV":
      return { move: { x: 0, y: Math.sin(2 * Math.PI * ph) } };
    case "sweepDiag": {
      const v = Math.sin(2 * Math.PI * ph);
      return { move: { x: v, y: v } };
    }
    case "rectangle":
    case "diamond": {
      const t = frac(ph) * 4;
      const k = Math.floor(t);
      const f = t - k;
      const corners = type === "rectangle" ? [[-1, -1], [1, -1], [1, 1], [-1, 1]] : [[0, -1], [1, 0], [0, 1], [-1, 0]];
      const a = corners[k % 4];
      const b = corners[(k + 1) % 4];
      return { move: { x: a[0] + (b[0] - a[0]) * f, y: a[1] + (b[1] - a[1]) * f } };
    }
    case "fan": {
      const side = n > 1 ? pos * 2 - 1 : 0;
      return { move: { x: side * (0.5 + 0.5 * Math.sin(2 * Math.PI * (cycles + s.phase))), y: 0 } };
    }
    case "mirror": {
      const x = Math.cos(2 * Math.PI * (cycles + s.phase));
      return { move: { x: i % 2 === 0 ? x : -x, y: Math.sin(2 * Math.PI * (cycles + s.phase)) } };
    }
    case "follow":
      return { move: { x: Math.sin(2 * Math.PI * ph), y: 0.4 * Math.sin(4 * Math.PI * ph) } };
    case "randomMove":
      return { move: { x: noise(s.seed, i * 2, ph * 2) * 2 - 1, y: noise(s.seed, i * 2 + 1, ph * 2) * 2 - 1 } };
  }
}

/** Brightness from a shape: steady `max` at intensity 0, full min…max modulation at intensity 1. */
export const shapeToLevel = (s: EffectSettings, shape: number): number => s.max - s.intensity * (s.max - s.min) * (1 - clamp01(shape));

/**
 * Highest brightness modulation rate of an effect (cycles per second at the given BPM) — used by the
 * no-rapid-flashing safety to slow effects down (the final-output guard in LightingService is the backstop).
 */
export function modulationHz(type: EffectType, s: EffectSettings, bpm: number): number {
  const def = effectDef(type);
  if (!def?.drives.dimmer) return 0;
  const cycleS = s.speed.unit === "seconds" ? s.speed.value : (s.speed.value * 60) / Math.max(1, bpm);
  const perCycle = type === "sparkle" ? 2 : type === "buildUp" ? 4 : 1;
  return perCycle / Math.max(1e-3, cycleS);
}

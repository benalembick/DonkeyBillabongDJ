/**
 * VDJ shared colour palette engine (V1.5A). Pure: no DOM, no GPU.
 *
 * Colour space: palettes are authored and stored as sRGB hex. All interpolation and every value sent to a renderer is
 * LINEAR-light RGB (sRGB transfer function removed, WCAG threshold 0.04045); shaders re-encode to sRGB once at output.
 * Interpolating in linear light avoids the dark "muddy" midpoints of gamma-space blends and keeps luminance meaningful for the
 * safety checks (which are defined on relative luminance).
 *
 * Palettes carry no safety authority: brightness, colour-cycling rate and flash limits are applied by the central policy
 * (safety/policy.ts) after the palette is chosen, and a palette change is always a timed crossfade (never a hard cut).
 */
export const PALETTE_VERSION = 1;
export const MAX_STOPS = 8;
export const MIN_STOPS = 2;
export const MAX_CUSTOM_PALETTES = 16;
export const MAX_NAME_LEN = 32;
/** Minimum duration of a palette change, so a swap can never act as a full-frame colour flash. */
export const MIN_PALETTE_TRANSITION_S = 1.0;
export const DEFAULT_PALETTE_TRANSITION_S = 1.5;

export interface PaletteStop { pos: number; color: string }
export interface Palette {
  id: string;
  name: string;
  version: number;
  owner: "factory" | "user";
  /** Ordered by pos, pos in [0,1], first = 0 and last = 1 after normalisation. */
  stops: PaletteStop[];
  primary: string;
  secondary: string;
  accent: string;
  background: string;
  /** Optional slow colour progression (cycles per second along the gradient); capped by the safety policy. */
  progression: number;
  /** For custom palettes: the factory palette it was created from. */
  parent?: string;
}
export type Rgb = [number, number, number];

const HEX = /^#[0-9a-fA-F]{6}$/;
export const isHexColour = (s: unknown): s is string => typeof s === "string" && HEX.test(s);
export function hexToSrgb(hex: string): Rgb {
  if (!isHexColour(hex)) return [0, 0, 0];
  return [parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255];
}
export function srgbToHex(c: Rgb): string {
  const h = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255))).toString(16).padStart(2, "0");
  return `#${h(c[0])}${h(c[1])}${h(c[2])}`;
}
export const srgbToLinear1 = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
export const linearToSrgb1 = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
export const srgbToLinear = (c: Rgb): Rgb => [srgbToLinear1(c[0]), srgbToLinear1(c[1]), srgbToLinear1(c[2])];
export const linearToSrgb = (c: Rgb): Rgb => [linearToSrgb1(c[0]), linearToSrgb1(c[1]), linearToSrgb1(c[2])];
export const relativeLuminance = (lin: Rgb) => 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];

const mk = (id: string, name: string, colours: string[], background: string, progression = 0, accentIdx = -1): Palette => ({
  id, name, version: PALETTE_VERSION, owner: "factory",
  stops: colours.map((color, i) => ({ pos: i / (colours.length - 1), color })),
  primary: colours[0], secondary: colours[Math.floor(colours.length / 2)], accent: colours[accentIdx < 0 ? colours.length - 1 : accentIdx], background, progression,
});

/**
 * DonkeyBillabong: DonkeyBillabongDJ has no formal brand guide in the repository. This palette is derived from the application's
 * existing interface tokens (src/ui/deckTheme.ts: Deck A blue #38A4FF, Deck B orange #FF7956, Deck C green, Deck D purple;
 * src/ui/styles.css accent #2d8cff). It is therefore "the app's deck colours", not an official brand specification.
 */
export const FACTORY_PALETTES: readonly Palette[] = Object.freeze([
  mk("neon", "Neon", ["#ff2bd6", "#7a2bff", "#2bd9ff", "#2bff9c"], "#05040a"),
  mk("rainbow", "Rainbow", ["#ff4d4d", "#ffb020", "#f6e94a", "#3ddc97", "#2d8cff", "#a46bff"], "#05050a", 0.02),
  mk("ocean", "Ocean", ["#04243d", "#0a5c8f", "#1495c9", "#6fe0f2"], "#02080f"),
  mk("fire", "Fire", ["#5a0a0a", "#c4220f", "#ff6a13", "#ffc933"], "#080302"),
  mk("sunset", "Sunset", ["#5b1a9e", "#c2307a", "#ff6b4a", "#ffb35c"], "#07030a"),
  mk("pastel", "Pastel", ["#f7a8d3", "#b8a2ff", "#9fd8ff", "#b6f2c9", "#fff0a8"], "#0a0a10"),
  mk("monochrome", "Monochrome", ["#2a2a2a", "#7a7a7a", "#c8c8c8", "#f2f2f2"], "#030303"),
  mk("gold", "Gold", ["#4a2f05", "#a8730f", "#e0a82b", "#ffe08a"], "#060402"),
  mk("purple-pink", "Purple & Pink", ["#3b0f7a", "#8a2be2", "#e04bd0", "#ff9ad5"], "#06030c"),
  mk("christmas", "Christmas", ["#0b6e3a", "#d62828", "#f4ecd0", "#1fa35a"], "#030604"),
  mk("cool-blue", "Cool Blue", ["#0a1f5c", "#1e56d8", "#4aa8ff", "#c5ecff"], "#02050d"),
  mk("donkeybillabong", "DonkeyBillabong", ["#38A4FF", "#B38AFF", "#48D69A", "#FF7956"], "#06080d"),
]);
export const DEFAULT_PALETTE_ID = "neon";
export const factoryPalette = (id: string): Palette | undefined => FACTORY_PALETTES.find((p) => p.id === id);

export type PaletteValidation = { ok: true; palette: Palette } | { ok: false; error: string };
const idOk = (s: unknown): s is string => typeof s === "string" && /^[A-Za-z0-9._-]{1,48}$/.test(s);

/** Validates and normalises (clamps pos, sorts, pins ends to 0 and 1). Never throws. */
export function validatePalette(x: unknown): PaletteValidation {
  if (typeof x !== "object" || x === null) return { ok: false, error: "not an object" };
  const p = x as Record<string, unknown>;
  if (!idOk(p.id)) return { ok: false, error: "bad id" };
  if (typeof p.name !== "string" || !p.name.trim() || p.name.length > MAX_NAME_LEN) return { ok: false, error: "bad name" };
  if (p.owner !== "factory" && p.owner !== "user") return { ok: false, error: "bad owner" };
  if (!Array.isArray(p.stops) || p.stops.length < MIN_STOPS || p.stops.length > MAX_STOPS) return { ok: false, error: `stops must be ${MIN_STOPS}..${MAX_STOPS}` };
  const stops: PaletteStop[] = [];
  for (const s of p.stops as unknown[]) {
    const st = s as { pos?: unknown; color?: unknown };
    if (!st || typeof st.pos !== "number" || !Number.isFinite(st.pos) || !isHexColour(st.color)) return { ok: false, error: "bad stop" };
    stops.push({ pos: Math.max(0, Math.min(1, st.pos)), color: st.color.toLowerCase() });
  }
  stops.sort((a, b) => a.pos - b.pos);
  stops[0].pos = 0;
  stops[stops.length - 1].pos = 1;
  const col = (v: unknown, fb: string) => (isHexColour(v) ? v.toLowerCase() : fb);
  const prog = typeof p.progression === "number" && Number.isFinite(p.progression) ? Math.max(0, Math.min(0.5, p.progression)) : 0;
  return { ok: true, palette: { id: p.id, name: p.name.trim(), version: PALETTE_VERSION, owner: p.owner, stops, primary: col(p.primary, stops[0].color), secondary: col(p.secondary, stops[Math.floor(stops.length / 2)].color), accent: col(p.accent, stops[stops.length - 1].color), background: col(p.background, "#050505"), progression: prog, parent: idOk(p.parent) ? p.parent : undefined } };
}

/** Sample the gradient at t in [0,1] (wrap=true: periodic, last→first blends). Returns LINEAR rgb. */
export function sampleGradient(p: Palette, t: number, wrap = false): Rgb {
  const n = p.stops.length;
  let u = Number.isFinite(t) ? t : 0;
  u = wrap ? ((u % 1) + 1) % 1 : Math.max(0, Math.min(1, u));
  const lin = p.stops.map((s) => srgbToLinear(hexToSrgb(s.color)));
  if (wrap) {
    // Close the loop: an extra stop at pos 1 equal to stop 0 would collapse the last colour; spread stops over [0,1) instead.
    const k = u * n;
    const i = Math.floor(k) % n;
    const f = k - Math.floor(k);
    const a = lin[i], b = lin[(i + 1) % n];
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
  }
  for (let i = 0; i < n - 1; i++) {
    const a = p.stops[i], b = p.stops[i + 1];
    if (u <= b.pos || i === n - 2) {
      const span = b.pos - a.pos;
      const f = span > 1e-9 ? Math.max(0, Math.min(1, (u - a.pos) / span)) : 0;
      const la = lin[i], lb = lin[i + 1];
      return [la[0] + (lb[0] - la[0]) * f, la[1] + (lb[1] - la[1]) * f, la[2] + (lb[2] - la[2]) * f];
    }
  }
  return lin[n - 1];
}

/** Resample to exactly MAX_STOPS evenly spaced LINEAR colours (the fixed-size array a shader uniform needs). */
export function paletteUniform(p: Palette): Float32Array {
  const out = new Float32Array(MAX_STOPS * 3);
  for (let i = 0; i < MAX_STOPS; i++) {
    const c = sampleGradient(p, i / (MAX_STOPS - 1), false);
    out[i * 3] = c[0]; out[i * 3 + 1] = c[1]; out[i * 3 + 2] = c[2];
  }
  return out;
}
export const backgroundLinear = (p: Palette): Rgb => srgbToLinear(hexToSrgb(p.background));

/** Crossfade between palettes in linear light. Always at least MIN_PALETTE_TRANSITION_S, so a swap is never a hard cut. */
export class PaletteTransition {
  private from: Float32Array;
  private to: Float32Array;
  private bgFrom: Rgb;
  private bgTo: Rgb;
  private t = 1;
  private dur = DEFAULT_PALETTE_TRANSITION_S;
  current: Palette;
  constructor(initial: Palette) {
    this.current = initial;
    this.from = this.to = paletteUniform(initial);
    this.bgFrom = this.bgTo = backgroundLinear(initial);
  }
  get active(): boolean { return this.t < 1; }
  /** Request a palette. `immediate` is honoured only for the very first palette of a scene (nothing to cross-fade from). */
  set(p: Palette, durationS = DEFAULT_PALETTE_TRANSITION_S, immediate = false): void {
    const now = this.sample();
    this.from = now.stops;
    this.bgFrom = now.bg;
    this.to = paletteUniform(p);
    this.bgTo = backgroundLinear(p);
    this.current = p;
    this.dur = Math.max(MIN_PALETTE_TRANSITION_S, durationS);
    this.t = immediate ? 1 : 0;
  }
  step(dtS: number): void { if (this.t < 1) this.t = Math.min(1, this.t + Math.max(0, Math.min(0.25, dtS)) / this.dur); }
  sample(): { stops: Float32Array; bg: Rgb } {
    const e = this.t * this.t * (3 - 2 * this.t); // smoothstep
    if (this.t >= 1) return { stops: this.to, bg: this.bgTo };
    const stops = new Float32Array(this.to.length);
    for (let i = 0; i < stops.length; i++) stops[i] = this.from[i] + (this.to[i] - this.from[i]) * e;
    return { stops, bg: [this.bgFrom[0] + (this.bgTo[0] - this.bgFrom[0]) * e, this.bgFrom[1] + (this.bgTo[1] - this.bgFrom[1]) * e, this.bgFrom[2] + (this.bgTo[2] - this.bgFrom[2]) * e] };
  }
}

/** Custom palette helpers (bounded; no gradient-designer features). */
export function createCustomPalette(from: Palette, id: string, name: string, existingCustom: number): PaletteValidation {
  if (existingCustom >= MAX_CUSTOM_PALETTES) return { ok: false, error: `at most ${MAX_CUSTOM_PALETTES} custom palettes` };
  return validatePalette({ ...from, id, name, owner: "user", parent: from.owner === "factory" ? from.id : from.parent });
}
export function withStops(p: Palette, stops: PaletteStop[]): PaletteValidation { return validatePalette({ ...p, stops }); }

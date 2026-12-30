/**
 * Unified Show Control: perceptual colour maths shared by the visual and lighting sides (pure, no DOM).
 * All colours are sRGB 0..1 unless stated; OKLab is used for averaging, smoothing and palette matching.
 */
export interface Rgb { r: number; g: number; b: number }
export interface Lab { L: number; a: number; b: number }

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : Number.isFinite(v) ? v : 0);
export const toLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
export const fromLinear = (c: number): number => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

export function rgbToLab(c: Rgb): Lab {
  const r = toLinear(clamp01(c.r)), g = toLinear(clamp01(c.g)), b = toLinear(clamp01(c.b));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return { L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s };
}

function labToLinear(c: Lab): Rgb {
  const l = Math.pow(c.L + 0.3963377774 * c.a + 0.2158037573 * c.b, 3);
  const m = Math.pow(c.L - 0.1055613458 * c.a - 0.0638541728 * c.b, 3);
  const s = Math.pow(c.L - 0.0894841775 * c.a - 1.291485548 * c.b, 3);
  return { r: 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, g: -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, b: -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s };
}

/** Lab → sRGB. Out-of-gamut colours lose chroma (not hue) until they fit, so a saturated boost never shifts hue. */
export function labToRgb(c: Lab): Rgb {
  const inGamut = (x: Rgb) => x.r >= -1e-4 && x.r <= 1 + 1e-4 && x.g >= -1e-4 && x.g <= 1 + 1e-4 && x.b >= -1e-4 && x.b <= 1 + 1e-4;
  let k = 1, lin = labToLinear(c);
  for (let i = 0; i < 14 && !inGamut(lin); i++) { k *= 0.85; lin = labToLinear({ L: c.L, a: c.a * k, b: c.b * k }); }
  return { r: clamp01(fromLinear(clamp01(lin.r))), g: clamp01(fromLinear(clamp01(lin.g))), b: clamp01(fromLinear(clamp01(lin.b))) };
}

export const chromaOf = (l: Lab): number => Math.hypot(l.a, l.b);
export const hueOf = (l: Lab): number => ((Math.atan2(l.b, l.a) * 180) / Math.PI + 360) % 360;
export function fromLch(L: number, C: number, hDeg: number): Lab { const h = (hDeg * Math.PI) / 180; return { L, a: C * Math.cos(h), b: C * Math.sin(h) }; }
export const labDistance = (x: Lab, y: Lab): number => Math.hypot(x.L - y.L, x.a - y.a, x.b - y.b);

export function hexToRgb(hex: string): Rgb | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim()); if (!m) return null;
  const n = parseInt(m[1], 16); return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 };
}
export function rgbToHex(c: Rgb): string {
  const h = (v: number) => Math.round(clamp01(v) * 255).toString(16).padStart(2, "0");
  return `#${h(c.r)}${h(c.g)}${h(c.b)}`;
}

/** Perceived brightness 0..1 (OKLab lightness). */
export const lightnessOf = (c: Rgb): number => rgbToLab(c).L;

export interface Adjust { saturation: number; intensity: number; minLevel: number; maxLevel: number }
/**
 * Saturation scales OKLab chroma (hue is kept). Intensity / min / max scale the DMX-level (encoded) brightness directly, so a
 * 30% intensity slider means about 30% of the lamp's level; the floor applies only while there is colour (black stays black).
 */
export function adjustColour(c: Rgb, o: Adjust): Rgb {
  const sat = Math.max(0, o.saturation);
  // Saturation works on the colour channels directly: each channel moves away from (sat > 1) or toward (sat < 1) the colour's own grey, then clips.
  // It is monotonic: a higher setting never gives a paler colour, and an already-maximal primary stays that primary. (The earlier OKLab boost relied on
  // a stepped gamut reduction, so the result was a sawtooth in the setting: 1.9 looked right, 1.8 and 2.0 paler.)
  const grey = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  const boosted = sat === 1 ? { r: clamp01(c.r), g: clamp01(c.g), b: clamp01(c.b) } : { r: clamp01(grey + (c.r - grey) * sat), g: clamp01(grey + (c.g - grey) * sat), b: clamp01(grey + (c.b - grey) * sat) };
  const peak = Math.max(boosted.r, boosted.g, boosted.b);
  if (peak <= 0.002) return { r: 0, g: 0, b: 0 };
  const inten = clamp01(o.intensity);
  const level = Math.min(clamp01(o.maxLevel), Math.max(clamp01(o.minLevel) * inten, peak * inten));
  const k = level / peak;
  return { r: clamp01(boosted.r * k), g: clamp01(boosted.g * k), b: clamp01(boosted.b * k) };
}

/** One smoothing step in OKLab. Rising lightness uses `attackMs`, falling uses `releaseMs` (first-order, frame-rate independent). */
export function smoothLab(prev: Lab | null, target: Lab, dtMs: number, attackMs: number, releaseMs: number): Lab {
  if (!prev) return target;
  const tau = Math.max(1, target.L >= prev.L ? attackMs : releaseMs);
  const k = 1 - Math.exp(-Math.max(0, dtMs) / tau);
  return { L: prev.L + (target.L - prev.L) * k, a: prev.a + (target.a - prev.a) * k, b: prev.b + (target.b - prev.b) * k };
}

/** Closest colour of a palette (OKLab distance) and the distance to it. */
export function nearestInPalette(c: Rgb, palette: readonly string[]): { hex: string; distance: number } | null {
  const lab = rgbToLab(c); let best: { hex: string; distance: number } | null = null;
  for (const h of palette) { const p = hexToRgb(h); if (!p) continue; const d = labDistance(lab, rgbToLab(p)); if (!best || d < best.distance) best = { hex: h, distance: d }; }
  return best;
}

export type HarmonyMode = "same" | "complement" | "analogous+" | "analogous-" | "triad+";
const HUE_SHIFT: Record<HarmonyMode, number> = { same: 0, complement: 180, "analogous+": 30, "analogous-": -30, "triad+": 120 };
export function harmony(c: Rgb, mode: HarmonyMode): Rgb {
  if (mode === "same") return c;
  const lab = rgbToLab(c); if (chromaOf(lab) < 0.01) return c;    // greys have no hue to rotate
  return labToRgb(fromLch(lab.L, chromaOf(lab), hueOf(lab) + HUE_SHIFT[mode]));
}

/** What a fixture can actually reproduce: how far an RGB-only/wheel/white fixture is from the wanted colour. */
export type ColourModel = "rgb" | "rgbw" | "rgbwa" | "wheel" | "white";
export function achievable(c: Rgb, model: ColourModel, wheel?: readonly string[]): { colour: Rgb; error: number } {
  if (model === "white") { const l = Math.max(c.r, c.g, c.b); const out = { r: l, g: l, b: l }; return { colour: out, error: labDistance(rgbToLab(c), rgbToLab(out)) }; }
  if (model === "wheel") {
    const n = nearestInPalette(c, wheel ?? []); if (!n) return { colour: { r: 1, g: 1, b: 1 }, error: labDistance(rgbToLab(c), rgbToLab({ r: 1, g: 1, b: 1 })) };
    return { colour: hexToRgb(n.hex)!, error: n.distance };
  }
  return { colour: c, error: 0 };
}
